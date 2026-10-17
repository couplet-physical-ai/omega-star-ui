// Deployment › Sites: Omega Star's sites in words ("6 installed · 1 online now · 5 to commission") and
// the P3 units at each, one row per unit (./sitesModel.ts): its current provisioning, with earlier
// attempts behind "Show past attempts". Online, not online yet and to commission are the fleet's facts
// (omega/fleet), so a site here and the Deployment overview say the same numbers (R5 F1).

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, BookOpen, ChevronRight, Cpu, Download, ExternalLink, MapPin, MapPinned, Printer, RotateCcw, ScanQrCode } from "lucide-react";
import { isDesktop } from "../../omega";
import { asConnectError, type ConnectError } from "../../omega/connect";
import { COMMISSIONING_TYPES, followTypes } from "../../omega/data/follow";
import { useUnitIndex } from "../../omega/data/operating";
import { useFleet } from "../../omega/fleet";
import { hasOmegastarKey } from "../../omega/settings";
import type { PageRef } from "../../omega/types";
import { useSettings } from "../../shell/agent/store";
import { Code, Empty, ErrorNote, LivePill, MoreDetails, noteText, Problem, scenarioName, Segmented, SimBadge, SimNotice, Status, statusWord, Term, When } from "../../ui/human";
import { EMS_TERMS, staleStageNote } from "../deploy/words";
import type { PageProps } from "../types";
import type { ProvisioningRow, Site } from "./contract";
import { CommissionGuide } from "./Guide";
import { usePersonName, WEB_APP } from "./RunView";
import { liveTransport, viaRelay } from "./runtime";
import { labelSvg, loadAllProvisionings, loadProvisionings, loadSites } from "./sitesData";
import { askFleet, countUnits, defaultSite, filterFor, filterOf, isSimSite, matches, siteSummaries, summaryLine, unitsOf, type Filter, type SiteSummary, type UnitRow } from "./sitesModel";
import { builtOn, checklistWords, problemOf, siteName, slotName, unitName } from "./words";
import "./commission.css";
import "./sites.css";

const EMS_CONSOLE = "https://cloud-ems.dev.example.internal/site-console";
const MANY_SITES = 6;
const PAST_MAX = 40;
const mapUrl = (lat: number, lon: number) => `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=18/${lat}/${lon}`;

/** An element's width, kept current (below 620 px the units become a stacked list). */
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

/** A list error in words; a plain browser can't reach Omegastar at all (never the retired demo-mode hint). */
function LoadProblem({ error, what, onRetry }: { error: ConnectError; what: string; onRetry(): void }) {
  if (error.code === "needs_desktop") {
    const p = problemOf("resolve", error);
    return (
      <ErrorNote
        title={p.title}
        detail={p.detail}
        action={
          <>
            <a className="btn primary" href={WEB_APP} target="_blank" rel="noreferrer">
              <ExternalLink /> Open the web app
            </a>
            <button type="button" className="btn" onClick={onRetry}>
              <RotateCcw /> Try again
            </button>
          </>
        }
      >
        {p.fix}
      </ErrorNote>
    );
  }
  return <Problem error={error} what={what} onRetry={onRetry} />;
}

