import { memo, useCallback, useLayoutEffect, useRef, useState, type DragEvent, type MouseEvent, type WheelEvent } from "react";
import { PanelLeft, Search, X } from "lucide-react";
import type { Session, Space, Tab } from "../omega";
import { prefetchPage } from "../pages/registry";
import { Icon } from "./Icon";
import { iconForTab } from "./pageMeta";
import { activeSpace, isMac, modKey, trailDepth } from "./session";
import type { Actions } from "./actions";
import { grainImage, motionOK, previewSidebarWidth, setAppearance, getAppearance } from "./appearance";
import { WindowControls, hasOwnWindowControls } from "./WindowControls";
import { SWATCH } from "./spaceColors";
import { UpdatePillSlot } from "./updates/UpdatePill";
import { isWebDeploy } from "../omega/platform";
import { AccountRow } from "./account/AccountRow";
import { AccountPill } from "./AccountPill";
import "./sidebar.css";

const DRAG = "application/x-omega-tab";
type ListName = "pinned" | "tabs";
type Drop = { list: ListName; index: number } | null;

interface Props {
  session: Session;
  actions: Actions;
  onContextMenu(tab: Tab, e: MouseEvent): void;
  onSpaceMenu(space: Space, e: MouseEvent): void;
}

/** Shared by every row, so rows can be memoised: all stable for the Sidebar's lifetime. */
interface RowHandlers {
  actions: Actions;
  onContextMenu(tab: Tab, e: MouseEvent): void;
  dragStart(id: string, e: DragEvent): void;
  dragOver(list: ListName, index: number, e: DragEvent): void;
}

const dropClass = (before: boolean, after: boolean) => `${before ? " drop-before" : ""}${after ? " drop-after" : ""}`;

/** A pinned page: a full-width row, like a bookmark; no close button (the menu can unpin it). */
const PinRow = memo(function PinRow({
  tab, index, on, split, dropBefore, dropAfter, h,
}: { tab: Tab; index: number; on: boolean; split: boolean; dropBefore: boolean; dropAfter: boolean; h: RowHandlers }) {
  return (
    <button
      className={`tab pin${on ? " on" : ""}${split ? " split" : ""}${dropClass(dropBefore, dropAfter)}`}
      title={tab.title}
      aria-current={on ? "page" : undefined}
      draggable
      onDragStart={(e) => h.dragStart(tab.id, e)}
      onDragOver={(e) => h.dragOver("pinned", index, e)}
      onPointerEnter={() => prefetchPage(tab.page.kind)}
      onClick={() => h.actions.call("tab_select", { id: tab.id })}
      onContextMenu={(e) => h.onContextMenu(tab, e)}
    >
      <Icon name={iconForTab(tab)} size={15} className="ti" />
      <span className="tt">{tab.title}</span>
      {split && <span className="split-mark" aria-label="In split view" />}
    </button>
  );
});

