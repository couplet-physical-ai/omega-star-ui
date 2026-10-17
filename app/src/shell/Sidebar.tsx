import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type DragEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent, type RefObject, type WheelEvent } from "react";
import { ArrowDown, ChevronDown, ChevronRight, PanelLeft, PenTool, Plus, Search, X } from "lucide-react";
import { catalog, type Bookmark, type Session, type Space, type Tab } from "../omega";
import { CLOSED_LIMIT } from "../omega/ops";
import { keys as shortcut } from "../ui/human";
import { TabLabel } from "./TabLabel";
import { tabTip, tabTitleFor, useTabTitle } from "./tabTitle";
import { menuEventAt, rovingKeyDown } from "./rovingTabs";
import { spaceName } from "./spaceName";
import { showUndo } from "./UndoToast";
import { prefetchPage } from "../pages/registry";
import { Icon } from "./Icon";
import { iconForTab } from "./pageMeta";
import { SiteIcon, TabGlyph, siteOfTab } from "./Favicon";
import { siteKey } from "./favicons";
import { activeSpace, isMac, trailDepth } from "./session";
import type { Actions } from "./actions";
import { grainImage, motionOK, previewSidebarWidth, setAppearance, getAppearance, useAppearance, SIDEBAR_MIN, SIDEBAR_MAX } from "./appearance";
import { WindowControls, hasOwnWindowControls } from "./WindowControls";
import { SWATCH } from "./spaceColors";
import { UpdatePillSlot } from "./updates/UpdatePill";
import { isWebDeploy } from "../omega/platform";
import { AccountRow } from "./account/AccountRow";
import { ConnectionPill } from "./account/ConnectionPill";
import "./sidebar.css";

const DRAG = "application/x-omega-tab";
/** A bookmark row being reordered (its id). */
const DRAG_BM = "application/x-omega-bookmark";
type ListName = "pinned" | "tabs" | "bookmarks";
type Drop = { list: ListName; index: number } | null;

interface Props {
  session: Session;
  actions: Actions;
  onContextMenu(tab: Tab, e: MouseEvent): void;
  onSpaceMenu(space: Space, e: MouseEvent): void;
  onBookmarkMenu?(bookmark: Bookmark, spaceId: string, e: MouseEvent): void;
  /** Every space (the active chip, Shift+F10 on the chips). */
  onSpacesMenu?(e: { clientX: number; clientY: number }): void;
  /** Narrow windows: drawn as a drawer over the page. */
  drawer?: boolean;
  onCloseDrawer?(): void;
}

/** Shared by every row, so rows can be memoised: all stable for the Sidebar's lifetime. */
interface RowHandlers {
  actions: Actions;
  onContextMenu(tab: Tab, e: MouseEvent): void;
  onBookmarkMenu?(bookmark: Bookmark, spaceId: string, e: MouseEvent): void;
  dragStart(id: string, e: DragEvent): void;
  dragStartBookmark(id: string, e: DragEvent): void;
  dragOver(list: ListName, index: number, e: DragEvent): void;
}

const dropClass = (before: boolean, after: boolean) => `${before ? " drop-before" : ""}${after ? " drop-after" : ""}`;

/** The same page (kind and params, e.g. the same address): a bookmark's page open as a tab of its own. */
const samePage = (a: Tab["page"], b: Tab["page"]) => {
  if (a.kind !== b.kind) return false;
  const pa = a.params ?? {};
  const pb = b.params ?? {};
  if (a.kind === "web" || a.kind === "app") return siteKey(pa.url) === siteKey(pb.url) && (pa.url ?? "").replace(/\/$/, "") === (pb.url ?? "").replace(/\/$/, "");
  const keys = new Set([...Object.keys(pa), ...Object.keys(pb)].filter((k) => k !== "favicon"));
  return [...keys].every((k) => (pa[k] ?? "") === (pb[k] ?? ""));
};

/** The catalog's note for a bookmark ("RFID inventory by drone"), for its tooltip. */
function bookmarkNote(spaceId: string, b: Bookmark): string | undefined {
  const sp = catalog.spaces.find((s) => s.id === spaceId);
  return sp?.bookmarks?.find((c) => c.kind === b.page.kind && (c.params?.url ?? "") === (b.page.params?.url ?? "") && (!c.title || c.title === b.title))?.note;
}

/**
 * A row's icon. A real website (a web tab, a site bookmark by its address) shows the site's own
 * icon in its own colours, or its monogram until it has one (./Favicon.tsx); our pages keep their
 * lucide icon.
 */
