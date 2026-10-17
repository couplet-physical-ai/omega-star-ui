import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ChevronRight } from "lucide-react";
import type { Bookmark, Session, Space, SpaceColor, Tab } from "../omega";
import { keys as shortcut } from "../ui/human";
import { COPY_LINK_KEYS } from "./share/keys";
import { Icon, SPACE_ICONS, iconLabel } from "./Icon";
import { activeSpace, orderedTabs } from "./session";
import { SWATCH } from "./spaceColors";
import type { Actions } from "./actions";
import { copyViewLink } from "./share/copy";
import { linkFor } from "./share/linkFor";
import { tabTitleFor } from "./tabTitle";

export interface MenuItem {
  label: string;
  icon?: string;
  keys?: string;
  danger?: boolean;
  disabled?: boolean;
  /** A colour dot instead of an icon (a space). */
  dot?: string;
  /** A quiet note on the right (a space's tab count). */
  note?: string;
  run?(): void;
  /** A submenu (Move to ▸). */
  items?: MenuEntry[];
}
export type MenuEntry = MenuItem | "sep" | { label: string; header: true };

const isItem = (e: MenuEntry): e is MenuItem => e !== "sep" && !("header" in e);

/**
 * A context menu, drawn in a portal on <body> so it never inherits the ink of the place it opened
 * from (the dark sidebar made the update pill's menu white on white). Keyboard: focus starts on the
 * first item; ↑ ↓ Home End and a letter move; → or Return opens a submenu, ← closes it; Escape
 * closes and gives focus back to whatever had it.
 */
