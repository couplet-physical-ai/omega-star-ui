// changewatch: every change of state across Omegastar, live (the audit log over a WebSocket).
// Rows flash in as commits land, bursts from one actor on one record collapse, filters are
// instant, pause holds new changes with a count, and a click opens the record in its own tab.
// Keys: j/k or ↓/↑ move, Enter opens, Space expands a burst, I details, P pause, / search, Esc.

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { Radio } from "lucide-react";
import { data, useOsStatus } from "../../omega/data";
import type { StreamState } from "../../omega/changewatch/stream";
import type { ChangeEvent } from "../../omega/changewatch/types";
import { useOsGate } from "../../shell/SignInGate";
import { SignInCard } from "../../shell/SignInCard";
import { useIdentity } from "../../shell/account/identity";
import { hostOf } from "../../shell/osFormat";
import { openFromPage } from "../entity/open";
import type { PageProps } from "../types";
import { targetOf } from "./entities";
import { FeedList, type FeedListApi } from "./FeedList";
import { FilterBar, filtersFromParams, filtersToParams } from "./Filters";
import { Drawer } from "./Drawer";
import { ConnectionPill, PauseButton, Sparkline } from "./Header";
import { facetsOf, filterEvents, flatten, groupEvents, isFiltered, NO_FILTERS, rateOf, type FlatRow, type ViewFilters } from "./model";
import type { Me } from "./Row";
import { useCwSession, useFeed, useStreamState } from "./session";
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

const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

const selectable = (r: FlatRow) => r.kind !== "gap";