export default function SitesPage({ tab, setParams, setTitle, open, visible }: PageProps) {
  const [settings] = useSettings();
  const t = liveTransport;
  const conn = `${settings?.omegastar.url ?? ""}|${hasOmegastarKey(settings)}`;
  const p = tab.page.params ?? {};
  const [sites, setSites] = useState<Site[] | null>(null);
  const [all, setAll] = useState<ProvisioningRow[] | null>(null);
  const [rows, setRows] = useState<{ site: string; rows: ProvisioningRow[] } | null>(null);
  const [error, setError] = useState<ConnectError | null>(null);
  const [rowsError, setRowsError] = useState<ConnectError | null>(null);
  const [loading, setLoading] = useState(false);
  const [at, setAt] = useState<number | null>(null);
  const [reloads, setReloads] = useState(0);
  const [guide, setGuide] = useState(false);
  const reload = useCallback(() => setReloads((n) => n + 1), []);

  // Units change when one is scanned or enrolled: follow Omegastar while the tab is on screen.
  useEffect(() => (visible ? followTypes(COMMISSIONING_TYPES, reload) : undefined), [visible, reload]);
  const seen = useRef(false);
  useEffect(() => {
    if (visible && seen.current) reload();
    seen.current = true;
  }, [visible, reload]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    Promise.all([loadSites(t), loadAllProvisionings(t)]).then(
      ([s, r]) => alive && (setSites(s), setAll(r), setError(null), setAt(Date.now()), setLoading(false)),
      (e) => alive && (setError(asConnectError(e)), setSites((cur) => cur ?? []), setLoading(false)),
    );
    return () => {
      alive = false;
    };
  }, [t, reloads, conn]);

  // Online, not online yet and to commission are the fleet's facts about the unit, at the site it is
  // installed at (omega/fleet): the Overview's numbers. Until the fleet has loaded, the rows say it alone.
  const fleet = useFleet();
  const known = fleet.facts.length > 0;
  const { isOnline, stepOf } = useMemo(() => askFleet(fleet.bySerial), [fleet]);
  const sums = useMemo(() => siteSummaries(all ?? [], isOnline, known ? fleet.bySite : undefined, known ? stepOf : undefined), [all, isOnline, stepOf, known, fleet]);
  const sorted = useMemo(() => [...(sites ?? [])].sort((a, b) => (sums.get(b.id)?.units ?? 0) - (sums.get(a.id)?.units ?? 0) || a.name.localeCompare(b.name)), [sites, sums]);
  // A link that names a unit but no site opens the unit's site.
  const siteOfUnit = !p.site && p.unit ? (all?.find((r) => r.id === p.unit)?.siteId ?? null) : null;
  const picked = p.site || siteOfUnit ? (sites?.find((s) => s.id === (p.site || siteOfUnit)) ?? null) : null;
  const site = picked ?? (sites && all ? defaultSite(sorted, sums) : null);
  const siteId = site?.id ?? null;
  // Several Sites tabs read apart: "Sites · P3 QR commissioning bench" (R3 P2 3).
  const titleName = site ? siteName(site.name, site.code) : "";
  // A block body: the shell's setTitle returns a value, and an effect must return nothing or a cleanup.
  useEffect(() => {
    setTitle(titleName ? `Sites · ${titleName}` : "Sites");
  }, [titleName, setTitle]);

  useEffect(() => {
    if (!siteId) return;
    let alive = true;
    loadProvisionings(t, siteId).then(
      (r) => alive && (setRows({ site: siteId, rows: r }), setRowsError(null)),
      (e) => alive && setRowsError(asConnectError(e)),
    );
    return () => {
      alive = false;
    };
  }, [t, siteId, reloads, conn]);

  const siteRows = rows?.site === siteId ? rows.rows : null;
  const units = useMemo(() => unitsOf(siteRows ?? [], isOnline, known ? stepOf : undefined), [siteRows, isOnline, stepOf, known]);
  const counts = countUnits(units);
  const opened = p.unit || "";
  // A link that names a unit but no status opens the chip that holds it (R3 P1-11).
  const { filter, moved, unit: linked } = filterFor(p.status, counts, units, opened);
  const past = p.past === "1";
  const mixed = counts.sim > 0 && counts.sim < counts.all;
  const hideSim = mixed && (p.sim === "hide" || p.units === "real");
  // The unit a link opens always shows, even when its status chip would hide it (it came online while open).
  const shown = units.filter((u) => u === linked || ((matches(u, filter) || (past && u.bucket === "past")) && !(hideSim && u.sim)));
  const outside = linked && !moved && !matches(linked, filter) ? linked : null;
  const openId = linked ? linked.current.id : opened;

  const commission = (r: ProvisioningRow) => r.qr && open({ kind: "deploy.commission", params: { qr: r.qr } });
  const go = (page: PageRef) => open(page);
  const [unitsRef, unitsW] = useWidth<HTMLElement>();
  const stacked = unitsW > 0 && unitsW < 620;
  const sim = site ? isSimSite(site, sums.get(site.id)) : false;
  const sum = site ? sums.get(site.id) : undefined;
  // Every site simulated: one note for the page instead of a flask on every card (R5 F19).
  const simSites = (sites ?? []).filter((s) => isSimSite(s, sums.get(s.id))).length;
  const allSim = !!sites?.length && simSites === sites.length;
  const stale = site ? staleStageNote(site.status, sum?.installed ?? 0) : null;

  const options = [
    { value: "todo" as Filter, label: "To commission", count: counts.todo + counts.failed, hint: "Installed here, commissioning not done yet; failed tries included" },
    { value: "planned" as Filter, label: "Planned here", count: counts.planned, hint: "Planned for this site with a QR label; Omega Star doesn't show it installed here yet" },
    { value: "failed" as Filter, label: "Failed", count: counts.failed },
    { value: "waiting" as Filter, label: "Not online yet", count: counts.waiting, hint: "Commissioned or enrolled, but the site's EMS isn't reading it yet" },
    { value: "online" as Filter, label: EMS_TERMS.online.label, count: counts.online, hint: EMS_TERMS.online.def },
    { value: "all" as Filter, label: "All", count: counts.all },
  ];

  return (
    <div className="page cm st">
      <div className="toolbar">
        <MapPinned size={16} className="cm-ico st-tb-ico" />
        <span className="title st-tb-title">Sites</span>
        <div className="spacer" />
        <LivePill at={at} loading={loading} error={error} onRefresh={reload} />
        <button className="btn ghost cm-tb" onClick={() => setGuide(true)} aria-label="Open the guide">
          <BookOpen /> <span className="cm-tb-text">Guide</span>
        </button>
      </div>

      <div className="cm-scroll">
        <div className="page-pad cm-pad st-pad">
          <header className="cm-head">
            <h1>Sites</h1>
            <p className="sub">Where each P3 unit is planned, and how far its commissioning has got.</p>
          </header>

          {error && <LoadProblem error={error} what="the sites" onRetry={reload} />}
          {allSim && <SimNotice count={simSites} total={sites!.length} noun="site" note={`All ${sites!.length === 1 ? "the site" : `${sites!.length} sites`} here are simulated: made-up data from simulation runs, no real locations.`} />}

          {sites === null ? (
            <div className="st-sites" aria-busy="true">
              {[0, 1, 2].map((i) => (
                <div key={i} className="cm-skel st-skel" aria-hidden />
              ))}
            </div>
          ) : sites.length === 0 && !error ? (
            <Empty title="No sites yet">Sites and their P3 units are planned in Omega Star. Once a site has units, they show here.</Empty>
          ) : (
            <>
              <SitePicker sites={sorted} sums={sums} value={siteId} showSim={!allSim} onPick={(id) => setParams({ site: id, unit: "", status: "" })} />

              {site && (
                <section ref={unitsRef} className="card st-units" aria-label={`Units at ${siteName(site.name, site.code)}`}>
                  <header className="st-units-head">
                    <div className="st-units-title">
                      <h2>{siteName(site.name, site.code)}</h2>
                      {sim && !allSim && <SimBadge />}
                      <Status entity="site" value={site.status} />
                      {stale && (
                        <span className="st-stale" title="Units are installed here, but the site's own record still says Planned">
                          <AlertTriangle size={13} aria-hidden /> {stale}
                        </span>
                      )}
                    </div>
                    <p className="st-units-sub">
                      {summaryLine(sum)}
                      {site.address && <span className="muted"> · {site.address}</span>}
                    </p>
                    {(sum?.online || sum?.waiting) ? (
                      <p className="st-terms muted">
                        <Term name={EMS_TERMS.online.name}>{EMS_TERMS.online.label}</Term>: the site's EMS reads it. Not online yet: commissioned or <Term name={EMS_TERMS.enrolled.name}>enrolled</Term>, not read yet.
                      </p>
                    ) : null}
                    <div className="st-units-acts">
                      <button className="btn" onClick={() => go({ kind: "os.entity", params: { type: "site", id: site.id } })}>
                        <MapPin /> Open site
                      </button>
                      {site.ems_site_id && (
                        <a
                          className="btn"
                          href={`${EMS_CONSOLE}/${encodeURIComponent(site.ems_site_id)}/`}
                          target="_blank"
                          rel="noreferrer"
                          title={`Site EMS id ${site.ems_site_id}`}
                        >
                          <ExternalLink /> Open in Cloud EMS
                        </a>
                      )}
                    </div>
                  </header>

                  <div className="st-bar">
                    <Segmented options={options} value={filter} onChange={(v) => setParams({ status: v, unit: "" })} label="Show units" />
                    <div className="st-bar-end">
                      {mixed && (
                        <label className="cm-check">
                          <input type="checkbox" checked={hideSim} onChange={(e) => setParams({ sim: e.target.checked ? "hide" : "", units: "", unit: "" })} /> Hide simulated
                        </label>
                      )}
                      {counts.past > 0 && (
                        <button type="button" className={`btn ghost st-past-btn${past ? " on" : ""}`} aria-pressed={past} onClick={() => setParams({ past: past ? "" : "1" })}>
                          {past ? "Hide past attempts" : `Show past attempts (${counts.past})`}
                        </button>
                      )}
                    </div>
                  </div>

                  {moved && linked && (
                    <p className="st-moved" role="status">
                      Showing {filter === "all" ? "all units" : `“${options.find((o) => o.value === filter)?.label}”`}: the unit this link opens is there.
                    </p>
                  )}
                  {outside && (
                    <p className="st-moved" role="status">
                      {unitName(outside.current.serial)} isn't under “{options.find((o) => o.value === filter)?.label}” any more; it stays here because it's open.
                      <button type="button" className="btn ghost" onClick={() => setParams({ status: filterOf(outside) })}>
                        Show its group
                      </button>
                    </p>
                  )}
                  {rowsError && !siteRows ? (
                    <div className="st-pad-in">
                      <LoadProblem error={rowsError} what="this site's units" onRetry={reload} />
                    </div>
                  ) : siteRows === null ? (
                    <ul className="st-list" aria-busy="true">
                      {[0, 1, 2, 3].map((i) => (
                        <li key={i} className="cm-skel st-skel-row" aria-hidden />
                      ))}
                    </ul>
                  ) : shown.length === 0 ? (
                    <div className="st-pad-in">
                      {counts.all === 0 && sum?.unscanned ? (
                        <Empty compact title="No commissioning scans here">
                          {unscannedWords(sum)}
                        </Empty>
                      ) : (
                        <Empty compact title={counts.all === 0 ? "No units planned here yet" : "No units match"}>
                          {counts.all === 0
                            ? "Units are planned at a site in Omega Star; they show here once they are."
                            : hideSim && counts.sim === counts.all
                              ? `All ${counts.all} units at this site are simulated.`
                              : "Try All."}
                        </Empty>
                      )}
                    </div>
                  ) : stacked ? (
                    <UnitsList units={shown} mixed={mixed} past={past} opened={openId} onToggle={(id) => setParams({ unit: openId === id ? "" : id })} onCommission={commission} onOpen={go} />
                  ) : (
                    <UnitsTable units={shown} mixed={mixed} past={past} opened={openId} onToggle={(id) => setParams({ unit: openId === id ? "" : id })} onCommission={commission} onOpen={go} />
                  )}
                  {counts.all > 0 && !!sum?.unscanned && <p className="st-unscanned">{unscannedWords(sum, true)}</p>}
                </section>
              )}
            </>
          )}
        </div>
      </div>
      {guide && <CommissionGuide relay={!isDesktop || viaRelay(settings)} desktop={isDesktop} onClose={() => setGuide(false)} />}
    </div>
  );
}

