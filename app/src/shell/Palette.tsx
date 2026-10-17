// The one field (Ctrl/⌘T, ⌘K): open a page, jump to any tab in any space, switch space, run a
// command — or find an Omegastar record (mirror hits at once, the server's /search and /resolve
// after a pause) and open it as an os.entity tab. Everything reads in words: tabs by what they show,
// pages by their catalog `blurb`, records by name with the code small and last.
import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronDown, CornerDownLeft, Search } from "lucide-react";
import { catalog, omega, type ClosedTab, type Session, type Tab } from "../omega";
import { prefetchPage } from "../pages/registry";
import { normalizeUrl } from "../pages/embed/embed";
import { ENTITIES } from "../pages/entity/kinds";
import { openRecord } from "../pages/entity/open";
import { mirroredTitle } from "../pages/entity/frame/title";
import { useRecordSearch, type RecordHit } from "../pages/entity/search";
import { explainCode, keys as shortcut, kindWord, middle, Status } from "../ui/human";
import { Icon } from "./Icon";
import { SiteIcon, TabGlyph, siteOfTab } from "./Favicon";
import { blurbOf, pageDef } from "./pageMeta";
import { activeSpace, orderedTabs } from "./session";
import { SWATCH } from "./spaceColors";
import { tabTitleFor } from "./tabTitle";
import { distinctUnit, rememberCode } from "./recordCodes";
import type { Actions, PaletteMode } from "./actions";
import "./palette.css";

export interface Command {
  id: string;
  title: string;
  hint?: string;
  keys?: string;
  icon: string;
  /** Drawn instead of `icon` (records use their kind's icon). */
  iconNode?: ReactNode;
  /** A real website's address: the row shows the site's own icon instead of `icon`. */
  site?: string;
  group: "Tabs" | "Pages" | "Apps" | "Spaces" | "Commands" | "Records";
  /** A record's code (or a tab's), drawn small and last; searched too. */
  code?: string;
  /** A record's status, drawn as the kit's status chip. */
  status?: { entity: string; value: string };
  /** The space's colour, as a dot before the hint (another space's tab). */
  dot?: string;
  /** Belongs to the space you're in: its tabs, the pages and apps suggested for it. */
  here?: boolean;
  /** The tab in front. */
  current?: boolean;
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
/** Where `w` is in `t`, at a word start if it is anywhere at one; -1 when it isn't. */
function wordAt(t: string, w: string): number {
  for (let i = t.indexOf(w); i >= 0; i = t.indexOf(w, i + 1)) if (i === 0 || !/[a-z0-9]/.test(t[i - 1])) return i;
  return t.indexOf(w);
}

export function matchIndices(query: string, text: string): number[] {
  const q = query.toLowerCase().trim();
  if (!q) return [];
  const t = text.toLowerCase();
  const at = t.indexOf(q);
  if (at >= 0) return Array.from({ length: q.length }, (_, i) => at + i);
  // Several words, each in the text ("frame kit" in "Frame + brackets kit"): mark the words, not stray letters.
  const words = q.split(/\s+/);
  const spans = words.length > 1 ? words.map((w) => [wordAt(t, w), w.length]) : [];
  if (spans.length && spans.every(([i]) => i >= 0)) return [...new Set(spans.flatMap(([i, n]) => Array.from({ length: n }, (_, k) => i + k)))].sort((x, y) => x - y);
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
      <span className="pal-icon">{c.iconNode ?? (c.site ? <SiteIcon url={c.site} size={15} className="" /> : <Icon name={c.icon} size={15} />)}</span>
      <span className="pal-title">
        <Marked text={c.title} hits={hits} />
      </span>
      {c.status && <Status entity={c.status.entity} value={c.status.value} className="pal-status" />}
      {c.hint ? (
        <span className="pal-hint">
          {c.dot && <span className="pal-dot" style={{ background: c.dot }} aria-hidden />}
          {c.hint}
        </span>
      ) : (
        <span className="pal-hint" />
      )}
      {c.code && (
        <span className="pal-code" title={c.code}>
          {middle(c.code, 22)}
        </span>
      )}
      {c.keys && <kbd>{c.keys}</kbd>}
      <CornerDownLeft size={13} className="pal-enter" aria-hidden />
    </div>
  );
});

/**
 * A record hit as a palette row: what it is, in words ("Frame + brackets kit for P3 #0088"), its status, the
 * code last. Units name their series ("QR bench P3 #0006"); `open` marks one already open in this space.
 */
