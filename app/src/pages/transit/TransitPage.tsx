// deploy.transit: P3 shipments, live from Omegastar. The board answers "which units are on the road, and
// when do they arrive?": the shipment's life as the strip (Planned → On the road → Arrived; param stage,
// older param status), one collapsed group per shipment (truck) with its ETA badge, the units on board and
// the map in its expand. One shipment (param shipment) is its record: lifetime, now line, sections.

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { ArrowLeft, ChevronRight, MoreHorizontal, Route } from "lucide-react";
import { useTable } from "../../omega/data";
import type { Site } from "../../omega/data/types";
import { GateSkeleton, SignInGate } from "../../shell/SignInGate";
import {
  Badge, Empty, ErrorLine, FlowPage, Group, KpiTiles, Lifetime, Meter, PageHeader, Row, Section, StageStrip, StatusBadge, type LifeStage,
} from "../../ui/flow";
import {
  Capped, cellTime, Code, day, displayName, explainCode, humanTitle, LivePill, MenuButton, scenarioInfo, scenarioName, siteName, type MenuItemDef,
} from "../../ui/human";
import type { LayoutNode } from "../../platform/layout/types";
import { SectionList, titleOf, wrapBand } from "../../platform/sections";
import type { PageProps } from "../types";
import { etaBadge, isLate, stageCounts, stageFrom, stageOfRow, TRIP_STAGES } from "./board";
import { ALL_DATA, BOARD_LIMIT, REAL_ONLY, useBoard, useTracking } from "./data";
import {
  duration, etaRelative, fastClock, isSimulated, km, lateWords, loadKind, methodInfo, methodPhrase, percent, relative, scenarioOptions, statusFilterOf, tripSeconds, truckKmh,
  type ShipmentTracking, type ShippedUnit, type TrackPoint,
} from "./model";
import { TrailMap } from "./TrailMap";
import "./transit.css";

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

/** "the Middle East deployment simulation (run X04R1)". */
function simSource(slug: string): string {
  const info = scenarioInfo(slug);
  const name = scenarioName(slug, { run: false });
  return `${name}${info?.run ? ` (run ${info.run})` : ""}`;
}

/** The "Data source" choices: real shipments (the default), each simulation, everything. */
const dataLabel = (s: string) => (s === "" || s === REAL_ONLY ? "Real shipments" : s === ALL_DATA ? "All, real and simulated" : simSource(s).replace(/^./, (c) => c.toUpperCase()));

/** A shipment as people say it: "Power block to the Crane Tank site" (its bill of lading in the expand). */
const groupName = (t: ShipmentTracking) => `${loadKind(t) ?? "Shipment"} to ${toPlace(placeName(t))}`;

/** When, on the group header: ETA on the road, departure when planned, the arrival when there. */
function whenFact(t: ShipmentTracking): string {
  const s = t.shipment;
  if (s.status === "arrived") return `Arrived ${cellTime(s.arrived_at ?? t.eta.eta)}`;
  if (s.status === "cancelled") return "";
  if (s.status === "planned") return s.planned_departure_at ? `Leaves ${cellTime(s.planned_departure_at)}` : "Not left yet";
  return t.eta.eta ? `ETA ${cellTime(t.eta.eta)}` : "No ETA yet";
}

// ---------- the page ----------

export default function TransitPage({ tab, setParams, setTitle, open, visible }: PageProps) {
  const p = tab.page.params ?? {};
  const shipment = p.shipment ?? "";
  useEffect(() => {
    if (!shipment) setTitle("Transit");
  }, [shipment, setTitle]);
  return (
    // The gate outside the page: its full-height wrapper collapses inside FlowPage's auto-height column.
    <SignInGate
      skeleton={
        <FlowPage className="tr">
          <GateSkeleton rows={8} />
        </FlowPage>
      }
    >
      <FlowPage className="tr">
        {shipment ? (
          <Detail id={shipment} open={open} setTitle={setTitle} visible={visible} back={() => setParams({ shipment: "" })} track={p.track === "1"} setTrack={(on) => setParams({ track: on ? "1" : "" })} />
        ) : (
          <SectionList address="page:deploy.transit" ctx={BOARD} render={{ board: () => <Board params={p} open={open} pick={(id) => setParams({ shipment: id })} setParams={setParams} visible={visible} /> }} />
        )}
      </FlowPage>
    </SignInGate>
  );
}

