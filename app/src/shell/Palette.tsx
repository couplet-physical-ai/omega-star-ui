// ⌘K (⌘T too): one search over Omega Star. Pages by where they live ("Manufacturing › Work orders"),
// the records you have open and every Omegastar record (mirror hits at once, the server's /search
// and /resolve after a pause), a few commands, and last the other Exowatt apps, which open outside
// Omega Star (↗). Everything reads in words: pages by their nav name and catalog `blurb`, records by
// name with the code small and last. No addresses, no web search: this is an app, not a browser.
import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowUpRight, ChevronDown, CornerDownLeft, FileText, Search } from "lucide-react";
import { currentCatalog, omega, type ClosedTab, type Session, type Tab } from "../omega";
import { prefetchPage } from "../pages/registry";
import { ENTITIES } from "../pages/entity/kinds";
import { openRecord } from "../pages/entity/open";
import { mirroredTitle } from "../pages/entity/frame/title";
import { useRecordSearch, type RecordHit } from "../pages/entity/search";
import { explainCode, kindWord, middle, Status } from "../ui/human";
import { Icon } from "./Icon";
import { SiteIcon, TabGlyph, siteOfTab } from "./Favicon";
import { blurbOf, pageDef } from "./pageMeta";
import { activeSpace } from "./session";
import { SWATCH } from "./spaceColors";
import { tabTitleFor } from "./tabTitle";
import { distinctUnit, rememberCode } from "./recordCodes";
import { docsShown, globalNav, isGlobalKind, openNav, recentRecords, recordTabs, spaceNavItems, visibleSpaces } from "./nav";
import { DOCS_ROW, isDocsKind, openDocs } from "./docsMode";
import { openOutside } from "./external";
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
  /**
   * Recent: a record open in a space · Pages: a page to go to · Records: a record to find ·
   * Commands · Apps: another Exowatt app, opened outside Omega Star.
   */
  group: "Recent" | "Pages" | "Docs" | "Records" | "Commands" | "Apps";
  /** A record's code (or a tab's), drawn small and last; searched too. */
  code?: string;
  /** A record's status, drawn as the kit's status chip. */
  status?: { entity: string; value: string };
  /** The space's colour, as a dot before the hint (another space's tab). */
  dot?: string;
  /** Belongs to the space you're in: its records and pages (and Home, Activity, My Tuesday). */
  here?: boolean;
  /** The page in front. */
  current?: boolean;
  /** Opens outside Omega Star (another Exowatt app): the row says so with ↗. */
  outside?: boolean;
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
      {c.outside && <ArrowUpRight size={14} className="pal-out" aria-label="Opens outside Omega Star" />}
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
    hint: [def.label, h.context ?? "", open ? "open" : ""].filter(Boolean).join(" · "),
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

/** The record finder's kind filter for a record type (its `kind` param). */
const FINDER_KIND: Record<string, string> = { serial: "serial", lot: "lot", part: "part", part_revision: "part", location: "location", site: "site", ncr: "ncr" };

/** How many of each a typed search lists. */
const LIMIT: Record<Command["group"], number> = { Pages: 6, Recent: 5, Docs: 6, Records: 10, Commands: 5, Apps: 5 };

/** How many records the empty field lists under Recent. */
const RECENT = 5;

/** The headings, in the order the field lists them. Other apps are always last. */
const LABEL: Record<Command["group"], string> = {
  Recent: "Recent",
  Pages: "Go to",
  Docs: "Docs",
  Records: "Records",
  Commands: "Commands",
  Apps: "Other Exowatt apps ↗",
};

const PLACEHOLDER: Record<PaletteMode, string> = {
  open: "Search pages and records…",
  switch: "Search pages and records…",
  split: "Split with which page?",
};

interface Section {
  label: string;
  rows: Command[];
  /** Draw "Every page and other apps · N more" after this section. */
  more?: number;
}

