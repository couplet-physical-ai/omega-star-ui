import { useState, type DragEvent, type MouseEvent } from "react";
import { Plus, Search, Settings, X } from "lucide-react";
import type { Session, Space, Tab } from "../omega";
import { Icon } from "./Icon";
import { iconForTab } from "./pageMeta";
import { activeSpace, isMac, modKey, trailDepth } from "./session";
import type { Actions } from "./actions";
import "./sidebar.css";

const DRAG = "application/x-omega-tab";

interface Props {
  session: Session;
  actions: Actions;
  onContextMenu(tab: Tab, e: MouseEvent): void;
  onSpaceMenu(space: Space, e: MouseEvent): void;
}

export function Sidebar({ session, actions, onContextMenu, onSpaceMenu }: Props) {
  const sp = activeSpace(session);
  const [drop, setDrop] = useState<{ list: "pinned" | "tabs"; index: number } | null>(null);

  const pinned = sp.pinned.map((id) => session.tabsById[id]).filter(Boolean);
  const today = sp.tabs.map((id) => session.tabsById[id]).filter(Boolean);

  const onDragStart = (tab: Tab) => (e: DragEvent) => {
    e.dataTransfer.setData(DRAG, tab.id);
    e.dataTransfer.effectAllowed = "move";
  };
  const over = (list: "pinned" | "tabs", index: number) => (e: DragEvent) => {
    if (!e.dataTransfer.types.includes(DRAG)) return;
    e.preventDefault();
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const after = list === "pinned" ? e.clientX > r.left + r.width / 2 : e.clientY > r.top + r.height / 2;
    setDrop({ list, index: index + (after ? 1 : 0) });
  };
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
  };

  return (
    <nav className="sidebar" aria-label="Tabs" onDragEnd={() => setDrop(null)}>
      <div className={`side-top ${isMac ? "mac" : ""}`} data-tauri-drag-region>
        <div className="space-title" data-tauri-drag-region onContextMenu={(e) => onSpaceMenu(sp, e)}>
          {sp.lifecycle && <span className="lifecycle">{sp.lifecycle}</span>}
          <span className="name" data-tauri-drag-region>{sp.name}</span>
        </div>
      </div>

      <button className="field-button" onClick={() => actions.palette("open")}>
        <Search size={14} />
        <span>Search or open a page</span>
        <kbd>{modKey}T</kbd>
      </button>

      {pinned.length > 0 && (
        <div className="pinned" onDragLeave={() => setDrop(null)} onDrop={dropHere}>
          {pinned.map((tab, i) => (
            <button
              key={tab.id}
              className={`pin ${sp.activeTab === tab.id ? "on" : ""} ${drop?.list === "pinned" && drop.index === i ? "drop-before" : ""} ${drop?.list === "pinned" && drop.index === i + 1 && i === pinned.length - 1 ? "drop-after" : ""}`}
              title={tab.title}
              draggable
              onDragStart={onDragStart(tab)}
              onDragOver={over("pinned", i)}
              onClick={() => actions.call("tab_select", { id: tab.id })}
              onAuxClick={(e) => e.button === 1 && actions.call("tab_close", { id: tab.id })}
              onContextMenu={(e) => onContextMenu(tab, e)}
            >
              <Icon name={iconForTab(tab)} size={17} />
            </button>
          ))}
        </div>
      )}

      <div
        className="today"
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes(DRAG) && e.target === e.currentTarget) {
            e.preventDefault();
            setDrop({ list: "tabs", index: today.length });
          }
        }}
        onDrop={dropHere}
      >
        {today.map((tab, i) => {
          const depth = trailDepth(session, sp, tab);
          return (
            <div
              key={tab.id}
              role="button"
              tabIndex={-1}
              className={`tab ${sp.activeTab === tab.id ? "on" : ""} ${sp.split && (sp.split.left === tab.id || sp.split.right === tab.id) ? "split" : ""} ${drop?.list === "tabs" && drop.index === i ? "drop-before" : ""} ${drop?.list === "tabs" && drop.index === today.length && i === today.length - 1 ? "drop-after" : ""}`}
              style={{ paddingLeft: 10 + depth * 14 }}
              draggable
              onDragStart={onDragStart(tab)}
              onDragOver={over("tabs", i)}
              onClick={() => actions.call("tab_select", { id: tab.id })}
              onAuxClick={(e) => e.button === 1 && actions.call("tab_close", { id: tab.id })}
              onContextMenu={(e) => onContextMenu(tab, e)}
            >
              {depth > 0 && <span className="trail" style={{ left: 10 + (depth - 1) * 14 + 6 }} />}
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
          );
        })}
        <button className="tab new" onClick={() => actions.palette("open")}>
          <Plus size={15} className="ti" />
          <span className="tt">New tab</span>
        </button>
      </div>

      <div className="side-foot">
        <div className="chips" role="tablist" aria-label="Spaces">
          {session.spaces.map((s) => (
            <button
              key={s.id}
              role="tab"
              aria-selected={s.id === sp.id}
              className={`chip ${s.id === sp.id ? "on" : ""}`}
              data-color={s.color}
              title={s.name}
              onClick={() => actions.call("space_select", { id: s.id })}
              onContextMenu={(e) => onSpaceMenu(s, e)}
              onDragOver={(e) => e.dataTransfer.types.includes(DRAG) && e.preventDefault()}
              onDrop={(e) => {
                const id = e.dataTransfer.getData(DRAG);
                if (id) actions.call("tab_move", { id, space: s.id, index: s.tabs.length, pinned: false });
              }}
            >
              <Icon name={s.icon} size={15} />
            </button>
          ))}
          <button className="chip add" title="New space" onClick={() => actions.newSpace()}>
            <Plus size={15} />
          </button>
        </div>
        <button className="chip" title={`Settings (${modKey},)`} onClick={() => actions.settings()}>
          <Settings size={15} />
        </button>
      </div>
    </nav>
  );
}
