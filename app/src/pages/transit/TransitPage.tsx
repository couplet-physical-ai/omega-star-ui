// deploy.transit: P3 shipments, live from Omegastar. The board (params status, scenario) says what is on
// the road, when it arrives and whether it is late; one shipment (param shipment) says where it is, when
// it gets there, what is on board, with the route map beside it. Codes stay in chips and "More details".

import { useCallback, useEffect, useMemo, useState, type KeyboardEvent, type ReactNode } from "react";
import { ArrowLeft, FlaskConical, Link2, Route, SearchX } from "lucide-react";
import { useTable } from "../../omega/data";
import type { Site } from "../../omega/data/types";
import { GateSkeleton, SignInGate } from "../../shell/SignInGate";
import { copyViewLink } from "../../shell/share";
import {
  Capped, cellTime, Code, displayName, EntityTitle, Empty, explainCode, humanTitle, IconButton, Lede, LivePill, MoreDetails, NextStep, Problem, RowLink, rowLinkProps,
  scenarioInfo, scenarioName, Section, Segmented, SimNotice, siteName, Status, type SegmentOption,
} from "../../ui/human";
import type { PageProps } from "../types";
import { ALL_DATA, BOARD_LIMIT, REAL_ONLY, useBoard, useTracking } from "./data";
import {
  boardSummary, duration, etaRelative, fastClock, isSimulated, km, lateWords, loadKind, methodInfo, methodPhrase, percent, relative, scenarioOptions, statusFilterOf, tripSeconds, truckKmh,
  type ShipmentTracking, type ShippedUnit, type StatusFilter, type TrackPoint,
} from "./model";
import { Progress } from "./parts";
import { TrailMap } from "./TrailMap";

type Open = PageProps["open"];

/** Re-renders every `ms` while shown, so "in 2 h" and "5 min ago" stay true. */
function useNow(active: boolean, ms = 30_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [active, ms]);
  return now;
}

/** When the data on screen last arrived (for the Live pill). */
function useLoadedAt(data: unknown): number | null {
  const [at, setAt] = useState<number | null>(null);
  useEffect(() => {
    if (data !== undefined) setAt(Date.now());
  }, [data]);
  return at;
}

// ---------- words ----------

/** "X04R1-SIM-BOL-LV0022" → "LV0022"; a real bill of lading stays whole. */
export function bolShort(ref: string): string {
  const c = explainCode(ref);
  return c?.kind === "shipment" ? c.short.replace(/^Shipment /, "") : ref;
}

/** The site in words: "Middle East 01 site" (its code explained), else its name without producer tags. */
export function placeName(t: ShipmentTracking): string {
  const d = t.destination;
  if (!d) return "no site set";
  return siteWords(d.name, d.code);
}

/** A site's name people use: the kit's siteName, so Transit, Sites, Timeline and the Overview agree. */
function siteWords(name: string | null | undefined, code: string): string {
  return siteName({ name, code }) || code;
}

/** A site with a street address on record: somewhere a truck can leave from (a test bench or a sim parcel has none). */
const hasAddress = (x: { address?: string | null }) => !!x.address?.trim() && !/^simulated\b|no real location/i.test(x.address);

const toPlace = (name: string) => (/ site$/.test(name) ? `the ${name}` : name);

/** The truck in words: "Container truck 03" (its code explained), else its name. */
export function truckName(t: ShipmentTracking): string {
  const c = explainCode(t.vehicle_code);
  if (c?.kind === "vehicle") return c.short;
  return displayName(t.vehicle_name) || t.vehicle_code;
}

/**
 * Where the trip started, in words: a site with an address whose location is the start point (within 1 km),
 * else null (the map says "Start"). A bench or sim parcel that only shares the default coordinates is no origin.
 */
export function originPlace(t: ShipmentTracking, sites: readonly (Pick<Site, "id" | "code" | "name" | "lat" | "lon"> & { address?: string | null })[]): string | null {
  const s = t.shipment;
  if (s.origin_lat == null || s.origin_lon == null) return null;
  const near = sites.find((x) => {
    if (x.lat == null || x.lon == null || x.id === s.destination_site_id || !hasAddress(x)) return false;
    const dy = (x.lat - s.origin_lat!) * 111;
    const dx = (x.lon - s.origin_lon!) * 111 * Math.cos((x.lat * Math.PI) / 180);
    return Math.hypot(dx, dy) < 1;
  });
  return near ? siteWords(near.name, near.code) : null;
}

