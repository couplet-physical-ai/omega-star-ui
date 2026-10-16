// Deployment › Sites: Omegastar's sites, the P3 units provisioned at each, and where each unit
// stands (planned, scanned, enrolled, failed, retired). A unit opens to its QR label and a
// "Commission this unit" that opens the Commission page with its code. A unit the mirror shows
// installed, commissioned, EMS-ONLINE and EMS-linked also reads "Operating" (OS 2.6).

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, BookOpen, ChevronRight, Copy, Cpu, MapPinned, RefreshCw, RotateCcw, ScanQrCode, Settings2 } from "lucide-react";
import { useSettings } from "../../shell/agent/store";
import { asConnectError, type ConnectError } from "../../omega/connect";
import { hasOmegastarKey } from "../../omega/settings";
import { COMMISSIONING_TYPES, followTypes } from "../../omega/data/follow";
import { unitState, useUnitIndex, type UnitIndex } from "../../omega/data/operating";
import type { PageProps } from "../types";
import { PROVISIONING_STATUSES, SIM_SCENARIO, type ProvisioningRow, type Site } from "./contract";
import { demo } from "./demo";
import { fmtGps } from "./flow";
import { CommissionGuide } from "./Guide";
import { effectiveMode, transportFor } from "./runtime";
import { labelSvg, loadProvisionings, loadSites } from "./sitesData";
import "./commission.css";
import "./sites.css";

type Units = "all" | "sim" | "real";
const UNITS: { id: Units; label: string }[] = [
  { id: "all", label: "All units" },
  { id: "sim", label: "Sim" },
  { id: "real", label: "Real" },
];
const openSettings = () => dispatchEvent(new CustomEvent("omega:open-settings", { detail: { section: "connections" } }));

function ago(iso: string | null): string {
  if (!iso) return "—";
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return iso;
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(t).toLocaleDateString([], { month: "short", day: "numeric" });
}

/** An element's width, kept current (the table drops columns as it narrows). A callback ref,
 *  because the card mounts only once the site's units have loaded. */
function useWidth<T extends HTMLElement>(): [(el: T | null) => void, number] {
  const [w, setW] = useState(0);
  const ro = useRef<ResizeObserver | null>(null);
  const ref = useCallback((el: T | null) => {
    ro.current?.disconnect();
    ro.current = null;
    if (!el || typeof ResizeObserver === "undefined") return;
    ro.current = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)));
    ro.current.observe(el);
  }, []);
  useEffect(() => () => ro.current?.disconnect(), []);
  return [ref, w];
}

/** Provisioning ids of the rows whose unit is operating (derived from the mirror). */
function operatingRows(rows: readonly ProvisioningRow[], index: UnitIndex): Set<string> {
  const out = new Set<string>();
  for (const r of rows) {
    if (!r.serialId) continue;
    const u = index.of(r.serialId);
    if (unitState(null, u.openInstall, u.commissioning, u.link) === "operating") out.add(r.id);
  }
  return out;
}

const OPERATING = "operating";

export function StatusChip({ status }: { status: string }) {
  return (
    <span className="st-chip" data-s={status}>
      <i aria-hidden />
      {status}
    </span>
  );
}