/** Units the site has installed that Sites can't list (no current commissioning scan): counted, said once. */
function unscannedWords(s: SiteSummary, more = false): string {
  const n = s.unscanned;
  const on = s.unscannedOnline === n ? (n === 1 ? "it is online" : "all online") : `${s.unscannedOnline} online`;
  const m = more ? " more" : "";
  return `${n === 1 ? `1${m} unit is` : `${n}${m} units are`} installed here without a commissioning scan (${on}). Open the site to see ${n === 1 ? "it" : "them"}.`;
}

// ---------- sites ----------

function SitePicker({ sites, sums, value, showSim, onPick }: { sites: Site[]; sums: Map<string, SiteSummary>; value: string | null; showSim: boolean; onPick(id: string): void }) {
  const row = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = row.current?.querySelector<HTMLElement>(".st-site.on");
    if (el && row.current && row.current.scrollWidth > row.current.clientWidth) row.current.scrollTo({ left: el.offsetLeft - row.current.offsetLeft - 2 });
  }, [value, sites.length]);
  if (sites.length > MANY_SITES)
    return (
      <label className="st-select">
        <span>Site</span>
        <select value={value ?? ""} onChange={(e) => onPick(e.target.value)}>
          {sites.map((s) => (
            <option key={s.id} value={s.id}>
              {siteName(s.name, s.code)} · {summaryLine(sums.get(s.id))}
            </option>
          ))}
        </select>
      </label>
    );
  return (
    <div ref={row} className="st-sites" role="radiogroup" aria-label="Site">
      {sites.map((s) => {
        const sum = sums.get(s.id);
        const w = statusWord("site", s.status);
        const n = sum?.units ?? 0;
        const pct = (x: number) => `${n ? (x / n) * 100 : 0}%`;
        const stale = staleStageNote(s.status, sum?.installed ?? 0);
        return (
          <button
            key={s.id}
            type="button"
            role="radio"
            aria-checked={s.id === value}
            className={`st-site${s.id === value ? " on" : ""}`}
            onClick={() => onPick(s.id)}
            title={[s.code, s.ems_site_id && `Site EMS id ${s.ems_site_id}`].filter(Boolean).join(" · ")}
          >
            <span className="st-site-top">
              <span className="st-site-name">{siteName(s.name, s.code)}</span>
              {showSim && isSimSite(s, sum) && <SimBadge compact />}
            </span>
            <span className="st-site-st" data-tone={stale ? "warn" : w.tone} title={stale ? "Units are installed here, but the site's own record still says Planned" : undefined}>
              <i aria-hidden />
              {stale ?? w.label}
            </span>
            <span className="st-site-sum">{summaryLine(sum)}</span>
            {n > 0 && (
              <span className="st-meter" aria-hidden>
                <i className="ok" style={{ width: pct(sum!.online) }} />
                <i className="wait" style={{ width: pct(sum!.waiting) }} />
              </span>
            )}
            {s.address && <span className="st-site-addr">{s.address}</span>}
          </button>
        );
      })}
    </div>
  );
}