/** "P3 #0018" for a serial. */
const unitName = (serialNo: string) => humanTitle("serial", { serial_no: serialNo }) || serialNo;

const clock = (iso: string | null | undefined) => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? new Date(t).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: false }) : "";
};

/** A GPS point's time to the second (a fast sim clock puts many in one minute). */
const fixTime = (iso: string) => {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? new Date(t).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }) : "";
};

const COMPASS = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"];
const compass = (deg: number) => COMPASS[Math.round((((deg % 360) + 360) % 360) / 45) % 8];

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** The one line under the title: arrived on time and when, or when it arrives and how that was found. */
export function tripLede(t: ShipmentTracking, now: number): string {
  const s = t.shipment;
  const late = lateWords(t.eta.late_by_s);
  const sim = isSimulated(s);
  if (s.status === "arrived") {
    const trip = tripSeconds(t);
    const dist = t.eta.total_km != null ? `${km(t.eta.total_km)}${trip != null ? ` in ${duration(trip)}` : ""}` : "";
    return [`Arrived${late ? ` ${late.text}` : ""}`, cellTime(s.arrived_at ?? t.eta.eta), dist && `${dist}${sim ? " (simulated clock)" : ""}`].filter(Boolean).join(" · ");
  }
  if (s.status === "cancelled") return "Cancelled: this shipment will not go.";
  if (s.status === "planned") {
    const leaves = s.planned_departure_at ? `Leaves ${cellTime(s.planned_departure_at)}` : "Not left yet";
    const due = s.planned_arrival_at ? `due ${cellTime(s.planned_arrival_at)}` : "";
    return [leaves, due].filter(Boolean).join(" · ");
  }
  if (!t.eta.eta) return "On the road · no arrival estimate yet";
  const rel = sim ? etaRelative(t, now) : relative(t.eta.eta, now);
  const when = rel === "now" ? "Arriving now" : rel && /^in /.test(rel) ? `Arrives ${rel.replace(/^in /, "in about ")} (${clock(t.eta.eta)})` : `Arrives ${cellTime(t.eta.eta)}${rel ? ` (${rel})` : ""}`;
  return [when, late?.text, `based on ${methodPhrase(t.eta.method)}`].filter(Boolean).join(" · ");
}

// ---------- the page ----------

export default function TransitPage({ tab, setParams, setTitle, open, visible }: PageProps) {
  const p = tab.page.params ?? {};
  const status = statusFilterOf(p.status);
  const scenario = p.scenario ?? "";
  const shipment = p.shipment ?? "";
  const [known, setKnown] = useState<string[]>([]);
  const addScenarios = useCallback((seen: string[]) => setKnown((k) => (seen.every((x) => k.includes(x)) ? k : scenarioOptions([], [...k, ...seen], ""))), []);
  useEffect(() => {
    if (!shipment) setTitle("Transit");
  }, [shipment, setTitle]);
  const copyLink = useCallback(() => void copyViewLink({ page: tab.page }), [tab.page]);
  return (
    <div className="page tr">
      <div className="toolbar">
        <Route size={16} className="tr-ico" aria-hidden />
        <span className="title">Transit</span>
        {shipment && (
          <button className="btn ghost" onClick={() => setParams({ shipment: "" })}>
            <ArrowLeft /> All shipments
          </button>
        )}
        <div className="spacer" />
      </div>
      <SignInGate skeleton={<div className="page-pad"><GateSkeleton rows={8} /></div>}>
        <div className="tr-scroll">
          <div className="page-pad tr-pad">
            {shipment ? (
              <Detail id={shipment} open={open} setTitle={setTitle} visible={visible} back={() => setParams({ shipment: "" })} copyLink={copyLink} track={p.track === "1"} setTrack={(on) => setParams({ track: on ? "1" : "" })} />
            ) : (
              <Board q={{ status, scenario }} known={known} open={open} pick={(id) => setParams({ shipment: id })} setParams={setParams} visible={visible} onScenarios={addScenarios} />
            )}
          </div>
        </div>
      </SignInGate>
    </div>
  );
}