const TabRow = memo(function TabRow({
  tab, index, depth, on, split, dropBefore, dropAfter, h,
}: {
  tab: Tab; index: number; depth: number; on: boolean; split: boolean; dropBefore: boolean; dropAfter: boolean; h: RowHandlers;
}) {
  return (
    <div
      role="button"
      tabIndex={-1}
      aria-current={on ? "page" : undefined}
      className={`tab${on ? " on" : ""}${split ? " split" : ""}${depth ? " child" : ""}${dropClass(dropBefore, dropAfter)}`}
      style={depth ? { paddingLeft: 10 + depth * 14 } : undefined}
      title={tab.title}
      draggable
      onDragStart={(e) => h.dragStart(tab.id, e)}
      onDragOver={(e) => h.dragOver("tabs", index, e)}
      onPointerEnter={() => prefetchPage(tab.page.kind)}
      onClick={() => h.actions.call("tab_select", { id: tab.id })}
      onAuxClick={(e) => e.button === 1 && h.actions.call("tab_close", { id: tab.id })}
      onContextMenu={(e) => h.onContextMenu(tab, e)}
    >
      {depth > 0 && <span className="trail" style={{ left: 10 + (depth - 1) * 14 + 7 }} />}
      <Icon name={iconForTab(tab)} size={15} className="ti" />
      <span className="tt">{tab.title}</span>
      {split && <span className="split-mark" aria-label="In split view" />}
      <button
        className="tx"
        aria-label={`Close ${tab.title}`}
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

/** One space in the Spaces Manager: a row like a tab (icon and name, wrapping); a tab dropped on it moves there. */
const SpaceRow = memo(function SpaceRow({
  space, on, actions, onSpaceMenu,
}: { space: Space; on: boolean; actions: Actions; onSpaceMenu(space: Space, e: MouseEvent): void }) {
  return (
    <button
      role="tab"
      aria-selected={on}
      className={`tab space-row${on ? " on" : ""}`}
      data-color={space.color}
      title={space.name}
      onClick={() => actions.call("space_select", { id: space.id })}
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
      <Icon name={space.icon} size={13} className="ti" />
      <span className="tt">{space.name}</span>
    </button>
  );
});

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
  return (
    <div
      className="side-edge"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize the sidebar"
      title="Drag to resize · double-click to reset"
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

export function Sidebar({ session, actions, onContextMenu, onSpaceMenu }: Props) {
  const sp = activeSpace(session);
  const [drop, setDrop] = useState<Drop>(null);
  const [dragging, setDragging] = useState<string | null>(null);

  const pinned = sp.pinned.map((id) => session.tabsById[id]).filter(Boolean);
  const today = sp.tabs.map((id) => session.tabsById[id]).filter(Boolean);

  // Rows read the latest drop state through this, so their handlers stay stable.
  const dropRef = useRef<Drop>(null);
  dropRef.current = drop;
  const h = useRef<RowHandlers>(null as unknown as RowHandlers);
  h.current ??= {
    actions,
    onContextMenu,
    dragStart(id, e) {
      e.dataTransfer.setData(DRAG, id);
      e.dataTransfer.effectAllowed = "move";
      setDragging(id);
    },
    dragOver(list, index, e) {
      if (!e.dataTransfer.types.includes(DRAG)) return;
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

  const dropHere = (e: DragEvent) => {
    const id = e.dataTransfer.getData(DRAG);
    if (id && drop) {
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


  return (
    <nav
      className={`sidebar${dragging ? " is-dragging" : ""}`}
      aria-label="Tabs"
      onDragEnd={endDrag}
      onWheel={onWheel}
      // A click stops the trackpad's momentum, so the next swipe starts fresh.
      onPointerDown={() => Object.assign(swipe.current, { dx: 0, firedAt: -1, at: -Infinity })}
      style={{ ["--space-c" as string]: SWATCH[sp.color] }}
    >
      <div className={`side-top${isMac ? " mac" : ""}${own ? " own-controls" : ""}`} data-tauri-drag-region="deep">
        <span className="spacer" />
        <button
          className="side-icon-btn"
          title={`Hide the sidebar (${modKey}S)`}
          aria-label="Hide the sidebar"
          onClick={() => actions.call("layout_set", { sidebarHidden: true })}
        >
          <PanelLeft size={15} />
        </button>
        {own && <WindowControls />}
      </div>

      <div key={sp.id} className={`side-body ${slide}`} onAnimationEnd={() => setSlide("")}>
        <button className="field-button" onClick={() => actions.palette("open")}>
          <Search size={14} />
          <span>Search or open a page</span>
          <kbd>{modKey}T</kbd>
        </button>

        {pinned.length > 0 && (
          <div className="pinned" onDragLeave={(e) => e.currentTarget === e.target && setDrop(null)} onDrop={dropHere}>
            {pinned.map((tab, i) => (
              <PinRow
                key={tab.id}
                tab={tab}
                index={i}
                on={sp.activeTab === tab.id}
                split={!!sp.split && (sp.split.left === tab.id || sp.split.right === tab.id)}
                dropBefore={pinDrop === i}
                dropAfter={pinDrop === i + 1 && i === pinned.length - 1}
                h={h.current}
              />
            ))}
          </div>
        )}

        <div
          className="today"
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes(DRAG)) {
              e.preventDefault();
              if (tabDrop !== today.length) setDrop({ list: "tabs", index: today.length });
            }
          }}
          onDrop={dropHere}
        >
          {today.map((tab, i) => (
            <TabRow
              key={tab.id}
              tab={tab}
              index={i}
              depth={trailDepth(session, sp, tab)}
              on={sp.activeTab === tab.id}
              split={!!sp.split && (sp.split.left === tab.id || sp.split.right === tab.id)}
              dropBefore={tabDrop === i}
              dropAfter={tabDrop === today.length && i === today.length - 1}
              h={h.current}
            />
          ))}
        </div>
      </div>

      {!isWebDeploy && <UpdatePillSlot color={sp.color} />}

      <div className="side-foot">
        {/* The Spaces Manager: every space as a row, the active one lit. Spaces come from the catalog
            (new ones arrive with releases), so there is no New space. */}
        <section
          className="spaces-manager"
          role="tablist"
          aria-label="Spaces Manager"
          aria-orientation="vertical"
          style={{ ["--sm-grain" as string]: SM_GRAIN, ["--sm-grain-dark" as string]: SM_GRAIN_DARK, ["--sm-grain-gal" as string]: SM_GRAIN_GAL }}
        >
          {session.spaces.map((s) => (
            <SpaceRow key={s.id} space={s} on={s.id === sp.id} actions={actions} onSpaceMenu={onSpaceMenu} />
          ))}
        </section>
        {/* At the very bottom: who is signed in (Bingo), Omegastar's sync pill, and Settings on the far right. */}
        <AccountRow onSettings={() => actions.settings()} extra={<AccountPill />} />
      </div>
      <ResizeEdge />
    </nav>
  );
}
