import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Bookmark, Session, Space, SpaceColor, Tab } from "../omega";
import { Icon, SPACE_ICONS } from "./Icon";
import { activeSpace, modKey } from "./session";
import type { Actions } from "./actions";

export interface MenuItem {
  label: string;
  icon?: string;
  keys?: string;
  danger?: boolean;
  run(): void;
}
export type MenuEntry = MenuItem | "sep" | { label: string; header: true };

export function Menu({ x, y, items, onClose }: { x: number; y: number; items: MenuEntry[]; onClose(): void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });
  useLayoutEffect(() => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    setPos({ x: Math.min(x, innerWidth - r.width - 8), y: Math.min(y, innerHeight - r.height - 8) });
  }, [x, y]);
  useEffect(() => {
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== "Escape") return;
      if (e.type === "mousedown" && ref.current?.contains(e.target as Node)) return;
      onClose();
    };
    addEventListener("mousedown", close);
    addEventListener("keydown", close);
    addEventListener("blur", close);
    return () => {
      removeEventListener("mousedown", close);
      removeEventListener("keydown", close);
      removeEventListener("blur", close);
    };
  }, [onClose]);
  return (
    <div className="menu" ref={ref} style={{ left: pos.x, top: pos.y }} role="menu">
      {items.map((it, i) =>
        it === "sep" ? (
          <div key={i} className="menu-sep" />
        ) : "header" in it ? (
          <div key={i} className="menu-label">{it.label}</div>
        ) : (
          <button
            key={i}
            role="menuitem"
            className={`menu-item ${it.danger ? "danger" : ""}`}
            onClick={() => {
              onClose();
              it.run();
            }}
          >
            {it.icon && <Icon name={it.icon} size={14} />}
            {it.label}
            {it.keys && <span className="k">{it.keys}</span>}
          </button>
        ),
      )}
    </div>
  );
}

export function tabMenu(session: Session, tab: Tab, actions: Actions, rename: (t: Tab) => void): MenuEntry[] {
  const sp = session.spaces.find((s) => s.pinned.includes(tab.id) || s.tabs.includes(tab.id)) ?? activeSpace(session);
  const pinned = sp.pinned.includes(tab.id);
  const others = session.spaces.filter((s) => s.id !== sp.id);
  const active = sp.activeTab && sp.activeTab !== tab.id ? sp.activeTab : null;
  const fromBookmark = tab.bookmark && sp.bookmarks.some((b) => b.id === tab.bookmark) ? tab.bookmark : null;
  return [
    { label: pinned ? "Unpin" : "Pin", icon: "star", keys: `${modKey}D`, run: () => actions.call("tab_pin", { id: tab.id, pinned: !pinned }) },
    fromBookmark
      ? { label: "Remove from bookmarks", icon: "bookmark", run: () => actions.call("bookmark_remove", { space: sp.id, id: fromBookmark }) }
      : { label: "Add to bookmarks", icon: "bookmark", run: () => actions.call("bookmark_add", { space: sp.id, page: tab.page, title: tab.title }) },
    { label: "Rename…", icon: "pen-tool", run: () => rename(tab) },
    ...(active
      ? [{ label: "Split with the current tab", icon: "layout-dashboard", run: () => actions.call("split_set", { space: sp.id, left: active, right: tab.id }) } as MenuItem]
      : []),
    ...(others.length ? (["sep", { label: "Move to", header: true }] as MenuEntry[]) : []),
    ...others.map(
      (s): MenuItem => ({ label: s.name, icon: s.icon, run: () => actions.call("tab_move", { id: tab.id, space: s.id, index: s.tabs.length, pinned: false }) }),
    ),
    "sep",
    { label: "Close", icon: "circle", keys: `${modKey}W`, danger: true, run: () => actions.call("tab_close", { id: tab.id }) },
  ];
}

/** Spaces come from the catalog (catalog/spaces.json): they can be renamed and recoloured, not made or deleted. */
export function spaceMenu(session: Session, space: Space, actions: Actions, edit: (s: Space) => void): MenuEntry[] {
  void session;
  void actions;
  return [{ label: "Edit space…", icon: "pen-tool", run: () => edit(space) }];
}

