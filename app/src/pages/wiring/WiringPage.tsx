// Deployment › Wiring & cables: one site's cable runs from Omegastar (deploy.connections). It
// leads with one sentence and a progress bar, says the data's caveats once, and shows a bundled
// diagram (a unit's runs fold into the unit; click to open it), the runs grouped by unit, and the
// cable to buy. A run without a cable part is waiting on electrical design, never a guessed part.

import { Fragment, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { ArrowRight, Cable, ChevronRight, RefreshCw, RotateCcw, Settings2, X } from "lucide-react";
import { useSettings } from "../../shell/agent/store";
import { asConnectError, type ConnectError } from "../../omega/connect";
import type { Site } from "../commission/contract";
import { omegastarHost, omegastarReady, signInLine } from "../../omega/osRest";
import type { PageProps } from "../types";
import {
  CLASS_LABEL,
  SPEC_PENDING,
  bomView,
  caveatLine,
  exceptions,
  fmtLength,
  fmtM,
  groupRuns,
  loadSites,
  loadWiring,
  newestWiredSite,
  omegastarCall,
  partLabel,
  progress,
  sortRows,
  toRows,
  wiringSentence,
  type ConnectionRow,
  type WiringData,
} from "./data";
import { NODE_H, NODE_W, PLANES, defaultPlane, inPlane, layout, type GEdge, type GNode, type Graph, type Plane } from "./graph";
import "../commission/commission.css";
import "../commission/sites.css";
import "./wiring.css";
import { EvidenceCard } from "./EvidenceCard";

const openSettings = (section = "connections") => dispatchEvent(new CustomEvent("omega:open-settings", { detail: { section } }));
const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const ids = (s: string | undefined) => new Set((s ?? "").split(",").filter(Boolean));
const toggle = (set: Set<string>, id: string) => [...(set.has(id) ? [...set].filter((x) => x !== id) : [...set, id])].join(",");

export default function WiringPage({ tab, space, setParams, open, visible }: PageProps) {
  const [settings] = useSettings();
  const ready = omegastarReady(settings);
  const call = omegastarCall;
  // A URL, key or sign-in saved in Settings loads again, as on Sites.
  const conn = `${ready}|${settings?.omegastar.url ?? ""}|${settings?.secrets.omegastarKey ?? false}|${settings?.secrets.omegastarToken ?? false}`;
  const p = tab.page.params ?? {};
  const [sites, setSites] = useState<Site[] | null>(null);
  const [wired, setWired] = useState<string | null>(null);
  const [data, setData] = useState<WiringData | null>(null);
  const [error, setError] = useState<ConnectError | null>(null);
  const [loading, setLoading] = useState(false);
  const [reloads, setReloads] = useState(0);
  const [readAt, setReadAt] = useState<string | null>(null);
  const siteId = [p.site, wired].find((id) => id && sites?.some((s) => s.id === id)) ?? sites?.[0]?.id ?? null;
  const site = sites?.find((s) => s.id === siteId) ?? null;

  useEffect(() => {
    setData(null);
    setReadAt(null);
    if (!ready) return setSites(null);
    let alive = true;
    setError(null);
    Promise.all([loadSites(call), newestWiredSite(call).catch(() => null)]).then(
      ([s, w]) => alive && (setSites(s), setWired(w)),
      (e) => alive && (setError(asConnectError(e)), setSites([])),
    );
    return () => {
      alive = false;
    };
  }, [call, reloads, conn]);

  useEffect(() => {
    if (!ready || !site || !visible) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = async () => {
      setLoading(true);
      try {
        const next = await loadWiring(site, call);
        if (alive) { setData(next); setError(null); setReadAt(new Date().toISOString()); }
      } catch (e) {
        if (alive) setError(asConnectError(e));
      } finally {
        if (alive) { setLoading(false); timer = setTimeout(refresh, 10_000); }
      }
    };
    void refresh();
    return () => { alive = false; clearTimeout(timer); };
  }, [call, ready, site, reloads, conn, visible]);

  const current = data && data.site.id === siteId ? data : null;
  const rows = useMemo(() => (current ? toRows(current) : []), [current]);
  const plane = (PLANES.some((x) => x.id === p.plane) ? p.plane : defaultPlane(rows)) as Plane;
  const shown = useMemo(() => rows.filter((r) => inPlane(r, plane)), [rows, plane]);
  const expanded = useMemo(() => ids(p.open), [p.open]);
  const graph = useMemo(() => layout(shown, current?.fls ?? [], expanded), [shown, current, expanded]);
  const bom = useMemo(() => bomView(current?.bom ?? null), [current]);
  const selected = rows.find((r) => r.id === p.conn) ?? null;
  const select = (id: string) => setParams({ conn: p.conn === id ? "" : id });

  return (
    <div className="page cm st wr">
      <div className="toolbar">
        <Cable size={16} className="cm-ico" />
        <span className="title">Wiring &amp; cables</span>
        <div className="spacer" />
        {ready ? (
          <span className="pill ok cm-mode">Live · Omegastar {omegastarHost(settings)}</span>
        ) : (
          <span className="pill warn cm-mode">Needs Omegastar</span>
        )}
        <button className="btn ghost" onClick={() => setReloads((n) => n + 1)} aria-label="Refresh">
          <RefreshCw className={loading ? "cm-spin" : undefined} /> Refresh
        </button>
      </div>

      <div className="cm-scroll">
        <div className="page-pad cm-pad st-pad wr-pad">
          <div className="page-head">
            <div>
              <div className="eyebrow">{space.name}</div>
              <h1>Wiring &amp; cables</h1>
              <p className="sub">Network, power and materials together: recorded cable operations alongside the versioned wiring design.</p>
            </div>
          </div>

          {error && <ErrorBox error={error} onRetry={() => setReloads((n) => n + 1)} />}
          {current && readAt && <p className="wr-quiet" role="status">{error ? "Last successful read" : "Cable operations read"} {new Date(readAt).toLocaleTimeString()} · refreshes every 10 s while this tab is visible{error ? " · displayed records may be stale" : ""}.</p>}

          {!ready ? (
            settings && <SignIn line={signInLine(settings)} />
          ) : sites === null ? (
            <div className="card muted">Loading sites…</div>
          ) : sites.length === 0 && !error ? (
            <div className="card st-empty">
              <h2>No sites in Omegastar yet</h2>
              <p className="muted">Cable runs belong to a site. Once a site has connections, they show here.</p>
            </div>
          ) : (
            <>
              <SitePicker sites={sites} siteId={siteId} onPick={(id) => setParams({ site: id, conn: "", plane: "", open: "", groups: "" })} />
              {current && <EvidenceCard load={current.evidence} connections={current.connections} onRecord={(id) => open({ kind: "os.entity", params: { type: "document", id } })} />}
              {!current ? (
                <div className="card muted">{error ? "Cable records could not be loaded. Retry above." : "Loading runs…"}</div>
              ) : rows.length === 0 ? (
                <div className="card st-empty">
                  <h2>No cable runs at {current.site.name}</h2>
                  <p className="muted">Runs are planned into Omegastar from a cable schedule or a wiring model.</p>
                </div>
              ) : (
                <>
                  <Lead rows={rows} truncated={current.truncated} />
                  <Diagram
                    graph={graph}
                    rows={shown}
                    all={rows}
                    plane={plane}
                    selected={selected?.id ?? null}
                    onPlane={(x) => setParams({ plane: x, open: "", conn: "" })}
                    onSelect={select}
                    onToggle={(id) => setParams({ open: toggle(expanded, id) })}
                    onCollapse={() => setParams({ open: "" })}
                    onUnit={(fl) => open({ kind: "deploy.unit", params: { fl } })}
                  />
                  {selected && <Inspector row={selected} onClose={() => setParams({ conn: "" })} onRecord={(type, id) => open({ kind: "os.entity", params: { type, id } })} />}
                  <RunsTable
                    rows={shown}
                    plane={plane}
                    open={ids(p.groups)}
                    selected={selected?.id ?? null}
                    onGroup={(id) => setParams({ groups: toggle(ids(p.groups), id) })}
                    onSelect={select}
                  />
                  <BomCard bom={bom} error={current.bomError} siteCode={current.site.code} />
                </>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function ErrorBox({ error, onRetry }: { error: ConnectError; onRetry(): void }) {
  return (
    <div className="cm-error st-error" role="alert">
      <div className="cm-error-head">
        <strong>{/^[a-z]+(\s|$)/.test(error.message) ? cap(error.message) : error.message}</strong>
        <span className="cm-code">
          {error.status ? `${error.status} · ` : ""}
          {error.code}
        </span>
      </div>
      {error.hint && <p className="cm-hint">{error.hint}</p>}
      <div className="cm-error-actions">
        <button className="btn" onClick={onRetry}>
          <RotateCcw /> Retry
        </button>
        <button className="btn ghost" onClick={() => openSettings()}>
          <Settings2 /> Settings › Connections
        </button>
      </div>
    </div>
  );
}

/** Not signed in (or no key): say so; the page has no other source than Omegastar. */
function SignIn({ line }: { line: string }) {
  return (
    <div className="card st-empty" role="status">
      <h2>Not connected to Omegastar</h2>
      <p className="muted">{line}</p>
      <div className="cm-error-actions">
        <button className="btn" onClick={() => openSettings("account")}>
          <Settings2 /> Sign in (Settings › Account)
        </button>
        <button className="btn ghost" onClick={() => openSettings()}>
          Settings › Connections
        </button>
      </div>
    </div>
  );
}

function SitePicker({ sites, siteId, onPick }: { sites: Site[]; siteId: string | null; onPick(id: string): void }) {
  return (
    <div className="st-sites wr-sites" role="radiogroup" aria-label="Site">
      {sites.map((s) => (
        <button
          key={s.id}
          role="radio"
          aria-checked={s.id === siteId}
          className={`st-site${s.id === siteId ? " on" : ""}`}
          onClick={() => onPick(s.id)}
          title={s.name}
        >
          <span className="st-site-name">{s.name}</span>
          <span className="wr-code">{s.code}</span>
        </button>
      ))}
    </div>
  );
}

/** One sentence, the lifecycle as one bar, and the caveats once. */
function Lead({ rows, truncated }: { rows: ConnectionRow[]; truncated: string[] }) {
  const steps = progress(rows);
  const total = Math.max(
    1,
    steps.reduce((n, s) => n + s.runs, 0),
  );
  return (
    <section className="card wr-lead" aria-label="Summary">
      <p className="wr-sentence">{wiringSentence(rows)}</p>
      <div className="wr-bar" role="img" aria-label={steps.map((s) => `${s.runs} ${s.status}`).join(", ")}>
        {steps.map((s) => s.runs > 0 && <i key={s.status} data-s={s.status} style={{ width: `${(s.runs / total) * 100}%` }} />)}
      </div>
      <div className="wr-bar-legend">
        {steps.map((s, i) => (
          <span key={s.status} data-s={s.status} className={s.runs ? undefined : "zero"}>
            {i > 0 && <span className="wr-arrow">→</span>}
            <i aria-hidden /> {cap(s.status)} {s.runs}
          </span>
        ))}
      </div>
      <p className="wr-quiet">
        {caveatLine(rows)}
        {truncated.length > 0 && ` Partial view: more ${truncated.join(" and ")} exist beyond the 20,000-row safety limit. The site BOM is server-computed.`}
      </p>
    </section>
  );
}

interface Tip {
  edge: GEdge;
  x: number;
  y: number;
}

interface DiagramProps {
  graph: Graph;
  rows: ConnectionRow[];
  all: ConnectionRow[];
  plane: Plane;
  selected: string | null;
  onPlane(p: Plane): void;
  onSelect(id: string): void;
  onToggle(nodeId: string): void;
  onCollapse(): void;
  onUnit(flId: string): void;
}

function Diagram({ graph, rows, all, plane, selected, onPlane, onSelect, onToggle, onCollapse, onUnit }: DiagramProps) {
  const [tip, setTip] = useState<Tip | null>(null);
  const [node, setNode] = useState<string | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const byId = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows]);
  const nodes = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n])), [graph]);
  const focus = tip?.edge.id ?? graph.edges.find((e) => selected && e.runs.includes(selected))?.id ?? null;
  const lit = (e: GEdge) => (node ? e.from === node || e.to === node : focus ? e.id === focus : true);
  const dim = !!(node || focus);
  const near = new Set(graph.edges.filter((e) => dim && lit(e)).flatMap((e) => [e.from, e.to]));
  if (node) near.add(node);
  const place = (ev: MouseEvent, edge: GEdge) => {
    const b = wrap.current?.getBoundingClientRect();
    if (!b) return;
    const x = ev.clientX - b.left,
      y = ev.clientY - b.top;
    setTip({ edge, x: x > b.width - 340 ? Math.max(4, x - 334) : x + 14, y: y > b.height - 90 ? y - 82 : y + 12 });
  };
  // A bundle of runs opens its folded ends; a single run is selected.
  const clickEdge = (e: GEdge) => {
    if (e.runs.length === 1) return onSelect(e.runs[0]);
    for (const id of [e.from, e.to]) if (nodes.get(id)?.expandable) onToggle(id);
  };
  const counts = Object.fromEntries(PLANES.map((x) => [x.id, all.filter((r) => inPlane(r, x.id)).length]));
  const anyOpen = graph.nodes.some((n) => n.expanded);
  return (
    <section className="card wr-graph-card" aria-label="Wiring diagram">
      <div className="wr-card-head">
        <div className="cm-seg wr-planes" role="tablist" aria-label="Plane">
          {PLANES.filter((x) => x.id === "all" || counts[x.id] > 0).map((x) => (
            <button key={x.id} role="tab" aria-selected={plane === x.id} className={`btn ghost${plane === x.id ? " on" : ""}`} onClick={() => onPlane(x.id)}>
              {x.label} <span className="wr-n">{counts[x.id]}</span>
            </button>
          ))}
        </div>
        <span className="muted wr-hint">Click a unit to open it; hover a line for its runs.</span>
        {anyOpen && (
          <button className="btn ghost wr-collapse" onClick={onCollapse}>
            Fold all
          </button>
        )}
      </div>
      <div className="wr-graph-frame" ref={wrap} onMouseLeave={() => (setTip(null), setNode(null))}>
        <div className="wr-graph">
          <svg
            width={graph.width}
            height={graph.height}
            viewBox={`0 0 ${graph.width} ${graph.height}`}
            role="img"
            aria-label={`${rows.length} runs between ${graph.nodes.length} places; the table below lists them`}
          >
            {graph.columns.map((c) => (
              <text key={c.id} className="wr-col" x={c.x} y={14}>
                {c.label}
              </text>
            ))}
            <g className="wr-edges">
              {graph.edges.map((e) => (
                <g key={e.id} className={`wr-edge${lit(e) && dim ? " lit" : ""}${dim && !lit(e) ? " dim" : ""}`} data-cls={e.cls}>
                  <path className="wr-line" d={e.d} />
                  <path className="wr-hit" d={e.d} onMouseMove={(ev) => place(ev, e)} onMouseLeave={() => setTip(null)} onClick={() => clickEdge(e)} />
                  {e.runs.length > 1 && (
                    <g className="wr-badge" transform={`translate(${e.mid[0]} ${e.mid[1]})`} aria-hidden>
                      <rect x={-11} y={-8} width={22} height={16} rx={8} />
                      <text y={4}>{e.runs.length}</text>
                    </g>
                  )}
                </g>
              ))}
            </g>
            <g className="wr-nodes">
              {graph.nodes.map((n) => (
                <NodeBox key={n.id} n={n} dim={dim && !near.has(n.id)} onHover={setNode} onToggle={onToggle} onUnit={onUnit} />
              ))}
            </g>
          </svg>
        </div>
        {tip && <EdgeTip tip={tip} nodes={nodes} rows={byId} />}
      </div>
      <Legend />
    </section>
  );
}

const isUnit = (n: GNode) => n.kind === "slot" || n.kind === "p3_slot";

function NodeBox({
  n,
  dim,
  onHover,
  onToggle,
  onUnit,
}: {
  n: GNode;
  dim: boolean;
  onHover(id: string | null): void;
  onToggle(id: string): void;
  onUnit(flId: string): void;
}) {
  const badge = n.members > 1 ? `${n.members} units` : n.inner > 0 ? `${n.inner} run${n.inner === 1 ? "" : "s"}` : null;
  const clickable = n.expandable || n.expanded;
  const name = n.name.length > (badge ? 15 : 22) ? `${n.name.slice(0, badge ? 14 : 21)}…` : n.name;
  return (
    <g
      className={`wr-node${dim ? " dim" : ""}${clickable ? " can" : ""}${n.expanded ? " open" : ""}`}
      transform={`translate(${n.x} ${n.y - NODE_H / 2})`}
      onMouseEnter={() => onHover(n.id)}
      onMouseLeave={() => onHover(null)}
      onClick={() => (clickable ? onToggle(n.id) : isUnit(n) && onUnit(n.id))}
    >
      <title>{`${n.name}\n${n.code}${n.expandable ? "\nClick to open" : n.expanded ? "\nClick to fold" : ""}`}</title>
      <rect width={NODE_W} height={NODE_H} rx={6} />
      <text className="wr-node-name" x={9} y={14}>
        {name}
      </text>
      <text className="wr-node-code" x={9} y={26}>
        {n.short.length > 24 ? `${n.short.slice(0, 23)}…` : n.short}
      </text>
      {isUnit(n) && (
        <g className="wr-node-open" transform={`translate(${NODE_W - 16} 3)`} onClick={(e) => (e.stopPropagation(), onUnit(n.id))}>
          <title>Open this unit</title>
          <rect width={13} height={13} rx={3} />
          <text x={6.5} y={10}>
            ↗
          </text>
        </g>
      )}
      {badge && (
        <g transform={`translate(${NODE_W - (isUnit(n) ? 20 : 8)} ${NODE_H / 2 + 3})`}>
          <text className="wr-node-badge" textAnchor="end" y={4}>
            {badge}
            {n.expandable ? " ›" : ""}
          </text>
        </g>
      )}
    </g>
  );
}

function EdgeTip({ tip, nodes, rows }: { tip: Tip; nodes: Map<string, GNode>; rows: Map<string, ConnectionRow> }) {
  const e = tip.edge;
  const runs = e.runs.map((id) => rows.get(id)).filter((r): r is ConnectionRow => !!r);
  const metres = runs.reduce((n, r) => n + r.lengthM, 0);
  const one = runs.length === 1 ? runs[0] : null;
  return (
    <div className="wr-tip" style={{ left: tip.x, top: tip.y }} role="tooltip">
      <div className="wr-tip-head">
        <i className="wr-swatch" data-cls={e.cls} aria-hidden />
        {CLASS_LABEL[e.cls] ?? e.cls} · {runs.length === 1 ? "1 run" : `${runs.length} runs`} · {fmtM(metres)}
      </div>
      <div>
        {nodes.get(e.from)?.name} → {nodes.get(e.to)?.name}
      </div>
      {one ? (
        <div className="muted">
          {one.from.label}
          {one.from.port && ` (${one.from.port})`} → {one.to.label}
          {one.to.port && ` (${one.to.port})`} · {one.status}
        </div>
      ) : (
        <div className="muted">Click to open the units at its ends.</div>
      )}
    </div>
  );
}

function Legend() {
  return (
    <div className="wr-legend" aria-hidden>
      {Object.entries(CLASS_LABEL).map(([cls, label]) => (
        <span key={cls} data-cls={cls}>
          <svg width="26" height="8">
            <path className="wr-line" d="M1 4 H25" />
          </svg>
          {label}
        </span>
      ))}
    </div>
  );
}

function Inspector({ row, onClose, onRecord }: { row: ConnectionRow; onClose(): void; onRecord(type: string, id: string): void }) {
  // [label, value, code under it]
  const facts: [string, string | null, string | null][] = [
    ["From", `${row.from.label}${row.from.port ? ` · ${row.from.port}` : ""}`, row.from.code],
    ["To", `${row.to.label}${row.to.port ? ` · ${row.to.port}` : ""}`, row.to.code],
    ["Cable", `${CLASS_LABEL[row.cls] ?? row.cls} · ${partLabel(row)}`, row.spec],
    ["Length", `${fmtM(row.lengthM)}, ${row.sourceStatus}`, null],
    ["Status", cap(row.status), null],
    ["Plane", row.plane === "network" && row.cls === "control" ? "Network (copper Ethernet stored as control)" : row.plane, null],
    ["Lot", row.lotId, null],
    ["Test evidence", row.testBlobId ?? (row.status === "tested" ? "No test blob linked" : "Not recorded"), null],
    ["Scenario", row.scenario ? `${row.scenario}${row.simulated ? " (simulated)" : ""}` : row.simulated ? "simulated" : null, null],
    ["Trenches", row.trenches.join(", ") || null, null],
  ];
  return (
    <section className="card wr-inspect" aria-label={`Run ${row.code}`}>
      <div className="wr-card-head">
        <h2>
          <i className="wr-swatch" data-cls={row.cls} aria-hidden /> {row.from.label} → {row.to.label}
        </h2>
        <button className="btn ghost icon" aria-label="Close" onClick={onClose}>
          <X />
        </button>
      </div>
      <dl className="st-facts wr-facts">
        {facts
          .filter(([, v]) => v)
          .map(([k, v, code]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>
                {v}
                {code && <span className="wr-code">{code}</span>}
              </dd>
            </div>
          ))}
      </dl>
      <p className="wr-quiet">Run {row.code}</p>
      <div className="cm-error-actions">
        <button className="btn ghost" onClick={() => onRecord("connection", row.id)}>Open cable operation record</button>
        {row.lotId && <button className="btn ghost" onClick={() => onRecord("lot", row.lotId!)}>Open cable lot</button>}
      </div>
    </section>
  );
}

interface TableProps {
  rows: ConnectionRow[];
  plane: Plane;
  open: Set<string>;
  selected: string | null;
  onGroup(id: string): void;
  onSelect(id: string): void;
}

/** "Unit C0 · Hive 5" inside Unit C0's group is just "Hive 5". */
const inGroup = (label: string, group: string) => (label.startsWith(`${group} · `) ? label.slice(group.length + 3) : label);

/** One row per unit (folded), opening to its runs; a run only says what the header doesn't (a planned run shows no status). */
function RunsTable({ rows, plane, open, selected, onGroup, onSelect }: TableProps) {
  const groups = groupRuns(rows);
  return (
    <section className="card wr-table-card" aria-label="Cable runs">
      <div className="wr-card-head">
        <h2>Runs by unit</h2>
        <span className="muted">
          {rows.length} {plane === "all" ? "" : `${PLANES.find((x) => x.id === plane)!.label.toLowerCase()} `}runs ·{" "}
          {fmtLength(rows.reduce((n, r) => n + r.lengthM, 0))}
        </span>
      </div>
      <table className="table wr-table">
        <thead>
          <tr>
            <th className="wr-c-x" aria-label="Open" />
            <th>Where</th>
            <th className="wr-c-cls">Cable</th>
            <th className="num wr-c-len">Length</th>
            <th className="wr-c-st">Status</th>
          </tr>
        </thead>
        <tbody>
          {groups.map((g) => {
            const isOpen = open.has(g.id);
            return (
              <Fragment key={g.id}>
                <tr className={`wr-group${isOpen ? " open" : ""}`} onClick={() => onGroup(g.id)} aria-expanded={isOpen}>
                  <td className="wr-c-x">
                    <ChevronRight size={14} className="wr-chev" />
                  </td>
                  <td>
                    <span className="wr-group-name">{g.label}</span>
                    {g.code && <span className="wr-code">{g.code}</span>}
                  </td>
                  <td className="wr-c-cls">
                    <span className="wr-mix">
                      {g.classes.map((c) => (
                        <span key={c.cls} className="wr-cls" data-cls={c.cls} title={CLASS_LABEL[c.cls] ?? c.cls}>
                          <i className="wr-swatch" aria-hidden />
                          {c.runs}
                        </span>
                      ))}
                    </span>
                  </td>
                  <td className="num">{fmtM(g.metres)}</td>
                  <td className="wr-c-st muted">{g.rows.length === 1 ? "1 run" : `${g.rows.length} runs`}</td>
                </tr>
                {isOpen &&
                  sortRows(g.rows, "from").map((r) => (
                    <tr key={r.id} className={`wr-row${r.id === selected ? " sel" : ""}`} onClick={() => onSelect(r.id)} aria-selected={r.id === selected}>
                      <td className="wr-c-x" />
                      <td className="wr-ends">
                        {inGroup(r.from.label, g.label)} <span className="muted">→</span> {inGroup(r.to.label, g.label)}
                        {exceptions(r).length > 0 && <span className="wr-exc">{exceptions(r).join(" · ")}</span>}
                      </td>
                      <td className="wr-c-cls">
                        <span className="wr-cls" data-cls={r.cls}>
                          <i className="wr-swatch" aria-hidden />
                          {CLASS_LABEL[r.cls] ?? r.cls}
                        </span>
                      </td>
                      <td className="num">{fmtM(r.lengthM)}</td>
                      <td className="wr-c-st">
                        {r.status !== "planned" && (
                          <span className="st-chip" data-s={r.status}>
                            <i aria-hidden />
                            {r.status}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

function BomCard({ bom, error, siteCode }: { bom: ReturnType<typeof bomView>; error: string | null; siteCode: string }) {
  if (!bom)
    return (
      <section className="card wr-bom" aria-label="Cable to buy">
        <h2>Cable to buy</h2>
        <p className="muted">{error ? `The site BOM didn't load: ${error}` : "This Omegastar has no site BOM yet."}</p>
      </section>
    );
  const pending = bom.runs.every((l) => !l.part_id);
  return (
    <section className="card wr-bom" aria-label="Cable to buy">
      <div className="wr-card-head">
        <h2>Cable to buy</h2>
        <span className="muted">
          {fmtLength(bom.metres)} from the runs{bom.pulled ? `, ${fmtLength(bom.pulled)} pulled` : ""}
          {pending ? "; part numbers come once electrical design picks each cable" : ""}
        </span>
      </div>
      <table className="table wr-bom-table">
        <thead>
          <tr>
            <th>Cable</th>
            <th className="num">Runs</th>
            <th className="num">Length</th>
            <th className="num">Pulled</th>
          </tr>
        </thead>
        <tbody>
          {bom.runs.map((l, i) => (
            <tr key={`${l.part_id ?? l.cable_class}-${i}`}>
              <td>
                <span className="wr-cls" data-cls={l.cable_class ?? ""}>
                  <i className="wr-swatch" aria-hidden />
                  {CLASS_LABEL[l.cable_class ?? ""] ?? l.cable_class ?? "—"}
                </span>
                {l.part_id ? <span className="wr-code">{l.label}</span> : !pending && <span className="wr-pending">{SPEC_PENDING}</span>}
              </td>
              <td className="num">{l.runs}</td>
              <td className="num">{fmtM(l.qty)}</td>
              <td className="num">{fmtM(l.pulled_m)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <details className="wr-kit">
        <summary>
          Site kit list{bom.kit.length ? ` (${bom.kit.length} lines from ${siteCode}-BOS)` : ": no released kit"} <ArrowRight size={12} />
        </summary>
        {bom.kit.length > 0 && (
          <table className="table wr-bom-table">
            <tbody>
              {bom.kit.map((l, i) => (
                <tr key={`${l.part_id}-${i}`}>
                  <td className="mono">{l.part_number ?? l.part_id?.slice(0, 8) ?? "—"}</td>
                  <td className="num">
                    {l.qty.toLocaleString("en-US")} {l.uom}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {bom.slots.map((s) => (
          <p key={s.part_id} className="wr-quiet">
            Slots for {s.part_number}: {s.planned} planned, {s.installed} installed{s.mismatched ? `, ${s.mismatched} holding another part` : ""}.
          </p>
        ))}
      </details>
    </section>
  );
}