function TabIcon({ tab, icon, url, label }: { tab?: Tab; icon?: string; url?: string; label?: string }) {
  if (url) return <SiteIcon url={url} label={label} hint={tab?.page.kind === "web" && siteKey(tab.page.params?.url) === siteKey(url) ? tab.page.params?.favicon : undefined} />;
  if (tab) return <TabGlyph tab={tab} icon={icon} />;
  return <Icon name={icon ?? "circle"} size={15} className="ti" />;
}

/** A pinned page: a full-width row, like a bookmark; no close button (the menu can unpin it). */
const PinRow = memo(function PinRow({
  tab, index, on, split, space, dropBefore, dropAfter, h,
}: { tab: Tab; index: number; on: boolean; split: boolean; space: string; dropBefore: boolean; dropAfter: boolean; h: RowHandlers }) {
  const t = useTabTitle(tab);
  return (
    <button
      className={`tab pin${on ? " on" : ""}${split ? " split" : ""}${dropClass(dropBefore, dropAfter)}`}
      title={tabTip(t, { space })}
      aria-current={on ? "page" : undefined}
      data-tab-id={tab.id}
      tabIndex={on ? 0 : -1}
      draggable
      onDragStart={(e) => h.dragStart(tab.id, e)}
      onDragOver={(e) => h.dragOver("pinned", index, e)}
      onPointerEnter={() => prefetchPage(tab.page.kind)}
      onClick={() => h.actions.call("tab_select", { id: tab.id })}
      onContextMenu={(e) => h.onContextMenu(tab, e)}
    >
      <TabIcon tab={tab} />
      <TabLabel t={t} />
      {split && <span className="split-mark" aria-label="In split view" />}
    </button>
  );
});

/**
 * A bookmark: a full-width row like a pinned page (the space's pages first, then live sites).
 * One tab per bookmark: clicking shows the tab opened from it (or the tab already showing that
 * page), or opens it. Lit when that tab is the one in front. Drag to reorder.
 */
const BookmarkRow = memo(function BookmarkRow({
  bookmark, spaceId, tab, index, on, dropBefore, dropAfter, h,
}: { bookmark: Bookmark; spaceId: string; tab: Tab | undefined; index: number; on: boolean; dropBefore: boolean; dropAfter: boolean; h: RowHandlers }) {
  const site = bookmark.page.kind === "web";
  const url = bookmark.page.params?.url;
  // A live site (a web bookmark, or an app's): its own icon, never a lucide one.
  const siteUrl = siteOfTab(bookmark);
  const note = bookmarkNote(spaceId, bookmark);
  return (
    <button
      className={`tab bm${site ? " site" : " embed"}${on ? " on" : ""}${tab ? " open" : ""}${dropClass(dropBefore, dropAfter)}`}
      title={[bookmark.title, note, url, tab && !on ? "Open as a tab" : ""].filter(Boolean).join("\n")}
      aria-current={on ? "page" : undefined}
      aria-label={tab && !on ? `${bookmark.title} (open)` : bookmark.title}
      data-bookmark={bookmark.id}
      tabIndex={-1}
      draggable
      onDragStart={(e) => h.dragStartBookmark(bookmark.id, e)}
      onDragOver={(e) => h.dragOver("bookmarks", index, e)}
      onPointerEnter={() => prefetchPage(bookmark.page.kind)}
      onClick={() => (tab && tab.bookmark !== bookmark.id ? h.actions.call("tab_select", { id: tab.id }) : h.actions.call("bookmark_open", { id: bookmark.id, space: spaceId }))}
      onAuxClick={(e) => e.button === 1 && tab && h.actions.call("tab_close", { id: tab.id })}
      onContextMenu={(e) => h.onBookmarkMenu?.(bookmark, spaceId, e)}
    >
      <TabIcon tab={tab} url={siteUrl} label={bookmark.title} icon={bookmark.icon ?? (tab ? undefined : iconForTab({ page: bookmark.page }))} />
      <span className="tt">{bookmark.title}</span>
      {tab && !on && <span className="open-dot" aria-hidden />}
    </button>
  );
});