/** A bookmark row's menu: open it (its one tab), close that tab, or remove the bookmark. */
export function bookmarkMenu(session: Session, bookmark: Bookmark, space: Space, actions: Actions): MenuEntry[] {
  const tab = [...space.pinned, ...space.tabs].map((id) => session.tabsById[id]).find((t) => t?.bookmark === bookmark.id);
  const url = bookmark.page.params?.url;
  return [
    { label: tab ? "Show its tab" : "Open", icon: bookmark.icon ?? "bookmark", run: () => actions.call("bookmark_open", { id: bookmark.id, space: space.id }) },
    ...(tab ? [{ label: "Close its tab", icon: "circle", run: () => actions.call("tab_close", { id: tab.id }) } as MenuItem] : []),
    ...(url ? [{ label: "Copy address", icon: "globe", run: () => void navigator.clipboard?.writeText(url) } as MenuItem] : []),
    "sep",
    { label: "Remove from bookmarks", icon: "bookmark", danger: true, run: () => actions.call("bookmark_remove", { space: space.id, id: bookmark.id }) },
  ];
}

const COLORS: SpaceColor[] = ["orange", "amber", "green", "blue", "purple", "pink", "slate", "red"];
const SWATCH: Record<SpaceColor, string> = {
  orange: "#ff7212", amber: "#f59e0b", green: "#22a06b", blue: "#3b82f6",
  purple: "#8b5cf6", pink: "#ec4899", slate: "#64748b", red: "#e11d48",
};

/** New space or Edit space: name, icon, colour. */
export function SpaceDialog({
  space,
  onDone,
  onCancel,
}: {
  space: Space | null;
  onDone(v: { name: string; icon: string; color: SpaceColor }): void;
  onCancel(): void;
}) {
  const [name, setName] = useState(space?.name ?? "");
  const [icon, setIcon] = useState(space?.icon ?? "folder");
  const [color, setColor] = useState<SpaceColor>(space?.color ?? "slate");
  return (
    <Scrim onClose={onCancel}>
      <form
        className="dialog"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) onDone({ name: name.trim(), icon, color });
        }}
      >
        <h2>{space ? "Edit space" : "New space"}</h2>
        <p className="muted">A space is one part of the lifecycle, with its own tabs.</p>
        <div className="row">
          <label htmlFor="sp-name">Name</label>
          <input id="sp-name" className="field" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Quality" />
        </div>
        <div className="row">
          <label>Colour</label>
          <div className="swatches">
            {COLORS.map((c) => (
              <button type="button" key={c} title={c} className={`swatch ${c === color ? "on" : ""}`} style={{ background: SWATCH[c] }} onClick={() => setColor(c)} />
            ))}
          </div>
        </div>
        <div className="row">
          <label>Icon</label>
          <div className="icons-pick">
            {SPACE_ICONS.map((n) => (
              <button type="button" key={n} className={`btn icon ${n === icon ? "on" : ""}`} onClick={() => setIcon(n)} title={n}>
                <Icon name={n} size={15} />
              </button>
            ))}
          </div>
        </div>
        <div className="actions">
          <button type="button" className="btn" onClick={onCancel}>Cancel</button>
          <button className="btn primary" disabled={!name.trim()}>{space ? "Save" : "Create space"}</button>
        </div>
      </form>
    </Scrim>
  );
}

export function RenameDialog({ tab, onDone, onCancel }: { tab: Tab; onDone(title: string): void; onCancel(): void }) {
  const [title, setTitle] = useState(tab.title);
  return (
    <Scrim onClose={onCancel}>
      <form className="dialog" onSubmit={(e) => (e.preventDefault(), title.trim() && onDone(title.trim()))}>
        <h2>Rename tab</h2>
        <div className="row">
          <input className="field" autoFocus value={title} onChange={(e) => setTitle(e.target.value)} onFocus={(e) => e.target.select()} />
        </div>
        <div className="actions">
          <button type="button" className="btn" onClick={onCancel}>Cancel</button>
          <button className="btn primary">Rename</button>
        </div>
      </form>
    </Scrim>
  );
}

export function Scrim({ children, onClose }: { children: ReactNode; onClose(): void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="pal-scrim" style={{ paddingTop: "14vh" }} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      {children}
    </div>
  );
}