export function Palette({
  mode,
  session,
  commands,
  onClose,
  reopen,
}: {
  mode: PaletteMode;
  session: Session;
  commands: Command[];
  onClose(): void;
  /** Open a closed record or page again (Recent, when the field is empty). */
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

  const split = mode === "split";
  const records = useRecordSearch(split ? "" : query, 10);
  const docsHits = useDocsHits(split ? "" : query);
  const sp = activeSpace(session);
  const typed = !!query.trim();

  // Typing: every row that matches, best first, by group. A space's own rows lead; a space's name
  // finds its Dashboard first.
  const matched = useMemo(() => {
    const by = new Map<Command["group"], Command[]>();
    if (!typed) return by;
    const scored = commands
      .map((c) => ({ c, s: Math.max(score(query, `${c.title} ${c.hint ?? ""}`), c.code ? score(query, c.code) * 0.9 : 0) }))
      .filter((x) => x.s > 0)
      .map((x) => ({ ...x, s: x.s + (x.c.here ? 8 : 0) + (x.c.id.endsWith(":space.home") ? 5 : 0) }))
      .sort((a, b) => b.s - a.s);
    for (const { c } of scored) by.set(c.group, [...(by.get(c.group) ?? []), c]);
    return by;
  }, [commands, query, typed]);

  // A record open in this space is listed once: by its Recent row when that matched the words typed,
  // else as a record row ("open") that goes to it, so a scanned code always finds it.
  const recordRows = useMemo(() => {
    const tabOf = new Map<string, string>();
    for (const t of recordTabs(session, sp)) {
      const p = t.page;
      if (p.kind === "os.entity" && p.params?.type && p.params?.id) tabOf.set(`rec:${p.params.type}:${p.params.id}`, t.id);
    }
    const shown = new Set((matched.get("Recent") ?? []).slice(0, LIMIT.Recent).map((c) => c.id));
    const rows = records.hits
      .map((h) => recordCommand(h, session, tabOf.has(`rec:${h.type}:${h.id}`)))
      .filter((c) => !shown.has(`tab:${tabOf.get(c.id)}`));
    const h0 = records.hits[0];
    const exact = h0?.source === "exact" && rows[0]?.id === `rec:${h0.type}:${h0.id}`;
    const finder = (type: string) =>
      void omega.call("tab_open", { page: { kind: "os.entity", params: { q: query.trim(), kind: FINDER_KIND[type] ?? "" } }, space: sp.id });
    return { rows: foldRecords(rows, query, finder, exact), exact };
  }, [records.hits, session, sp, matched, query]);

  // Recent, with nothing typed: the records open in this space, newest first (not the one in
  // front), then ones closed here, to open again.
  const recentRows = useMemo(() => {
    if (split) return [];
    const byId = new Map(commands.filter((c) => c.group === "Recent").map((c) => [c.id, c]));
    const open = recentRecords(session, sp, RECENT + 1)
      .filter((t) => t.id !== sp.activeTab)
      .map((t) => byId.get(`tab:${t.id}`))
      .filter((c): c is Command => !!c)
      .slice(0, RECENT);
    // Closed here, newest first: once per page, and not a page that's open again already.
    const pageKey = (t: { page: { kind: string; params?: Record<string, string> } }) => `${t.page.kind} ${JSON.stringify(t.page.params ?? {})}`;
    const seen = new Set([...sp.tabs, ...sp.pinned].map((id) => session.tabsById[id]).filter(Boolean).map(pageKey));
    const closed = (reopen ? (session.closed ?? []) : [])
      .filter((c) => c.space === sp.id && !seen.has(pageKey(c.tab)) && (seen.add(pageKey(c.tab)), true))
      .slice(0, Math.max(0, RECENT - open.length))
      .map((c, i): Command => {
        const t = tabTitleFor(c.tab);
        return {
          id: `cmd:reopen:${i}:${c.tab.id}`, title: t.title, hint: "Closed · open again", icon: "rotate-ccw",
          iconNode: <TabGlyph tab={c.tab} size={15} className="" />, group: "Recent",
          run: () => reopen?.(c),
        };
      });
    return [...open, ...closed];
  }, [split, commands, session, sp, reopen]);

  const sections = useMemo((): Section[] => {
    if (split) {
      const rows = typed ? commands.map((c) => ({ c, s: score(query, c.title) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).map((x) => x.c) : commands;
      return [{ label: "Split with the page in front", rows }];
    }
    if (typed) {
      const take = (g: Command["group"]) => (matched.get(g) ?? []).slice(0, LIMIT[g]);
      const exact = recordRows.exact ? recordRows.rows.slice(0, 1) : [];
      return [
        { label: "Exact match", rows: exact },
        { label: LABEL.Pages, rows: take("Pages") },
        { label: LABEL.Recent, rows: take("Recent") },
        { label: LABEL.Docs, rows: docsHits ? docsCommands(docsHits, query.trim(), session) : [] },
        { label: LABEL.Records, rows: recordRows.rows.slice(exact.length) },
        { label: LABEL.Commands, rows: take("Commands") },
        { label: LABEL.Apps, rows: take("Apps") },
      ];
    }
    // Nothing typed: Recent, this space's pages (then Home, Activity, My Tuesday), commands; every
    // other space's pages and the other apps behind one row.
    const pages = commands.filter((c) => c.group === "Pages");
    const here = pages.filter((c) => c.here);
    const goTo = [...here.filter((c) => c.dot), ...here.filter((c) => !c.dot)];
    const elsewhere = pages.filter((c) => !c.here);
    const apps = commands.filter((c) => c.group === "Apps");
    return [
      { label: LABEL.Recent, rows: recentRows },
      { label: LABEL.Pages, rows: goTo, more: all ? 0 : elsewhere.length + apps.length },
      { label: "Every space", rows: all ? elsewhere : [] },
      { label: LABEL.Commands, rows: commands.filter((c) => c.group === "Commands") },
      { label: LABEL.Apps, rows: all ? apps : [] },
    ];
  }, [split, typed, commands, query, matched, recordRows, recentRows, all, docsHits]);

  const results = useMemo(() => sections.flatMap((x) => x.rows), [sections]);

  useEffect(() => setSel(0), [query]);
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-i="${sel}"]`)?.scrollIntoView({ block: "nearest" });
  }, [sel]);

  // The page you're about to open starts loading while you decide.
  useEffect(() => {
    const id = results[sel]?.id;
    if (id?.startsWith("page:")) prefetchPage(id.split(":").pop()!);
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

  const rows: ReactNode[] = [];
  let n = 0;
  for (const sec of sections) {
    if (sec.rows.length) {
      rows.push(<div key={`g-${sec.label}`} className="pal-group">{sec.label}</div>);
      for (const c of sec.rows) rows.push(<Row key={`${sec.label}:${c.id}`} c={c} i={n++} on={n - 1 === sel} query={typed ? query : ""} onHover={setSel} onRun={run} />);
    }
    if (sec.more)
      rows.push(
        <button key={`more-${sec.label}`} type="button" className="pal-more" onClick={() => (setAll(true), input.current?.focus())}>
          <ChevronDown size={14} aria-hidden /> Every page and other apps <span className="muted">· {sec.more} more</span>
        </button>,
      );
  }
  if (typed && !split && !results.length)
    rows.push(
      <div key="none" className="pal-none" role="status">
        {records.searching ? "Searching records…" : `No pages or records match “${query.trim()}”.`}
      </div>,
    );
  else if (typed && records.searching) rows.push(<div key="searching" className="pal-searching" role="status">Searching records…</div>);

  return (
    <div className="pal-scrim" onMouseDown={onClose}>
      <div className="pal" role="dialog" aria-label={split ? "Split view" : "Search"} onMouseDown={(e) => e.stopPropagation()}>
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
        </div>
        <div className="pal-list" id="pal-list" ref={list} role="listbox">
          {rows.length ? rows : <div className="pal-none">{records.searching ? "Searching records…" : "Nothing here yet."}</div>}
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

/** A Docs page from GET /docs/quick (the shape of docs/data QuickHit, kept here so the palette imports no Docs code). */
export interface DocsHit {
  id: string;
  title: string;
  icon: string | null;
  space_key: string;
  space_name: string;
  parent_title: string | null;
}

const DOCS_PAUSE_MS = 120;

/** Docs pages whose titles match, once typing pauses, if the layout shows you Docs. Null: no Docs group (failures too). */
export function useDocsHits(query: string): DocsHit[] | null {
  const [found, setFound] = useState<DocsHit[] | null>(null);
  const q = query.trim();
  useEffect(() => {
    if (!q || !docsShown()) return void setFound(null);
    let live = true;
    const t = setTimeout(() => {
      import("../docs/data/store")
        .then((m) => m.docs().quick(q, undefined, LIMIT.Docs))
        .then((r) => live && setFound(r.items.slice(0, LIMIT.Docs)), () => live && setFound(null));
    }, DOCS_PAUSE_MS);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q]);
  return q ? found : null;
}

/** The Docs group: each page ("Space · Parent"), then "Search docs for “q”" (the full search view). */
export function docsCommands(hits: DocsHit[], q: string, session: Session): Command[] {
  const go = (kind: string, params: Record<string, string>) => void openNav(session, omega.call, kind, session.activeSpace, params);
  const pages = hits.map(
    (h): Command => ({
      id: `docs:page:${h.id}`, title: h.title.trim() || "Untitled", hint: [h.space_name || h.space_key, h.parent_title].filter(Boolean).join(" · "), icon: "book-open",
      iconNode: h.icon ? <span aria-hidden>{h.icon}</span> : <FileText size={15} strokeWidth={1.75} aria-hidden />, group: "Docs",
      run: () => go("docs.page", { ds: h.space_key, pg: h.id }),
    }),
  );
  return [...pages, { id: "docs:search", title: `Search docs for “${q}”`, icon: "search", group: "Docs", run: () => go("docs.search", { q }) }];
}

/** What a record shows, in a word or two, for its hint ("Lot", "Unit", "P3 journey"). */
export function tabKind(t: Pick<Tab, "page" | "title">): string {
  const k = t.page.kind;
  if (k === "os.entity") return t.page.params?.type ? kindWord(t.page.params.type).label : "Record";
  if (k === "web") return "Website";
  if (k === "app") return "App";
  if (k === "space.home") return "Dashboard";
  const def = pageDef(k);
  return def && def.title !== t.title ? def.title : "Page";
}

/**
 * The search's rows, App adds the commands: the records open in each space (Recent), every page by
 * where it lives (Home; "Manufacturing › Work orders"; Activity, My Tuesday), and the other Exowatt
 * apps, which open outside Omega Star.
 */
export function sessionCommands(session: Session, c: Actions["call"]): Command[] {
  const sp = activeSpace(session);
  const out: Command[] = [];
  for (const s of session.spaces)
    for (const t of recordTabs(session, s)) {
      const here = s.id === sp.id;
      const tt = tabTitleFor(t);
      const current = here && sp.activeTab === t.id;
      out.push({
        id: `tab:${t.id}`,
        title: tt.title,
        hint: current ? "Showing now" : here ? tabKind(t) : `${s.name} · ${tabKind(t)}`,
        dot: here ? undefined : SWATCH[s.color],
        code: tt.code && !tt.code.startsWith("http") ? tt.code : undefined,
        icon: "circle",
        iconNode: <TabGlyph tab={t} size={15} className="" />,
        site: siteOfTab(t),
        group: "Recent",
        here,
        current,
        run: () => c("tab_select", { id: t.id }),
      });
    }
  const blurb = (kind: string) => {
    const def = pageDef(kind);
    return def ? blurbOf(def) : "";
  };
  const front = sp.activeTab ? session.tabsById[sp.activeTab]?.page.kind : undefined;
  // Home, Activity and My Tuesday open in the space you're in.
  const global = globalNav().map(
    (g): Command => ({
      id: `page:${g.kind}`, title: g.label, hint: blurb(g.kind), icon: g.icon, group: "Pages", here: true,
      current: g.kind === DOCS_ROW ? isDocsKind(front) : front === g.kind,
      // Docs goes back to the Docs view you left, like the sidebar's switch.
      run: () => void (g.kind === DOCS_ROW ? openDocs(session, c) : openNav(session, c, g.kind)),
    }),
  );
  out.push(...global.filter((g) => g.id === "page:exodyne.glance"));
  for (const s of visibleSpaces(session))
    for (const p of spaceNavItems(s.id))
      out.push({
        id: `page:${s.id}:${p.kind}`,
        title: `${s.name} › ${p.label}`,
        hint: blurb(p.kind),
        icon: p.icon,
        dot: SWATCH[s.color],
        group: "Pages",
        here: s.id === sp.id,
        current: s.id === sp.id && front === p.kind && !isGlobalKind(p.kind),
        run: () => void openNav(session, c, p.kind, s.id),
      });
  out.push(...global.filter((g) => g.id !== "page:exodyne.glance"));
  for (const a of currentCatalog().apps) {
    if (a.page || !a.url) continue; // an app that is one of our pages is listed as that page
    out.push({
      id: `app:${a.id}`,
      title: a.title,
      hint: blurbOf(a),
      icon: a.icon,
      site: a.url,
      group: "Apps",
      here: a.spaces.includes(sp.id),
      outside: true,
      run: () => openOutside(a.url),
    });
  }
  return out;
}