/** Under the hairline, Copper's quiet rows: New tab (the ⌘T field) and New canvas. */
function QuietRow({ icon, label, keys, onClick }: { icon: typeof Plus; label: string; keys?: string; onClick(): void }) {
  const I = icon;
  return (
    <button className="tab quiet" onClick={onClick}>
      <I size={15} className="ti" />
      <span className="tt">{label}</span>
      {keys && <kbd>{keys}</kbd>}
    </button>
  );
}

const TabRow = memo(function TabRow({
  tab, index, depth, on, split, from, space, dropBefore, dropAfter, h,
}: {
  tab: Tab; index: number; depth: number; on: boolean; split: boolean; from: Tab | null; space: string; dropBefore: boolean; dropAfter: boolean; h: RowHandlers;
}) {
  const t = useTabTitle(tab);
  return (
    <div
      role="button"
      tabIndex={on ? 0 : -1}
      data-tab-id={tab.id}
      aria-current={on ? "page" : undefined}
      aria-label={from ? `${t.title}, opened from ${tabTitleFor(from).title}` : t.title}
      className={`tab${on ? " on" : ""}${split ? " split" : ""}${depth ? " child" : ""}${dropClass(dropBefore, dropAfter)}`}
      style={depth ? { paddingLeft: 10 + depth * 14 } : undefined}
      title={tabTip(t, { from: from ? tabTitleFor(from).title : null, space })}
      draggable
      onDragStart={(e) => h.dragStart(tab.id, e)}
      onDragOver={(e) => h.dragOver("tabs", index, e)}
      onPointerEnter={() => prefetchPage(tab.page.kind)}
      onClick={() => h.actions.call("tab_select", { id: tab.id })}
      onAuxClick={(e) => e.button === 1 && h.actions.call("tab_close", { id: tab.id })}
      onContextMenu={(e) => h.onContextMenu(tab, e)}
    >
      {depth > 0 && <span className="trail" style={{ left: 10 + (depth - 1) * 14 + 7 }} />}
      <TabIcon tab={tab} />
      <TabLabel t={t} />
      {split && <span className="split-mark" aria-label="In split view" />}
      <button
        className="tx"
        aria-label={`Close ${t.title}`}
        title={`Close (${shortcut("mod+w")})`}
        tabIndex={-1}
        onClick={(e) => {
          e.stopPropagation();
          h.actions.call("tab_close", { id: tab.id });
        }}
      >
        <X size={13} />
      </button>
    </div>
  );
});

/**
 * One space as a chip in the one-row Spaces bar: its icon in its colour; the space you're in also
 * shows its name. Click switches (on the current one, opens the list of spaces); a tab dropped on a
 * chip moves there.
 */
/** The top of the column: the space's icon and name, opening the list of spaces. Memoised on what it shows. */
const SpaceTitle = memo(
  function SpaceTitle({ space, actions, onSpacesMenu }: { space: Space; actions: Actions; onSpacesMenu?(e: { clientX: number; clientY: number }): void }) {
    return (
      <button
        className="side-space"
        aria-haspopup="menu"
        title={`${space.name}: switch space`}
        style={{ ["--chip-c" as string]: SWATCH[space.color] }}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          if (onSpacesMenu) onSpacesMenu({ clientX: r.left, clientY: r.bottom + 4 });
          else actions.palette("switch");
        }}
      >
        <Icon name={space.icon} size={14} className="side-space-ic" />
        <span className="tt">{spaceName(space).short}</span>
        <ChevronDown size={12} className="caret" aria-hidden />
      </button>
    );
  },
  (a, b) =>
    a.space.id === b.space.id && a.space.name === b.space.name && a.space.icon === b.space.icon && a.space.color === b.space.color && a.actions === b.actions && a.onSpacesMenu === b.onSpacesMenu,
);

const SpaceChip = memo(function SpaceChip({
  space, on, index, actions, onSpaceMenu, onSpacesMenu,
}: {
  space: Space; on: boolean; index: number; actions: Actions;
  onSpaceMenu(space: Space, e: MouseEvent): void; onSpacesMenu?(e: { clientX: number; clientY: number }): void;
}) {
  const key = index < 9 ? shortcut(`ctrl+alt+${index + 1}`) : "";
  return (
    <button
      role="tab"
      aria-selected={on}
      aria-label={space.name}
      tabIndex={on ? 0 : -1}
      data-space={space.id}
      className={`space-row space-chip${on ? " on" : ""}`}
      data-color={space.color}
      style={{ ["--chip-c" as string]: SWATCH[space.color] }}
      title={on ? `${space.name}\nAll spaces…` : key ? `${space.name} (${key})` : space.name}
      onClick={(e) => {
        if (!on) return void actions.call("space_select", { id: space.id });
        const r = e.currentTarget.getBoundingClientRect();
        onSpacesMenu?.({ clientX: r.left, clientY: r.top - 4 });
      }}
      onContextMenu={(e) => onSpaceMenu(space, e)}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes(DRAG)) return;
        e.preventDefault();
        e.currentTarget.classList.add("drop-target");
      }}
      onDragLeave={(e) => e.currentTarget.classList.remove("drop-target")}
      onDrop={(e) => {
        e.currentTarget.classList.remove("drop-target");
        const id = e.dataTransfer.getData(DRAG);
        if (id) actions.call("tab_move", { id, space: space.id, index: space.tabs.length, pinned: false });
      }}
    >
      <Icon name={space.icon} size={15} className="ti" />
    </button>
  );
});