// ---------- units ----------

interface UnitsProps {
  units: UnitRow[];
  /** Real and simulated units together: each simulated row says so (else the header's one badge does). */
  mixed: boolean;
  past: boolean;
  opened: string;
  onToggle(id: string): void;
  onCommission(r: ProvisioningRow): void;
  onOpen(page: PageRef): void;
}

function UnitStatus({ u }: { u: UnitRow }) {
  if (u.bucket === "past") return <Status label="Past attempt" tone="neutral" value="retired" />;
  if (u.online) return <Status label="Online" tone="ok" value="online" />;
  if (u.bucket === "waiting") return <Status label={u.current.status === "enrolled" ? "Enrolled · not online yet" : "Commissioned · not online yet"} tone="info" value="enrolled" />;
  if (u.bucket === "planned") return <Status label="Planned · not installed" tone="neutral" value="planned" />;
  // Installed here and not commissioned yet: say that, not the provisioning's own "Planned" (it read as "not installed").
  if (u.bucket === "todo" && (!u.current.status || u.current.status === "planned")) return <Status label="Installed · to commission" tone="neutral" value="installed" />;
  return <Status entity="provisioning" value={u.current.status} />;
}

function LastScan({ r }: { r: ProvisioningRow }) {
  const who = usePersonName();
  if (!r.lastScan?.at) return <span className="muted">Not scanned yet</span>;
  return (
    <span className="st-scan">
      <When ts={r.lastScan.at} sim={!!r.scenario} />
      {r.lastScan.operator && <span className="muted"> · {who(r.lastScan.operator)}</span>}
    </span>
  );
}

