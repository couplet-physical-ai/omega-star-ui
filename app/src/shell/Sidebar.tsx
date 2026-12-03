// The column, as in any normal app: who we are, Search, Home, the spaces as an accordion (the
// one you're in is open on its pages, Dashboard first, then Recent: the records you opened
// there), Activity and My Tuesday, and the account. Spaces and pages come from the resolved layout
// (./nav.ts: catalog/spaces.json plus the org's and your overlays; hidden ones are left out except
// while customizing). Under the hood every row is a tab (agents and MCP depend on that); the words
// never say so.
import { lazy, memo, Suspense, useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent, type TouchEvent } from "react";
import { MoreHorizontal, PanelLeft, Search, X } from "lucide-react";
import type { Session, Space, Tab } from "../omega";
import { keys as shortcut } from "../ui/human";
import { TabLabel } from "./TabLabel";
import { tabTip, useTabTitle } from "./tabTitle";
import { rovingKeyDown } from "./rovingTabs";
import { prefetchPage } from "../pages/registry";
import { Icon } from "./Icon";
import { TabGlyph } from "./Favicon";
import { activeSpace, isMac } from "./session";
import type { Actions } from "./actions";
import { useLongPress, type LongPressPoint } from "./phone/longPress";
import { previewSidebarWidth, setAppearance, getAppearance, useAppearance, SIDEBAR_MIN, SIDEBAR_MAX } from "./appearance";
import { WindowControls, hasOwnWindowControls } from "./WindowControls";
import { SWATCH } from "./spaceColors";
import { UpdatePillSlot } from "./updates/UpdatePill";
import { PlatformSidebarSlot } from "../platform/SidebarSlot";
import { useCustomizing } from "../platform/customize";
import { AddPage, NavEdit, SpaceEdit } from "../platform/customize/sidebar";
import { useLayout } from "../platform/layout/hooks";
import { AdminRow, useAdminShown } from "../platform/admin";
import { asset } from "../omega/platform";
import { AccountRow } from "./account/AccountRow";
import { ConnectionPill } from "./account/ConnectionPill";
import { docsShown, globalNav, isSpaceHidden, navTabs, openNav, originKind, recentRecords, spaceNavItems, visibleSpaces, type NavItem } from "./nav";
import { DOCS_ROW, frontTab, isDocsKind, lastDocsKind, openApps, openDocs, rememberDocsView, sidebarMode, type SidebarMode } from "./docsMode";
import "./sidebar.css";

type MenuPoint = Pick<MouseEvent, "clientX" | "clientY" | "preventDefault">;

interface Props {
  session: Session;
  actions: Actions;
  /** A row's context menu: right-click or long-press; Close is added on a Recent row. */
  onRowMenu?(tab: Tab, e: MenuPoint, closable: boolean): void;
  /** Narrow windows: drawn as a drawer over the page. */
  drawer?: boolean;
  onCloseDrawer?(): void;
}

/** Where the column says you are: the nav page lit, the record in front (if one), its space. */
interface Here {
  /** The nav (or global) page kind that is lit: the page in front, or the page a record came from. */
  kind: string | null;
  /** The record in front (a Recent row), if the page in front isn't a nav page. */
  record: string | null;
}

function where(session: Session, sp: Space): Here {
  const tab = sp.activeTab ? session.tabsById[sp.activeTab] : undefined;
  if (!tab) return { kind: null, record: null };
  const nav = navTabs(session, sp);
  if (nav.get(tab.page.kind)?.id === tab.id) return { kind: tab.page.kind, record: null };
  return { kind: originKind(session, sp, tab), record: tab.id };
}

/** One fixed page: Home, a space's Dashboard or Work orders, Activity. Clicking it shows that page (its one tab). */
const NavRow = memo(function NavRow({
  item, on, via, nested, onOpen, onMenu,
}: { item: NavItem; on: boolean; via: boolean; nested?: boolean; onOpen(kind: string): void; onMenu?(kind: string, e: MenuPoint): void }) {
  const longPress = useLongPress((point: LongPressPoint) => onMenu?.(item.kind, { ...point, preventDefault() {} }));
  return (
    <button
      className={`tab nav-row${nested ? " nested" : ""}${on ? " on" : ""}${via ? " via" : ""}`}
      aria-current={on ? "page" : undefined}
      data-nav={item.kind}
      data-hidden={item.hidden || undefined}
      onPointerEnter={() => prefetchPage(item.kind)}
      onClick={() => onOpen(item.kind)}
      onContextMenu={onMenu ? (e) => onMenu(item.kind, e) : undefined}
      {...longPress}
    >
      <Icon name={item.icon} size={15} className="ti" />
      <span className="tt">{item.label}</span>
    </button>
  );
});

