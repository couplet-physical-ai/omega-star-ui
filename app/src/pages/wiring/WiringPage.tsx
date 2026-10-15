// Deployment › Wiring & cables: one site's cable runs from Omegastar (deploy.connections) as a
// node-link diagram and a sortable table, with summary chips by class and lifecycle and the site's
// BOM roll-up. Every run says where its numbers come from (source_status), whether it was
// simulated, and its scenario; a run without a cable part says the spec is pending, never a guess.

import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { ArrowDown, ArrowUp, Cable, RefreshCw, RotateCcw, Settings2, X } from "lucide-react";
import { useSettings } from "../../shell/agent/store";
import { asConnectError, type ConnectError } from "../../omega/connect";
import type { Site } from "../commission/contract";
import { omegastarHost } from "../sheets/inventory/omegastar";
import type { PageProps } from "../types";
import {
  CLASS_LABEL,
  LIFECYCLE,
  SORT_KEYS,
  SPEC_PENDING,
  bomView,
  filterRows,
  fmtM,
  loadSites,
  loadWiring,
  newestWiredSite,
  omegastarCall,
  partLabel,
  sortRows,
  summarise,
  toRows,
  wiringMode,
  type ConnectionRow,
  type SortKey,
  type WiringData,
} from "./data";
import { demoCall } from "./demo";
import { NODE_H, NODE_W, layout, type Graph } from "./graph";
import "../commission/commission.css";
import "../commission/sites.css";
import "./wiring.css";

const openSettings = () => dispatchEvent(new CustomEvent("omega:open-settings", { detail: { section: "connections" } }));
const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const COLUMNS: { key: SortKey; label: string; cls?: string }[] = [
  { key: "from", label: "From → to" },
  { key: "class", label: "Class", cls: "wr-c-cls" },
  { key: "status", label: "Status", cls: "wr-c-st" },
  { key: "length", label: "Length", cls: "wr-c-len" },
  { key: "part", label: "Cable", cls: "wr-c-part" },
  { key: "scenario", label: "Scenario", cls: "wr-c-sc" },
];