export function Menu({ x, y, items, onClose, label }: { x: number; y: number; items: MenuEntry[]; onClose(): void; label?: string }) {
  const root = useRef<HTMLDivElement>(null);
  const opener = useRef<Element | null>(typeof document !== "undefined" ? document.activeElement : null);
  useEffect(() => {
    const close = (e: Event) => {
      if (e.type === "mousedown" && root.current?.contains(e.target as Node)) return;
      if (e instanceof KeyboardEvent && e.key !== "Escape") return;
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
  // Focus goes back where it was (the tab row, the pill) unless the click moved it elsewhere.
  useEffect(() => {
    const back = opener.current;
    return () => {
      const a = document.activeElement;
      if (back instanceof HTMLElement && back.isConnected && (!a || a === document.body || root.current?.contains(a))) back.focus({ preventScroll: true });
    };
  }, []);
  const body = (
    <div ref={root} className="menu-root">
      <MenuList x={x} y={y} items={items} onClose={onClose} label={label} />
    </div>
  );
  return typeof document === "undefined" ? body : createPortal(body, document.body);
}

function MenuList({
  x, y, altX, items, onClose, onBack, label, autoFocus = true,
}: { x: number; y: number; altX?: number; items: MenuEntry[]; onClose(): void; onBack?(): void; label?: string; autoFocus?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });
  const [sub, setSub] = useState<{ index: number; x: number; y: number; left: number; focus: boolean } | null>(null);
  useLayoutEffect(() => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    // A submenu that would run off the right edge opens to the left of its parent instead.
    const nx = altX !== undefined && x + r.width > innerWidth - 8 ? altX - r.width - 2 : Math.min(x, innerWidth - r.width - 8);
    setPos({ x: Math.max(8, nx), y: Math.max(8, Math.min(y, innerHeight - r.height - 8)) });
    if (autoFocus) first()?.focus({ preventScroll: true });
  }, [x, y, autoFocus]); // eslint-disable-line react-hooks/exhaustive-deps
  const buttons = () => [...(ref.current?.querySelectorAll<HTMLButtonElement>(":scope > .menu-item:not(:disabled)") ?? [])];
  const first = () => buttons()[0];
  const openSub = (index: number, el: HTMLElement, focus: boolean) => {
    const r = el.getBoundingClientRect();
    setSub({ index, x: r.right + 2, y: r.top - 5, left: r.left, focus });
  };
  const onKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.target instanceof Node && !ref.current?.contains(e.target)) return;
    const list = buttons();
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    const go = (n: number) => list[(n + list.length) % list.length]?.focus();
    const k = e.key;
    if (k === "ArrowDown") go(i + 1);
    else if (k === "ArrowUp") go(i < 0 ? list.length - 1 : i - 1);
    else if (k === "Home") go(0);
    else if (k === "End") go(list.length - 1);
    else if (k === "ArrowRight" || ((k === "Enter" || k === " ") && list[i]?.dataset.sub)) {
      const el = list[i];
      if (!el?.dataset.sub) return;
      openSub(Number(el.dataset.index), el, true);
    } else if (k === "ArrowLeft" && onBack) onBack();
    else if (k === "Tab") onClose();
    else if (k.length === 1 && /\S/.test(k) && !e.metaKey && !e.ctrlKey) {
      const from = i + 1;
      const hit = [...list.slice(from), ...list.slice(0, from)].find((b) => (b.textContent ?? "").trim().toLowerCase().startsWith(k.toLowerCase()));
      hit?.focus();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const subItem = sub ? items[sub.index] : null;
  return (
    <>
      <div className={`menu${onBack ? " sub" : ""}`} ref={ref} style={{ left: pos.x, top: pos.y }} role="menu" aria-label={label} onKeyDown={onKey}>
        {items.map((it, i) =>
          it === "sep" ? (
            <div key={i} className="menu-sep" role="separator" />
          ) : "header" in it ? (
            <div key={i} className="menu-label" role="presentation">{it.label}</div>
          ) : (
            <button
              key={i}
              type="button"
              role="menuitem"
              tabIndex={-1}
              disabled={it.disabled}
              data-index={i}
              data-sub={it.items ? "1" : undefined}
              aria-haspopup={it.items ? "menu" : undefined}
              aria-expanded={it.items ? sub?.index === i : undefined}
              className={`menu-item${it.danger ? " danger" : ""}${sub?.index === i ? " open" : ""}`}
              onMouseEnter={(e) => {
                if (it.items) openSub(i, e.currentTarget, false);
                else if (sub) setSub(null);
                e.currentTarget.focus({ preventScroll: true });
              }}
              onClick={(e) => {
                if (it.items) return openSub(i, e.currentTarget, true);
                onClose();
                it.run?.();
              }}
            >
              {it.dot ? <span className="menu-dot" style={{ background: it.dot }} aria-hidden /> : it.icon ? <Icon name={it.icon} size={14} /> : <span className="menu-noicon" aria-hidden />}
              <span className="menu-text">{it.label}</span>
              {it.note && <span className="menu-note">{it.note}</span>}
              {it.keys && <span className="k">{it.keys}</span>}
              {it.items && <ChevronRight size={13} className="menu-caret" aria-hidden />}
            </button>
          ),
        )}
      </div>
      {sub && subItem && isItem(subItem) && subItem.items && (
        <MenuList
          x={sub.x}
          y={sub.y}
          altX={sub.left}
          items={subItem.items}
          autoFocus={sub.focus}
          label={subItem.label}
          onClose={onClose}
          onBack={() => {
            const at = sub.index;
            setSub(null);
            ref.current?.querySelector<HTMLButtonElement>(`[data-index="${at}"]`)?.focus();
          }}
        />
      )}
    </>
  );
}

/** "⌘W" on macOS, "Ctrl+W" elsewhere (the kit's `keys`, never mixed). */
const K = (combo: string) => shortcut(combo);

export function tabMenu(session: Session, tab: Tab, actions: Actions, rename: (t: Tab) => void): MenuEntry[] {
  const sp = session.spaces.find((s) => s.pinned.includes(tab.id) || s.tabs.includes(tab.id)) ?? activeSpace(session);
  const pinned = sp.pinned.includes(tab.id);
  const others = session.spaces.filter((s) => s.id !== sp.id);
  const active = sp.activeTab && sp.activeTab !== tab.id ? sp.activeTab : null;
  const fromBookmark = tab.bookmark && sp.bookmarks.some((b) => b.id === tab.bookmark) ? tab.bookmark : null;
  const rest = sp.tabs.filter((id) => id !== tab.id);
  const title = tabTitleFor(tab).title;
  return [
    { label: pinned ? "Unpin" : "Pin", icon: pinned ? "pin-off" : "pin", keys: K("mod+d"), run: () => actions.call("tab_pin", { id: tab.id, pinned: !pinned }) },
    ...copyItem(tab.page, sp.id, sp.activeTab === tab.id),
    { label: "Rename…", icon: "pencil", run: () => rename(tab) },
    fromBookmark
      ? { label: "Remove from bookmarks", icon: "bookmark", run: () => actions.call("bookmark_remove", { space: sp.id, id: fromBookmark }) }
      : { label: "Add to bookmarks", icon: "bookmark", run: () => actions.call("bookmark_add", { space: sp.id, page: tab.page, title }) },
    { label: "Duplicate", icon: "copy", run: () => actions.call("tab_open", { page: tab.page, space: sp.id, title: tab.title }) },
    ...(active
      ? [{ label: "Split with the current tab", icon: "columns-2", run: () => actions.call("split_set", { space: sp.id, left: active, right: tab.id }) } as MenuItem]
      : []),
    ...(others.length
      ? [{
          label: "Move to",
          icon: "move-right",
          items: others.map((s): MenuItem => ({
            label: s.name, dot: SWATCH[s.color], run: () => actions.call("tab_move", { id: tab.id, space: s.id, index: s.tabs.length, pinned: false }),
          })),
        } as MenuItem]
      : []),
    "sep",
    // Not red: a closed tab comes back with Reopen closed tab.
    { label: "Close", icon: "x", keys: K("mod+w"), run: () => actions.call("tab_close", { id: tab.id }) },
    ...(rest.length && !pinned
      ? [{ label: "Close other tabs", icon: "x-square", note: `${rest.length}`, run: () => rest.forEach((id) => actions.call("tab_close", { id })) } as MenuItem]
      : []),
  ];
}

/** "Copy link" (a site: "Copy address"): the Omega Star link to that view in its space; the key shows on the focused tab. */
function copyItem(page: Tab["page"], space: string, focused: boolean): MenuItem[] {
  if (!linkFor({ page })) return [];
  const site = page.kind === "web" || page.kind === "app";
  return [{ label: site ? "Copy address" : "Copy link", icon: site ? "globe" : "link", keys: focused ? COPY_LINK_KEYS : undefined, run: () => void copyViewLink({ page, space }) }];
}

/** Spaces come from the catalog (catalog/spaces.json): they can be renamed and recoloured, not made or deleted. */
export function spaceMenu(session: Session, space: Space, actions: Actions, edit: (s: Space) => void): MenuEntry[] {
  const here = activeSpace(session).id === space.id;
  return [
    ...(here ? [] : [{ label: `Switch to ${space.name}`, dot: SWATCH[space.color], run: () => actions.call("space_select", { id: space.id }) } as MenuItem]),
    { label: "Rename or recolour…", icon: "pencil", run: () => edit(space) },
  ];
}

/**
 * Every space, for the top bar's space pill and the active space chip: its colour, name and how many
 * tabs it has open, with its shortcut; then "Rename or recolour this space…".
 */
export function spacesMenu(session: Session, actions: Actions, edit: (s: Space) => void): MenuEntry[] {
  const cur = activeSpace(session);
  return [
    { label: "Spaces", header: true },
    ...session.spaces.map((s, i): MenuItem => {
      const n = orderedTabs(session, s).length;
      return {
        label: s.name, dot: SWATCH[s.color], note: s.id === cur.id ? "Here" : n ? `${n} ${n === 1 ? "tab" : "tabs"}` : undefined,
        keys: i < 9 ? K(`ctrl+alt+${i + 1}`) : undefined, run: () => actions.call("space_select", { id: s.id }),
      };
    }),
    "sep",
    { label: "Rename or recolour this space…", icon: "pencil", run: () => edit(cur) },
  ];
}

/** A bookmark row's menu: open it (its one tab), close that tab, or remove the bookmark. */
export function bookmarkMenu(session: Session, bookmark: Bookmark, space: Space, actions: Actions): MenuEntry[] {
  const tab = [...space.pinned, ...space.tabs].map((id) => session.tabsById[id]).find((t) => t?.bookmark === bookmark.id);
  return [
    { label: tab ? "Show its tab" : "Open", icon: bookmark.icon ?? "bookmark", run: () => actions.call("bookmark_open", { id: bookmark.id, space: space.id }) },
    ...(tab ? [{ label: "Close its tab", icon: "x", run: () => actions.call("tab_close", { id: tab.id }) } as MenuItem] : []),
    ...copyItem(bookmark.page, space.id, false),
    "sep",
    { label: "Remove from bookmarks", icon: "bookmark-minus", danger: true, run: () => actions.call("bookmark_remove", { space: space.id, id: bookmark.id }) },
  ];
}

const COLORS: SpaceColor[] = ["orange", "amber", "green", "blue", "purple", "pink", "slate", "red"];
const COLOR_WORDS: Record<SpaceColor, string> = { orange: "Orange", amber: "Amber", green: "Green", blue: "Blue", purple: "Purple", pink: "Pink", slate: "Slate", red: "Red" };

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
  const head = useId();
  return (
    <Scrim onClose={onCancel}>
      <form
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={head}
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) onDone({ name: name.trim(), icon, color });
        }}
      >
        <h2 id={head}>{space ? `Rename or recolour ${space.name}` : "New space"}</h2>
        <p className="muted">A space is one part of the lifecycle, with its own tabs.</p>
        <div className="row">
          <label htmlFor="sp-name">Name</label>
          <input id="sp-name" className="field" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Quality" />
        </div>
        <div className="row">
          <label>Colour</label>
          <div className="swatches">
            {COLORS.map((c) => (
              <button
                type="button"
                key={c}
                title={COLOR_WORDS[c]}
                aria-label={COLOR_WORDS[c]}
                aria-pressed={c === color}
                className={`swatch ${c === color ? "on" : ""}`}
                style={{ background: SWATCH[c] }}
                onClick={() => setColor(c)}
              />
            ))}
          </div>
        </div>
        <div className="row">
          <label>Icon</label>
          <div className="icons-pick">
            {SPACE_ICONS.map((n) => (
              <button type="button" key={n} className={`btn icon ${n === icon ? "on" : ""}`} onClick={() => setIcon(n)} title={iconLabel(n)} aria-label={iconLabel(n)} aria-pressed={n === icon}>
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
  // Start from the words the tab shows, not a code it may still carry.
  const [title, setTitle] = useState(() => tabTitleFor(tab).title);
  const head = useId();
  return (
    <Scrim onClose={onCancel}>
      <form className="dialog" role="dialog" aria-modal="true" aria-labelledby={head} onSubmit={(e) => (e.preventDefault(), title.trim() && onDone(title.trim()))}>
        <h2 id={head}>Rename tab</h2>
        <div className="row">
          <input className="field" aria-label="Tab name" autoFocus value={title} onChange={(e) => setTitle(e.target.value)} onFocus={(e) => e.target.select()} />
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
