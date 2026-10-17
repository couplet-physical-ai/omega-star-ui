import { memo, useEffect, useRef, type MouseEvent } from "react";
import { ChevronDown, Plus, Search, X } from "lucide-react";
import type { Session, Space, Tab } from "../omega";
import { prefetchPage } from "../pages/registry";
import { Icon } from "./Icon";
import { TabGlyph } from "./Favicon";
import { activeSpace, isMac, orderedTabs } from "./session";
import { keys as shortcut } from "../ui/human";
import { TabLabel } from "./TabLabel";
import { tabTip, useTabTitle } from "./tabTitle";
import { spaceName } from "./spaceName";
import { rovingKeyDown } from "./rovingTabs";
import type { Actions } from "./actions";
import { WindowControls, hasOwnWindowControls } from "./WindowControls";
import { AccountPill } from "./AccountPill";
import { UpdateToolbarPill } from "./updates/UpdatePill";
import { isWebDeploy } from "../omega/platform";

const RowTab = memo(function RowTab({
  tab, on, pinned, space, actions, onContextMenu,
}: { tab: Tab; on: boolean; pinned: boolean; space: string; actions: Actions; onContextMenu(tab: Tab, e: MouseEvent): void }) {
  const t = useTabTitle(tab);
  return (
    <div
      role="button"
      tabIndex={on ? 0 : -1}
      data-tab-id={tab.id}
      title={tabTip(t, { space })}
      aria-label={pinned ? `${t.title} (pinned)` : t.title}
      aria-current={on ? "page" : undefined}
      className={`tab${pinned ? " pinned-tab" : ""}${on ? " on" : ""}`}
      onPointerEnter={() => prefetchPage(tab.page.kind)}
      onClick={() => actions.call("tab_select", { id: tab.id })}
      onAuxClick={(e) => e.button === 1 && actions.call("tab_close", { id: tab.id })}
      onContextMenu={(e) => onContextMenu(tab, e)}
    >
      <TabGlyph tab={tab} />
      <TabLabel t={t} compact />
      <button
        className="tx"
        tabIndex={-1}
        aria-label={`Close ${t.title}`}
        title={`Close (${shortcut("mod+w")})`}
        onClick={(e) => {
          e.stopPropagation();
          actions.call("tab_close", { id: tab.id });
        }}
      >
        <X size={13} />
      </button>
    </div>
  );
});

/** The row layout (Ctrl+Shift+S): tabs across the top, the space as a pill on the left. */
export function TopBar({
  session,
  actions,
  onContextMenu,
  onSpaceMenu,
  onSpacesMenu,
}: {
  session: Session;
  actions: Actions;
  onContextMenu(tab: Tab, e: MouseEvent): void;
  onSpaceMenu(space: Space, e: MouseEvent): void;
  onSpacesMenu?(e: { clientX: number; clientY: number }): void;
}) {
  const sp = activeSpace(session);
  const pinned = new Set(sp.pinned);
  const own = hasOwnWindowControls();
  const strip = useRef<HTMLDivElement>(null);
  // The tab in front is always in view (a new tab opens at the end of a long row).
  useEffect(() => {
    strip.current?.querySelector<HTMLElement>(`[data-tab-id="${sp.activeTab}"]`)?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [sp.activeTab]);
  return (
    <div className={`topbar${isMac ? " mac" : ""}${own ? " own-controls" : ""}`} data-tauri-drag-region="deep">
      <button
        className="space-pill"
        aria-haspopup="menu"
        title={`${sp.name}: switch space`}
        onClick={(e) => {
          if (!onSpacesMenu) return actions.palette("switch");
          const r = e.currentTarget.getBoundingClientRect();
          onSpacesMenu({ clientX: r.left, clientY: r.bottom + 4 });
        }}
        onContextMenu={(e) => onSpaceMenu(sp, e)}
      >
        <Icon name={sp.icon} size={14} />
        <span>{spaceName(sp).short}</span>
        <ChevronDown size={13} className="caret" />
      </button>
      <div
        className="row-tabs"
        ref={strip}
        role="group"
        aria-label={`Tabs in ${sp.name}`}
        onKeyDown={(e) =>
          rovingKeyDown(e, {
            select: (id) => actions.call("tab_select", { id }),
            close: (id) => actions.call("tab_close", { id }),
            menu: (id, ev) => session.tabsById[id] && onContextMenu(session.tabsById[id], ev),
          }, "horizontal")
        }
      >
        {orderedTabs(session, sp).map((tab) => (
          <RowTab key={tab.id} tab={tab} on={sp.activeTab === tab.id} pinned={pinned.has(tab.id)} space={sp.name} actions={actions} onContextMenu={onContextMenu} />
        ))}
        <button className="btn ghost icon new-tab" title={`New tab (${shortcut("mod+t")})`} aria-label="New tab" onClick={() => actions.palette("open")}>
          <Plus />
        </button>
      </div>
      {!isWebDeploy && <UpdateToolbarPill color={sp.color} />}
      <button className="btn ghost icon" title={`Jump to… (${shortcut("mod+k")})`} aria-label="Jump to…" onClick={() => actions.palette("switch")}>
        <Search />
      </button>
      <AccountPill />
      {own && <WindowControls />}
    </div>
  );
}