// ---------- the board ----------

const STATUS_WORDS: Record<string, string> = { live: "Active", in_transit: "On the road", planned: "Planned", arrived: "Arrived", cancelled: "Cancelled", all: "All" };
const STATUS_OPTIONS: SegmentOption<string>[] = [
  { value: "live", label: "Active", hint: "On the road or planned" },
  { value: "in_transit", label: "On the road" },
  { value: "planned", label: "Planned", hint: "Loaded or booked, not left yet" },
  { value: "arrived", label: "Arrived", hint: "Reached their site, newest first" },
  { value: "all", label: "All", hint: "Every shipment, including cancelled ones" },
];

function statusOptions(current: string): SegmentOption<string>[] {
  return STATUS_OPTIONS.some((o) => o.value === current) ? STATUS_OPTIONS : [...STATUS_OPTIONS, { value: current, label: STATUS_WORDS[current] ?? current }];
}

/** "the Middle East deployment simulation (run X04R1)". */
function simSource(slug: string): string {
  const info = scenarioInfo(slug);
  const name = scenarioName(slug, { run: false });
  return `${name}${info?.run ? ` (run ${info.run})` : ""}`;
}

/** The "Data source" choices: real shipments (the default), each simulation, everything. */
const dataLabel = (s: string) => (s === "" || s === REAL_ONLY ? "Real shipments" : s === ALL_DATA ? "All, real and simulated" : simSource(s).replace(/^./, (c) => c.toUpperCase()));

interface BoardProps {
  q: { status: StatusFilter; scenario: string };
  known: string[];
  open: Open;
  pick(id: string): void;
  setParams(p: Record<string, string>): void;
  visible: boolean;
  onScenarios(s: string[]): void;
}