// ---------- the board ----------

interface BoardProps {
  params: Record<string, string>;
  open: Open;
  pick(id: string): void;
  setParams(p: Record<string, string>): void;
  visible: boolean;
}

function Board({ params, open, pick, setParams, visible }: BoardProps) {
  const scenario = params.scenario ?? "";
  // Every stage, so the strip can count them: planned + on the road, arrived, cancelled.
  const live = useBoard({ status: statusFilterOf("live"), scenario });
  const done = useBoard({ status: statusFilterOf("arrived"), scenario });
  const gone = useBoard({ status: statusFilterOf("cancelled"), scenario });
  const boards = [live, done, gone];
  const now = useNow(visible);
  const sites = useTable("sites");
  const all = useMemo(() => [...live.rows, ...done.rows, ...gone.rows], [live.rows, done.rows, gone.rows]);
  // Real shipments by default; when there are none yet, the simulated ones (the Sim badge says so).
  const wantsReal = scenario === "" || scenario === REAL_ONLY;
  const real = useMemo(() => (wantsReal ? all.filter((r) => !isSimulated(r.shipment)) : all), [all, wantsReal]);
  const simOnly = wantsReal && real.length === 0 && all.length > 0 && scenario === "";
  const rows = simOnly ? all : real;
  const at = useLoadedAt(live.rows);
  const [known, setKnown] = useState<string[]>([]);
  const seen = useMemo(() => scenarioOptions(all, [], ""), [all]);
  useEffect(() => {
    if (seen.length) setKnown((k) => (seen.every((x) => k.includes(x)) ? k : scenarioOptions([], [...k, ...seen], "")));
  }, [seen]);

  const counts = stageCounts(rows);
  const stage = stageFrom({ stage: params.stage, status: params.status }, counts);
  const shown = stage ? rows.filter((r) => stageOfRow(r) === stage) : rows;
  const late = rows.filter(isLate).length;
  const sims = rows.filter((r) => isSimulated(r.shipment));
  const simScenarios = [...new Set(sims.map((r) => r.shipment.scenario).filter((s): s is string => !!s))];
  const problem = boards.find((b) => b.problem)?.problem ?? null;
  const loading = boards.some((b) => b.loading && b.missing);
  const truncated = boards.some((b) => b.truncated);
  const choices = ["", ...scenarioOptions([], known, wantsReal || scenario === ALL_DATA ? "" : scenario), ALL_DATA];
  const dataValue = scenario === REAL_ONLY ? "" : scenario;
  const dataMenu: MenuItemDef[] = choices.map((s, i) => ({
    key: s || "real",
    label: dataLabel(s),
    checked: dataValue === s,
    separator: i === 1 && choices.length > 2,
    onSelect: () => setParams({ scenario: s }),
  }));
  const simTip =
    sims.length === 0
      ? null
      : `${simOnly ? "No real shipments yet: these are" : sims.length === rows.length ? "All shipments here are" : `${sims.length} of ${rows.length} shipments are`} from ${
          simScenarios.length === 1 ? `the ${simSource(simScenarios[0])}` : "simulations"
        }: not real trucks, and the simulator's clock runs fast.`;

  const header = (
    <PageHeader
      title="Transit"
      icon={<Route size={18} aria-hidden />}
      badges={
        <>
          {sims.length > 0 && (
            <Badge tone="sim" tip={simTip}>
              Sim
            </Badge>
          )}
          {late > 0 ? (
            <Badge tone="warn" count={late} tip="Shipments whose estimated arrival is later than planned">
              late
            </Badge>
          ) : (
            <LivePill at={at} loading={loading} error={problem} />
          )}
        </>
      }
      actions={<MenuButton label="Data source" button={<MoreHorizontal size={16} aria-hidden />} buttonClass="btn ghost icon" align="end" menuLabel="Data source" items={dataMenu} />}
      tip="P3 shipments on the road, when each arrives and whether it's late against the plan. Open a shipment for its units and route."
    />
  );

  if (problem && !rows.length)
    return (
      <>
        {header}
        {problem.status === 404 ? <Empty>This server doesn't track shipments yet.</Empty> : <ErrorLine error={problem} what="the shipments" />}
      </>
    );
  if (loading && !rows.length)
    return (
      <>
        {header}
        <GateSkeleton rows={6} />
      </>
    );

  const onRoad = rows.filter((r) => r.shipment.status === "in_transit");
  const next = onRoad.filter((r) => r.eta.eta).sort((a, b) => Date.parse(a.eta.eta!) - Date.parse(b.eta.eta!))[0];
  const onRoadUnits = onRoad.reduce((n, r) => n + r.units.length, 0);
  const strip = TRIP_STAGES.filter((s) => s.key !== "cancelled" || counts.cancelled > 0).map((s) => ({
    key: s.key,
    label: s.label,
    count: counts[s.key],
    hint: s.hint,
    attention: s.key === "in_transit" || s.key === "planned" ? rows.filter((r) => r.shipment.status === s.key && isLate(r)).length || undefined : undefined,
    attentionLabel: "late",
  }));

  return (
    <>
      {header}
      <StageStrip stages={strip} value={stage} onSelect={(k) => setParams({ stage: k ?? "", status: "" })} label="Shipment stages" noun="shipment" />
      {onRoad.length > 0 && (
        <KpiTiles
          label="On the road"
          items={[
            { key: "units", label: "P3s on the road", value: onRoadUnits, hint: "Units on board the shipments now on the road" },
            next && {
              key: "next",
              label: "Next arrival",
              value: clock(next.eta.eta),
              hint: `${placeName(next)}, ${cellTime(next.eta.eta)}${isSimulated(next.shipment) ? " (simulated clock)" : ""}`,
              onClick: () => setParams({ stage: "in_transit", status: "" }),
            },
          ]}
        />
      )}
      {rows.length === 0 ? (
        all.length > 0 && wantsReal ? (
          <Empty action={<button type="button" className="btn" onClick={() => setParams({ scenario: ALL_DATA })}>Show simulated shipments</button>}>No real shipments yet.</Empty>
        ) : (
          <Empty>{scenario && scenario !== ALL_DATA && scenario !== REAL_ONLY ? `No shipments in the ${simSource(scenario)}.` : "No shipments yet."}</Empty>
        )
      ) : shown.length === 0 ? (
        <Empty action={<button type="button" className="btn" onClick={() => setParams({ stage: "", status: "" })}>Show all shipments</button>}>
          No shipments {(TRIP_STAGES.find((s) => s.key === stage)?.label ?? "").toLowerCase()}.
        </Empty>
      ) : (
        <ShipmentGroups rows={shown} now={now} open={open} pick={pick} sites={sites} mixed={sims.length > 0 && sims.length < rows.length} />
      )}
      {truncated && <p className="tr-note">Showing the newest {BOARD_LIMIT}.</p>}
    </>
  );
}

/** Late ones on the road open by default (at most three: each draws its route). */
const MAX_OPEN = 3;

/** Done trips (arrived, cancelled) group by day, newest first; live ones are a group each, with their route inside. */
function ShipmentGroups({ rows, now, open, pick, sites, mixed }: { rows: ShipmentTracking[]; now: number; open: Open; pick(id: string): void; sites: readonly Site[]; mixed: boolean }) {
  const live = rows.filter((r) => r.shipment.status === "in_transit" || r.shipment.status === "planned");
  const done = rows.filter((r) => !live.includes(r));
  const attention = live.filter((r) => r.shipment.status === "in_transit" && isLate(r)).slice(0, MAX_OPEN).map((r) => r.shipment.id);
  const days = byDay(done);
  const simBadge = (r: ShipmentTracking) =>
    mixed && isSimulated(r.shipment) ? (
      <Badge tone="sim" plain dot={false}>
        Sim
      </Badge>
    ) : undefined;
  return (
    <div className="f-glist tr-groups" role="region" aria-label="Shipments">
      {live.map((r) => {
        const e = etaBadge(r);
        const s = r.shipment;
        return (
          <Group
            key={s.id}
            label={
              <>
                {groupName(r)} <span className="tr-g-truck">· {truckName(r)}</span>
              </>
            }
            badge={simBadge(r)}
            count={r.units.length || null}
            fact={
              <span className="tr-g-fact">
                {e.badge && (
                  <Badge tone={e.tone} plain>
                    {e.badge}
                  </Badge>
                )}
                <span>{whenFact(r)}</span>
              </span>
            }
            attention={attention.includes(s.id)}
            className="tr-group"
          >
            <ShipmentBody t={r} now={now} open={open} pick={pick} sites={sites} />
          </Group>
        );
      })}
      {days.map((d, i) => {
        const late = d.rows.filter((r) => (r.eta.late_by_s ?? 0) >= 60).length;
        // One destination that day: said once on the day, so each row is just what came and on which truck.
        const dests = new Set(d.rows.map(placeName));
        const one = dests.size === 1 ? [...dests][0] : null;
        return (
          <Group
            key={d.key}
            label={one ? `${d.label} · to ${toPlace(one)}` : d.label}
            count={d.rows.length}
            mix={late ? [{ label: "late", count: late, tone: "warn" }] : undefined}
            fact={plural(d.rows.reduce((n, r) => n + r.units.length, 0), "P3")}
            // The newest day opens when nothing is on the road: it is what the board is showing.
            defaultOpen={i === 0 && live.length === 0}
            className="tr-day"
          >
            <ul className="f-rows">
              {d.rows.map((r) => {
                const e = etaBadge(r);
                const s = r.shipment;
                return (
                  <li key={s.id}>
                    <Row
                      title={one ? `${loadKind(r) ?? "Shipment"} · ${truckName(r)}` : groupName(r)}
                      sim={mixed && isSimulated(s)}
                      // "On time" on every arrival would repeat on each row: only early, late or cancelled earns a badge.
                      badge={e.badge && e.badge !== "On time" ? <Badge tone={e.tone} plain>{e.badge}</Badge> : undefined}
                      fact={s.status === "arrived" ? clock(s.arrived_at ?? r.eta.eta) : undefined}
                      hint={[`Shipment ${bolShort(s.reference)}`, one ? "" : truckName(r), r.units.length ? plural(r.units.length, "P3") : ""].filter(Boolean).join(" · ")}
                      onOpen={() => pick(s.id)}
                    />
                  </li>
                );
              })}
            </ul>
          </Group>
        );
      })}
    </div>
  );
}

/** "Oct 15, 2026" → "Oct 15" this year. */
const thisYear = (d: string) => d.replace(new RegExp(`, ${new Date().getFullYear()}$`), "");

/** Arrived and cancelled trips by the day they arrived (or were due), newest first. */
function byDay(rows: readonly ShipmentTracking[]): { key: string; label: string; rows: ShipmentTracking[] }[] {
  const out = new Map<string, { key: string; label: string; rows: ShipmentTracking[]; at: number }>();
  for (const r of rows) {
    const ts = r.shipment.arrived_at ?? r.eta.eta ?? r.shipment.planned_arrival_at ?? null;
    const at = ts ? Date.parse(ts) : NaN;
    const label = Number.isFinite(at) ? thisYear(day(at)) : "No date";
    const g = out.get(label) ?? { key: label, label, rows: [], at: 0 };
    g.rows.push(r);
    g.at = Math.max(g.at, Number.isFinite(at) ? at : 0);
    out.set(label, g);
  }
  return [...out.values()].sort((a, b) => b.at - a.at);
}

/** An open shipment: how far along, the route (its trail asked now), the units on board, the way to its record. */
function ShipmentBody({ t: row, now, open, pick, sites }: { t: ShipmentTracking; now: number; open: Open; pick(id: string): void; sites: readonly Site[] }) {
  const q = useTracking(row.shipment.id, 200);
  const t = q.data ?? row;
  const s = t.shipment;
  const p = percent(t.eta.progress);
  const dest = placeName(t);
  const from = originPlace(t, sites);
  const kind = loadKind(t);
  return (
    <div className="tr-body">
      <div className="tr-body-head">
        {s.status === "in_transit" && p != null && <Meter value={p} max={100} label={`${p}% · ${km(t.eta.remaining_km)} to go`} width={96} tone="neutral" />}
        <span className="tr-body-now">{tripLede(t, now)}</span>
      </div>
      <div className="tr-body-cols">
        <div className="tr-body-map">
          {q.data || !q.loading ? <TrailMap t={t} destName={dest} originName={from} simulatedRoute={isSimulated(s) || s.attrs?.route_source_status === "illustrative"} /> : <div className="tr-map-wait" aria-busy="true" />}
        </div>
        <div className="tr-body-side">
          <UnitRows t={t} open={open} kind={kind} />
          <button type="button" className="btn tr-open" onClick={() => pick(s.id)}>
            Trip details <ChevronRight size={14} aria-hidden />
          </button>
        </div>
      </div>
    </div>
  );
}

function UnitRows({ t, open, kind }: { t: ShipmentTracking; open: Open; kind: string | null }) {
  if (!t.units.length)
    return <Empty>{kind && kind !== "Power block" ? `No P3s on board: it carries ${kind.toLowerCase()}.` : "No P3s recorded on this truck."}</Empty>;
  return (
    <ul className="f-rows tr-units-list" aria-label="On board">
      {t.units.map((u) => (
        <li key={u.serial_id}>
          <UnitRow u={u} open={open} />
        </li>
      ))}
    </ul>
  );
}

function UnitRow({ u, open }: { u: ShippedUnit; open: Open }) {
  return (
    <Row
      title={unitName(u.serial_no)}
      badge={<StatusBadge entity="serial" value={u.status} plain />}
      fact={`Loaded ${cellTime(u.shipped_at)}`}
      hint={u.serial_no}
      onOpen={() => open({ kind: "deploy.unit", params: { serial: u.serial_no } })}
      actions={
        <button type="button" className="btn ghost" onClick={() => open({ kind: "mfg.journey", params: { serial: u.serial_no } })} aria-label={`Build history of ${unitName(u.serial_no)}`}>
          Build history
        </button>
      }
    />
  );
}

// ---------- one shipment ----------

interface DetailProps {
  id: string;
  open: Open;
  setTitle(t: string): void;
  visible: boolean;
  back(): void;
  track: boolean;
  setTrack(on: boolean): void;
}

/** The trip's life with its dates: Planned (leaves) → On the road (left) → Arrived. */
function tripLife(t: ShipmentTracking): { stages: LifeStage[]; current: string | null } {
  const s = t.shipment;
  const stages: LifeStage[] = [
    { key: "planned", label: "Planned", note: s.planned_departure_at ? `Leaves ${cellTime(s.planned_departure_at)}` : undefined },
    { key: "in_transit", label: "On the road", note: s.departed_at ? `Left ${cellTime(s.departed_at)}` : undefined },
    {
      key: "arrived",
      label: "Arrived",
      note: s.arrived_at ? cellTime(s.arrived_at) : s.status === "in_transit" && t.eta.eta ? `ETA ${cellTime(t.eta.eta)}` : s.planned_arrival_at ? `Due ${cellTime(s.planned_arrival_at)}` : undefined,
    },
  ];
  if (s.status === "cancelled") return { stages: [...stages.slice(0, 1), { key: "cancelled", label: "Cancelled", state: "problem" }], current: "cancelled" };
  return { stages, current: s.status };
}

function Detail({ id, open, setTitle, visible, back, track, setTrack }: DetailProps) {
  const q = useTracking(id);
  const sites = useTable("sites");
  const now = useNow(visible);
  const t = q.data;
  const at = useLoadedAt(t);
  useEffect(() => {
    if (t) setTitle(humanTitle("shipment", t.shipment as unknown as Record<string, unknown>) || `Shipment ${bolShort(t.shipment.reference)}`);
  }, [t, setTitle]);
  const backBtn = (
    <button type="button" className="btn ghost" onClick={back}>
      <ArrowLeft /> All shipments
    </button>
  );
  if (!t) {
    if (q.loading) return <GateSkeleton rows={8} />;
    if (q.error?.status === 404 || (!q.error && !q.loading))
      return (
        <>
          <PageHeader title="Shipment" icon={<Route size={18} aria-hidden />} actions={backBtn} />
          <Empty action={<button className="btn" onClick={back}>Back to all shipments</button>}>We couldn't find that shipment.</Empty>
        </>
      );
    return (
      <>
        <PageHeader title="Shipment" icon={<Route size={18} aria-hidden />} actions={backBtn} />
        <ErrorLine error={q.error} what="this shipment" />
      </>
    );
  }
  const s = t.shipment;
  const sim = isSimulated(s);
  const dest = placeName(t);
  const from = originPlace(t, sites);
  const kind = loadKind(t);
  const e = etaBadge(t);
  const p = percent(t.eta.progress);
  const life = tripLife(t);
  // The shipment's sections in layout order (CONTRACT §6.3); route and on-board share `.tr-detail`.
  const render: Record<string, (node: LayoutNode) => ReactNode> = {
    header: () => (
      <PageHeader
        title={`${kind ?? "Shipment"} to ${toPlace(dest)}`}
        icon={<Route size={18} aria-hidden />}
        sim={sim}
        badges={
          <>
            {/* The lifetime says the stage; the header says how it's going. */}
            {e.badge && s.status !== "cancelled" ? (
              <Badge tone={e.tone}>{e.badge}</Badge>
            ) : (
              <LivePill at={at} loading={q.loading && !t} error={q.error} />
            )}
          </>
        }
        actions={backBtn}
        tip={`Bill of lading ${s.reference} on ${truckName(t)} (${t.vehicle_code}).${sim ? " Simulated: the clock runs fast." : ""}`}
      />
    ),
    status: () => (
      <>
        <Lifetime stages={life.stages} current={life.current} label="Shipment stages" />
        <p className="tr-now" aria-label="Now">
          {tripLede(t, now)}
        </p>
        {s.status === "in_transit" && p != null && (
          <div className="tr-head-progress">
            <Meter value={p} max={100} label={`${p}% of the way`} width={200} tone="neutral" />
            <span className="tr-sub">
              {km(t.eta.remaining_km)} to go of {km(t.eta.total_km)}
            </span>
          </div>
        )}
        {q.error && <ErrorLine>Couldn't refresh; showing the last answer.</ErrorLine>}
      </>
    ),
    route: (node) => (
      <Section title={titleOf(node, "Route")} className="tr-route" collapsible={false}>
        <TrailMap t={t} destName={dest} originName={from} simulatedRoute={sim || s.attrs?.route_source_status === "illustrative"} />
      </Section>
    ),
    "on-board": (node) => (
      <Section title={titleOf(node, "On board")} count={t.units.length} id="on-board">
        <UnitRows t={t} open={open} kind={kind} />
      </Section>
    ),
    trip: (node) => <Trip title={titleOf(node, "Trip")} t={t} now={now} dest={dest} from={from} />,
    "gps-track": (node) => <GpsTrack title={titleOf(node, "GPS track")} t={t} open={track} onOpen={setTrack} />,
    codes: (node) => (
      <Section title={titleOf(node, "Codes")} defaultOpen={false}>
        <ShipmentDetails t={t} />
      </Section>
    ),
  };
  return <SectionList address="page:deploy.transit" ctx={SHIPMENT} render={render} bands={BANDS} />;
}

/** The page's two views: `when: {view: "board"}` sections show on the fleet board, `"shipment"` on one shipment. */
const BOARD = { view: "board" };
const SHIPMENT = { view: "shipment" };
const BANDS = { detail: wrapBand("tr-detail") };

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

function Trip({ title, t, now, dest, from }: { title: string; t: ShipmentTracking; now: number; dest: string; from: string | null }) {
  const s = t.shipment;
  const e = t.eta;
  const fix = t.last_fix;
  const late = lateWords(e.late_by_s);
  const moving = s.status === "in_transit";
  const fast = fastClock(t);
  const fence = s.geofence_m ? (s.geofence_m < 1000 ? `${Math.round(s.geofence_m)} m` : km(s.geofence_m / 1000)) : "";
  const rel = moving && e.eta ? (isSimulated(s) ? etaRelative(t, now) : relative(e.eta, now)) : null;
  return (
    <Section title={title} id="trip" className="tr-trip" defaultOpen={false}>
      <dl className="tr-kv tr-more" aria-label="Trip">
        <Kv k="From">{from}</Kv>
        <Kv k="To">{dest.charAt(0).toUpperCase() + dest.slice(1)}</Kv>
        <Kv k={s.departed_at ? "Left" : "Leaves"}>{cellTime(s.departed_at ?? s.planned_departure_at) || "Not yet"}</Kv>
        {s.status === "arrived" ? (
          <Kv k="Arrived">
            {cellTime(s.arrived_at ?? e.eta)}
            <span className="tr-sub">{[late?.text, tripSeconds(t) != null && `trip took ${duration(tripSeconds(t)!)}${isSimulated(s) ? " (simulated clock)" : ""}`].filter(Boolean).join(" · ")}</span>
          </Kv>
        ) : (
          <Kv k="Arrives">
            {e.eta ? (
              <>
                {cellTime(e.eta)}
                {rel && <span className="tr-sub">{rel}</span>}
              </>
            ) : (
              "No estimate yet"
            )}
          </Kv>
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
        <Kv k="Estimate">{methodInfo(t.eta.method).label}</Kv>
      </dl>
    </Section>
  );
}

function GpsTrack({ title, t, open, onOpen }: { title: string; t: ShipmentTracking; open: boolean; onOpen(on: boolean): void }) {
  const trail = t.trail ?? [];
  const fast = fastClock(t);
  const rows = useMemo(() => [...trail].reverse(), [trail]);
  const toggle = useCallback((v: boolean) => onOpen(v), [onOpen]);
  if (!t.fix_count) return null;
  return (
    <Section title={`${title} (${plural(t.fix_count, "point")}${fast ? ", simulated clock" : ""})`} open={open} onOpenChange={toggle}>
      {fast && <p className="tr-note">Speeds are hidden: the simulator's clock runs fast.</p>}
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
      {rows.length < t.fix_count && (
        <p className="tr-note">
          The newest {rows.length.toLocaleString("en-US")} of {t.fix_count.toLocaleString("en-US")} points.
        </p>
      )}
    </Section>
  );
}

function ShipmentDetails({ t }: { t: ShipmentTracking }) {
  const s = t.shipment;
  const fix = t.last_fix;
  return (
    <dl className="tr-kv tr-more">
      <Kv k="Bill of lading">
        <Code value={s.reference} />
      </Kv>
      <Kv k="Truck">
        {t.vehicle_name} <Code value={t.vehicle_code} />
      </Kv>
      <Kv k="Site">
        {t.destination ? (
          <>
            {t.destination.name} <Code value={t.destination.code} />
          </>
        ) : null}
      </Kv>
      <Kv k="Last position">{fix ? <Code value={`${fix.lat.toFixed(4)}, ${fix.lon.toFixed(4)}`} explain="Latitude, longitude of the last GPS point." /> : null}</Kv>
      <Kv k="Start position">{s.origin_lat != null && s.origin_lon != null ? <Code value={`${s.origin_lat.toFixed(4)}, ${s.origin_lon.toFixed(4)}`} explain="Latitude, longitude where the trip started." /> : null}</Kv>
      <Kv k="Estimate method">{`${methodInfo(t.eta.method).label}: ${methodInfo(t.eta.method).hint.toLowerCase()}.`}</Kv>
      <Kv k="Simulation">
        {s.scenario ? (
          <>
            {scenarioName(s.scenario)} <Code value={s.scenario} />
          </>
        ) : null}
      </Kv>
      <Kv k="Shipment ID">
        <Code value={s.id} truncate="middle" />
      </Kv>
    </dl>
  );
}