/** The one action a row offers, by where the unit stands (#20). */
function RowAction({ u, onCommission, onOpen }: { u: UnitRow; onCommission(r: ProvisioningRow): void; onOpen(page: PageRef): void }) {
  const r = u.current;
  const name = unitName(r.serial);
  if ((u.bucket === "todo" || u.bucket === "planned") && r.qr)
    return (
      <button type="button" className="btn st-act" onClick={() => onCommission(r)} aria-label={`Commission ${name}`}>
        <ScanQrCode /> Commission
      </button>
    );
  if (u.bucket === "failed" && r.qr)
    return (
      <button type="button" className="btn st-act" onClick={() => onCommission(r)} aria-label={`Try ${name} again`}>
        <RotateCcw /> Try again
      </button>
    );
  if ((u.bucket === "online" || u.bucket === "waiting") && r.serial !== "—")
    return (
      <button type="button" className="btn ghost st-act" onClick={() => onOpen({ kind: "deploy.unit", params: { serial: r.serial } })} aria-label={`Open ${name}`}>
        <Cpu /> Open unit
      </button>
    );
  return null;
}

function UnitName({ r, sim, open }: { r: ProvisioningRow; sim: boolean; open?: boolean }) {
  return (
    <>
      <ChevronRight size={15} className="st-chev" data-open={open ? "" : undefined} aria-hidden />
      <span className="st-name">
        <span className="st-name-top">
          <b>{unitName(r.serial)}</b>
          {sim && <SimBadge compact scenario={r.scenario} />}
        </span>
        <span className="st-serial">{r.serial}</span>
      </span>
    </>
  );
}

