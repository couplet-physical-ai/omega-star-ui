import { memo, type MouseEvent } from "react";
import { ChevronDown, Plus, Search, X } from "lucide-react";
import type { Session, Space, Tab } from "../omega";
import { prefetchPage } from "../pages/registry";
import { Icon } from "./Icon";
import { iconForTab } from "./pageMeta";
import { activeSpace, isMac, modKey, orderedTabs } from "./session";
import type { Actions } from "./actions";
import { WindowControls, hasOwnWindowControls } from "./WindowControls";
import { AccountPill } from "./AccountPill";
import { UpdateToolbarPill } from "./updates/UpdatePill";
import { isWebDeploy } from "../omega/platform";

const RowTab = memo(function RowTab({
  tab, on, pinned, actions, onContextMenu,
}: { tab: Tab; on: boolean; pinned: boolean; actions: Actions; onContextMenu(tab: Tab, e: MouseEvent): void }) {
  return (
    <div
      role="button"
      tabIndex={-1}
      title={tab.title}
      aria-current={on ? "page" : undefined}
      className={`tab${pinned ? " pinned-tab" : ""}${on ? " on" : ""}`}
      onPointerEnter={() => prefetchPage(tab.page.kind)}
      onClick={() => actions.call("tab_select", { id: tab.id })}
      onAuxClick={(e) => e.button === 1 && actions.call("tab_close", { id: tab.id })}
      onContextMenu={(e) => onContextMenu(tab, e)}
    >
      <Icon name={iconForTab(tab)} size={15} className="ti" />
      <span className="tt">{tab.title}</span>
      <button
        className="tx"
        tabIndex={-1}
        aria-label={`Close ${tab.title}`}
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
}: {
  session: Session;
  actions: Actions;
  onContextMenu(tab: Tab, e: MouseEvent): void;
  onSpaceMenu(space: Space, e: MouseEvent): void;
}) {
  const sp = activeSpace(session);
  const pinned = new Set(sp.pinned);
  const own = hasOwnWindowControls();
  return (
    <div className={`topbar${isMac ? " mac" : ""}${own ? " own-controls" : ""}`} data-tauri-drag-region="deep">
      <button className="space-pill" title={`Switch space (${modKey}K)`} onClick={() => actions.palette("switch")} onContextMenu={(e) => onSpaceMenu(sp, e)}>
        <Icon name={sp.icon} size={14} />
        <span>{sp.name}</span>
        <ChevronDown size={13} className="caret" />
      </button>
      <div className="row-tabs">
        {orderedTabs(session, sp).map((tab) => (
          <RowTab key={tab.id} tab={tab} on={sp.activeTab === tab.id} pinned={pinned.has(tab.id)} actions={actions} onContextMenu={onContextMenu} />
        ))}
        <button className="btn ghost icon new-tab" title={`New tab (${modKey}T)`} aria-label="New tab" onClick={() => actions.palette("open")}>
          <Plus />
        </button>
      </div>
      {!isWebDeploy && <UpdateToolbarPill color={sp.color} />}
      <button className="btn ghost icon" title={`Jump to a tab (${modKey}K)`} aria-label="Search" onClick={() => actions.palette("switch")}>
        <Search />
      </button>
      <AccountPill />
      {own && <WindowControls />}
    </div>
  );
}
