// The one field (Ctrl/⌘T, ⌘K): open a page, jump to any tab in any space, switch space, run a command.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CornerDownLeft } from "lucide-react";
import { catalog, type Session } from "../omega";
import { Icon } from "./Icon";
import { iconForTab } from "./pageMeta";
import { activeSpace, modKey } from "./session";
import type { Actions, PaletteMode } from "./actions";
import "./palette.css";

export interface Command {
  id: string;
  title: string;
  hint?: string;
  keys?: string;
  icon: string;
  group: "Tabs" | "Pages" | "Apps" | "Spaces" | "Commands";
  run(): void;
}

/** Subsequence match scored by how early and how tightly the letters land. 0 = no match. */
export function score(query: string, text: string): number {
  const q = query.toLowerCase().trim();
  if (!q) return 1;
  const t = text.toLowerCase();
  const at = t.indexOf(q);
  if (at >= 0) return 1000 - at * 2 - (t.length - q.length) * 0.1 + (at === 0 || t[at - 1] === " " ? 50 : 0);
  let ti = 0;
  let gaps = 0;
  let last = -1;
  for (const ch of q) {
    if (ch === " ") continue;
    const i = t.indexOf(ch, ti);
    if (i < 0) return 0;
    if (last >= 0) gaps += i - last - 1;
    last = i;
    ti = i + 1;
  }
  return Math.max(1, 500 - gaps * 8 - (t.length - q.length));
}

const ORDER: Command["group"][] = ["Tabs", "Pages", "Apps", "Spaces", "Commands"];

export function Palette({
  mode,
  session,
  commands,
  onClose,
}: {
  mode: PaletteMode;
  session: Session;
  commands: Command[];
  onClose(): void;
}) {
  const [query, setQuery] = useState("");
  const [sel, setSel] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => input.current?.focus(), []);

  const results = useMemo(() => {
    const groupBoost = (g: Command["group"]) =>
      mode === "open" ? ({ Pages: 30, Apps: 20, Tabs: 10, Spaces: 0, Commands: 0 })[g] : ({ Tabs: 30, Spaces: 20, Commands: 15, Pages: 5, Apps: 0 })[g];
    const scored = commands
      .map((c) => ({ c, s: score(query, `${c.title} ${c.hint ?? ""}`) }))
      .filter((x) => x.s > 0)
      .map((x) => ({ ...x, s: x.s + groupBoost(x.c.group) }));
    if (query.trim()) return scored.sort((a, b) => b.s - a.s).slice(0, 40).map((x) => x.c);
    // Empty field: grouped, in a stable order, with what this mode is for first.
    const first: Command["group"][] = mode === "open" ? ["Pages", "Apps", "Tabs"] : ["Tabs", "Spaces", "Commands"];
    const groups = [...first, ...ORDER.filter((g) => !first.includes(g))];
    return groups.flatMap((g) => scored.filter((x) => x.c.group === g).map((x) => x.c)).slice(0, 60);
  }, [commands, query, mode]);

  useEffect(() => setSel(0), [query]);
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-i="${sel}"]`)?.scrollIntoView({ block: "nearest" });
  }, [sel]);

  const run = (c: Command | undefined) => {
    if (!c) return;
    onClose();
    c.run();
  };

  const sp = activeSpace(session);
  let lastGroup = "";
  const rows: ReactNode[] = [];
  results.forEach((c, i) => {
    if (c.group !== lastGroup && !query.trim()) {
      rows.push(
        <div key={`g-${c.group}`} className="pal-group">
          {c.group === "Pages" ? `Open in ${sp.name}` : c.group}
        </div>,
      );
      lastGroup = c.group;
    }
    rows.push(
      <div
        key={c.id}
        data-i={i}
        role="option"
        aria-selected={i === sel}
        className={`pal-row ${i === sel ? "on" : ""}`}
        onMouseMove={() => setSel(i)}
        onClick={() => run(c)}
      >
        <Icon name={c.icon} size={15} />
        <span className="pal-title">{c.title}</span>
        {c.hint && <span className="pal-hint">{c.hint}</span>}
        {c.keys && <kbd>{c.keys}</kbd>}
        {i === sel && <CornerDownLeft size={13} className="pal-enter" />}
      </div>,
    );
  });

  return (
    <div className="pal-scrim" onMouseDown={onClose}>
      <div className="pal" role="dialog" aria-label="Open" onMouseDown={(e) => e.stopPropagation()}>
        <input
          ref={input}
          className="pal-input"
          placeholder={mode === "open" ? "Open a page, an app, or a tab…" : "Jump to a tab, a space, or a command…"}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") setSel((s) => Math.min(results.length - 1, s + 1));
            else if (e.key === "ArrowUp") setSel((s) => Math.max(0, s - 1));
            else if (e.key === "Enter") run(results[sel]);
            else if (e.key === "Escape") onClose();
            else return;
            e.preventDefault();
          }}
        />
        <div className="pal-list" ref={list} role="listbox">
          {rows.length ? rows : <div className="pal-none">Nothing matches “{query}”.</div>}
        </div>
        <div className="pal-foot">
          <span><kbd>↑</kbd><kbd>↓</kbd> move</span>
          <span><kbd>↵</kbd> open</span>
          <span><kbd>esc</kbd> close</span>
          <span className="spacer" />
          <span>{modKey}K tabs & commands · {modKey}T new tab</span>
        </div>
      </div>
    </div>
  );
}

/** Tabs (every space), pages and apps for the palette. Commands are added by App. */
export function sessionCommands(session: Session, c: Actions["call"]): Command[] {
  const sp = activeSpace(session);
  const out: Command[] = [];
  for (const s of session.spaces)
    for (const id of [...s.pinned, ...s.tabs]) {
      const t = session.tabsById[id];
      if (!t) continue;
      out.push({
        id: `tab:${id}`,
        title: t.title,
        hint: s.id === sp.id ? "Switch to tab" : s.name,
        icon: iconForTab(t),
        group: "Tabs",
        run: () => c("tab_select", { id }),
      });
    }
  for (const p of catalog.pages) {
    if (p.kind === "app") continue;
    out.push({
      id: `page:${p.kind}`,
      title: p.title,
      hint: p.description,
      icon: p.icon,
      group: "Pages",
      run: () => c("tab_open", { page: { kind: p.kind, params: { ...(p.params ?? {}) } }, space: sp.id }),
    });
  }
  for (const a of catalog.apps)
    out.push({
      id: `app:${a.id}`,
      title: a.title,
      hint: a.description,
      icon: a.icon,
      group: "Apps",
      run: () => c("tab_open", { page: { kind: "app", params: { app: a.id, url: a.url } }, space: sp.id }),
    });
  session.spaces.forEach((s, i) =>
    out.push({
      id: `space:${s.id}`,
      title: s.name,
      hint: s.lifecycle ? `Lifecycle ${s.lifecycle}` : "Space",
      keys: i < 9 ? `Ctrl+Alt+${i + 1}` : undefined,
      icon: s.icon,
      group: "Spaces",
      run: () => c("space_select", { id: s.id }),
    }),
  );
  return out;
}