function PastSummary({ rows }: { rows: ProvisioningRow[] }) {
  return (
    <span className="st-past-text">
      {rows.length === 1 ? "1 earlier attempt" : `${rows.length} earlier attempts`}, the latest planned <When ts={rows[0].createdAt} />
      {" · open the unit to see them"}
    </span>
  );
}

function PastRow({ r }: { r: ProvisioningRow }) {
  return (
    <span className="st-past-text">
      Planned <When ts={r.createdAt} />
      {r.lastScan?.at && (
        <>
          {" "}
          · scanned <When ts={r.lastScan.at} />
        </>
      )}
      {r.status !== "retired" && ` · ${statusWord("provisioning", r.status).label}`}
    </span>
  );
}

function UnitsTable({ units, mixed, past, opened, onToggle, onCommission, onOpen }: UnitsProps) {
  return (
    <table className="table st-table">
      <thead>
        <tr>
          <th className="st-c-unit">Unit</th>
          <th className="st-c-slot">Slot</th>
          <th className="st-c-st">Status</th>
          <th className="st-c-scan">Last scan</th>
          <th className="st-c-act">
            <span className="sr-only">Action</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {units.map((u) => {
          const r = u.current;
          const isOpen = opened === r.id;
          return (
            <Fragment key={u.key}>
              <tr className={`st-row${isOpen ? " open" : ""}${u.bucket === "past" ? " st-row-past" : ""}`}>
                <td className="st-c-unit">
                  <button type="button" className="st-unit-btn" aria-expanded={isOpen} onClick={() => onToggle(r.id)}>
                    <UnitName r={r} sim={u.sim && mixed} open={isOpen} />
                  </button>
                </td>
                <td className="st-c-slot">{slotName(r.slot) ?? <span className="muted">—</span>}</td>
                <td className="st-c-st">
                  <UnitStatus u={u} />
                </td>
                <td className="st-c-scan">
                  <LastScan r={r} />
                </td>
                <td className="st-c-act">
                  <RowAction u={u} onCommission={onCommission} onOpen={onOpen} />
                </td>
              </tr>
              {isOpen && (
                <tr className="st-detail-row">
                  <td colSpan={5}>
                    <UnitPanel u={u} onCommission={onCommission} onOpen={onOpen} />
                  </td>
                </tr>
              )}
              {past && u.past.length > 0 && !isOpen && (
                <tr className="st-row-sub">
                  <td colSpan={5}>
                    <PastSummary rows={u.past} />
                  </td>
                </tr>
              )}
            </Fragment>
          );
        })}
      </tbody>
    </table>
  );
}

