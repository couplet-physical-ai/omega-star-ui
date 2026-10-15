// The one field (Ctrl/⌘T, ⌘K): open a page, jump to any tab in any space, switch space, run a command.
import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CornerDownLeft, Search } from "lucide-react";
import { catalog, type Session } from "../omega";
import { prefetchPage } from "../pages/registry";
import { normalizeUrl } from "../pages/embed/embed";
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

/** Which letters of `text` the query matched, by the same rule as score(): the substring if
 *  there is one, else the letters in order. Used to set the matched letters in bold. */
export function matchIndices(query: string, text: string): number[] {
  const q = query.toLowerCase().trim();
  if (!q) return [];
  const t = text.toLowerCase();
  const at = t.indexOf(q);
  if (at >= 0) return Array.from({ length: q.length }, (_, i) => at + i);
  const out: number[] = [];
  let ti = 0;
  for (const ch of q) {
    if (ch === " ") continue;
    const i = t.indexOf(ch, ti);
    if (i < 0) return [];
    out.push(i);
    ti = i + 1;
  }
  return out;
}

function Marked({ text, hits }: { text: string; hits: number[] }) {
  if (!hits.length) return <>{text}</>;
  const set = new Set(hits);
  const parts: ReactNode[] = [];
  let run = "";
  let on = false;
  const flush = (k: number) => {
    if (run) parts.push(on ? <mark key={k}>{run}</mark> : run);
    run = "";
  };
  for (let i = 0; i < text.length; i++) {
    const hit = set.has(i);
    if (hit !== on) {
      flush(i);
      on = hit;
    }
    run += text[i];
  }
  flush(text.length);
  return <>{parts}</>;
}

const Row = memo(function Row({
  c, i, on, query, onHover, onRun,
}: { c: Command; i: number; on: boolean; query: string; onHover(i: number): void; onRun(c: Command): void }) {
  // Highlight against the title only: the hint is context, not what you're matching.
  const hits = useMemo(() => (query.trim() && score(query, c.title) > 0 ? matchIndices(query, c.title) : []), [query, c.title]);
  return (
    <div
      data-i={i}
      id={`pal-${i}`}
      role="option"
      aria-selected={on}
      className={`pal-row${on ? " on" : ""}`}
      onMouseMove={() => onHover(i)}
      onClick={() => onRun(c)}
    >
      <span className="pal-icon">
        <Icon name={c.icon} size={15} />
      </span>
      <span className="pal-title">
        <Marked text={c.title} hits={hits} />
      </span>
      {c.hint && <span className="pal-hint">{c.hint}</span>}
      {c.keys && <kbd>{c.keys}</kbd>}
      <CornerDownLeft size={13} className="pal-enter" aria-hidden />
    </div>
  );
});

const ORDER: Command["group"][] = ["Tabs", "Pages", "Apps", "Spaces", "Commands"];

/** What typed text opens as a web tab: a URL when it looks like one, else a Google search. */
export function webCommands(query: string, openWeb: (url: string) => void): { url: Command | null; search: Command } {
  const q = query.trim();
  const looksLikeUrl = /^[a-z][a-z0-9+.-]*:\/\//i.test(q) || (/^[^\s]+\.[a-z]{2,}(\/|$|:)/i.test(q) && !/\s/.test(q)) || /^(localhost|\d{1,3}(\.\d{1,3}){3})(:\d+)?(\/|$)/i.test(q);
  const url = looksLikeUrl ? normalizeUrl(q) : null;
  return {
    url: url ? { id: "web:url", title: `Open ${url}`, hint: "Web tab", icon: "globe", group: "Pages", run: () => openWeb(url) } : null,
    search: { id: "web:search", title: `Search Google for “${q}”`, hint: "Web tab", icon: "globe", group: "Pages", run: () => openWeb(`https://www.google.com/search?q=${encodeURIComponent(q)}`) },
  };
}

export function Palette({
  mode,
  session,
  commands,
  openWeb,
  onClose,
}: {
  mode: PaletteMode;
  session: Session;
  commands: Command[];
  /** Open a website in a web tab (typed URLs and searches in the "open" mode). */
  openWeb?(url: string): void;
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
    if (query.trim()) {
      const hits = scored.sort((a, b) => b.s - a.s).slice(0, 40).map((x) => x.c);
      if (mode !== "open" || !openWeb) return hits;
      // Copper's field: a URL opens as a web tab; anything else can be searched.
      const web = webCommands(query, openWeb);
      return [...(web.url ? [web.url] : []), ...hits, web.search];
    }
    // Empty field: grouped, in a stable order, with what this mode is for first.
    const first: Command["group"][] = mode === "open" ? ["Pages", "Apps", "Tabs"] : ["Tabs", "Spaces", "Commands"];
    const groups = [...first, ...ORDER.filter((g) => !first.includes(g))];
    return groups.flatMap((g) => scored.filter((x) => x.c.group === g).map((x) => x.c)).slice(0, 60);
  }, [commands, query, mode, openWeb]);

  useEffect(() => setSel(0), [query]);
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-i="${sel}"]`)?.scrollIntoView({ block: "nearest" });
  }, [sel]);

  // The page you're about to open starts loading while you decide.
  useEffect(() => {
    const id = results[sel]?.id;
    if (id?.startsWith("page:")) prefetchPage(id.slice(5));
  }, [results, sel]);

  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const run = useMemo(
    () => (c: Command | undefined) => {
      if (!c) return;
      closeRef.current();
      c.run();
    },
    [],
  );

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
    rows.push(<Row key={c.id} c={c} i={i} on={i === sel} query={query} onHover={setSel} onRun={run} />);
  });

  return (
    <div className="pal-scrim" onMouseDown={onClose}>
      <div className="pal" role="dialog" aria-label={mode === "open" ? "Open a page" : "Jump"} onMouseDown={(e) => e.stopPropagation()}>
        <div className="pal-field">
          <Search size={17} className="pal-glass" aria-hidden />
          <input
            ref={input}
            className="pal-input"
            role="combobox"
            aria-expanded
            aria-controls="pal-list"
            aria-activedescendant={results.length ? `pal-${sel}` : undefined}
            spellCheck={false}
            autoComplete="off"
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
          <span className="pal-mode">{mode === "open" ? `New tab in ${sp.name}` : "Jump"}</span>
        </div>
        <div className="pal-list" id="pal-list" ref={list} role="listbox">
          {rows.length ? rows : <div className="pal-none">Nothing matches “{query}”.</div>}
        </div>
        <div className="pal-foot">
          <span><kbd>↑</kbd><kbd>↓</kbd> move</span>
          <span><kbd>↵</kbd> open</span>
          <span><kbd>esc</kbd> close</span>
          <span className="spacer" />
          <span><kbd>{modKey}K</kbd> tabs & commands</span>
          <span><kbd>{modKey}T</kbd> new tab</span>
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
      // The catalog's short name ("Build"), never the lifecycle number.
      hint: catalog.spaces.find((c) => c.id === s.id)?.short ?? "Space",
      keys: i < 9 ? `Ctrl+Alt+${i + 1}` : undefined,
      icon: s.icon,
      group: "Spaces",
      run: () => c("space_select", { id: s.id }),
    }),
  );
  return out;
}