export function recordCommand(h: RecordHit, session: Session, open = false): Command {
  const def = ENTITIES[h.type];
  const I = def.icon;
  const named = mirroredTitle(h.type, h.id);
  const fromCode = h.code ? explainCode(h.code) : null;
  const unit = h.type === "serial" && h.code ? distinctUnit(h.code) : "";
  const words = named || unit || (fromCode && fromCode.kind !== "uuid" && fromCode.kind !== "hash" ? fromCode.short : "") || (h.title && h.title !== h.code ? h.title : "");
  const title = words || h.code || def.label;
  return {
    id: `rec:${h.type}:${h.id}`,
    title,
    hint: [def.label, h.context ?? "", open ? "open in a tab" : ""].filter(Boolean).join(" · "),
    code: h.code && h.code !== title ? h.code : undefined,
    status: h.status ? { entity: h.type, value: h.status } : undefined,
    icon: "box",
    iconNode: <I size={15} strokeWidth={1.75} aria-hidden />,
    group: "Records",
    run: () => {
      rememberCode(h.type, h.id, h.code);
      void openRecord(session, h.type, h.id, words || h.code);
    },
  };
}

/** Every word of the query in the row's title ("frame kit 88" in "Frame + brackets kit for P3 #0088"). */
const allWordsIn = (query: string, title: string) => {
  const t = title.toLowerCase();
  return query.toLowerCase().split(/\s+/).filter(Boolean).every((w) => t.includes(w));
};

/**
 * Record rows for the field: rows naming every typed word first, and rows that read the same (seven part
 * numbers all called "Frame + brackets") folded into one that opens the record finder on the query.
 */