function Board({ q, known, open, pick, setParams, visible, onScenarios }: BoardProps) {
  const b = useBoard(q);
  const now = useNow(visible);
  const settled = !b.loading && !b.missing && !b.error;
  // Nothing on the road or planned: show the latest arrivals instead of an empty page.
  const fallback = q.status.id === "live" && settled && b.rows.length === 0;
  const recent = useBoard({ status: statusFilterOf("arrived"), scenario: q.scenario }, fallback);
  const all = fallback ? recent.rows : b.rows;
  // Real shipments by default; when there are none yet, the simulated ones (and say so).
  const wantsReal = q.scenario === "" || q.scenario === REAL_ONLY;
  const real = useMemo(() => (wantsReal ? all.filter((r) => !isSimulated(r.shipment)) : all), [all, wantsReal]);
  const simOnly = wantsReal && real.length === 0 && all.length > 0 && q.scenario === "";
  const rows = simOnly ? all : real;
  const at = useLoadedAt(all);
  const seen = useMemo(() => scenarioOptions(all, [], ""), [all]);
  useEffect(() => {
    if (seen.length) onScenarios(seen);
  }, [seen, onScenarios]);
  const dataValue = q.scenario === REAL_ONLY ? "" : q.scenario;
  const choices = ["", ...scenarioOptions([], known, wantsReal || q.scenario === ALL_DATA ? "" : q.scenario), ALL_DATA];

  const head = (
    <div className="tr-head">
      <h1>Shipments</h1>
      <div className="tr-filters">
        <Segmented label="Status" options={statusOptions(q.status.id)} value={q.status.id} onChange={(v) => setParams({ status: v === "live" ? "" : v })} />
        <label className="tr-field">
          <span>Data source</span>
          <select className="field tr-select" aria-label="Data source" value={dataValue} onChange={(e) => setParams({ scenario: e.target.value })}>
            {choices.map((s) => (
              <option key={s || "real"} value={s}>{dataLabel(s)}</option>
            ))}
          </select>
        </label>
      </div>
      <LivePill at={at} loading={b.loading && !b.rows.length} error={b.problem} className="tr-live" />
    </div>
  );

  if (b.problem && !b.rows.length)
    return (
      <>
        {head}
        {b.problem.status === 404 ? (
          <Empty title="This server doesn't track shipments yet." icon={SearchX}>Shipments appear here once Omega Star records trucks and their loads.</Empty>
        ) : (
          <Problem error={b.problem} what="the shipments" />
        )}
      </>
    );
  if ((b.missing && b.loading) || (fallback && recent.missing && recent.loading))
    return (
      <>
        {head}
        <GateSkeleton rows={6} />
      </>
    );
  const sims = rows.filter((r) => isSimulated(r.shipment));
  const simScenarios = [...new Set(sims.map((r) => r.shipment.scenario).filter((s): s is string => !!s))];
  const simFrom = simScenarios.length === 1 ? `the ${simSource(simScenarios[0])}` : "simulations";
  return (
    <>
      {head}
      <Summary rows={rows} />
      {b.error && b.rows.length > 0 && <p className="tr-note warn" role="alert">Couldn't refresh; showing the last answer. {b.error}</p>}
      {fallback && rows.length > 0 && (
        <NextStep action="Show only arrivals" onClick={() => setParams({ status: "arrived" })}>
          Nothing is on the road or planned right now, so these are the latest arrivals, newest first.
        </NextStep>
      )}
      {sims.length > 0 && sims.length === rows.length ? (
        <div className="h-simnote tr-simnote" role="note">
          <FlaskConical size={13} aria-hidden />
          <span className="h-simnote-text">
            {simOnly ? "No real shipments are recorded yet. " : ""}
            {rows.length === 1 ? "This shipment is" : `${simOnly ? "These" : "All"} ${rows.length} shipments are`} from {simFrom}: not real trucks, and the simulator's clock runs fast.
          </span>
        </div>
      ) : (
        <SimNotice count={sims.length} total={rows.length} noun="shipment" hidden={false} onToggle={() => setParams({ scenario: "" })} />
      )}
      {rows.length === 0 ? (
        <BoardEmpty q={q} hasSims={all.length > 0} setParams={setParams} />
      ) : (
        <BoardTable rows={rows} now={now} open={open} pick={pick} />
      )}
      {(fallback ? recent.truncated : b.truncated) && <p className="tr-note">Showing the newest {BOARD_LIMIT}. Pick a status or data source to narrow it.</p>}
    </>
  );
}

function Summary({ rows }: { rows: ShipmentTracking[] }) {
  const s = boardSummary(rows);
  const arrived = rows.filter((r) => r.shipment.status === "arrived").length;
  const parts: ReactNode[] = [];
  if (s.onRoad) parts.push(<span key="road"><b className="num">{s.onRoad}</b> on the road</span>);
  if (s.planned) parts.push(<span key="plan"><b className="num">{s.planned}</b> planned</span>);
  if (s.late) parts.push(<span key="late" className="bad"><b className="num">{s.late}</b> running late</span>);
  if (s.noGps) parts.push(<span key="gps" className="warn"><b className="num">{s.noGps}</b> with no GPS estimate</span>);
  if (arrived) parts.push(<span key="arr"><b className="num">{arrived}</b> arrived</span>);
  if (!s.onRoad && !s.planned) parts.push(<span key="none">nothing on the road</span>);
  else if (!s.late) parts.push(<span key="ok">none late</span>);
  return (
    <p className="tr-summary" aria-label="Summary">
      {parts.map((x, i) => (
        <span key={i}>
          {i > 0 && <span className="tr-dot" aria-hidden> · </span>}
          {x}
        </span>
      ))}
    </p>
  );
}

function BoardEmpty({ q, hasSims, setParams }: { q: { status: StatusFilter; scenario: string }; hasSims: boolean; setParams(p: Record<string, string>): void }) {
  if (hasSims && (q.scenario === "" || q.scenario === REAL_ONLY))
    return (
      <Empty title="No real shipments yet." action={<button className="btn" onClick={() => setParams({ scenario: ALL_DATA })}>Show simulated shipments</button>}>
        Only simulated trucks are recorded so far.
      </Empty>
    );
  const what = q.status.id === "live" ? "on the road, planned or arrived" : q.status.id === "all" ? "recorded" : (STATUS_WORDS[q.status.id] ?? q.status.label).toLowerCase();
  const scen = q.scenario && q.scenario !== ALL_DATA && q.scenario !== REAL_ONLY ? q.scenario : "";
  const where = scen ? ` in the ${simSource(scen)}` : "";
  return (
    <Empty
      title={`No shipments ${what}${where}.`}
      action={q.status.id !== "all" ? <button className="btn" onClick={() => setParams({ status: "all" })}>Show all shipments</button> : scen ? <button className="btn" onClick={() => setParams({ scenario: ALL_DATA })}>Show all data</button> : undefined}
    >
      Shipments appear here as soon as a truck is loaded with P3s.
    </Empty>
  );
}

/** Up/Down moves between rows' links; Enter opens (the link is a real button). */
function rowKeys(e: KeyboardEvent<HTMLTableSectionElement>) {
  if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
  const links = Array.from(e.currentTarget.querySelectorAll<HTMLElement>(".h-row-link-main"));
  const i = links.indexOf(document.activeElement as HTMLElement);
  if (i < 0) return;
  e.preventDefault();
  links[Math.max(0, Math.min(links.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))]?.focus();
}

function BoardTable({ rows, now, open, pick }: { rows: ShipmentTracking[]; now: number; open: Open; pick(id: string): void }) {
  return (
    <div className="tr-table-wrap h-stack-wrap">
      <table className="table tr-table tr-board h-stack">
        <thead>
          <tr>
            <th>Shipment</th>
            <th>Status</th>
            <th>Arrives / arrived</th>
            <th>Progress</th>
            <th>Load</th>
            <th>Last seen</th>
          </tr>
        </thead>
        <tbody onKeyDown={rowKeys}>
          {rows.map((r) => (
            <BoardRow key={r.shipment.id} r={r} now={now} open={open} pick={pick} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ArriveCell({ t, now }: { t: ShipmentTracking; now: number }) {
  const s = t.shipment;
  if (s.status === "arrived") return <span className="tr-when">{cellTime(s.arrived_at ?? t.eta.eta)}</span>;
  if (s.status === "cancelled") return <span className="tr-quiet">Cancelled</span>;
  if (!t.eta.eta) return <span className="tr-quiet">No estimate yet</span>;
  const m = methodInfo(t.eta.method);
  const rel = isSimulated(s) ? etaRelative(t, now) : relative(t.eta.eta, now);
  return (
    <span className="tr-when" title={`${m.hint}.`}>
      {cellTime(t.eta.eta)}
      <span className="tr-sub">{[rel, m.gps ? "from GPS" : "from the plan"].filter(Boolean).join(" · ")}</span>
    </span>
  );
}

function Load({ t, open }: { t: ShipmentTracking; open: Open }) {
  const units = t.units;
  const kind = loadKind(t);
  if (!units.length) return <span className={kind ? "" : "tr-quiet"}>{kind && kind !== "Power block" ? kind : "No P3s recorded"}</span>;
  return (
    <span className="tr-units">
      {units.length <= 2 ? (
        units.map((u) => (
          <button key={u.serial_id} type="button" className="tr-unit" title={`${u.serial_no}: open this unit`} onClick={() => open({ kind: "deploy.unit", params: { serial: u.serial_no } })}>
            {unitName(u.serial_no)}
          </button>
        ))
      ) : (
        <span>{plural(units.length, "P3")}</span>
      )}
    </span>
  );
}

function BoardRow({ r, now, open, pick }: { r: ShipmentTracking; now: number; open: Open; pick(id: string): void }) {
  const s = r.shipment;
  const late = lateWords(r.eta.late_by_s);
  const p = percent(r.eta.progress);
  const name = `Shipment ${bolShort(s.reference)}`;
  return (
    <tr {...rowLinkProps(() => pick(s.id), { className: "tr-row" })}>
      <td className="tr-c-ship">
        <RowLink onOpen={() => pick(s.id)}>{name}</RowLink>
        <span className="tr-sub">to {placeName(r)}</span>
      </td>
      <td data-label="Status">
        <Status entity="shipment" value={s.status} />
        {late && s.status !== "cancelled" && <span className={`tr-sub tr-late ${late.tone}`}>{late.text}</span>}
      </td>
      <td data-label="Arrives">
        <ArriveCell t={r} now={now} />
      </td>
      <td data-label="Progress">
        <Progress eta={r.eta} />
        <span className="tr-sub">{p === 100 ? `${km(r.eta.total_km)} · done` : r.eta.remaining_km != null ? `${km(r.eta.remaining_km)} to go` : ""}</span>
      </td>
      <td data-label="Load">
        <Load t={r} open={open} />
      </td>
      <td data-label="Last seen">
        {s.status === "arrived" || r.eta.at_destination ? (
          <span className="tr-quiet">At the site</span>
        ) : r.last_fix ? (
          <span className="tr-when">
            {r.eta.remaining_km != null ? `${km(r.eta.remaining_km)} out` : "On the road"}
            <span className="tr-sub">{cellTime(r.last_fix.occurred_at)}</span>
          </span>
        ) : (
          <span className="tr-quiet">No GPS yet</span>
        )}
      </td>
    </tr>
  );
}

// ---------- one shipment ----------

interface DetailProps {
  id: string;
  open: Open;
  setTitle(t: string): void;
  visible: boolean;
  back(): void;
  copyLink(): void;
  track: boolean;
  setTrack(on: boolean): void;
}

function Detail({ id, open, setTitle, visible, back, copyLink, track, setTrack }: DetailProps) {
  const q = useTracking(id);
  const sites = useTable("sites");
  const now = useNow(visible);
  const t = q.data;
  const at = useLoadedAt(t);
  useEffect(() => {
    if (t) setTitle(humanTitle("shipment", t.shipment as unknown as Record<string, unknown>) || `Shipment ${bolShort(t.shipment.reference)}`);
  }, [t, setTitle]);
  if (!t) {
    if (q.loading) return <GateSkeleton rows={8} />;
    if (q.error?.status === 404 || (!q.error && !q.loading))
      return (
        <Empty title="We couldn't find that shipment." icon={SearchX} action={<button className="btn" onClick={back}>Back to all shipments</button>}>
          It may have been removed, or the link is wrong.
        </Empty>
      );
    return <Problem error={q.error} what="this shipment" />;
  }
  const s = t.shipment;
  const sim = isSimulated(s);
  const dest = placeName(t);
  const from = originPlace(t, sites);
  const kind = loadKind(t);
  const units = t.units.length ? plural(t.units.length, "P3") + " on board" : kind && kind !== "Power block" ? kind : "";
  return (
    <>
      <EntityTitle
        kind="shipment"
        kindLabel="Shipment"
        code={s.reference}
        status={{ entity: "shipment", value: s.status }}
        sim={sim}
        scenario={s.scenario}
        title={`${kind ?? "Shipment"} to ${toPlace(dest)}`}
        actions={
          <>
            <LivePill at={at} loading={q.loading && !t} error={q.error} />
            <IconButton icon={Link2} label="Copy a link to this shipment" onClick={copyLink} />
          </>
        }
      >
        <Lede>{tripLede(t, now)}</Lede>
        <p className="tr-meta">{[from ? `From ${from}` : "", `Bill of lading ${bolShort(s.reference)}`, truckName(t), units].filter(Boolean).join(" · ")}</p>
        {s.status === "in_transit" && (
          <div className="tr-head-progress">
            <Progress eta={t.eta} />
            <span className="tr-sub">{km(t.eta.remaining_km)} to go of {km(t.eta.total_km)}</span>
          </div>
        )}
      </EntityTitle>
      {q.error && <p className="tr-note warn" role="alert">Couldn't refresh; showing the last answer.</p>}
      <div className="tr-detail">
        <Section title="Route" className="tr-route">
          <TrailMap t={t} destName={dest} originName={from} simulatedRoute={sim || s.attrs?.route_source_status === "illustrative"} />
        </Section>
        <Trip t={t} now={now} dest={dest} from={from} />
      </div>
      <Section title="On board" count={t.units.length} id="on-board">
        <OnBoard t={t} open={open} />
      </Section>
      <GpsTrack t={t} open={track} onOpen={setTrack} />
      <MoreDetails>
        <ShipmentDetails t={t} />
      </MoreDetails>
    </>
  );
}

function Kv({ k, children }: { k: string; children: ReactNode }) {
  if (children === null || children === undefined || children === false || children === "") return null;
  return (
    <div>
      <dt>{k}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function speedWords(p: TrackPoint | null, fast: boolean, moving: boolean): string | null {
  if (!p || !moving) return null;
  const v = truckKmh(p);
  if (v == null) return fast ? "Not shown (simulated clock)" : null;
  if (v < 1) return "Stopped";
  return `${Math.round(v)} km/h${p.heading_deg != null ? `, heading ${compass(p.heading_deg)}` : ""}`;
}

function Trip({ t, now, dest, from }: { t: ShipmentTracking; now: number; dest: string; from: string | null }) {
  const s = t.shipment;
  const e = t.eta;
  const fix = t.last_fix;
  const late = lateWords(e.late_by_s);
  const moving = s.status === "in_transit";
  const fast = fastClock(t);
  const fence = s.geofence_m ? (s.geofence_m < 1000 ? `${Math.round(s.geofence_m)} m` : km(s.geofence_m / 1000)) : "";
  const rel = moving && e.eta ? (isSimulated(s) ? etaRelative(t, now) : relative(e.eta, now)) : null;
  return (
    <Section title="Trip" id="trip" className="tr-trip">
      <dl className="tr-kv">
        <Kv k="From">{from}</Kv>
        <Kv k="To">{dest.charAt(0).toUpperCase() + dest.slice(1)}</Kv>
        <Kv k={s.departed_at ? "Left" : "Leaves"}>{cellTime(s.departed_at ?? s.planned_departure_at) || "Not yet"}</Kv>
        {s.status === "arrived" ? (
          <Kv k="Arrived">
            {cellTime(s.arrived_at ?? e.eta)}
            <span className="tr-sub">{[late?.text, tripSeconds(t) != null && `trip took ${duration(tripSeconds(t)!)}${isSimulated(s) ? " (simulated clock)" : ""}`].filter(Boolean).join(" · ")}</span>
          </Kv>
        ) : (
          <Kv k="Arrives">{e.eta ? <>{cellTime(e.eta)}{rel && <span className="tr-sub">{rel}</span>}</> : "No estimate yet"}</Kv>
        )}
        <Kv k="Planned">
          {s.planned_departure_at || s.planned_arrival_at ? (
            <>
              {clock(s.planned_departure_at) || "?"} → {clock(s.planned_arrival_at) || "?"}
              {late && <span className={`tr-late ${late.tone}`}> · {late.text}</span>}
            </>
          ) : null}
        </Kv>
        <Kv k="Distance">{moving && e.remaining_km != null ? `${km(e.remaining_km)} to go of ${km(e.total_km)}` : e.total_km != null ? km(e.total_km) : null}</Kv>
        {moving && <Kv k="Average pace">{e.pace_kmh != null && e.pace_kmh <= 200 ? `${e.pace_kmh.toFixed(0)} km/h` : null}</Kv>}
        <Kv k="Last seen">
          {fix ? (
            <>
              {e.at_destination ? `At ${toPlace(dest)}` : e.remaining_km != null ? `${km(e.remaining_km)} from ${toPlace(dest)}` : "On the road"}
              <span className="tr-sub">{cellTime(fix.occurred_at)}</span>
            </>
          ) : (
            "No GPS yet"
          )}
        </Kv>
        <Kv k="Speed">{speedWords(fix, fast, moving)}</Kv>
        <Kv k="Truck">{truckName(t)}</Kv>
        <Kv k="Site fence">{e.at_destination ? `Inside it (within ${fence})` : fence ? `${fence} around the site` : null}</Kv>
      </dl>
    </Section>
  );
}

function OnBoard({ t, open }: { t: ShipmentTracking; open: Open }) {
  const units = t.units;
  if (!units.length) {
    const kind = loadKind(t);
    return <p className="tr-quiet">{kind && kind !== "Power block" ? `No P3s on this truck: it carries ${kind.toLowerCase()}.` : "No P3s recorded on this truck yet."}</p>;
  }
  const go = (u: ShippedUnit) => open({ kind: "deploy.unit", params: { serial: u.serial_no } });
  return (
    <div className="tr-table-wrap">
      <table className="table tr-table tr-onboard">
        <thead>
          <tr>
            <th>Unit</th>
            <th>Status now</th>
            <th>Loaded</th>
            <th aria-label="Actions" />
          </tr>
        </thead>
        <tbody onKeyDown={rowKeys}>
          {units.map((u) => (
            <tr key={u.serial_id} {...rowLinkProps(() => go(u))}>
              <td>
                <RowLink onOpen={() => go(u)}>{unitName(u.serial_no)}</RowLink>
              </td>
              <td><Status entity="serial" value={u.status} /></td>
              <td>{cellTime(u.shipped_at)}</td>
              <td className="tr-acts">
                <button type="button" className="btn ghost" onClick={() => open({ kind: "mfg.journey", params: { serial: u.serial_no } })} aria-label={`Build history of ${unitName(u.serial_no)}`}>
                  Build history
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function GpsTrack({ t, open, onOpen }: { t: ShipmentTracking; open: boolean; onOpen(on: boolean): void }) {
  const trail = t.trail ?? [];
  const fast = fastClock(t);
  const rows = useMemo(() => [...trail].reverse(), [trail]);
  if (!t.fix_count) return null;
  return (
    <MoreDetails label={`GPS track (${plural(t.fix_count, "point")}${fast ? ", simulated clock" : ""})`} open={open} onOpenChange={onOpen}>
      {fast && (
        <p className="tr-note">
          Speeds are hidden: the simulator's clock runs fast, so its GPS speeds aren't real truck speeds.
        </p>
      )}
      {rows.length === 0 ? (
        <p className="tr-quiet">No GPS points loaded.</p>
      ) : (
        <Capped
          items={rows}
          cap={20}
          noun="point"
          render={(shown) => (
            <div className="tr-table-wrap">
              <table className="table tr-table tr-fixes">
                <thead>
                  <tr>
                    <th>Time</th>
                    <th className="num">Latitude</th>
                    <th className="num">Longitude</th>
                    {!fast && <th className="num">Speed</th>}
                  </tr>
                </thead>
                <tbody>
                  {shown.map((p) => (
                    <tr key={p.occurred_at}>
                      <td>{fixTime(p.occurred_at)}</td>
                      <td className="num">{p.lat.toFixed(4)}</td>
                      <td className="num">{p.lon.toFixed(4)}</td>
                      {!fast && <td className="num">{truckKmh(p) != null ? `${Math.round(truckKmh(p)!)} km/h` : "—"}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        />
      )}
      {rows.length < t.fix_count && <p className="tr-note">The newest {rows.length.toLocaleString("en-US")} of {t.fix_count.toLocaleString("en-US")} points.</p>}
    </MoreDetails>
  );
}

function ShipmentDetails({ t }: { t: ShipmentTracking }) {
  const s = t.shipment;
  const fix = t.last_fix;
  return (
    <dl className="tr-kv tr-more">
      <Kv k="Bill of lading"><Code value={s.reference} /></Kv>
      <Kv k="Truck">{t.vehicle_name} <Code value={t.vehicle_code} /></Kv>
      <Kv k="Site">{t.destination ? <>{t.destination.name} <Code value={t.destination.code} /></> : null}</Kv>
      <Kv k="Last position">{fix ? <Code value={`${fix.lat.toFixed(4)}, ${fix.lon.toFixed(4)}`} explain="Latitude, longitude of the last GPS point." /> : null}</Kv>
      <Kv k="Start position">{s.origin_lat != null && s.origin_lon != null ? <Code value={`${s.origin_lat.toFixed(4)}, ${s.origin_lon.toFixed(4)}`} explain="Latitude, longitude where the trip started." /> : null}</Kv>
      <Kv k="Estimate method">{`${methodInfo(t.eta.method).label}: ${methodInfo(t.eta.method).hint.toLowerCase()}.`}</Kv>
      <Kv k="Simulation">{s.scenario ? <>{scenarioName(s.scenario)} <Code value={s.scenario} /></> : null}</Kv>
      <Kv k="Shipment ID"><Code value={s.id} truncate="middle" /></Kv>
    </dl>
  );
}
