// changewatch: what's changing in Omega Star right now, live (the audit log over a WebSocket), as
// sentences: "Wiring harness for P3 #0094 moved to Rack slot A7L · Manufacturing sim · 1 min ago".
// The header says whether anything is happening; a click selects a change and shows its details;
// Enter, ⌘-click or "Open" opens the record on that change. "Load older" pages back through all of
// history with the same filters. Filters, pause and the selection live in the tab's params.

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { Link2 } from "lucide-react";
import { IconButton, when } from "../../ui/human";
import { data, useOsStatus } from "../../omega/data";
import type { StreamState } from "../../omega/changewatch/stream";
import { listQuery, type ChangeEvent } from "../../omega/changewatch/types";
import { useOsGate } from "../../shell/SignInGate";
import { SignInCard } from "../../shell/SignInCard";
import { copyViewLink } from "../../shell/share";
import { hostOf } from "../../shell/osFormat";
import type { PageProps } from "../types";
import { targetOf } from "./entities";
import { FeedList, type FeedListApi } from "./FeedList";
import { SharedNames } from "./Row";
import { FilterBar, filtersFromParams, filtersToParams, rememberedHide, rememberHide } from "./Filters";
import { Drawer } from "./Drawer";
import { ConnectionPill, PauseButton, Shortcuts, Sparkline } from "./Header";
import {
  agoWords, facetsOf, filterEvents, flatten, groupEvents, isFiltered, matches, NARROW_PX, NO_FILTERS, pulseOf, pulseText, rateOf, ROW_H, ROW_H_NARROW, sharedUnitNames,
  type FlatRow, type ViewFilters,
} from "./model";
import { keyOf, serverFilters, type OlderState } from "./older";
import { openChange } from "./open";
import { useCwSession, useFeed, useOlder, useStreamState, type CwSession } from "./session";
import "./changewatch.css";

function useNow(ms: number, on: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms, on]);
  return now;
}

/** An element's width, kept current. */
function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number | null] {
  const ref = useRef<T | null>(null);
  const [w, setW] = useState<number | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver !== "function") return;
    const ro = new ResizeObserver(() => setW(el.clientWidth || null));
    ro.observe(el);
    setW(el.clientWidth || null);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
const selectable = (r: FlatRow) => r.kind === "event" || r.kind === "child";
const evOf = (r: FlatRow | undefined) => (r && (r.kind === "event" || r.kind === "child") ? r.ev : null);

/** Below this page width the details panel is a sheet over the list. */
const SHEET_PX = 1000;
/** A filtered view this short asks the server for older matches by itself (a few pages at most). */
const AUTO_MIN = 40;
const AUTO_PAGES = 3;
/** "Load older" keeps going until this many more match (or 5 pages). */
const LOAD_WANT = 50;

/** Loads older pages for the view until enough match. */
async function loadMatching(session: CwSession, filters: ViewFilters, pages = 5) {
  const sf = serverFilters(filters);
  const key = keyOf(sf);
  const count = () => session.older.get(key).items.filter((e) => matches(e, filters)).length;
  const start = count();
  for (let i = 0; i < pages; i++) {
    const got = await session.older.load(sf, session.feed.oldest);
    if (!got || count() - start >= LOAD_WANT) return;
  }
}