function UnitsList({ units, mixed, past, opened, onToggle, onCommission, onOpen }: UnitsProps) {
  return (
    <ul className="st-list">
      {units.map((u) => {
        const r = u.current;
        const isOpen = opened === r.id;
        return (
          <li key={u.key} className={`st-item${isOpen ? " open" : ""}${u.bucket === "past" ? " st-row-past" : ""}`}>
            <div className="st-item-head">
              <button type="button" className="st-unit-btn" aria-expanded={isOpen} onClick={() => onToggle(r.id)}>
                <UnitName r={r} sim={u.sim && mixed} open={isOpen} />
              </button>
              <UnitStatus u={u} />
            </div>
            <div className="st-item-meta">
              <span>{slotName(r.slot) ?? "No slot"}</span>
              <LastScan r={r} />
            </div>
            {!isOpen && (
              <div className="st-item-act">
                <RowAction u={u} onCommission={onCommission} onOpen={onOpen} />
              </div>
            )}
            {isOpen && <UnitPanel u={u} onCommission={onCommission} onOpen={onOpen} />}
            {past && u.past.length > 0 && !isOpen && (
              <div className="st-item-past">
                <PastSummary rows={u.past} />
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

// ---------- one unit ----------

function statusSentence(u: UnitRow): string {
  const r = u.current;
  if (u.bucket === "past") return "Only past attempts: this unit isn't planned here any more.";
  if (u.online) return "Commissioned and online: the site EMS reads it.";
  if (u.bucket === "waiting")
    return r.status === "enrolled"
      ? "Enrolled in the site EMS, but the EMS isn't reading it yet. It's online once the site EMS reads it."
      : "Commissioned here, but the site EMS isn't reading it: it isn't enrolled any more. Scan it again to enroll it.";
  if (u.bucket === "planned") return "Planned for this site; Omega Star doesn't show it installed here yet. Commission it once it's in its slot.";
  if (u.bucket === "failed") return "The last try stopped before it was added to the site. Scan it again.";
  if (r.status === "scanned") return "Scanned; the site hasn't added it yet. Scan it again if it stays here.";
  return "Planned here and waiting for its label to be scanned.";
}

function UnitPanel({ u, onCommission, onOpen }: { u: UnitRow; onCommission(r: ProvisioningRow): void; onOpen(page: PageRef): void }) {
  const r = u.current;
  const who = usePersonName();
  const index = useUnitIndex();
  const cx = r.serialId ? index.of(r.serialId).commissioning : null;
  const checks = checklistWords(cx?.checklist ?? []);
  const name = unitName(r.serial);
  const scan = r.lastScan;
  const lastError = r.lastError ? problemOf("enroll", { status: 0, code: "error", message: r.lastError, hint: "" }) : null;
  const primary =
    u.bucket === "todo" || u.bucket === "planned" || u.bucket === "failed" ? (
      <button className="btn primary" disabled={!r.qr} onClick={() => onCommission(r)}>
        {u.bucket === "failed" ? <RotateCcw /> : <ScanQrCode />} {u.bucket === "failed" ? "Try again" : `Commission ${name}`}
      </button>
    ) : null;
  return (
    <div className="st-detail">
      <LabelBox row={r} />
      <div className="st-detail-main">
        <p className="st-sentence">{statusSentence(u)}</p>
        {r.lastError && (
          <p className="st-last-error">
            <AlertTriangle size={14} aria-hidden /> Last attempt failed: {lastError && lastError.title !== "Something went wrong" ? lastError.title : r.lastError}
          </p>
        )}
        <dl className="st-facts">
          <div>
            <dt>Slot</dt>
            <dd>{slotName(r.slot) ?? "Not set"}</dd>
          </div>
          <div>
            <dt>Last scanned</dt>
            <dd>
              {scan?.at ? (
                <>
                  <When ts={scan.at} sim={!!r.scenario} />
                  {scan.operator && ` by ${who(scan.operator)}`}
                  {r.device && <span className="muted"> · {r.device}</span>}
                </>
              ) : (
                "Not scanned yet"
              )}
            </dd>
          </div>
          <div>
            <dt>Location</dt>
            <dd>
              {scan && scan.lat !== null && scan.lon !== null ? (
                <a href={mapUrl(scan.lat, scan.lon)} target="_blank" rel="noreferrer" className="st-map">
                  <MapPin size={13} aria-hidden /> Location recorded{scan.accuracy !== null ? ` (±${Math.round(scan.accuracy)}\u00a0m)` : ""}
                </a>
              ) : (
                <span className="muted">Not recorded</span>
              )}
            </dd>
          </div>
          <div>
            <dt>Built</dt>
            <dd>{r.manufacturedOn ? builtOn(r.manufacturedOn) : <span className="muted">Unknown</span>}</dd>
          </div>
        </dl>
        {checks.length > 0 && (
          <div className="cm-checks-row st-checks">
            <span className="cm-checks-label">Checklist</span>
            <ul className="cm-checks" aria-label="Commissioning checklist">
              {checks.map((c) => (
                <li key={c.code} data-tone={c.tone} title={`${c.name}: ${c.label}`}>
                  {c.status === "pass" ? (
                    <span className="st-tick" aria-hidden>
                      ✓
                    </span>
                  ) : (
                    <span className="cm-check-open" aria-hidden />
                  )}
                  <span>{c.name}</span>
                  {c.status !== "pass" && <span className="cm-check-st">{c.label}</span>}
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className="st-detail-acts">
          {primary}
          {r.serial !== "—" && (
            <button className={`btn${primary ? "" : " primary"}`} onClick={() => onOpen({ kind: "deploy.unit", params: { serial: r.serial } })}>
              <Cpu /> Open unit
            </button>
          )}
          {cx && (
            <button className="btn" onClick={() => onOpen({ kind: "os.entity", params: { type: "commissioning", id: cx.id } })}>
              Checklist
            </button>
          )}
          {(u.bucket === "online" || u.bucket === "waiting") && r.qr && (
            <button className="btn ghost" onClick={() => onCommission(r)}>
              <ScanQrCode /> Scan again
            </button>
          )}
        </div>
        {u.past.length > 0 && (
          <MoreDetails label={u.past.length === 1 ? "1 earlier attempt" : `${u.past.length} earlier attempts`}>
            <ul className="st-past-list">
              {u.past.slice(0, PAST_MAX).map((x) => (
                <li key={x.id}>
                  <PastRow r={x} />
                </li>
              ))}
              {u.past.length > PAST_MAX && <li className="muted">and {u.past.length - PAST_MAX} older</li>}
            </ul>
          </MoreDetails>
        )}
        <MoreDetails>
          <dl className="cm-ids">
            {(
              [
                ["Serial", r.serial],
                ["Controller address", r.host ? `${r.host}:${r.port ?? "—"} (${r.protocol === "opcua" ? "OPC UA" : r.protocol})` : null],
                ["Controller integration version", r.contract],
                ["EMS module number", r.moduleId === null ? null : String(r.moduleId)],
                ["Site EMS system identifier", r.emsSystemId],
                ["Hardware version", r.hw],
                ["Simulation", r.scenario ? scenarioName(r.scenario) : null],
                ["Provisioning record", r.id],
                ["Label code", r.qr],
              ] as [string, string | null][]
            )
              .filter(([, v]) => v)
              .map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{k === "Simulation" ? v : <Code value={v!} wrap />}</dd>
                </div>
              ))}
            {r.scanNote && (
              <div>
                <dt>Scan note</dt>
                <dd>{noteText(r.scanNote).text || r.scanNote}</dd>
              </div>
            )}
          </dl>
        </MoreDetails>
      </div>
    </div>
  );
}

/** The printable label: Omegastar's qr.svg, else drawn here from the serial. */
function LabelBox({ row }: { row: ProvisioningRow }) {
  const [label, setLabel] = useState<{ svg: string; source: string } | null | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    setLabel(undefined);
    labelSvg(liveTransport, row).then(
      (l) => alive && setLabel(l),
      () => alive && setLabel(null),
    );
    return () => {
      alive = false;
    };
  }, [row]);
  const name = unitName(row.serial);
  const src = label ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(label.svg)}` : "";
  const print = () => {
    if (!label) return;
    const f = document.createElement("iframe");
    f.style.cssText = "position:fixed;width:0;height:0;border:0;opacity:0";
    document.body.appendChild(f);
    const d = f.contentDocument!;
    d.open();
    d.write(`<!doctype html><title>${name} label</title><style>@page{margin:10mm}body{margin:0;display:grid;place-items:center}svg{width:60mm;height:auto}</style>${label.svg}`);
    d.close();
    setTimeout(() => {
      f.contentWindow?.print();
      setTimeout(() => f.remove(), 1000);
    }, 50);
  };
  return (
    <figure className="st-label">
      {label === undefined ? (
        <span className="st-label-wait" aria-label="Loading the label" />
      ) : label ? (
        <>
          <img src={src} alt={`Label for ${name}`} />
          <figcaption>
            <span>{label.source === "omegastar" ? "Printable label" : "Label (drawn from the serial)"}</span>
            <span className="st-label-acts">
              <button type="button" className="btn ghost" onClick={print}>
                <Printer /> Print
              </button>
              <a className="btn ghost" href={src} download={`${row.serial}-label.svg`}>
                <Download /> Download
              </a>
            </span>
          </figcaption>
        </>
      ) : (
        <span className="muted st-label-none">No label yet: the unit's hardware version and build date are missing in Omega Star.</span>
      )}
    </figure>
  );
}