export function foldRecords(rows: Command[], query: string, openFinder: (kind: string) => void, keepFirst = false): Command[] {
  const lead = keepFirst ? rows.slice(0, 1) : [];
  const ranked = rows.slice(lead.length).map((c, i) => ({ c, i, all: allWordsIn(query, c.title) })).sort((a, b) => Number(b.all) - Number(a.all) || a.i - b.i);
  const typeOf = (c: Command) => c.id.split(":")[1];
  const groups = new Map<string, Command[]>();
  for (const { c } of ranked) {
    const key = `${typeOf(c)}|${c.title}`;
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  const folded = [...groups.values()].map((list) => {
    const c = list[0];
    if (list.length < 2) return c;
    const type = typeOf(c);
    const what = type === "part" ? "part numbers" : (ENTITIES[type as keyof typeof ENTITIES]?.plural ?? "records").toLowerCase();
    return { ...c, id: `rec:${type}:same:${c.title}`, hint: `${list.length} ${what} ›`, code: undefined, status: undefined, run: () => openFinder(type) };
  });
  return [...lead, ...folded];
}

/** What typed text opens as a web tab: a URL when it looks like one, else a Google search. */
export function webCommands(query: string, openWeb: (url: string) => void): { url: Command | null; search: Command } {
  const q = query.trim();
  const looksLikeUrl = /^[a-z][a-z0-9+.-]*:\/\//i.test(q) || (/^[^\s]+\.[a-z]{2,}(\/|$|:)/i.test(q) && !/\s/.test(q)) || /^(localhost|\d{1,3}(\.\d{1,3}){3})(:\d+)?(\/|$)/i.test(q);
  const url = looksLikeUrl ? normalizeUrl(q) : null;
  return {
    url: url ? { id: "web:url", title: `Open ${url}`, hint: "Website", icon: "globe", group: "Pages", run: () => openWeb(url) } : null,
    search: { id: "web:search", title: `Search Google for “${q}”`, hint: "Search the web", icon: "globe", group: "Pages", run: () => openWeb(`https://www.google.com/search?q=${encodeURIComponent(q)}`) },
  };
}

/** The record finder's kind filter for a record type (its `kind` param). */
const FINDER_KIND: Record<string, string> = { serial: "serial", lot: "lot", part: "part", part_revision: "part", location: "location", site: "site", ncr: "ncr" };

/** With records showing, how many other matches stay above them. */
const ABOVE_RECORDS = 6;
/** A substring match (score() ≥ ~700) rather than scattered letters. */
const STRONG = 700;

/** How many recent tabs the empty ⌘T lists. */
const RECENT = 5;

/** Empty field, ⌘T: Recent, then what this space suggests, then (on request) everything else. */
function openSections(commands: Command[], recent: Command[], all: boolean, spaceName: string): { label: string; rows: Command[] }[] {
  const pages = commands.filter((c) => c.group === "Pages" || c.group === "Apps");
  const here = pages.filter((c) => c.here);
  const rest = pages.filter((c) => !c.here);
  return [
    { label: "Recent", rows: recent },
    { label: `In ${spaceName}`, rows: here },
    { label: "Everything else", rows: all ? rest : [] },
  ];
}

/** Empty field, ⌘K: this space's tabs, the spaces, other spaces' tabs, commands. */
function switchSections(commands: Command[]): { label: string; rows: Command[] }[] {
  const tabs = commands.filter((c) => c.group === "Tabs");
  return [
    { label: "In this space", rows: tabs.filter((c) => c.here) },
    { label: "Spaces", rows: commands.filter((c) => c.group === "Spaces") },
    { label: "Other spaces' tabs", rows: tabs.filter((c) => !c.here) },
    { label: "Commands", rows: commands.filter((c) => c.group === "Commands") },
  ];
}

const PLACEHOLDER: Record<PaletteMode, string> = {
  open: "Open a page, a record or a website…",
  switch: "Jump to…",
  split: "Split with which tab?",
};

export function Palette({
  mode,
  session,
  commands,
  openWeb,
  onClose,
  recent = [],
  reopen,
}: {
  mode: PaletteMode;
  session: Session;
  commands: Command[];
  /** Open a website in a web tab (typed URLs and searches in the "open" mode). */
  openWeb?(url: string): void;
  onClose(): void;
  /** Tabs most recently in front, newest first (for ⌘T's Recent). */
  recent?: string[];
  /** Open a closed tab again (⌘T's Recent). */
  reopen?(closed: ClosedTab): void;
}) {
  const [query, setQuery] = useState("");
  const [sel, setSel] = useState(0);
  const [all, setAll] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  // Focus goes back where it was when the field closes (unless the page that opened took it).
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    input.current?.focus();
    return () => {
      setTimeout(() => {
        const now = document.activeElement;
        if (before?.isConnected && (!now || now === document.body)) before.focus({ preventScroll: true });
      }, 0);
    };
  }, []);

  const records = useRecordSearch(mode === "split" ? "" : query, 10);
  const sp = activeSpace(session);
  const typed = !!query.trim();

  const matches = useMemo(() => {
    const groupBoost = (g: Command["group"]) =>
      mode === "open" ? ({ Pages: 30, Apps: 20, Tabs: 10, Spaces: 0, Commands: 0, Records: 0 })[g] : ({ Tabs: 30, Spaces: 20, Commands: 15, Pages: 5, Apps: 0, Records: 0 })[g];
    const scored = commands
      .map((c) => ({ c, s: Math.max(score(query, `${c.title} ${c.hint ?? ""}`), c.code ? score(query, c.code) * 0.9 : 0) }))
      .filter((x) => x.s > 0)
      .map((x) => ({ ...x, s: x.s + groupBoost(x.c.group) + (x.c.here ? 8 : 0) }));
    const best = scored.sort((a, b) => b.s - a.s).slice(0, 40);
    const strong = best.filter((x) => x.s >= STRONG).length;
    return { list: best.map((x) => x.c), strong };
  }, [commands, query, mode]);

  // A record open in this space is listed once: by its tab row when that matched the words typed, else
  // as a record row ("open in a tab") that goes to the tab, so a scanned code always finds it.
  const recordRows = useMemo(() => {
    const tabOf = new Map<string, string>();
    for (const id of [...sp.pinned, ...sp.tabs]) {
      const p = session.tabsById[id]?.page;
      if (p?.kind === "os.entity" && p.params?.type && p.params?.id) tabOf.set(`rec:${p.params.type}:${p.params.id}`, id);
    }
    const shown = new Set(matches.list.map((c) => c.id));
    const rows = records.hits
      .map((h) => recordCommand(h, session, tabOf.has(`rec:${h.type}:${h.id}`)))
      .filter((c) => !shown.has(`tab:${tabOf.get(c.id)}`));
    const h0 = records.hits[0];
    const exact = h0?.source === "exact" && rows[0]?.id === `rec:${h0.type}:${h0.id}`;
    const finder = (type: string) =>
      void omega.call("tab_open", { page: { kind: "os.entity", params: { q: query.trim(), kind: FINDER_KIND[type] ?? "" } }, space: sp.id });
    return { rows: foldRecords(rows, query, finder, exact), exact };
  }, [records.hits, session, sp, matches.list, query]);
  const exactHit = recordRows.exact;

  // ⌘T's Recent: tabs of this space you were just in (not the one in front), then ones you closed here.
  const recentRows = useMemo(() => {
    if (mode !== "open") return [];
    const byId = new Map(commands.filter((c) => c.group === "Tabs").map((c) => [c.id, c]));
    const open = recent
      .filter((id) => id !== sp.activeTab && (sp.tabs.includes(id) || sp.pinned.includes(id)))
      .map((id) => byId.get(`tab:${id}`))
      .filter((c): c is Command => !!c)
      .slice(0, RECENT);
    // Closed here, newest first: once per page, and not a page that's open again already.
    const pageKey = (t: { page: { kind: string; params?: Record<string, string> } }) => `${t.page.kind} ${JSON.stringify(t.page.params ?? {})}`;
    const seen = new Set([...sp.tabs, ...sp.pinned].map((id) => session.tabsById[id]).filter(Boolean).map(pageKey));
    const closed = (reopen ? (session.closed ?? []) : [])
      .filter((c) => c.space === sp.id && !seen.has(pageKey(c.tab)) && (seen.add(pageKey(c.tab)), true))
      .slice(0, RECENT - open.length)
      .map((c, i): Command => {
        const t = tabTitleFor(c.tab);
        return {
          id: `cmd:reopen:${i}:${c.tab.id}`, title: t.title, hint: "Closed · open again", icon: "rotate-ccw",
          iconNode: <TabGlyph tab={c.tab} size={15} className="" />, group: "Tabs",
          run: () => reopen?.(c),
        };
      });
    return [...open, ...closed];
  }, [mode, commands, recent, session.closed, session.tabsById, sp, reopen]);

  // Typing: an exact code (a scan) leads; then the few strong page/tab/command matches, records, the rest;
  // in ⌘T a typed address opens as a site, and the web search is always last. Each row carries its heading.
  const typedRows = useMemo((): { c: Command; section: string }[] => {
    if (!typed) return [];
    const recs = recordRows.rows;
    const exact = exactHit ? 1 : 0;
    // Strong matches go above records, and so does an open tab or page with every typed word in its name.
    const strong = matches.list.filter((c, i) => i < matches.strong || allWordsIn(query, c.title));
    const lead = strong.slice(0, ABOVE_RECORDS);
    const rest = matches.list.filter((c) => !lead.includes(c));
    const tag = (section: string) => (c: Command) => ({ c, section: recs.length ? section : "" });
    const ranked = recs.length
      ? [
          ...recs.slice(0, exact).map(tag("Exact match")),
          ...lead.map(tag("Matches")),
          ...recs.slice(exact).map(tag("Records")),
          ...rest.map(tag(lead.length ? "More matches" : "Matches")),
        ]
      : matches.list.map(tag(""));
    if (mode !== "open" || !openWeb) return ranked;
    const web = webCommands(query, openWeb);
    return [...(web.url ? [tag("Website")(web.url)] : []), ...ranked, tag("Web")(web.search)];
  }, [typed, matches, recordRows, exactHit, mode, openWeb, query]);

  // Empty field: sections for what this mode is for.
  const sections = useMemo(() => {
    if (typed) return [];
    if (mode === "open") return openSections(commands, recentRows, all, sp.name);
    if (mode === "split") return [{ label: `Split with the tab in front`, rows: commands }];
    return switchSections(commands);
  }, [typed, mode, commands, recentRows, all, sp.name]);
  const hiddenCount = mode === "open" && !typed && !all ? commands.filter((c) => (c.group === "Pages" || c.group === "Apps") && !c.here).length : 0;

  const results = useMemo(() => (typed ? typedRows.map((r) => r.c) : sections.flatMap((x) => x.rows)), [typed, typedRows, sections]);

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

  // Typing: headers only once records join the list.
  const rows: ReactNode[] = [];
  let n = 0;
  if (typed) {
    let last = "";
    const nothing = mode === "open" ? typedRows.filter(({ c }) => c.id !== "web:search" && c.id !== "web:url").length === 0 : typedRows.length === 0;
    typedRows.forEach(({ c, section }, i) => {
      if (c.id === "web:search" && nothing)
        rows.push(
          <div key="none" className="pal-none inline" role="status">
            {records.searching ? "Searching records…" : `No pages or records match “${query.trim()}”.`}
          </div>,
        );
      if (section && section !== last) rows.push(<div key={`g-${i}-${section}`} className="pal-group">{section}</div>);
      last = section;
      rows.push(<Row key={c.id} c={c} i={n++} on={n - 1 === sel} query={query} onHover={setSel} onRun={run} />);
    });
    if (records.searching && !nothing && typedRows.length) rows.push(<div key="searching" className="pal-searching" role="status">Searching records…</div>);
  } else {
    for (const sec of sections) {
      if (!sec.rows.length) continue;
      rows.push(<div key={`g-${sec.label}`} className="pal-group">{sec.label}</div>);
      for (const c of sec.rows) {
        rows.push(<Row key={`${sec.label}:${c.id}`} c={c} i={n++} on={n - 1 === sel} query="" onHover={setSel} onRun={run} />);
      }
    }
    if (hiddenCount)
      rows.push(
        <button key="all" type="button" className="pal-more" onClick={() => (setAll(true), input.current?.focus())}>
          <ChevronDown size={14} aria-hidden /> All pages and apps <span className="muted">· {hiddenCount} more</span>
        </button>,
      );
  }

  return (
    <div className="pal-scrim" onMouseDown={onClose}>
      <div className="pal" role="dialog" aria-label={mode === "open" ? "Open a page" : mode === "split" ? "Split view" : "Jump"} onMouseDown={(e) => e.stopPropagation()}>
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
            placeholder={PLACEHOLDER[mode]}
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
          {mode === "open" && <span className="pal-mode">in {sp.name}</span>}
        </div>
        <div className="pal-list" id="pal-list" ref={list} role="listbox">
          {rows.length ? rows : <div className="pal-none">{records.searching ? "Searching records…" : typed ? `Nothing matches “${query.trim()}”.` : "Nothing here yet."}</div>}
        </div>
        <div className="pal-foot">
          <span><kbd>↑</kbd><kbd>↓</kbd> move</span>
          <span><kbd>↵</kbd> open</span>
          <span><kbd>esc</kbd> close</span>
        </div>
      </div>
    </div>
  );
}