export default function ChangeWatchPage(p: PageProps) {
  const { tab, setTitle, setParams } = p;
  const params = tab.page.params;
  const session = useCwSession(tab.id, {});
  const snap = useFeed(session.feed);
  useOlder(session);
  const st = useStreamState(session);
  const gate = useOsGate();
  const os = useOsStatus();
  const now = useNow(1000, p.visible);
  const tick = Math.floor(now / 30_000) * 30_000;

  const [filters, setFiltersState] = useState<ViewFilters>(() => filtersFromParams(params, rememberedHide()));
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const [sel, setSel] = useState<string | null>(() => params?.sel || null);
  // A link that reopens this tab with another `?sel=` moves the one selection there (R1 #28).
  const linkSel = params?.sel || null;
  const lastLinkSel = useRef(linkSel);
  useEffect(() => {
    if (linkSel === lastLinkSel.current) return;
    lastLinkSel.current = linkSel;
    if (linkSel) setSel(linkSel);
  }, [linkSel]);
  const [details, setDetails] = useState(() => params?.details === "1");
  const [keysOpen, setKeysOpen] = useState(false);
  const list = useRef<FeedListApi | null>(null);
  const scroller = useRef<HTMLDivElement | null>(null);
  const search = useRef<HTMLInputElement | null>(null);
  const [pageRef, pageW] = useWidth<HTMLDivElement>();
  const [feedRef, feedW] = useWidth<HTMLDivElement>();

  useEffect(() => void setTitle("ChangeWatch"), [setTitle]);
  // A paused tab stays paused across a restart.
  useEffect(() => {
    if (params?.paused === "1") session.feed.pause();
  }, [session]); // eslint-disable-line react-hooks/exhaustive-deps

  // View state lives in the tab's params, written a moment after typing stops.
  const persist = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<Record<string, string>>({});
  const save = useCallback(
    (patch: Record<string, string>) => {
      pending.current = { ...pending.current, ...patch };
      if (persist.current) clearTimeout(persist.current);
      persist.current = setTimeout(() => {
        const out = pending.current;
        pending.current = {};
        setParams(out);
      }, 400);
    },
    [setParams],
  );
  useEffect(() => () => void (persist.current && clearTimeout(persist.current)), []);
  const setFilters = useCallback(
    (f: ViewFilters) => {
      if (f.hideSims !== filters.hideSims) rememberHide(f.hideSims);
      setFiltersState(f);
      save(filtersToParams(f));
    },
    [save, filters.hideSims],
  );
  useEffect(() => save({ sel: sel ?? "", details: details ? "1" : "" }), [sel, details, save]);

  // The window plus older pages for these filters (deduped: older ones sit below the window).
  const sf = useMemo(() => serverFilters(filters), [filters]);
  const key = keyOf(sf);
  const older: OlderState = session.older.get(key);
  const oldest = snap.events.length ? snap.events[snap.events.length - 1].seq : Infinity;
  const all = useMemo(() => {
    const extra = older.items.filter((e) => e.seq < oldest);
    return extra.length ? [...snap.events, ...extra] : snap.events;
  }, [snap.events, older.items, oldest]);
  const shown = useMemo(() => filterEvents(all, filters), [all, filters]);
  // Same-number units in this feed get their run after the name (R5 F9); stable while the set is.
  const sharedKey = useMemo(() => [...sharedUnitNames(shown)].sort().join("|"), [shown]);
  const shared = useMemo(() => new Set(sharedKey ? sharedKey.split("|") : []), [sharedKey]);
  const groups = useMemo(() => groupEvents(shown), [shown]);
  const sheet = (pageW ?? 1400) < SHEET_PX;
  const narrow = (feedW ?? 1000) < NARROW_PX;
  const signedOut = gate.state === "signed-out";
  const flat = useMemo(
    () => flatten(groups, expanded, { gaps: snap.gaps, now: tick, more: all.length > 0, heights: narrow ? ROW_H_NARROW : ROW_H }),
    [groups, expanded, snap.gaps, tick, all.length, narrow],
  );
  const facets = useMemo(() => facetsOf(all), [all]);
  const rate = useMemo(() => rateOf(snap.events, now), [snap.events, now]);
  const pulse = useMemo(() => pulseOf(snap.events, now), [snap.events, now]);
  const filtered = isFiltered(filters);

  // A filtered view with few matches looks further back by itself.
  const auto = useRef(new Map<string, number>());
  useEffect(() => {
    if (signedOut || st.status !== "live" || !filtered || shown.length >= AUTO_MIN) return;
    if (older.loading || older.error || (!older.more && older.cursor !== null)) return;
    const n = auto.current.get(key) ?? 0;
    if (n >= AUTO_PAGES) return;
    auto.current.set(key, n + 1);
    void session.older.load(sf, session.feed.oldest);
  }, [signedOut, st.status, filtered, shown.length, older, key, sf, session]);

  const toggle = useCallback((k: string) => {
    setExpanded((s) => {
      const n = new Set(s);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });
  }, []);

  const openEvent = useCallback(
    (e: ChangeEvent) => {
      const t = targetOf(e);
      if (!t) return setDetails(true);
      void openChange(p.space.id, t.type, t.id, e.seq, p.open);
    },
    [p.space.id, p.open],
  );
  const onOpenRow = useCallback((row: FlatRow) => void (evOf(row) && openEvent(evOf(row)!)), [openEvent]);
  const canOpen = useCallback((row: FlatRow) => !!evOf(row) && !!targetOf(evOf(row)!), []);

  const onRowClick = useCallback(
    (row: FlatRow, e: MouseEvent) => {
      if (!selectable(row)) return;
      setSel(row.key);
      scroller.current?.focus({ preventScroll: true });
      if (e.metaKey || e.ctrlKey) return openEvent(evOf(row)!);
      setDetails(true);
    },
    [openEvent],
  );

  const onGap = useCallback(
    (row: FlatRow) => {
      if (row.kind !== "gap" || !row.missing) return;
      // Fill from the top of the hole down, so a hole bigger than one page stays a (smaller) gap row.
      const before = row.seq + row.missing + 1;
      const limit = Math.min(500, row.missing);
      void session.older.page(listQuery({ before, limit })).then((pg) => session.feed.add(pg.items, { backfill: true }), () => {});
    },
    [session],
  );

  const pickScenario = useCallback((s: string) => setFilters({ ...filters, scenario: filters.scenario === s ? null : s, hideSims: false }), [filters, setFilters]);
  const pauseToggle = () => {
    if (snap.paused) session.feed.resume();
    else session.feed.pause();
    save({ paused: snap.paused ? "" : "1" });
  };
  const loadOlder = useCallback(() => void loadMatching(session, filters), [session, filters]);

  const move = (d: number) => {
    const rows = flat.rows;
    if (!rows.length) return;
    let i = sel ? rows.findIndex((r) => r.key === sel) : -1;
    if (i < 0 && d < 0) i = rows.length;
    let j = i;
    do j += d;
    while (j >= 0 && j < rows.length && !selectable(rows[j]));
    if (j < 0 || j >= rows.length) return;
    setSel(rows[j].key);
    list.current?.reveal(rows[j].key);
  };

  const selRow = sel ? flat.rows.find((r) => r.key === sel) : undefined;
  const lastEv = useRef<ChangeEvent | null>(null);
  if (evOf(selRow)) lastEv.current = evOf(selRow);
  const drawerEv = details && sel ? (evOf(selRow) ?? lastEv.current) : null;

  const closeDrawer = () => {
    setDetails(false);
    scroller.current?.focus({ preventScroll: true });
  };

  const onKey = (e: KeyboardEvent) => {
    if (typing(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key;
    const ev = evOf(selRow);
    const act: Record<string, () => void> = {
      j: () => move(1), ArrowDown: () => move(1), k: () => move(-1), ArrowUp: () => move(-1),
      Enter: () => ev && openEvent(ev),
      " ": () => selRow?.kind === "event" && selRow.group.events.length > 1 && toggle(selRow.key),
      ArrowRight: () => selRow?.kind === "event" && !selRow.expanded && selRow.group.events.length > 1 && toggle(selRow.key),
      ArrowLeft: () => selRow && selectable(selRow) && expanded.has(selRow.kind === "event" || selRow.kind === "child" ? selRow.group.key : "") && (toggle(selRow.kind === "child" ? selRow.group.key : selRow.key), setSel(selRow.kind === "child" ? selRow.group.key : selRow.key)),
      i: () => ev && setDetails((x) => !x),
      p: pauseToggle,
      "/": () => search.current?.focus(),
      "?": () => setKeysOpen((x) => !x),
      Home: () => (list.current?.toTop(), flat.rows.find(selectable) && setSel(flat.rows.find(selectable)!.key)),
      Escape: () => (drawerEv ? closeDrawer() : setSel(null)),
    };
    const run = act[k];
    if (!run) return;
    e.preventDefault();
    run();
  };

  const host = hostOf(os.serverUrl) || (typeof location !== "undefined" ? location.host : "");
  const pill = <ConnectionPill st={st} source={session.source} host={host} now={now} paused={snap.paused} buffered={snap.buffered} onRetry={() => session.stream.retry()} />;
  const oldestShown = all.length ? all[all.length - 1].at : null;
  const since = oldestShown ? when(oldestShown, { now: tick }).rel : "";

  return (
    <div className={`page cw${narrow ? " narrow" : ""}`} onKeyDown={onKey} ref={pageRef}>
      <header className="cw-head">
        <div className="cw-title">
          <h1>ChangeWatch</h1>
          {signedOut ? (
            <p className="cw-pulse">What's changing in Omega Star, live.</p>
          ) : (
            <Pulse text={snap.events.length || st.status === "live" ? pulseText(pulse, now) : "Connecting to Omega Star…"} people={pulse.people} live={snap.events.length > 0} onPeople={filters.who === "humans" ? undefined : () => setFilters({ ...filters, who: "humans", hideSims: false })} />
          )}
        </div>
        <div className="spacer" />
        {!signedOut && <Sparkline buckets={rate.buckets} perMin={rate.perMin} />}
        {!signedOut && pill}
        {!signedOut && <PauseButton paused={snap.paused} onToggle={pauseToggle} />}
        <IconButton icon={Link2} label="Copy a link to this view" onClick={() => void copyViewLink({ page: tab.page, space: p.space.id })} className="cw-linkbtn" />
        <Shortcuts open={keysOpen} onOpenChange={setKeysOpen} />
      </header>
      {!signedOut && <FilterBar f={filters} set={setFilters} facets={facets} search={search} matching={filtered ? shown.length : null} />}
      {snap.paused && !signedOut && (
        <div className="cw-banner" role="status">
          <span className="dot" aria-hidden />
          Paused{snap.buffered > 0 ? ` · ${snap.buffered.toLocaleString("en-US")} new ${snap.buffered === 1 ? "change" : "changes"} waiting` : " · new changes wait here"}
          <button type="button" className="cw-link" onClick={pauseToggle}>
            {snap.buffered > 0 ? "Show them" : "Resume"}
          </button>
        </div>
      )}
      <div className={`cw-body${sheet ? " sheet" : ""}`}>
        <div className="cw-feed" ref={feedRef}>
          {signedOut ? (
            <SignedOut />
          ) : (
            <Body
              st={st}
              now={now}
              total={all.length}
              shown={flat.rows.length}
              filtered={filtered}
              older={older}
              since={since}
              onClear={() => setFilters({ ...NO_FILTERS })}
              onOlder={loadOlder}
              onRetry={() => session.stream.retry()}
              list={
                <SharedNames.Provider value={shared}>
                <FeedList
                  flat={flat}
                  selected={sel}
                  arrived={snap.arrived}
                  now={now}
                  tick={tick}
                  canOpen={canOpen}
                  onRowClick={onRowClick}
                  onOpen={onOpenRow}
                  onToggle={toggle}
                  onGap={onGap}
                  api={list}
                  scroller={scroller}
                  label="Changes, newest first"
                  more={<MoreRow st={older} since={since} filtered={filtered} onLoad={loadOlder} />}
                />
                </SharedNames.Provider>
              }
            />
          )}
        </div>
        {drawerEv && sheet && <div className="cw-scrim" onClick={closeDrawer} aria-hidden />}
        {drawerEv && (
          <Drawer
            e={drawerEv}
            now={now}
            sheet={sheet}
            canOpen={!!targetOf(drawerEv)}
            onOpen={() => openEvent(drawerEv)}
            onClose={closeDrawer}
            onScenario={pickScenario}
            onSearch={(q) => setFilters({ ...filters, q })}
          />
        )}
      </div>
      {!signedOut && (
        <footer className="cw-foot">
          <span>{footText(snap.events.length, all.length, since, filtered ? shown.length : null)}</span>
        </footer>
      )}
    </div>
  );
}

function footText(window: number, total: number, since: string, matching: number | null): string {
  if (!total) return "";
  const what = total > window ? `${total.toLocaleString("en-US")} changes` : `the latest ${total.toLocaleString("en-US")} ${total === 1 ? "change" : "changes"}`;
  if (matching === 0) return "";
  return `Showing ${what}${since ? `, since ${since.replace(/^Today /, "")}` : ""}${matching !== null ? ` · ${matching.toLocaleString("en-US")} ${matching === 1 ? "matches" : "match"} your filters` : ""}`;
}

function Pulse({ text, people, live, onPeople }: { text: string; people: number; live: boolean; onPeople?(): void }) {
  return (
    <p className="cw-pulse" aria-live="off">
      <span>{text}</span>
      {live && (
        <span className="cw-people">
          {people ? `${people.toLocaleString("en-US")} by people in the last hour` : "No changes by people in the last hour"}
          {onPeople && (
            <button type="button" className="cw-link quiet" onClick={onPeople}>
              Show only people
            </button>
          )}
        </span>
      )}
    </p>
  );
}

function MoreRow({ st, since, filtered, onLoad }: { st: OlderState; since: string; filtered: boolean; onLoad(): void }) {
  if (st.loading) return <span className="cw-more-text">Loading older changes…</span>;
  if (st.error)
    return (
      <span className="cw-more-text">
        Couldn't load older changes.
        <button type="button" className="btn" onClick={onLoad}>
          Try again
        </button>
      </span>
    );
  if (!st.more && st.cursor !== null) return <span className="cw-more-text">That's the beginning of the history{filtered ? " for these filters" : ""}.</span>;
  return (
    <span className="cw-more-text">
      {since ? `Showing changes since ${since.replace(/^Today /, "")}` : "Older changes"}
      <button type="button" className="btn" onClick={onLoad}>
        Load older
      </button>
    </span>
  );
}

interface BodyProps {
  st: StreamState;
  now: number;
  total: number;
  shown: number;
  filtered: boolean;
  older: OlderState;
  since: string;
  list: React.ReactNode;
  onClear(): void;
  onOlder(): void;
  onRetry(): void;
}

function Skeleton() {
  return (
    <div className="cw-skel" aria-busy aria-label="Loading changes">
      {[0, 1, 2, 3, 4].map((i) => (
        <div key={i} className="cw-skel-row">
          <span className="b t" />
          <span className="b l" style={{ width: `${62 - i * 6}%` }} />
        </div>
      ))}
    </div>
  );
}

function NoMatch({ older, since, onClear, onOlder }: Pick<BodyProps, "older" | "since" | "onClear" | "onOlder">) {
  const done = !older.more && older.cursor !== null;
  return (
    <div className="empty cw-empty">
      <h2>{older.loading ? "Looking further back…" : done ? "No matching changes in all of history" : "No matching changes yet"}</h2>
      {!done && <p>{since ? `Nothing since ${since.replace(/^Today /, "")} matches. Older changes may.` : "Older changes may match."}</p>}
      <div className="cw-empty-actions">
        {!done && (
          <button type="button" className="btn primary" onClick={onOlder} disabled={older.loading}>
            Search older changes
          </button>
        )}
        <button type="button" className="btn" onClick={onClear}>
          Clear filters
        </button>
      </div>
    </div>
  );
}

function Body({ st, now, total, shown, filtered, older, since, list, onClear, onOlder, onRetry }: BodyProps) {
  if (total === 0 && st.status === "unavailable")
    return (
      <div className="empty cw-empty" title="The server has no /api/v1/changewatch/ws">
        <h2>Live changes aren't available on this server yet</h2>
        <p>We'll keep checking.</p>
      </div>
    );
  if (total === 0 && st.status === "unauthorized")
    return (
      <div className="empty cw-empty">
        <h2>Your sign-in has expired</h2>
        <button type="button" className="btn primary" onClick={() => void data.signIn().catch(() => {})}>
          Sign in again
        </button>
      </div>
    );
  if (total === 0 && st.status === "offline")
    return (
      <div className="empty cw-empty" title={st.error ?? undefined}>
        <h2>Can't reach Omega Star</h2>
        <p>{st.retryAt ? `Retrying in ${Math.max(1, Math.ceil((st.retryAt - now) / 1000))} s.` : "Retrying."}</p>
        <button type="button" className="btn" onClick={onRetry}>
          Retry now
        </button>
      </div>
    );
  if (total === 0 && st.status !== "live") return <Skeleton />;
  if (total === 0)
    return (
      <div className="empty cw-empty cw-waiting">
        <h2>All quiet</h2>
        <p>Nothing has changed in Omega Star since this tab opened. Changes show up here the moment they happen.</p>
      </div>
    );
  // Only the load-older row left: nothing matches what's loaded.
  if (filtered && shown <= 1) return <NoMatch older={older} since={since} onClear={onClear} onOlder={onOlder} />;
  return <>{list}</>;
}

function SignedOut() {
  return (
    <div className="cw-signedout">
      <div className="os-gate-card">
        <SignInCard lead="Sign in to see what's changing in Omega Star, live." />
      </div>
    </div>
  );
}

export { agoWords };