/** Which spaces have Bookmarks folded away (per space, on this computer). */
const FOLD_KEY = "omega.sidebar.bookmarksFolded";
function readFolds(): Record<string, boolean> {
  try {
    return JSON.parse(localStorage.getItem(FOLD_KEY) ?? "{}") ?? {};
  } catch {
    return {};
  }
}
function useBookmarksFolded(space: string): [boolean, () => void] {
  const [folds, setFolds] = useState(readFolds);
  const toggle = useCallback(() => {
    setFolds((f) => {
      const next = { ...f, [space]: !f[space] };
      try {
        localStorage.setItem(FOLD_KEY, JSON.stringify(next));
      } catch {
        /* private mode: folding just isn't remembered */
      }
      return next;
    });
  }, [space]);
  return [!!folds[space], toggle];
}

/** Rows hidden below the list's bottom edge, for the "N more ↓" cue (0 when everything shows). */
function useHiddenBelow(scroller: RefObject<HTMLElement | null>, deps: unknown[]): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const measure = () => {
      if (el.scrollHeight - el.scrollTop - el.clientHeight < 4) return setN(0);
      const bottom = el.getBoundingClientRect().bottom;
      let hidden = 0;
      el.querySelectorAll<HTMLElement>(".today [data-tab-id]").forEach((r) => {
        if (r.getBoundingClientRect().top > bottom - 8) hidden++;
      });
      setN(hidden);
    };
    measure();
    el.addEventListener("scroll", measure, { passive: true });
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    return () => {
      el.removeEventListener("scroll", measure);
      ro?.disconnect();
    };
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  return n;
}

/** The Spaces Manager's own fine grain, whatever the window's grain setting. */
const SM_GRAIN = grainImage(55);
const SM_GRAIN_DARK = grainImage(18);
const SM_GRAIN_GAL = grainImage(42);

/** Horizontal scroll (a two-finger trackpad swipe) past this many px switches space; one per gesture. */
const SWIPE_PX = 60;
/** A pause this long between wheel events ends a gesture (momentum events arrive closer together). */
const SWIPE_GAP_MS = 220;
/**
 * After a switch, macOS keeps sending momentum events (shrinking deltas) for seconds. A new swipe
 * shows as deltas growing well past the smallest since the switch, or reversing; it counts once
 * this long has passed since the switch.
 */
const SWIPE_REARM_MS = 300;

/** The drag handle on the column's right edge: live width through a CSS variable, saved on release. */
function ResizeEdge() {
  const start = useRef<{ x: number; w: number } | null>(null);
  const last = useRef(0);
  const width = useAppearance().sidebarWidth;
  return (
    <div
      className="side-edge"
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label="Resize the sidebar"
      aria-valuemin={SIDEBAR_MIN}
      aria-valuemax={SIDEBAR_MAX}
      aria-valuenow={width}
      aria-valuetext={`${width} pixels wide`}
      title="Drag, or use ← → · double-click to reset"
      onKeyDown={(e) => {
        const step = e.shiftKey ? 40 : 16;
        if (e.key === "ArrowLeft") setAppearance({ sidebarWidth: width - step });
        else if (e.key === "ArrowRight") setAppearance({ sidebarWidth: width + step });
        else if (e.key === "Home") setAppearance({ sidebarWidth: 248 });
        else return;
        e.preventDefault();
      }}
      onPointerDown={(e) => {
        (e.target as HTMLElement).setPointerCapture(e.pointerId);
        start.current = { x: e.clientX, w: getAppearance().sidebarWidth };
        last.current = start.current.w;
        document.documentElement.classList.add("is-resizing");
      }}
      onPointerMove={(e) => {
        if (!start.current) return;
        last.current = start.current.w + (e.clientX - start.current.x);
        previewSidebarWidth(last.current);
      }}
      onPointerUp={() => {
        if (!start.current) return;
        start.current = null;
        document.documentElement.classList.remove("is-resizing");
        setAppearance({ sidebarWidth: last.current });
      }}
      onDoubleClick={() => setAppearance({ sidebarWidth: 248 })}
    />
  );
}