/** A record you opened in this space (a lot, a unit, a site…): its name, and × to put it away. */
const RecentRow = memo(function RecentRow({
  tab, on, space, actions, onMenu,
}: { tab: Tab; on: boolean; space: string; actions: Actions; onMenu?(tab: Tab, e: MenuPoint, closable: boolean): void }) {
  const t = useTabTitle(tab);
  const longPress = useLongPress((point: LongPressPoint) => onMenu?.(tab, { ...point, preventDefault() {} }, true));
  return (
    <div className={`recent-row${on ? " on" : ""}`}>
      <button
        className={`tab nested${on ? " on" : ""}`}
        aria-current={on ? "page" : undefined}
        data-tab-id={tab.id}
        title={tabTip(t, { space })}
        onPointerEnter={() => prefetchPage(tab.page.kind)}
        onClick={() => actions.call("tab_select", { id: tab.id })}
        onAuxClick={(e) => e.button === 1 && actions.call("tab_close", { id: tab.id })}
        onContextMenu={(e) => onMenu?.(tab, e, true)}
        {...longPress}
      >
        <TabGlyph tab={tab} />
        <TabLabel t={t} />
      </button>
      <button
        className="row-more"
        aria-label={`More actions for ${t.title}`}
        title={`More actions for ${t.title}`}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onMenu?.(tab, e, true);
        }}
      >
        <MoreHorizontal size={18} aria-hidden />
      </button>
      <button
        className="tx"
        aria-label={`Remove ${t.title} from Recent`}
        title="Remove from Recent"
        tabIndex={-1}
        onClick={() => actions.call("tab_close", { id: tab.id })}
      >
        <X size={13} />
      </button>
    </div>
  );
});

/** A space: its icon in its colour and its name. Clicking it opens its Dashboard. */
const SpaceRow = memo(function SpaceRow({ space, open, hidden, onOpen }: { space: Space; open: boolean; hidden?: boolean; onOpen(id: string): void }) {
  return (
    <button
      className={`space-row${open ? " open" : ""}`}
      aria-expanded={open}
      data-space={space.id}
      data-hidden={hidden || undefined}
      style={{ ["--chip-c" as string]: SWATCH[space.color] }}
      onPointerEnter={() => prefetchPage("space.home")}
      onClick={() => onOpen(space.id)}
    >
      <Icon name={space.icon} size={15} className="ti" />
      <span className="tt">{space.name}</span>
    </button>
  );
});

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

// Docs' column (spaces, starred, recent, the page tree) loads only once someone opens Docs.
const loadDocsSidebar = () => import("../docs/shell/DocsSidebar");
const DocsSidebar = lazy(loadDocsSidebar);
/** About to pick Docs: fetch its column and the view it opens on. */
const warmDocs = () => {
  void loadDocsSidebar().catch(() => {});
  void lastDocsKind().then(prefetchPage, () => {});
};

/**
 * Apps | Docs: which list the column shows. The page in front decides it; picking Docs goes back to the Docs
 * view you left. Customize edits the Apps rows, so it holds the column on Apps meanwhile.
 */
const ModeSwitch = memo(function ModeSwitch({ mode, locked, onPick }: { mode: SidebarMode; locked: boolean; onPick(m: SidebarMode): void }) {
  return (
    <div className="side-mode">
      <div className="h-seg side-mode-seg" role="group" aria-label="Show in the sidebar">
        <button type="button" className="h-seg-btn" aria-pressed={mode === "apps"} onClick={() => onPick("apps")}>
          Apps
        </button>
        <button
          type="button"
          className="h-seg-btn"
          aria-pressed={mode === "docs"}
          disabled={locked}
          title={locked ? "Customize changes the Apps sidebar; finish it to open Docs" : undefined}
          onPointerEnter={warmDocs}
          onFocus={warmDocs}
          onClick={() => onPick("docs")}
        >
          Docs
        </button>
      </div>
    </div>
  );
});

/** A quiet line between the lifecycle spaces (Procurement → Operations) and the rest (R&D, Simulations). */
const dividerBefore = (spaces: Space[], i: number) => i > 0 && !!spaces[i - 1].lifecycle && !spaces[i].lifecycle;