/** What a tab shows, in a word or two, for its hint ("Lot", "Website", "Space overview"). */
export function tabKind(t: Pick<Tab, "page" | "title">): string {
  const k = t.page.kind;
  if (k === "os.entity") return t.page.params?.type ? kindWord(t.page.params.type).label : "Record";
  if (k === "web") return "Website";
  if (k === "app") return "App";
  if (k === "space.home") return "Space overview";
  const def = pageDef(k);
  return def && def.title !== t.title ? def.title : "Page";
}

/** Tabs (every space), pages, apps and spaces for the palette. Commands are added by App. */
export function sessionCommands(session: Session, c: Actions["call"]): Command[] {
  const sp = activeSpace(session);
  const out: Command[] = [];
  for (const s of session.spaces)
    for (const id of [...s.pinned, ...s.tabs]) {
      const t = session.tabsById[id];
      if (!t) continue;
      const here = s.id === sp.id;
      // Another space's Overview is that space: its Spaces row stands for it.
      if (!here && t.page.kind === "space.home") continue;
      const tt = tabTitleFor(t);
      const current = here && sp.activeTab === id;
      out.push({
        id: `tab:${id}`,
        title: tt.title,
        hint: current ? "Showing now" : here ? tabKind(t) : `${s.name} · ${tabKind(t)}`,
        dot: here ? undefined : SWATCH[s.color],
        code: tt.code && !tt.code.startsWith("http") ? tt.code : undefined,
        icon: "circle",
        iconNode: <TabGlyph tab={t} size={15} className="" />,
        site: siteOfTab(t),
        group: "Tabs",
        here,
        current,
        run: () => c("tab_select", { id }),
      });
    }
  const suggested = (spaces: string[]) => spaces.includes(sp.id) || spaces.includes("*");
  for (const p of catalog.pages) {
    if (p.kind === "app") continue;
    out.push({
      id: `page:${p.kind}`,
      title: p.title,
      hint: blurbOf(p),
      icon: p.icon,
      group: "Pages",
      here: suggested(p.spaces),
      run: () => c("tab_open", { page: { kind: p.kind, params: { ...(p.params ?? {}) } }, space: sp.id }),
    });
  }
  for (const a of catalog.apps)
    out.push({
      id: `app:${a.id}`,
      title: a.title,
      hint: blurbOf(a),
      icon: a.icon,
      site: a.page ? undefined : a.url,
      group: "Apps",
      here: a.spaces.includes(sp.id),
      run: () => c("tab_open", { page: a.page ? { kind: a.page } : { kind: "app", params: { app: a.id, url: a.url } }, space: sp.id }),
    });
  session.spaces.forEach((s, i) => {
    const n = orderedTabs(session, s).length;
    out.push({
      id: `space:${s.id}`,
      title: s.name,
      hint: s.id === sp.id ? "You're here" : n ? `${n} ${n === 1 ? "tab" : "tabs"}` : "No tabs open",
      keys: i < 9 ? shortcut(`ctrl+alt+${i + 1}`) : undefined,
      icon: s.icon,
      iconNode: <Icon name={s.icon} size={15} className="pal-space-icon" />,
      dot: SWATCH[s.color],
      group: "Spaces",
      here: s.id === sp.id,
      run: () => c("space_select", { id: s.id }),
    });
  });
  return out;
}
