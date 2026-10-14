import type { MouseEvent } from "react";
import { Plus, Search, X } from "lucide-react";
import type { Session, Space, Tab } from "../omega";
import { Icon } from "./Icon";
import { iconForTab } from "./pageMeta";
import { activeSpace, isMac, orderedTabs } from "./session";
import type { Actions } from "./actions";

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
  return (
    <div className={`topbar ${isMac ? "mac" : ""}`} data-tauri-drag-region>
      <button className="space-pill" onClick={() => actions.palette("switch")} onContextMenu={(e) => onSpaceMenu(sp, e)}>
        <Icon name={sp.icon} size={14} />
        {sp.name}
      </button>
      <div className="row-tabs" data-tauri-drag-region>
        {orderedTabs(session, sp).map((tab) => (
          <div
            key={tab.id}
            role="button"
            tabIndex={-1}
            title={tab.title}
            className={`tab ${pinned.has(tab.id) ? "pinned-tab" : ""} ${sp.activeTab === tab.id ? "on" : ""}`}
            onClick={() => actions.call("tab_select", { id: tab.id })}
            onAuxClick={(e) => e.button === 1 && actions.call("tab_close", { id: tab.id })}
            onContextMenu={(e) => onContextMenu(tab, e)}
          >
            <Icon name={iconForTab(tab)} size={15} className="ti" />
            <span className="tt">{tab.title}</span>
            <button
              className="tx"
              aria-label={`Close ${tab.title}`}
              onClick={(e) => {
                e.stopPropagation();
                actions.call("tab_close", { id: tab.id });
              }}
            >
              <X size={13} />
            </button>
          </div>
        ))}
        <button className="btn ghost icon" title="New tab" onClick={() => actions.palette("open")}>
          <Plus />
        </button>
      </div>
      <button className="btn ghost icon" title="Search" onClick={() => actions.palette("switch")}>
        <Search />
      </button>
    </div>
  );
}