export function Sidebar({ session, actions, onRowMenu, drawer, onCloseDrawer }: Props) {
  useLayout(); // a new layout (an overlay, a refetch) redraws the rows
  const customizing = useCustomizing();
  const sp = activeSpace(session);
  const here = where(session, sp);
  const recent = recentRecords(session, sp);
  const pages = spaceNavItems(sp.id, customizing);
  const globals = globalNav(customizing);
  // Hidden spaces are left out, except the one you're in (until you leave it) and all while customizing.
  const shown = visibleSpaces(session, customizing);
  const spaces = shown.some((s) => s.id === sp.id) ? shown : session.spaces.filter((s) => s.id === sp.id || shown.includes(s));
  const home = globals.find((g) => g.kind === "exodyne.glance");
  // Docs is the switch, not a row; Customize lists it so a person can hide it like any row.
  const foot = globals.filter((g) => g !== home && (g.kind !== DOCS_ROW || customizing));
  const docs = docsShown();
  const mode: SidebarMode = customizing || !docs ? "apps" : sidebarMode(session);
  const front = frontTab(session);
  // Docs remembers the view in front, so the switch (and a restart) brings you back to it.
  useEffect(() => {
    if (front && isDocsKind(front.page.kind)) rememberDocsView(front.page);
  }, [front?.page]); // eslint-disable-line react-hooks/exhaustive-deps

  // Rows read the latest session through this, so their handlers stay stable (rows are memoised).
  const live = useRef({ session, actions, onRowMenu });
  live.current = { session, actions, onRowMenu };
  const h = useRef<{ open(kind: string): void; space(id: string): void; menu(kind: string, e: MenuPoint): void; mode(m: SidebarMode): void } | null>(null);
  h.current ??= {
    mode: (m) => {
      const { session, actions } = live.current;
      if (m === sidebarMode(session)) return;
      void (m === "docs" ? openDocs(session, actions.call) : openApps(session, actions.call, () => openNav(session, actions.call, "space.home")));
    },
    open: (kind) => void openNav(live.current.session, live.current.actions.call, kind),
    space: (id) => void openNav(live.current.session, live.current.actions.call, "space.home", id),
    menu: (kind, e) => {
      const { session, onRowMenu } = live.current;
      const s = activeSpace(session);
      const tab = navTabs(session, s).get(kind);
      if (tab && onRowMenu) onRowMenu(tab, e, false);
    },
  };
  const rows = h.current;

  // The drawer (narrow windows): Escape closes it, and it opens with focus on the page in front.
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!drawer) return;
    (nav.current?.querySelector<HTMLElement>(".tab.on") ?? nav.current?.querySelector<HTMLElement>(".field-button"))?.focus({ preventScroll: true });
    const k = (e: KeyboardEvent) => e.key === "Escape" && onCloseDrawer?.();
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, [drawer]); // eslint-disable-line react-hooks/exhaustive-deps

  // Recent: arrows move, Return shows, Delete removes, Shift+F10 opens the row's menu.
  const recentKeys = (e: ReactKeyboardEvent<HTMLElement>) =>
    rovingKeyDown(e, {
      select: (id) => actions.call("tab_select", { id }),
      close: (id) => actions.call("tab_close", { id }),
      menu: (id, ev) => session.tabsById[id] && onRowMenu?.(session.tabsById[id], ev, true),
    });

  // The drawer stays up while you drill down: a row with children (a space, a Docs page with sub-pages) opens
  // its children in place; a leaf (a page, a record, a Docs view) takes you there and closes the drawer.
  // The scrim, the close button, Escape and a swipe close it too. Row buttons (…, ×, ›) never close it.
  const onDrawerClick = (e: MouseEvent<HTMLElement>) => {
    if (!drawer) return;
    const t = e.target as Element;
    if (!nav.current?.contains(t)) return; // a menu or dialog portalled out of the drawer
    if (t.closest(".row-more, .tx, .pt-chev, .pt-add, .pt-new, .docs-sec-add, .docs-sec-toggle, input, textarea, [contenteditable]")) return;
    const row = t.closest(".tab, .pt-row, .space-row");
    if (!row || row.hasAttribute("aria-expanded")) return;
    onCloseDrawer?.();
  };

  // A swipe toward the edge (left, mostly sideways) closes the drawer.
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const onTouchStart = (e: TouchEvent<HTMLElement>) => {
    const p = e.touches[0];
    swipe.current = e.touches.length === 1 && p ? { x: p.clientX, y: p.clientY } : null;
  };
  const onTouchEnd = (e: TouchEvent<HTMLElement>) => {
    const s0 = swipe.current;
    const p = e.changedTouches[0];
    swipe.current = null;
    if (!s0 || !p) return;
    const dx = p.clientX - s0.x;
    const dy = p.clientY - s0.y;
    if (dx < -60 && Math.abs(dx) > 1.5 * Math.abs(dy)) onCloseDrawer?.();
  };

  const own = hasOwnWindowControls();
  // While Admin is in front, no page row is lit.
  const admin = useAdminShown();
  const lit = (kind: string) => !admin && here.kind === kind;

  return (
    <nav
      ref={nav}
      className={`sidebar${drawer ? " drawer" : ""}`}
      // As a drawer it sits over the page (which is inert meanwhile): a modal dialog to assistive tech.
      role={drawer ? "dialog" : undefined}
      aria-modal={drawer || undefined}
      aria-label="Omega Star"
      style={{ ["--space-c" as string]: SWATCH[sp.color] }}
      onClick={drawer ? onDrawerClick : undefined}
      onTouchStart={drawer ? onTouchStart : undefined}
      onTouchEnd={drawer ? onTouchEnd : undefined}
    >
      <div className={`side-top${isMac && !drawer ? " mac" : ""}${own && !drawer ? " own-controls" : ""}`} data-tauri-drag-region="deep">
        <span className="side-id" data-tauri-drag-region="deep">
          <img className="side-id-mark" src={asset("/brand/logo-mark-small.svg")} alt="" width={18} height={17} draggable={false} />
          <span className="side-id-name">Omega Star</span>
        </span>
        <span className="spacer" />
        {drawer ? (
          <button className="side-icon-btn" title="Close the menu (Esc)" aria-label="Close the menu" onClick={() => onCloseDrawer?.()}>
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

      {docs && <ModeSwitch mode={mode} locked={customizing} onPick={rows.mode} />}

      <button className="field-button" onClick={() => actions.palette("switch")} title={`Search pages and records (${shortcut("mod+k")})`}>
        <Search size={14} aria-hidden />
        <span>Search</span>
        <kbd>{shortcut("mod+k")}</kbd>
      </button>

      {mode === "docs" ? (
        <Suspense fallback={<div className="side-scroll" aria-busy="true" />}>
          <DocsSidebar session={session} actions={actions} />
        </Suspense>
      ) : (
        <div className="side-scroll">
          {home && (
            <div className="side-group">
              <NavEdit parent="global" page={home.kind} pinned>
                <NavRow item={home} on={lit(home.kind) && !here.record} via={lit(home.kind) && !!here.record} onOpen={rows.open} onMenu={rows.menu} />
              </NavEdit>
            </div>
          )}
          <div className="side-spaces" role="list" aria-label="Spaces">
            {spaces.map((s, i) => {
              const open = s.id === sp.id;
              return (
                <div key={s.id} role="listitem" className={`space${open ? " open" : ""}${dividerBefore(spaces, i) ? " after-divider" : ""}`}>
                  <SpaceEdit id={s.id}>
                    <SpaceRow space={s} open={open} hidden={isSpaceHidden(s.id)} onOpen={rows.space} />
                  </SpaceEdit>
                  {open && (
                    <div className="space-pages" role="group" aria-label={`${s.name} pages`}>
                      {pages.map((p) => (
                        <NavEdit key={p.kind} parent={`space:${s.id}`} page={p.kind}>
                          <NavRow item={p} nested on={lit(p.kind) && !here.record} via={lit(p.kind) && !!here.record} onOpen={rows.open} onMenu={rows.menu} />
                        </NavEdit>
                      ))}
                      <AddPage parent={`space:${s.id}`} label={s.name} />
                      {recent.length > 0 && (
                        <div className="recent" role="group" aria-label="Recent" onKeyDown={recentKeys}>
                          <div className="side-label">Recent</div>
                          {recent.map((t) => (
                            <RecentRow key={t.id} tab={t} on={!admin && here.record === t.id} space={s.name} actions={actions} onMenu={onRowMenu} />
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      <UpdatePillSlot color={sp.color} />
      <PlatformSidebarSlot />

      <div className="side-foot">
        {/* Activity, My Tuesday…: Apps' own rows, not shown in Docs mode. */}
        {foot.length > 0 && mode !== "docs" && (
          <div className="side-group foot-pages">
            {foot.map((g) => (
              <NavEdit key={g.kind} parent="global" page={g.kind}>
                <NavRow item={g} on={lit(g.kind) && !here.record} via={lit(g.kind) && !!here.record} onOpen={rows.open} onMenu={rows.menu} />
              </NavEdit>
            ))}
            <AddPage parent="global" label="every space" />
          </div>
        )}
        {/* Only when the data isn't live: "Offline · updated 3 min ago" (click tries again). */}
        <ConnectionPill />
        <AdminRow />
        {/* At the very bottom: who is signed in (with the sync dot), and Settings on the far right. */}
        <AccountRow onSettings={() => actions.settings()} />
      </div>
      {!drawer && <ResizeEdge />}
    </nav>
  );
}