export default function WiringPage({ tab, space, setParams, visible }: PageProps) {
  const [settings] = useSettings();
  const mode = wiringMode(settings);
  const call = mode === "live" ? omegastarCall : demoCall;
  // A URL or key saved in Settings › Connections loads again, as on Sites.
  const conn = mode === "live" ? `${settings?.omegastar.url ?? ""}|${settings?.secrets.omegastarKey ?? false}` : "demo";
  const p = tab.page.params ?? {};
  const [sites, setSites] = useState<Site[] | null>(null);
  const [wired, setWired] = useState<string | null>(null);
  const [data, setData] = useState<WiringData | null>(null);
  const [error, setError] = useState<ConnectError | null>(null);
  const [loading, setLoading] = useState(false);
  const [reloads, setReloads] = useState(0);
  const siteId = [p.site, wired].find((id) => id && sites?.some((s) => s.id === id)) ?? sites?.[0]?.id ?? null;
  const site = sites?.find((s) => s.id === siteId) ?? null;

  const seen = useRef(false);
  useEffect(() => {
    if (visible && seen.current) setReloads((n) => n + 1);
    seen.current = true;
  }, [visible]);

  useEffect(() => {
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
    if (!site) return;
    let alive = true;
    setLoading(true);
    loadWiring(site, call).then(
      (d) => alive && (setData(d), setError(null), setLoading(false)),
      (e) => alive && (setError(asConnectError(e)), setLoading(false)),
    );
    return () => {
      alive = false;
    };
  }, [call, site, reloads, conn]);

  const current = data && data.site.id === siteId ? data : null;
  const rows = useMemo(() => (current ? toRows(current) : []), [current]);
  const summary = useMemo(() => summarise(rows), [rows]);
  const shown = useMemo(() => filterRows(rows, { cls: p.cls || null, status: p.status || null }), [rows, p.cls, p.status]);
  const sortKey = (SORT_KEYS as readonly string[]).includes(p.sort) ? (p.sort as SortKey) : "from";
  const sorted = useMemo(() => sortRows(shown, sortKey, p.desc === "1"), [shown, sortKey, p.desc]);
  const graph = useMemo(() => layout(shown), [shown]);
  const bom = useMemo(() => bomView(current?.bom ?? null), [current]);
  const selected = rows.find((r) => r.id === p.conn) ?? null;
  const select = (id: string) => setParams({ conn: p.conn === id ? "" : id });

  return (
    <div className="page cm st wr">
      <div className="toolbar">
        <Cable size={16} className="cm-ico" />
        <span className="title">Wiring &amp; cables</span>
        <div className="spacer" />
        {mode === "demo" ? (
          <span className="pill warn cm-mode" title="A capture of the devbox Omegastar, not a live read">
            Demo
          </span>
        ) : (
          <span className="pill ok cm-mode">Live · Omegastar {omegastarHost(settings)}</span>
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
              <p className="sub">Each site's cable runs in Omegastar: where they go, what they carry, how far along they are, and the cable they add up to.</p>
            </div>
          </div>

          {mode === "demo" && (
            <p className="cm-demo-note wr-note" role="note">
              <i className="cm-dot" aria-hidden />
              <span>
                <b>Demo:</b> a capture of the devbox Omegastar (two simulated sites, trimmed). Add Omegastar's URL and key in Settings › Connections to read
                your own.
              </span>
            </p>
          )}

          {error && <ErrorBox error={error} onRetry={() => setReloads((n) => n + 1)} />}

          {sites === null ? (
            <div className="card muted">Loading sites…</div>
          ) : sites.length === 0 && !error ? (
            <div className="card st-empty">
              <h2>No sites in Omegastar yet</h2>
              <p className="muted">Cable runs belong to a site. Once a site has connections, they show here.</p>
            </div>
          ) : (
            <>
              <SitePicker sites={sites} siteId={siteId} onPick={(id) => setParams({ site: id, conn: "", cls: "", status: "" })} />
              {!current ? (
                <div className="card muted">Loading runs…</div>
              ) : rows.length === 0 ? (
                <div className="card st-empty">
                  <h2>No cable runs at {current.site.name}</h2>
                  <p className="muted">Runs are planned into Omegastar from the cable schedule or a wiring model (POST /api/v1/connections).</p>
                </div>
              ) : (
                <>
                  <Provenance summary={summary} truncated={current.truncated} />
                  <Chips summary={summary} cls={p.cls || ""} status={p.status || ""} setParams={setParams} />
                  <Diagram graph={graph} rows={shown} selected={selected?.id ?? null} onSelect={select} />
                  {selected && <Inspector row={selected} onClose={() => setParams({ conn: "" })} />}
                  <section className="card wr-table-card" aria-label="Cable runs">
                    <div className="wr-card-head">
                      <h2>Runs</h2>
                      <span className="muted">
                        {shown.length === rows.length ? `${rows.length}` : `${shown.length} of ${rows.length}`} ·{" "}
                        {fmtM(shown.reduce((s, r) => s + r.lengthM, 0))}
                      </span>
                    </div>
                    <RunsTable rows={sorted} sortKey={sortKey} desc={p.desc === "1"} selected={selected?.id ?? null} onSelect={select} setParams={setParams} />
                  </section>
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
        <button className="btn ghost" onClick={openSettings}>
          <Settings2 /> Settings › Connections
        </button>
      </div>
    </div>
  );
}

function SitePicker({ sites, siteId, onPick }: { sites: Site[]; siteId: string | null; onPick(id: string): void }) {
  return (
    <div className="st-sites" role="radiogroup" aria-label="Site">
      {sites.map((s) => (
        <button
          key={s.id}
          role="radio"
          aria-checked={s.id === siteId}
          className={`st-site${s.id === siteId ? " on" : ""}`}
          onClick={() => onPick(s.id)}
          title={s.name}
        >
          <span className="st-site-top">
            <span className="st-site-name">{s.name}</span>
            {s.status && <span className="st-site-status">{s.status}</span>}
          </span>
          <span className="st-site-meta">
            <span className="mono">{s.code}</span>
          </span>
        </button>
      ))}
    </div>
  );
}

/** Where the numbers come from: simulated or not, the scenario tags, how lengths were got, open specs. */
function Provenance({ summary, truncated }: { summary: ReturnType<typeof summarise>; truncated: string[] }) {
  const sources = Object.entries(summary.sourceStatuses).sort((a, b) => b[1] - a[1]);
  return (
    <div className="wr-prov" aria-label="Where this data comes from">
      {summary.simulated > 0 && (
        <span className="pill warn" title="route.simulated on these runs">
          Simulated · {summary.simulated === summary.runs ? "all" : `${summary.simulated} of ${summary.runs}`} runs
        </span>
      )}
      {summary.scenarios.map((s) => (
        <span key={s} className="st-tag" title="scenario tag">
          {s}
        </span>
      ))}
      {sources.map(([s, n]) => (
        <span key={s} className="pill" title="source_status of length and route">
          Lengths {s}
          {sources.length > 1 ? ` · ${n}` : ""}
        </span>
      ))}
      {summary.specPending > 0 && (
        <span className="pill" title="Runs with no cable part yet">
          {summary.specPending === summary.runs ? "All" : summary.specPending} {SPEC_PENDING}
        </span>
      )}
      {truncated.length > 0 && <span className="pill bad">Showing the first 5,000 {truncated.join(" and ")}</span>}
    </div>
  );
}

function Chips({ summary, cls, status, setParams }: { summary: ReturnType<typeof summarise>; cls: string; status: string; setParams: PageProps["setParams"] }) {
  const removed = summary.statuses.removed ?? 0;
  return (
    <div className="wr-chips">
      <div className="st-filter" role="group" aria-label="Cable class">
        {summary.classes.map((c) => (
          <button
            key={c.cls}
            className={`st-f wr-f${cls === c.cls ? " on" : ""}`}
            data-cls={c.cls}
            aria-pressed={cls === c.cls}
            disabled={c.runs === 0}
            onClick={() => setParams({ cls: cls === c.cls ? "" : c.cls, conn: "" })}
            title={c.runs ? `${c.runs} runs · ${fmtM(c.metres)}` : "No runs of this class"}
          >
            <i className="wr-swatch" aria-hidden />
            {CLASS_LABEL[c.cls] ?? c.cls} <span>{c.runs}</span>
            {c.runs > 0 && <span className="wr-m">{fmtM(c.metres)}</span>}
          </button>
        ))}
      </div>
      <div className="st-filter wr-life" role="group" aria-label="Status">
        {[...LIFECYCLE, ...(removed ? ["removed"] : [])].map((s, i) => (
          <span key={s} className="wr-step">
            {i > 0 && (
              <span className="wr-arrow" aria-hidden>
                →
              </span>
            )}
            <button
              className={`st-f${status === s ? " on" : ""}`}
              data-s={s}
              aria-pressed={status === s}
              onClick={() => setParams({ status: status === s ? "" : s, conn: "" })}
            >
              <i aria-hidden />
              {cap(s)} <span>{summary.statuses[s] ?? 0}</span>
            </button>
          </span>
        ))}
      </div>
    </div>
  );
}

interface Tip {
  id: string;
  x: number;
  y: number;
}

function Diagram({ graph, rows, selected, onSelect }: { graph: Graph; rows: ConnectionRow[]; selected: string | null; onSelect(id: string): void }) {
  const [tip, setTip] = useState<Tip | null>(null);
  const [node, setNode] = useState<string | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const byId = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows]);
  const focus = tip?.id ?? selected;
  const lit = (e: { id: string; from: string; to: string }) => (node ? e.from === node || e.to === node : focus ? e.id === focus : true);
  const dim = !!(node || focus);
  const near = new Set(graph.edges.filter((e) => (node ? lit(e) : e.id === focus)).flatMap((e) => [e.from, e.to]));
  // The tip sits in the frame around the scroller, kept inside it (left of the pointer near the right edge, above it near the foot).
  const place = (ev: MouseEvent, id: string) => {
    const b = wrap.current?.getBoundingClientRect();
    if (!b) return;
    const x = ev.clientX - b.left,
      y = ev.clientY - b.top;
    setTip({ id, x: x > b.width - 380 ? Math.max(4, x - 374) : x + 14, y: y > b.height - 100 ? y - 92 : y + 12 });
  };
  const tipRow = tip ? byId.get(tip.id) : null;
  return (
    <section className="card wr-graph-card" aria-label="Wiring diagram">
      <div className="wr-card-head">
        <h2>Diagram</h2>
        <span className="muted">Functional locations by role, runs coloured by class. Hover a run for its numbers; click to select it.</span>
      </div>
      <div className="wr-graph-frame" ref={wrap} onMouseLeave={() => (setTip(null), setNode(null))}>
        <div className="wr-graph">
          <svg
            width={graph.width}
            height={graph.height}
            viewBox={`0 0 ${graph.width} ${graph.height}`}
            role="img"
            aria-label={`${graph.edges.length} runs between ${graph.nodes.length} functional locations; the table below lists them`}
          >
            {graph.columns.map((c) => (
              <text key={c.id} className="wr-col" x={c.x} y={14}>
                {c.label}
              </text>
            ))}
            <g className="wr-edges">
              {graph.edges.map((e) => (
                <g
                  key={e.id}
                  className={`wr-edge${lit(e) && dim ? " lit" : ""}${dim && !lit(e) ? " dim" : ""}${e.id === selected ? " sel" : ""}`}
                  data-cls={e.cls}
                >
                  <path className="wr-line" d={e.d} />
                  <path className="wr-hit" d={e.d} onMouseMove={(ev) => place(ev, e.id)} onMouseLeave={() => setTip(null)} onClick={() => onSelect(e.id)} />
                </g>
              ))}
            </g>
            <g className="wr-nodes">
              {graph.nodes.map((n) => (
                <g
                  key={n.id}
                  className={`wr-node${dim && !near.has(n.id) ? " dim" : ""}`}
                  transform={`translate(${n.x} ${n.y - NODE_H / 2})`}
                  onMouseEnter={() => setNode(n.id)}
                  onMouseLeave={() => setNode(null)}
                >
                  <title>{`${n.code} · ${n.kind}`}</title>
                  <rect width={NODE_W} height={NODE_H} rx={5} />
                  <text x={8} y={NODE_H / 2 + 4}>
                    {n.label.length > 21 ? `${n.label.slice(0, 20)}…` : n.label}
                  </text>
                </g>
              ))}
            </g>
          </svg>
        </div>
        {tip && tipRow && (
          <div className="wr-tip" style={{ left: tip.x, top: tip.y }} role="tooltip">
            <div className="wr-tip-head">
              <i className="wr-swatch" data-cls={tipRow.cls} aria-hidden />
              {CLASS_LABEL[tipRow.cls] ?? tipRow.cls} · {tipRow.status}
            </div>
            <div className="mono">
              {tipRow.from.code}
              {tipRow.from.port && `:${tipRow.from.port}`} → {tipRow.to.code}
              {tipRow.to.port && `:${tipRow.to.port}`}
            </div>
            <div>
              {fmtM(tipRow.lengthM)} <span className="muted">({tipRow.sourceStatus})</span> · {partLabel(tipRow)}
            </div>
          </div>
        )}
      </div>
      <Legend />
    </section>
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

function Inspector({ row, onClose }: { row: ConnectionRow; onClose(): void }) {
  // [label, value, mono]
  const facts: [string, string | null, boolean][] = [
    ["From", `${row.from.code}${row.from.port ? ` · ${row.from.port}` : ""}`, true],
    ["To", `${row.to.code}${row.to.port ? ` · ${row.to.port}` : ""}`, true],
    ["Class", CLASS_LABEL[row.cls] ?? row.cls, false],
    ["Status", row.status, false],
    ["Length", `${fmtM(row.lengthM)} · ${row.sourceStatus}`, false],
    ["Cable", partLabel(row), !!row.partId],
    ["Spec", row.spec ? `${row.spec}${row.specNote ? ` · ${row.specNote}` : ""}` : row.specNote, false],
    ["Scenario", row.scenario ? `${row.scenario}${row.simulated ? " · simulated" : ""}` : row.simulated ? "simulated" : null, true],
    ["Trenches", row.trenches.join(", ") || null, true],
    ["Code", row.code, true],
  ];
  return (
    <section className="card wr-inspect" aria-label={`Run ${row.code}`}>
      <div className="wr-card-head">
        <h2>
          <i className="wr-swatch" data-cls={row.cls} aria-hidden /> {row.from.code} → {row.to.code}
        </h2>
        <button className="btn ghost icon" aria-label="Close" onClick={onClose}>
          <X />
        </button>
      </div>
      <dl className="st-facts wr-facts">
        {facts.map(([k, v, mono]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd className={mono && v ? "mono" : undefined}>{v ?? "—"}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

interface TableProps {
  rows: ConnectionRow[];
  sortKey: SortKey;
  desc: boolean;
  selected: string | null;
  onSelect(id: string): void;
  setParams: PageProps["setParams"];
}

function RunsTable({ rows, sortKey, desc, selected, onSelect, setParams }: TableProps) {
  const sortBy = (k: SortKey) => setParams({ sort: k, desc: k === sortKey && !desc ? "1" : "" });
  return (
    <table className="table wr-table">
      <thead>
        <tr>
          {COLUMNS.map((c) => (
            <th key={c.key} className={c.cls} aria-sort={sortKey === c.key ? (desc ? "descending" : "ascending") : "none"}>
              <button className="wr-sort" onClick={() => sortBy(c.key)}>
                {c.label}
                {sortKey === c.key && (desc ? <ArrowDown size={12} /> : <ArrowUp size={12} />)}
              </button>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.id} className={`wr-row${r.id === selected ? " sel" : ""}`} onClick={() => onSelect(r.id)} aria-selected={r.id === selected}>
            <td className="mono wr-ends" title={`${r.from.name} → ${r.to.name}`}>
              <span>{r.from.code}</span>
              <span className="muted"> → </span>
              <span>{r.to.code}</span>
            </td>
            <td className="wr-c-cls">
              <span className="wr-cls" data-cls={r.cls}>
                <i className="wr-swatch" aria-hidden />
                {CLASS_LABEL[r.cls] ?? r.cls}
              </span>
            </td>
            <td className="wr-c-st">
              <span className="st-chip" data-s={r.status}>
                <i aria-hidden />
                {r.status}
              </span>
            </td>
            <td className="num wr-c-len">
              {fmtM(r.lengthM)}
              <span className="wr-src">{r.sourceStatus}</span>
            </td>
            <td className={`wr-c-part${r.partId ? " mono" : " wr-pending"}`}>{partLabel(r)}</td>
            <td className="wr-c-sc">
              {r.scenario ? <span className="st-tag">{r.scenario}</span> : <span className="muted">—</span>}
              {r.simulated && <span className="wr-sim">simulated</span>}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function BomCard({ bom, error, siteCode }: { bom: ReturnType<typeof bomView>; error: string | null; siteCode: string }) {
  if (!bom)
    return (
      <section className="card wr-bom" aria-label="Site BOM">
        <div className="wr-card-head">
          <h2>Site BOM</h2>
        </div>
        <p className="muted">{error ? `The BOM didn't load: ${error}` : "This Omegastar has no site BOM (GET /sites/{id}/bom)."}</p>
      </section>
    );
  return (
    <section className="card wr-bom" aria-label="Site BOM">
      <div className="wr-card-head">
        <h2>Site BOM</h2>
        <span className="muted">
          Cable from the runs: {fmtM(bom.metres)}, {fmtM(bom.pulled)} pulled
        </span>
      </div>
      <div className="wr-bom-grid">
        <table className="table wr-bom-table">
          <caption>Cable, rolled up from the runs</caption>
          <thead>
            <tr>
              <th>Cable</th>
              <th className="num">Runs</th>
              <th className="num">Length</th>
              <th className="num">Pulled</th>
              <th>Source</th>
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
                  <span className={l.part_id ? "mono wr-bom-part" : "wr-pending wr-bom-part"}>{l.label}</span>
                </td>
                <td className="num">{l.runs}</td>
                <td className="num">{fmtM(l.qty)}</td>
                <td className="num">{fmtM(l.pulled_m)}</td>
                <td>{l.source_status ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="wr-bom-side">
          <table className="table wr-bom-table">
            <caption>Site kit {siteCode}-BOS (released revision)</caption>
            <thead>
              <tr>
                <th>Part</th>
                <th className="num">Qty</th>
              </tr>
            </thead>
            <tbody>
              {bom.kit.length === 0 ? (
                <tr>
                  <td colSpan={2} className="muted">
                    No released kit revision
                  </td>
                </tr>
              ) : (
                bom.kit.map((l, i) => (
                  <tr key={`${l.part_id}-${i}`}>
                    <td className="mono">{l.part_number ?? l.part_id?.slice(0, 8) ?? "—"}</td>
                    <td className="num">
                      {l.qty.toLocaleString("en-US")} {l.uom}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
          {bom.slots.length > 0 && (
            <table className="table wr-bom-table">
              <caption>Slots by expected part</caption>
              <thead>
                <tr>
                  <th>Part</th>
                  <th className="num">Planned</th>
                  <th className="num">Installed</th>
                  <th className="num">Other part</th>
                </tr>
              </thead>
              <tbody>
                {bom.slots.map((s) => (
                  <tr key={s.part_id}>
                    <td className="mono">{s.part_number}</td>
                    <td className="num">{s.planned}</td>
                    <td className="num">{s.installed}</td>
                    <td className="num">{s.mismatched}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </section>
  );
}
