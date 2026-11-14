import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ChevronRight } from "lucide-react";
import type { Session, Tab } from "../omega";
import { keys as shortcut } from "../ui/human";
import { COPY_LINK_KEYS } from "./share/keys";
import { Icon } from "./Icon";
import { activeSpace } from "./session";
import type { Actions } from "./actions";
import { copyViewLink } from "./share/copy";
import { linkFor } from "./share/linkFor";

export interface MenuItem {
  label: string;
  icon?: string;
  keys?: string;
  danger?: boolean;
  disabled?: boolean;
  /** A colour dot instead of an icon (a space). */
  dot?: string;
  /** A quiet note on the right. */
  note?: string;
  run?(): void;
  /** A submenu. */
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
    <div ref={root} className="menu-root" data-os-popover="">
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

/**
 * A sidebar row's menu: Copy link (the Omega Star link to that page, in its space); a Recent row
 * (a record you opened) also Close, which takes it off Recent. The key shows on the page in front.
 */
export function rowMenu(session: Session, tab: Tab, actions: Actions, closable: boolean): MenuEntry[] {
  const sp = session.spaces.find((s) => s.pinned.includes(tab.id) || s.tabs.includes(tab.id)) ?? activeSpace(session);
  const copy: MenuItem[] = linkFor({ page: tab.page })
    ? [{ label: "Copy link", icon: "link", keys: sp.activeTab === tab.id ? COPY_LINK_KEYS : undefined, run: () => void copyViewLink({ page: tab.page, space: sp.id }) }]
    : [];
  // Not red: a closed record comes back with ⌘⇧T.
  const close: MenuItem[] = closable ? [{ label: "Close", icon: "x", keys: sp.activeTab === tab.id ? shortcut("mod+w") : undefined, run: () => actions.call("tab_close", { id: tab.id }) }] : [];
  return [...copy, ...close];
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