export function Sidebar({ session, actions, onContextMenu, onSpaceMenu, onBookmarkMenu, onSpacesMenu, drawer, onCloseDrawer }: Props) {
  const sp = activeSpace(session);
  const [drop, setDrop] = useState<Drop>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [folded, toggleFolded] = useBookmarksFolded(sp.id);

  const pinned = sp.pinned.map((id) => session.tabsById[id]).filter(Boolean);
  const today = sp.tabs.map((id) => session.tabsById[id]).filter(Boolean);
  // A bookmark's tab, if open in this space (one tab per bookmark) — or a tab showing the same page,
  // opened some other way (ChangeWatch from ⌘T): the bookmark shows it's open and goes to it.
  const bookmarkTabs = new Map<string, Tab>();
  for (const t of [...pinned, ...today]) if (t.bookmark) bookmarkTabs.set(t.bookmark, t);
  for (const b of sp.bookmarks)
    if (!bookmarkTabs.has(b.id)) {
      const t = today.find((x) => !x.bookmark && samePage(x.page, b.page));
      if (t) bookmarkTabs.set(b.id, t);
    }

  // Rows read the latest drop state through this, so their handlers stay stable.
  const dropRef = useRef<Drop>(null);
  dropRef.current = drop;
  const h = useRef<RowHandlers>(null as unknown as RowHandlers);
  h.current ??= {
    actions,
    onContextMenu,
    onBookmarkMenu,
    dragStart(id, e) {
      e.dataTransfer.setData(DRAG, id);
      e.dataTransfer.effectAllowed = "move";
      setDragging(id);
    },
    dragStartBookmark(id, e) {
      e.dataTransfer.setData(DRAG_BM, id);
      e.dataTransfer.effectAllowed = "move";
      setDragging(id);
    },
    dragOver(list, index, e) {
      // Tabs reorder among tabs (or become a bookmark when dropped on that section); bookmarks reorder among bookmarks.
      const bm = e.dataTransfer.types.includes(DRAG_BM);
      if (!bm && !e.dataTransfer.types.includes(DRAG)) return;
      if (bm !== (list === "bookmarks")) return;
      e.preventDefault();
      e.stopPropagation();
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      const after = e.clientY > r.top + r.height / 2;
      const next = index + (after ? 1 : 0);
      const cur = dropRef.current;
      if (!cur || cur.list !== list || cur.index !== next) setDrop({ list, index: next });
    },
  };
  h.current.actions = actions;
  h.current.onContextMenu = onContextMenu;
  h.current.onBookmarkMenu = onBookmarkMenu;

  const dropHere = (e: DragEvent) => {
    const id = e.dataTransfer.getData(DRAG);
    const bm = e.dataTransfer.getData(DRAG_BM);
    if (bm && drop?.list === "bookmarks") {
      e.preventDefault();
      const from = sp.bookmarks.findIndex((b) => b.id === bm);
      const index = from >= 0 && from < drop.index ? drop.index - 1 : drop.index;
      actions.call("bookmark_move", { space: sp.id, id: bm, index });
    } else if (id && drop?.list === "bookmarks") {
      // A tab dropped among the bookmarks is saved there.
      e.preventDefault();
      const t = session.tabsById[id];
      if (t) actions.call("bookmark_add", { space: sp.id, page: t.page, title: t.title, index: drop.index });
    } else if (id && drop) {
      e.preventDefault();
      // Moving down within one list: the tab's own slot disappears first.
      const list = drop.list === "pinned" ? sp.pinned : sp.tabs;
      const from = list.indexOf(id);
      const index = from >= 0 && from < drop.index ? drop.index - 1 : drop.index;
      actions.call("tab_move", { id, space: sp.id, index, pinned: drop.list === "pinned" });
    }
    setDrop(null);
    setDragging(null);
  };
  const endDrag = useCallback(() => {
    setDrop(null);
    setDragging(null);
  }, []);

  // Copper/Arc: switching space slides the column in from the side of the chip you picked.
  const si = session.spaces.findIndex((s) => s.id === sp.id);
  const prev = useRef({ id: sp.id, index: si });
  const [slide, setSlide] = useState<"" | "from-left" | "from-right">("");
  useLayoutEffect(() => {
    if (prev.current.id !== sp.id) {
      setSlide(motionOK() ? (si > prev.current.index ? "from-right" : "from-left") : "");
      prev.current = { id: sp.id, index: si };
    }
  }, [sp.id, si]);

  // Arc: a two-finger swipe across the sidebar moves to the next or previous space.
  const swipe = useRef({ dx: 0, at: -Infinity, floor: 0, sign: 0, firedAt: -1 });
  const onWheel = (e: WheelEvent<HTMLElement>) => {
    if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
    const g = swipe.current;
    const t = e.timeStamp;
    const abs = Math.abs(e.deltaX);
    const sign = Math.sign(e.deltaX);
    const fired = g.firedAt >= 0;
    const fresh =
      t - g.at > SWIPE_GAP_MS || (fired && t - g.firedAt > SWIPE_REARM_MS && (sign !== g.sign || abs > g.floor * 2 + 3));
    if (fresh) Object.assign(g, { dx: 0, firedAt: -1 });
    Object.assign(g, { at: t, sign, floor: Math.min(g.floor, abs) });
    if (g.firedAt >= 0) return;
    g.dx += e.deltaX;
    if (Math.abs(g.dx) < SWIPE_PX) return;
    Object.assign(g, { firedAt: t, floor: abs });
    const next = session.spaces[si + (g.dx > 0 ? 1 : -1)];
    if (next) actions.call("space_select", { id: next.id });
  };

  const own = hasOwnWindowControls();
  const pinDrop = drop?.list === "pinned" ? drop.index : -1;
  const tabDrop = drop?.list === "tabs" ? drop.index : -1;
  const bmDrop = drop?.list === "bookmarks" ? drop.index : -1;

  // The tab in front is always in view: a new tab (New canvas, a record an agent opened, a link)
  // lands at the bottom of a long list.
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!sp.activeTab) return;
    const row = scroller.current?.querySelector<HTMLElement>(`[data-tab-id="${sp.activeTab}"]`);
    row?.scrollIntoView?.({ block: "nearest" });
  }, [sp.activeTab, sp.id]);
  const below = useHiddenBelow(scroller, [sp.id, today.length, folded]);

  // The drawer (narrow windows): Escape closes it, and it opens with focus on the tab in front.
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!drawer) return;
    (nav.current?.querySelector<HTMLElement>(".tab[tabindex='0']") ?? nav.current?.querySelector<HTMLElement>(".field-button"))?.focus({ preventScroll: true });
    const k = (e: KeyboardEvent) => e.key === "Escape" && onCloseDrawer?.();
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, [drawer]); // eslint-disable-line react-hooks/exhaustive-deps

  const closeAll = () => {
    const ids = [...sp.tabs];
    const front = sp.activeTab;
    void (async () => {
      for (const id of [...ids].reverse()) await actions.call("tab_close", { id });
    })();
    showUndo(`Closed ${ids.length} ${ids.length === 1 ? "tab" : "tabs"}`, () => {
      void (async () => {
        for (let i = 0; i < Math.min(ids.length, CLOSED_LIMIT); i++) await actions.call("tab_reopen", {});
        if (front && ids.includes(front)) await actions.call("tab_select", { id: front });
      })();
    });
  };

  const roving = (e: ReactKeyboardEvent<HTMLElement>) =>
    rovingKeyDown(e, {
      select: (id) => actions.call("tab_select", { id }),
      close: (id) => actions.call("tab_close", { id }),
      menu: (id, ev) => session.tabsById[id] && onContextMenu(session.tabsById[id], ev),
    });

  // ← → between space chips (each switches as focus lands), Shift+F10 for its menu.
  const chipKeys = (e: ReactKeyboardEvent<HTMLElement>) => {
    const chips = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("[data-space]")];
    const i = chips.indexOf(e.target as HTMLButtonElement);
    if (i < 0) return;
    let to = -1;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") to = (i + 1) % chips.length;
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") to = (i - 1 + chips.length) % chips.length;
    else if (e.key === "Home") to = 0;
    else if (e.key === "End") to = chips.length - 1;
    else if ((e.key === "F10" && e.shiftKey) || e.key === "ContextMenu") {
      const s = session.spaces[i];
      if (s) onSpaceMenu(s, menuEventAt(chips[i]));
    } else return;
    e.preventDefault();
    if (to >= 0) {
      const s = session.spaces[to];
      chips[to].focus();
      if (s) actions.call("space_select", { id: s.id });
    }
  };

  const activeBookmark = folded ? sp.bookmarks.find((b) => bookmarkTabs.get(b.id)?.id === sp.activeTab) : undefined;
  const shownBookmarks = folded ? (activeBookmark ? [activeBookmark] : []) : sp.bookmarks;


  return (
    <nav
      ref={nav}
      className={`sidebar${dragging ? " is-dragging" : ""}${drawer ? " drawer" : ""}`}
      // As a drawer it sits over the page (which is inert meanwhile): a modal dialog to assistive tech.
      role={drawer ? "dialog" : undefined}
      aria-modal={drawer || undefined}
      aria-label={drawer ? "Tabs and spaces" : "Tabs"}
      onDragEnd={endDrag}
      onWheel={onWheel}
      // A click stops the trackpad's momentum, so the next swipe starts fresh.
      onPointerDown={() => Object.assign(swipe.current, { dx: 0, firedAt: -1, at: -Infinity })}
      style={{ ["--space-c" as string]: SWATCH[sp.color] }}
    >
      <div className={`side-top${isMac && !drawer ? " mac" : ""}${own && !drawer ? " own-controls" : ""}`} data-tauri-drag-region="deep">
        {/* The space you're in, by name (the chips at the foot are icons): click for every space. */}
        <SpaceTitle space={sp} actions={actions} onSpacesMenu={onSpacesMenu} />
        <span className="spacer" />
        {drawer ? (
          <button className="side-icon-btn" title="Close the sidebar (Esc)" aria-label="Close the sidebar" onClick={() => onCloseDrawer?.()}>
            <X size={15} />
          </button>
        ) : (
          <button
            className="side-icon-btn"
            title={`Hide the sidebar (${shortcut("mod+s")})`}
            aria-label="Hide the sidebar"
            onClick={() => actions.call("layout_set", { sidebarHidden: true })}
          >
            <PanelLeft size={15} />
          </button>
        )}
        {own && !drawer && <WindowControls />}
      </div>

      <div key={sp.id} className={`side-body ${slide}`} onAnimationEnd={() => setSlide("")}>
        <button className="field-button" onClick={() => actions.palette("open")} title={`Search or open a page, a record or a website (${shortcut("mod+t")})`}>
          <Search size={14} />
          <span>Search or open…</span>
          <kbd>{shortcut("mod+t")}</kbd>
        </button>

        {/* The tab list sits centred in the column and grows outward as it gets longer; once it's
            taller than the column it scrolls (auto margins collapse to 0 and it starts at the top). */}
        <div className={`side-scroll${below ? " more-below" : ""}`} ref={scroller}>
          <div className="side-list" onKeyDown={roving}>
            {pinned.length > 0 && (
              <div className="pinned" role="group" aria-label="Pinned" onDragLeave={(e) => e.currentTarget === e.target && setDrop(null)} onDrop={dropHere}>
                {/* The space's Overview alone needs no heading; once you pin more, the group says what it is. */}
                {pinned.length > 1 && <div className="side-label pinned-label">Pinned</div>}
                {pinned.map((tab, i) => (
                  <PinRow
                    key={tab.id}
                    tab={tab}
                    index={i}
                    on={sp.activeTab === tab.id}
                    split={!!sp.split && (sp.split.left === tab.id || sp.split.right === tab.id)}
                    space={sp.name}
                    dropBefore={pinDrop === i}
                    dropAfter={pinDrop === i + 1 && i === pinned.length - 1}
                    h={h.current}
                  />
                ))}
              </div>
            )}

            {/* Bookmarks: the space's own pages (embeds) first, then its live sites. Fold them away to give the tabs room. */}
            <div
              className={`bookmarks${folded ? " folded" : ""}`}
              role="list"
              aria-label="Bookmarks"
              onDragOver={(e) => {
                if (e.dataTransfer.types.includes(DRAG_BM) || e.dataTransfer.types.includes(DRAG)) {
                  e.preventDefault();
                  if (bmDrop !== sp.bookmarks.length) setDrop({ list: "bookmarks", index: sp.bookmarks.length });
                }
              }}
              onDragLeave={(e) => e.currentTarget === e.target && setDrop(null)}
              onDrop={dropHere}
            >
              {sp.bookmarks.length > 0 && (
                <button className="side-label fold" aria-expanded={!folded} onClick={toggleFolded} title={folded ? "Show bookmarks" : "Fold bookmarks away"}>
                  {folded ? <ChevronRight size={11} aria-hidden /> : <ChevronDown size={11} aria-hidden />}
                  <span>Bookmarks</span>
                  {folded && <span className="side-count">{sp.bookmarks.length}</span>}
                </button>
              )}
              {shownBookmarks.map((b) => {
                const i = sp.bookmarks.indexOf(b);
                const tab = bookmarkTabs.get(b.id);
                return (
                  <BookmarkRow
                    key={b.id}
                    bookmark={b}
                    spaceId={sp.id}
                    tab={tab}
                    index={i}
                    on={!!tab && sp.activeTab === tab.id}
                    dropBefore={bmDrop === i}
                    dropAfter={bmDrop === i + 1 && i === sp.bookmarks.length - 1}
                    h={h.current}
                  />
                );
              })}
            </div>

            {/* The hairline, then Copper's rows under it: New tab (the ⌘T field) and New canvas. */}
            <div className="below-line">
              <QuietRow icon={Plus} label="New tab" keys={shortcut("mod+t")} onClick={() => actions.palette("open")} />
              <QuietRow icon={PenTool} label="New canvas" onClick={() => actions.newEasel()} />
            </div>

            <div
              className="today"
              role="group"
              aria-label="Open tabs"
              onDragOver={(e) => {
                if (e.dataTransfer.types.includes(DRAG)) {
                  e.preventDefault();
                  if (tabDrop !== today.length) setDrop({ list: "tabs", index: today.length });
                }
              }}
              onDrop={dropHere}
            >
              {today.length > 0 && (
                <div className="side-label today-label">
                  <span>Open tabs</span>
                  <span className="side-count">{today.length}</span>
                  <button className="side-label-action" onClick={closeAll} title="Close every open tab here (pinned pages stay)">
                    Close all
                  </button>
                </div>
              )}
              {today.map((tab, i) => (
                <TabRow
                  key={tab.id}
                  tab={tab}
                  index={i}
                  depth={trailDepth(session, sp, tab)}
                  on={sp.activeTab === tab.id}
                  split={!!sp.split && (sp.split.left === tab.id || sp.split.right === tab.id)}
                  from={tab.parent ? session.tabsById[tab.parent] ?? null : null}
                  space={sp.name}
                  dropBefore={tabDrop === i}
                  dropAfter={tabDrop === today.length && i === today.length - 1}
                  h={h.current}
                />
              ))}
            </div>
          </div>
        </div>
        {below > 0 && (
          <button
            className="more-cue"
            onClick={() => scroller.current?.scrollBy?.({ top: scroller.current.clientHeight * 0.8, behavior: motionOK() ? "smooth" : "auto" })}
            aria-label={`${below} more ${below === 1 ? "tab" : "tabs"} below`}
          >
            {below} more <ArrowDown size={11} aria-hidden />
          </button>
        )}
      </div>

      {!isWebDeploy && <UpdatePillSlot color={sp.color} />}

      <div className="side-foot">
        {/* Spaces: one row of chips, the one you're in named. Spaces come from the catalog (new ones
            arrive with releases), so there is no New space. */}
        <section
          className="spaces-manager"
          role="tablist"
          aria-label="Spaces"
          aria-orientation="horizontal"
          onKeyDown={chipKeys}
          style={{ ["--sm-grain" as string]: SM_GRAIN, ["--sm-grain-dark" as string]: SM_GRAIN_DARK, ["--sm-grain-gal" as string]: SM_GRAIN_GAL }}
        >
          {session.spaces.map((s, i) => (
            <SpaceChip key={s.id} space={s} index={i} on={s.id === sp.id} actions={actions} onSpaceMenu={onSpaceMenu} onSpacesMenu={onSpacesMenu} />
          ))}
        </section>
        {/* Only when the data isn't live: "Offline · updated 3 min ago" (click tries again). */}
        <ConnectionPill />
        {/* At the very bottom: who is signed in (with the sync dot), and Settings on the far right. */}
        <AccountRow onSettings={() => actions.settings()} />
      </div>
      {!drawer && <ResizeEdge />}
    </nav>
  );
}