export default function SitesPage({ tab, space, setParams, open, visible }: PageProps) {
  const [settings] = useSettings();
  const mode = effectiveMode(settings);
  const t = useMemo(() => transportFor(mode), [mode]);
  // A key or URL saved in Settings › Connections: load again (instead of showing "isn't set up" until Retry).
  const conn = mode === "live" ? `${settings?.omegastar.url ?? ""}|${hasOmegastarKey(settings)}` : "demo";
  const p = tab.page.params ?? {};
  const units = (["all", "sim", "real"].includes(p.units) ? p.units : "all") as Units;
  const statusF = p.status || "";
  const [sites, setSites] = useState<Site[] | null>(null);
  const [rows, setRows] = useState<ProvisioningRow[] | null>(null);
  const [error, setError] = useState<ConnectError | null>(null);
  const [loading, setLoading] = useState(false);
  const [reloads, setReloads] = useState(0);
  const [guide, setGuide] = useState(false);
  const siteId = p.site && sites?.some((s) => s.id === p.site) ? p.site : (sites?.[0]?.id ?? null);
  const site = sites?.find((s) => s.id === siteId) ?? null;
  const expanded = p.unit || "";

  // Units change when one is scanned or enrolled: follow the demo, or Omegastar while the tab is on screen.
  useEffect(() => (mode === "demo" ? demo.subscribe(() => setReloads((n) => n + 1)) : undefined), [mode]);
  useEffect(() => (mode === "live" && visible ? followTypes(COMMISSIONING_TYPES, () => setReloads((n) => n + 1)) : undefined), [mode, visible]);
  // Coming back to the tab refreshes (another tab may have commissioned something).
  const seen = useRef(false);
  useEffect(() => {
    if (visible && seen.current) setReloads((n) => n + 1);
    seen.current = true;
  }, [visible]);

  useEffect(() => {
    let alive = true;
    setError(null);
    loadSites(t).then(
      (s) => alive && setSites(s),
      (e) => alive && (setError(asConnectError(e)), setSites([])),
    );
    return () => {
      alive = false;
    };
  }, [t, reloads, conn]);

  useEffect(() => {
    if (!siteId) return;
    let alive = true;
    setLoading(true);
    loadProvisionings(t, siteId).then(
      (r) => alive && (setRows(r), setError(null), setLoading(false)),
      (e) => alive && (setError(asConnectError(e)), setLoading(false)),
    );
    return () => {
      alive = false;
    };
  }, [t, siteId, reloads, conn]);

  const unitIndex = useUnitIndex();
  const operating = useMemo(() => operatingRows(rows ?? [], unitIndex), [rows, unitIndex]);
  const byUnits = (rows ?? []).filter((r) => (units === "sim" ? r.scenario === SIM_SCENARIO || !!r.scenario : units === "real" ? !r.scenario : true));
  const counts = Object.fromEntries(PROVISIONING_STATUSES.map((s) => [s, byUnits.filter((r) => r.status === s).length]));
  const operatingCount = byUnits.filter((r) => operating.has(r.id)).length;
  const shown = statusF === OPERATING ? byUnits.filter((r) => operating.has(r.id)) : statusF ? byUnits.filter((r) => r.status === statusF) : byUnits;

  const commission = (r: ProvisioningRow) => r.qr && open({ kind: "deploy.commission", params: { qr: r.qr } });
  // Columns that fit: the scenario and contract go first, then EMS system and last scan.
  const [unitsRef, unitsW] = useWidth<HTMLElement>();
  // The endpoint column flexes and keeps at least ~200 px; the fixed ones drop in this order.
  const wide = unitsW === 0 || unitsW >= 940; // contract, scenario
  const mid = unitsW === 0 || unitsW >= 760; // EMS system
  const narrow = unitsW === 0 || unitsW >= 620; // last scan
  const cols = 5 + (wide ? 2 : 0) + (mid ? 1 : 0) + (narrow ? 1 : 0);

  return (
    <div className="page cm st">
      <div className="toolbar">
        <MapPinned size={16} className="cm-ico" />
        <span className="title">Sites</span>
        <div className="spacer" />
        {mode === "demo" ? (
          <span className="pill warn cm-mode" title="Simulated Omegastar">
            Demo
          </span>
        ) : (
          <span className="pill ok cm-mode">Live</span>
        )}
        <button className="btn ghost" onClick={() => setReloads((n) => n + 1)} aria-label="Refresh">
          <RefreshCw className={loading ? "cm-spin" : undefined} /> Refresh
        </button>
        <button className="btn ghost" onClick={() => setGuide(true)} aria-label="Open the guide">
          <BookOpen /> Guide
        </button>
      </div>

      <div className="cm-scroll">
        <div className="page-pad cm-pad st-pad">
          <div className="page-head">
            <div>
              <div className="eyebrow">{space.name}</div>
              <h1>Sites</h1>
              <p className="sub">Units provisioned at each site in Omegastar, and where each one is in commissioning.</p>
            </div>
          </div>

          {error && (
            <div className="cm-error st-error" role="alert">
              <div className="cm-error-head">
                <strong>{/^[a-z]+(\s|$)/.test(error.message) ? error.message[0].toUpperCase() + error.message.slice(1) : error.message}</strong>
                <span className="cm-code">
                  {error.status ? `${error.status} · ` : ""}
                  {error.code}
                </span>
              </div>
              {error.hint && <p className="cm-hint">{error.hint}</p>}
              <div className="cm-error-actions">
                <button className="btn" onClick={() => setReloads((n) => n + 1)}>
                  <RotateCcw /> Retry
                </button>
                <button className="btn ghost" onClick={openSettings}>
                  <Settings2 /> Settings › Connections
                </button>
              </div>
            </div>
          )}

          {sites === null ? (
            <div className="card muted">Loading sites…</div>
          ) : sites.length === 0 && !error ? (
            <div className="card st-empty">
              <h2>No sites in Omegastar yet</h2>
              <p className="muted">Sites and their P3 units are planned in Omegastar. Once a site has provisionings, they show here.</p>
            </div>
          ) : (
            <>
              <div className="st-sites" role="radiogroup" aria-label="Site">
                {sites.map((s) => (
                  <button
                    key={s.id}
                    role="radio"
                    aria-checked={s.id === siteId}
                    className={`st-site${s.id === siteId ? " on" : ""}`}
                    onClick={() => setParams({ site: s.id, unit: "" })}
                  >
                    <span className="st-site-top">
                      <span className="st-site-name">{s.name}</span>
                      {s.status && <span className="st-site-status">{s.status}</span>}
                    </span>
                    <span className="st-site-meta">
                      <span className="mono">{s.code}</span>
                      {s.ems_site_id && <span className="mono">{s.ems_site_id}</span>}
                    </span>
                    {s.address && <span className="st-site-sub">{s.address}</span>}
                  </button>
                ))}
              </div>

              {site && (
                <section ref={unitsRef} className="card st-units" aria-label={`Units at ${site.name}`}>
                  <div className="st-bar">
                    <div className="st-filter" role="group" aria-label="Status">
                      <button className={`st-f${!statusF ? " on" : ""}`} aria-pressed={!statusF} onClick={() => setParams({ status: "", unit: "" })}>
                        All <span>{byUnits.length}</span>
                      </button>
                      {PROVISIONING_STATUSES.map((s) => (
                        <button key={s} className={`st-f${statusF === s ? " on" : ""}`} aria-pressed={statusF === s} onClick={() => setParams({ status: statusF === s ? "" : s, unit: "" })}>
                          <i data-s={s} aria-hidden />
                          {s[0].toUpperCase() + s.slice(1)} <span>{counts[s]}</span>
                        </button>
                      ))}
                      {(operatingCount > 0 || statusF === OPERATING) && (
                        <button
                          className={`st-f st-f-op${statusF === OPERATING ? " on" : ""}`}
                          aria-pressed={statusF === OPERATING}
                          onClick={() => setParams({ status: statusF === OPERATING ? "" : OPERATING, unit: "" })}
                          title="Installed, commissioned, EMS-ONLINE passed and EMS link active"
                        >
                          <i data-s={OPERATING} aria-hidden />
                          Operating <span>{operatingCount}</span>
                        </button>
                      )}
                    </div>
                    <div className="cm-seg st-seg" role="group" aria-label="Units">
                      {UNITS.map((u) => (
                        <button key={u.id} className={`btn ghost${units === u.id ? " on" : ""}`} aria-pressed={units === u.id} onClick={() => setParams({ units: u.id === "all" ? "" : u.id, unit: "" })} title={u.id === "sim" ? `scenario ${SIM_SCENARIO}` : undefined}>
                          {u.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {rows === null ? (
                    <p className="muted st-pad-in">Loading units…</p>
                  ) : shown.length === 0 ? (
                    <p className="muted st-pad-in">{rows.length === 0 ? "No units are provisioned at this site yet." : "No units match these filters."}</p>
                  ) : (
                    <table className="table st-table">
                      <thead>
                        <tr>
                          <th className="st-c-x" aria-label="Expand" />
                          <th>Serial</th>
                          <th>Slot</th>
                          <th className="st-c-ep">Endpoint</th>
                          {wide && <th className="st-c-ct">Contract</th>}
                          <th className="st-c-st">Status</th>
                          {narrow && <th className="st-c-scan">Last scan</th>}
                          {mid && <th className="st-c-ems">EMS system</th>}
                          {wide && <th className="st-c-sc">Scenario</th>}
                        </tr>
                      </thead>
                      <tbody>
                        {shown.map((r) => {
                          const isOpen = expanded === r.id;
                          return (
                            <Fragment key={r.id}>
                              <tr
                                className={`st-row${isOpen ? " open" : ""}`}
                                onClick={() => setParams({ unit: isOpen ? "" : r.id })}
                                aria-expanded={isOpen}
                              >
                                <td className="st-c-x">
                                  <button className="st-x" aria-label={`${isOpen ? "Hide" : "Show"} ${r.serial}`} onClick={(e) => (e.stopPropagation(), setParams({ unit: isOpen ? "" : r.id }))}>
                                    <ChevronRight size={14} />
                                  </button>
                                </td>
                                <td className="mono st-serial">{r.serial}</td>
                                <td className="mono st-slot" title={r.slot ?? undefined}>
                                  {r.slot ?? "—"}
                                </td>
                                <td className="st-c-ep">
                                  <span className="mono st-ep" title={`${r.protocol}://${r.host}:${r.port ?? ""}`}>
                                    {r.host}:{r.port ?? "—"}
                                  </span>
                                </td>
                                {wide && <td className="mono st-c-ct">{r.contract ?? "—"}</td>}
                                <td>
                                  <span className="st-states">
                                    <StatusChip status={r.status} />
                                    {operating.has(r.id) && (
                                      <span className="st-op" data-s={OPERATING}>
                                        <i aria-hidden />
                                        Operating
                                      </span>
                                    )}
                                  </span>
                                </td>
                                {narrow && (
                                  <td className="st-c-scan">
                                    <LastScan scan={r.lastScan} />
                                  </td>
                                )}
                                {mid && (
                                  <td className="mono st-c-ems">
                                    <span className="st-ems" title={r.emsSystemId ?? undefined}>
                                      {r.emsSystemId ?? <span className="muted">—</span>}
                                    </span>
                                  </td>
                                )}
                                {wide && <td className="st-c-sc">{r.scenario ? <span className="st-tag">{r.scenario}</span> : <span className="muted">—</span>}</td>}
                              </tr>
                              {isOpen && (
                                <tr className="st-detail-row">
                                  <td colSpan={cols}>
                                    <UnitDetail row={r} transport={t} onCommission={() => commission(r)} onUnit={() => open({ kind: "deploy.unit", params: { serial: r.serial } })} />
                                  </td>
                                </tr>
                              )}
                            </Fragment>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </section>
              )}
            </>
          )}
        </div>
      </div>
      {guide && <CommissionGuide onClose={() => setGuide(false)} />}
    </div>
  );
}

function LastScan({ scan }: { scan: ProvisioningRow["lastScan"] }) {
  if (!scan) return <span className="muted">never</span>;
  return (
    <span className="st-scan">
      <span>{ago(scan.at)}</span>
      {scan.lat !== null && scan.lon !== null && (
        <span className="muted mono" title={scan.accuracy !== null ? `±${scan.accuracy} m` : undefined}>
          {scan.lat.toFixed(3)}, {scan.lon.toFixed(3)}
        </span>
      )}
    </span>
  );
}

function UnitDetail({ row, transport, onCommission, onUnit }: { row: ProvisioningRow; transport: ReturnType<typeof transportFor>; onCommission(): void; onUnit(): void }) {
  const [label, setLabel] = useState<{ svg: string; source: string } | null | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    setLabel(undefined);
    labelSvg(transport, row).then(
      (l) => alive && setLabel(l),
      () => alive && setLabel(null),
    );
    return () => {
      alive = false;
    };
  }, [transport, row]);
  // [label, value, mono, wide]
  const facts: [string, string | null, boolean, boolean][] = [
    ["QR", row.qr, true, true],
    ["Endpoint", `${row.protocol}://${row.host}:${row.port ?? "—"}`, true, true],
    ["Hardware", row.hw, true, false],
    ["Manufactured", row.manufacturedOn, true, false],
    ["Module", row.moduleId === null ? null : String(row.moduleId), true, false],
    ["Provisioning", row.id, true, true],
    ["Last scan", row.lastScan?.at ? `${new Date(row.lastScan.at).toLocaleString()}${row.lastScan.operator ? ` · ${row.lastScan.operator}` : ""}` : null, false, true],
    [
      "Position",
      row.lastScan && row.lastScan.lat !== null && row.lastScan.lon !== null
        ? `${fmtGps({ lat: row.lastScan.lat, lon: row.lastScan.lon })}${row.lastScan.accuracy !== null ? ` ±${row.lastScan.accuracy} m` : ""}`
        : null,
      true,
      true,
    ],
  ];
  return (
    <div className="st-detail">
      <div className="st-label">
        {label === undefined ? (
          <span className="st-label-wait" aria-label="Loading the label" />
        ) : label ? (
          <>
            <img src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(label.svg)}`} alt={`QR label for ${row.serial}`} />
            <span className="st-label-src">{label.source === "omegastar" ? "Label from qr.svg" : "Drawn here from the serial"}</span>
          </>
        ) : (
          <span className="muted st-label-none">No label: the serial needs its hardware version and build date.</span>
        )}
      </div>
      <div className="st-detail-main">
        {row.lastError && (
          <p className="st-last-error">
            <AlertTriangle size={13} aria-hidden /> Last try: {row.lastError}
          </p>
        )}
        <dl className="st-facts">
          {facts.map(([k, v, mono, wide]) => (
            <div key={k} className={wide ? "wide" : undefined}>
              <dt>{k}</dt>
              <dd className={mono && v ? "mono" : undefined}>{v ?? "—"}</dd>
            </div>
          ))}
        </dl>
        <div className="st-detail-acts">
          <button className="btn primary" disabled={!row.qr || row.status === "retired"} onClick={onCommission} aria-label={`Commission ${row.serial}`}>
            <ScanQrCode /> Commission this unit
          </button>
          {row.serial !== "—" && (
            <button className="btn" onClick={onUnit} aria-label={`Open unit ${row.serial}`}>
              <Cpu /> Open unit
            </button>
          )}
          {row.qr && (
            <button className="btn ghost" onClick={() => void navigator.clipboard?.writeText(row.qr!).catch(() => {})}>
              <Copy /> Copy QR
            </button>
          )}
          {row.status === "retired" && <span className="muted">Retired units can't be commissioned.</span>}
        </div>
      </div>
    </div>
  );
}