export default function ChangeWatchPage(p: PageProps) {
  const { tab, setTitle, setParams } = p;
  const session = useCwSession(tab.id, {});
  const snap = useFeed(session.feed);
  const st = useStreamState(session);
  const gate = useOsGate();
  const os = useOsStatus();
  const me = useIdentity();
  const now = useNow(1000, p.visible);

  const [filters, setFiltersState] = useState<ViewFilters>(() => filtersFromParams(tab.page.params));
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const [sel, setSel] = useState<string | null>(null);
  const [drawer, setDrawer] = useState<ChangeEvent | null>(null);
  const list = useRef<FeedListApi | null>(null);
  const scroller = useRef<HTMLDivElement | null>(null);
  const search = useRef<HTMLInputElement | null>(null);

  useEffect(() => void setTitle("ChangeWatch"), [setTitle]);

  // Filters live in the tab's params (they survive a restart), written a moment after typing stops.
  const persist = useRef<ReturnType<typeof setTimeout> | null>(null);
  const setFilters = useCallback(
    (f: ViewFilters) => {
      setFiltersState(f);
      if (persist.current) clearTimeout(persist.current);
      persist.current = setTimeout(() => setParams(filtersToParams(f)), 400);
    },
    [setParams],
  );
  useEffect(() => () => void (persist.current && clearTimeout(persist.current)), []);

  const shown = useMemo(() => filterEvents(snap.events, filters), [snap.events, filters]);
  const groups = useMemo(() => groupEvents(shown), [shown]);
  const flat = useMemo(() => flatten(groups, expanded, snap.gaps), [groups, expanded, snap.gaps]);
  const facets = useMemo(() => facetsOf(snap.events), [snap.events]);
  const rate = useMemo(() => rateOf(snap.events, now), [snap.events, now]);
  const meBadge: Me | null = useMemo(() => (me.signedIn ? { email: me.email, picture: me.picture } : null), [me.signedIn, me.email, me.picture]);

  const toggle = useCallback((key: string) => {
    setExpanded((s) => {
      const n = new Set(s);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      return n;
    });
  }, []);

  const openEvent = useCallback(
    (e: ChangeEvent) => {
      const t = targetOf(e);
      if (!t) return setDrawer(e);
      void openFromPage(p.space.id, t.type, t.id, p.open);
    },
    [p.space.id, p.open],
  );

  const onRowClick = useCallback(
    (row: FlatRow, e: MouseEvent) => {
      if (row.kind === "gap") return;
      setSel(row.key);
      scroller.current?.focus({ preventScroll: true });
      if (e.altKey || e.metaKey) return setDrawer(row.ev);
      openEvent(row.ev);
    },
    [openEvent],
  );

  const pickScenario = useCallback((s: string) => setFilters({ ...filters, scenario: filters.scenario === s ? null : s }), [filters, setFilters]);

  const pauseToggle = () => (snap.paused ? session.feed.resume() : session.feed.pause());

  const move = (d: number) => {
    const rows = flat.rows;
    if (!rows.length) return;
    let i = sel ? rows.findIndex((r) => r.key === sel) : -1;
    do i = Math.max(0, Math.min(rows.length - 1, i + d));
    while (!selectable(rows[i]) && i > 0 && i < rows.length - 1);
    const key = rows[i].key;
    setSel(key);
    list.current?.reveal(key);
  };

  const selRow = sel ? flat.rows.find((r) => r.key === sel) : undefined;

  const onKey = (e: KeyboardEvent) => {
    if (typing(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key;
    const act: Record<string, () => void> = {
      j: () => move(1), ArrowDown: () => move(1), k: () => move(-1), ArrowUp: () => move(-1),
      Enter: () => selRow && selRow.kind !== "gap" && openEvent(selRow.ev),
      " ": () => selRow?.kind === "event" && selRow.group.events.length > 1 && toggle(selRow.key),
      ArrowRight: () => selRow?.kind === "event" && !selRow.expanded && selRow.group.events.length > 1 && toggle(selRow.key),
      ArrowLeft: () => selRow && selRow.kind !== "gap" && expanded.has(selRow.group.key) && (toggle(selRow.group.key), setSel(selRow.group.key)),
      i: () => selRow && selRow.kind !== "gap" && setDrawer(selRow.ev),
      p: pauseToggle,
      "/": () => search.current?.focus(),
      Home: () => (list.current?.toTop(), flat.rows[0] && setSel(flat.rows[0].key)),
      Escape: () => (drawer ? setDrawer(null) : setSel(null)),
    };
    const run = act[k];
    if (!run) return;
    e.preventDefault();
    run();
  };

  const host = hostOf(os.serverUrl) || (typeof location !== "undefined" ? location.host : "");
  const signedOut = gate.state === "signed-out";
  const waiting = !signedOut && snap.events.length === 0 && st.status !== "unavailable" && st.status !== "unauthorized";
  const pill = <ConnectionPill st={st} source={session.source} host={host} now={now} onRetry={() => session.stream.retry()} />;

  return (
    <div className="page cw" onKeyDown={onKey}>
      <header className="cw-head">
        <span className="cw-logo" aria-hidden>
          <Radio />
        </span>
        <div className="cw-title">
          <h1>ChangeWatch</h1>
          <span className="sub">Every change across Omegastar, as it lands</span>
        </div>
        <div className="spacer" />
        <Sparkline buckets={rate.buckets} perMin={rate.perMin} />
        {!signedOut && !waiting && pill}
        <PauseButton paused={snap.paused} buffered={snap.buffered} onToggle={pauseToggle} />
      </header>
      <FilterBar f={filters} set={setFilters} facets={facets} search={search} />
      {snap.paused && (
        <div className="cw-banner" role="status">
          <span className="dot" aria-hidden />
          Paused{snap.buffered > 0 ? ` · ${snap.buffered.toLocaleString()} new ${snap.buffered === 1 ? "change" : "changes"} waiting` : " · new changes will wait here"}
          <button type="button" className="cw-link" onClick={pauseToggle}>
            Resume
          </button>
        </div>
      )}
      <div className="cw-body">
        <div className="cw-feed">
          {signedOut ? (
            <SignedOut />
          ) : (
            <Body
              st={st}
              pill={pill}
              total={snap.events.length}
              filtered={isFiltered(filters)}
              onClear={() => setFilters(NO_FILTERS)}
              list={
                <FeedList
                  flat={flat}
                  selected={sel}
                  arrived={snap.arrived}
                  now={now}
                  me={meBadge}
                  onRowClick={onRowClick}
                  onToggle={toggle}
                  onScenario={pickScenario}
                  api={list}
                  scroller={scroller}
                  label="Changes, newest first"
                />
              }
              shown={flat.rows.length}
            />
          )}
        </div>
        {drawer && <Drawer e={drawer} me={meBadge} canOpen={!!targetOf(drawer)} onOpen={() => openEvent(drawer)} onClose={() => setDrawer(null)} onScenario={pickScenario} />}
      </div>
      <footer className="cw-foot">
        <span>
          {snap.events.length.toLocaleString()} {snap.events.length === 1 ? "change" : "changes"}
          {isFiltered(filters) ? ` · ${shown.length.toLocaleString()} match` : ""}
          {groups.length !== shown.length ? ` · ${groups.length.toLocaleString()} rows` : ""}
          {st.head ? ` · head ${st.head.toLocaleString()}` : ""}
        </span>
        <span className="spacer" />
        <span className="cw-keys" aria-hidden>
          <kbd>j</kbd>
          <kbd>k</kbd> move <kbd>↵</kbd> open <kbd>space</kbd> expand <kbd>i</kbd> details <kbd>p</kbd> pause <kbd>/</kbd> search
        </span>
      </footer>
    </div>
  );
}

interface BodyProps {
  st: StreamState;
  pill: React.ReactNode;
  total: number;
  shown: number;
  filtered: boolean;
  list: React.ReactNode;
  onClear(): void;
}

function Body({ st, pill, total, shown, filtered, list, onClear }: BodyProps) {
  if (total === 0 && st.status === "unavailable")
    return (
      <div className="empty cw-empty">
        <Radio className="cw-empty-ico" aria-hidden />
        <h2>ChangeWatch isn't on this Omegastar yet</h2>
        <p>The server answered without its live change feed (/api/v1/changewatch/ws). It checks again every 30 seconds.</p>
      </div>
    );
  if (total === 0 && st.status === "unauthorized")
    return (
      <div className="empty cw-empty">
        <h2>Omegastar refused the feed</h2>
        <p>{st.error || "Your sign-in may have ended."} Sign in again under Settings › Account.</p>
        <button type="button" className="btn primary" onClick={() => void data.signIn().catch(() => {})}>
          Sign in
        </button>
      </div>
    );
  if (total === 0) return <Waiting st={st} pill={pill} />;
  if (shown === 0 && filtered)
    return (
      <div className="empty cw-empty">
        <h2>No changes match</h2>
        <p>{total.toLocaleString()} changes are held; none pass these filters.</p>
        <button type="button" className="btn" onClick={onClear}>
          Clear filters
        </button>
      </div>
    );
  return <>{list}</>;
}

function waitingLine(st: StreamState): string {
  if (st.status === "offline") return `Can't reach Omegastar${st.error ? ` (${st.error})` : ""}; still trying.`;
  if (st.status === "live") return "Nothing has changed in Omegastar since this tab connected. Changes appear here the moment they commit.";
  return "Connecting to Omegastar's change feed.";
}

function Waiting({ st, pill }: { st: StreamState; pill: React.ReactNode }) {
  return (
    <div className="empty cw-empty cw-waiting" aria-busy={st.status !== "live"}>
      <Radio className="cw-empty-ico" aria-hidden />
      <h2>Waiting for changes…</h2>
      {pill}
      <p>{waitingLine(st)}</p>
    </div>
  );
}

function SignedOut() {
  return (
    <div className="cw-signedout">
      <div className="os-gate-card">
        <SignInCard />
      </div>
    </div>
  );
}
