// What each entity type relates to, as sections of tables and chips. Mirrored relations come
// from useIndex (instant); tall ones (serials, genealogy) from useQuery.

import { useMemo, type ReactNode } from "react";
import {
  useIndex, useQuery, type BomLine, type Commissioning, type Fault, type InstalledAsset, type Location, type Lot, type Ncr, type Part,
  type PartRevision, type Person, type Qualification, type Row, type Serial, type Site, type Station, type StockLevel, type WorkOrder, type MirrorRows,
  type MirrorType,
} from "../../omega/data";
import {
  bomCols, byFind, commissioningCols, faultCols, installedCols, lotCols, ncrCols, revisionCols, stockCols, usedInCols, without, workOrderCols,
} from "./cols";
import { AffectedUnits, BuildTree, WhereUsed } from "./Genealogy";
import { SerialJourney } from "./Journey";
import { SerialTimeline } from "./SerialTimeline";
import { useAsOf, useCommissioningsAt, useInstallsAt } from "../../omega/replay/context";
import type { EntityType } from "./kinds";
import { EntityChip, QueryTable, RefTable, Section, StatusPill, when, type Col } from "./parts";

const NONE: never[] = [];
type KeyFn<K extends MirrorType> = (r: MirrorRows[K]) => string | null;

/** Rows of `type` whose key equals `id` (built once per type version). */
function useRelated<K extends MirrorType>(type: K, keyFn: KeyFn<K>, id: string | null): MirrorRows[K][] {
  return useIndex(type, keyFn).get(id) ?? NONE;
}

const by = {
  part: (r: { part_id: string }) => r.part_id,
  parentRev: (r: BomLine) => r.parent_revision_id,
  childPart: (r: BomLine) => r.child_part_id,
  partRev: (r: { part_revision_id: string | null }) => r.part_revision_id,
  serial: (r: { serial_id: string | null }) => r.serial_id,
  site: (r: { site_id: string | null }) => r.site_id,
  lot: (r: { lot_id: string | null }) => r.lot_id,
  fault: (r: Ncr) => r.fault_id,
  fl: (r: { functional_location_id: string | null }) => r.functional_location_id,
  location: (r: { location_id: string | null }) => r.location_id,
  parent: (r: Location) => r.parent_id,
  person: (r: Qualification) => r.person_id,
};

const onHand = (levels: StockLevel[]) => levels.filter((l) => Number(l.qty) !== 0);
const sortedBom = (lines: BomLine[]) => [...lines].sort(byFind);
const stockAtPart = without(stockCols, "Part");
const stockOfLot = without(stockCols, "Lot / serial");
const stockAtLocation = without(stockCols, "Location");
const installedAtSite = without(installedCols, "Site");
const installedOfSerial = without(installedCols, "Serial");
const workOrdersOfSerial = without(workOrderCols, "Serial");
const commissioningOfSerial = without(commissioningCols, "Serial");
/** Latest released revision, else the newest. */
const currentRev = (revs: PartRevision[]) => [...revs].sort((a, b) => b.created_at.localeCompare(a.created_at)).find((r) => r.status === "released") ?? revs[0];

function Rel<T extends Row>({ title, rows, cols, empty }: { title: string; rows: readonly T[]; cols: Col<T>[]; empty: string }) {
  return (
    <Section title={title} count={rows.length}>
      <RefTable rows={rows} cols={cols} empty={empty} />
    </Section>
  );
}

interface RelSpec {
  title: string;
  rows: readonly Row[];
  cols: Col<never>[];
  empty: string;
}

/** Relations with rows get a section each; the empty ones share one quiet line. */
function Rels({ specs }: { specs: RelSpec[] }) {
  const empty = specs.filter((r) => r.rows.length === 0);
  return (
    <>
      {specs.filter((r) => r.rows.length > 0).map((r) => <Rel key={r.title} title={r.title} rows={r.rows} cols={r.cols as Col<Row>[]} empty={r.empty} />)}
      {empty.length > 0 && <p className="ent-empty ent-none">None yet: {empty.map((r) => r.title).join(" · ")}</p>}
    </>
  );
}

const serialCols: Col<Serial>[] = [
  { label: "Serial", cell: (r) => <EntityChip type="serial" id={r.id} label={r.serial_no} /> },
  { label: "Status", cell: (r) => <StatusPill status={r.status} /> },
  { label: "Lot", cell: (r) => <EntityChip type="lot" id={r.lot_id} /> },
  { label: "Updated", cell: (r) => when(r.updated_at) },
];

function Serials({ params, empty }: { params: Record<string, string | number>; empty: string }) {
  return (
    <Section title="Serials">
      <QueryTable<Serial> path="/serials" params={{ ...params, limit: 100 }} cols={serialCols} empty={empty} />
    </Section>
  );
}

function PartRelations({ row }: { row: Part }) {
  const revs = useRelated("part_revisions", by.part, row.id);
  const cur = currentRev(revs);
  const bom = sortedBom(useRelated("bom_lines", by.parentRev, cur?.id ?? null));
  const usedIn = useRelated("bom_lines", by.childPart, row.id);
  const stock = onHand(useRelated("stock_levels", by.part, row.id));
  const lots = useRelated("lots", by.part, row.id);
  return (
    <>
      <Rel title="Revisions" rows={revs} cols={revisionCols} empty="No revisions yet." />
      <Rel title={cur ? `Bill of materials · rev ${cur.rev}` : "Bill of materials"} rows={bom} cols={bomCols} empty="No BOM lines." />
      <Rel title="Stock on hand" rows={stock} cols={stockAtPart} empty="None on hand." />
      <Rel title="Lots" rows={lots} cols={lotCols} empty="No open or recent lots." />
      <Serials params={{ part_id: row.id }} empty="No serials of this part." />
      <Rel title="Used in" rows={usedIn} cols={usedInCols} empty="Not used in any BOM." />
    </>
  );
}

function RevisionRelations({ row }: { row: PartRevision }) {
  const bom = sortedBom(useRelated("bom_lines", by.parentRev, row.id));
  const wos = useRelated("work_orders", by.partRev, row.id);
  const lots = useRelated("lots", by.partRev, row.id);
  return (
    <>
      <Rel title="Bill of materials" rows={bom} cols={bomCols} empty="No BOM lines." />
      <Rel title="Work orders" rows={wos} cols={workOrderCols} empty="No open or recent work orders." />
      <Rel title="Lots" rows={lots} cols={lotCols} empty="No open or recent lots." />
    </>
  );
}

function SerialRelations({ row }: { row: Serial }) {
  // Replay (?asOf): installs and commissioning as they stood then; what can't be rebuilt is left out.
  const asOf = !!useAsOf(row.id);
  const installs = useInstallsAt(useRelated("installed_assets", by.serial, row.id), row.id);
  const wos = useRelated("work_orders", by.serial, row.id);
  const faults = useRelated("faults", by.serial, row.id);
  const ncrs = useRelated("ncrs", by.serial, row.id);
  const cx = useCommissioningsAt(useRelated("commissionings", by.serial, row.id), row.id);
  const now = asOf ? [] : [
    { title: "Faults", rows: faults, cols: faultCols as Col<never>[], empty: "No open or recent faults." },
    { title: "NCRs", rows: ncrs, cols: ncrCols as Col<never>[], empty: "No open or recent NCRs." },
    { title: "Work orders", rows: wos, cols: workOrdersOfSerial as Col<never>[], empty: "No open or recent work orders." },
  ];
  return (
    <>
      {!asOf && <SerialJourney serialId={row.id} />}
      <BuildTree serialId={row.id} />
      {!asOf && <WhereUsed serialId={row.id} />}
      <Rels
        specs={[
          { title: "Installed", rows: installs, cols: installedOfSerial as Col<never>[], empty: "Not installed at a site." },
          { title: "Commissioning", rows: cx, cols: commissioningOfSerial as Col<never>[], empty: "Not commissioned." },
          ...now,
        ]}
      />
      <SerialTimeline serialId={row.id} />
    </>
  );
}

function LotRelations({ row }: { row: Lot }) {
  const ncrs = useRelated("ncrs", by.lot, row.id);
  const stock = onHand(useRelated("stock_levels", by.lot, row.id));
  return (
    <>
      <AffectedUnits lotId={row.id} />
      <Rel title="NCRs" rows={ncrs} cols={ncrCols} empty="No open or recent NCRs." />
      <Rel title="Stock on hand" rows={stock} cols={stockOfLot} empty="None on hand." />
      <Serials params={{ lot_id: row.id }} empty="No serials were made from this lot." />
    </>
  );
}

interface SiteStatusAnswer {
  installed: number;
  open_faults: number;
  commissionings: Record<string, number> | null;
}

function SiteStats({ siteId }: { siteId: string }) {
  const q = useQuery<SiteStatusAnswer>(`/sites/${siteId}/status`, undefined, { types: ["sites", "installed_assets", "faults", "commissionings"] });
  const cx = q.data?.commissionings ?? {};
  const tiles: [string, ReactNode][] = [
    ["Installed", q.data?.installed],
    ["Open faults", q.data?.open_faults],
    ["Commissioned", cx.complete ?? 0],
    ["Commissioning open", cx.open ?? 0],
  ];
  return (
    <div className="ent-stats" aria-busy={!q.data}>
      {tiles.map(([k, v]) => (
        <div key={k} className="ent-stat">
          <span className="ent-stat-v num">{q.data ? v : "–"}</span>
          <span className="ent-stat-k">{k}</span>
        </div>
      ))}
    </div>
  );
}

const byCurrentFirst = (a: InstalledAsset, b: InstalledAsset) => Number(!!a.valid_to) - Number(!!b.valid_to) || b.valid_from.localeCompare(a.valid_from);

function SiteRelations({ row }: { row: Site }) {
  const assets = useRelated("installed_assets", by.site, row.id);
  const sorted = useMemo(() => [...assets].sort(byCurrentFirst), [assets]);
  const cx = useRelated("commissionings", by.site, row.id);
  const faults = useRelated("faults", by.site, row.id);
  const ncrs = useRelated("ncrs", by.site, row.id);
  return (
    <>
      <SiteStats siteId={row.id} />
      <Rel title="Installed assets" rows={sorted} cols={installedAtSite} empty="Nothing installed yet." />
      <Rel title="Commissioning" rows={cx} cols={commissioningCols} empty="No open or recent commissioning." />
      <Rel title="Faults" rows={faults} cols={faultCols} empty="No open or recent faults." />
      <Rel title="NCRs" rows={ncrs} cols={ncrCols} empty="No open or recent NCRs." />
    </>
  );
}

function InstalledRelations({ row }: { row: InstalledAsset }) {
  const cx = useRelated("commissionings", by.serial, row.serial_id).filter((c) => c.site_id === row.site_id);
  const faults = useRelated("faults", by.fl, row.functional_location_id);
  return (
    <>
      <Rel title="Commissioning" rows={cx} cols={commissioningCols} empty="Not commissioned here." />
      <Rel title="Faults at this position" rows={faults} cols={faultCols} empty="No open or recent faults." />
    </>
  );
}

function NcrRelations({ row }: { row: Ncr }) {
  return (
    <>
      {row.lot_id && <AffectedUnits lotId={row.lot_id} title="Units with this lot" />}
      {row.serial_id && <WhereUsed serialId={row.serial_id} title="Affected units" />}
    </>
  );
}

function FaultRelations({ row }: { row: Fault }) {
  const ncrs = useRelated("ncrs", by.fault, row.id);
  return (
    <>
      <Rel title="NCRs from this fault" rows={ncrs} cols={ncrCols} empty="No NCR raised from this fault." />
      {row.serial_id && <WhereUsed serialId={row.serial_id} title="Affected units" />}
    </>
  );
}

const checkCols: Col<Commissioning["checklist"][number] & { id: string }>[] = [
  { label: "Step", cell: (r) => <span className="mono">{r.code}</span> },
  { label: "Check", cell: (r) => r.title },
  { label: "Result", cell: (r) => <StatusPill status={r.status} /> },
  { label: "Note", cell: (r) => <span className="ent-clip">{r.note}</span> },
  { label: "When", cell: (r) => when(r.at ?? null, true) },
];

function CommissioningRelations({ row }: { row: Commissioning }) {
  const items = useMemo(() => row.checklist.map((c) => ({ ...c, id: c.code })), [row.checklist]);
  return <Rel title="Checklist" rows={items} cols={checkCols} empty="No checklist items." />;
}

const stationCols: Col<Station>[] = [
  { label: "Station", cell: (r) => <span className="mono">{r.code}</span> },
  { label: "Name", cell: (r) => r.name },
];
const locationCols: Col<Location>[] = [
  { label: "Location", cell: (r) => <EntityChip type="location" id={r.id} label={r.code} sub={r.name} /> },
  { label: "Kind", cell: (r) => r.kind },
];

function LocationRelations({ row }: { row: Location }) {
  const children = useRelated("locations", by.parent, row.id);
  const stock = onHand(useRelated("stock_levels", by.location, row.id));
  const stations = useRelated("stations", by.location, row.id);
  return (
    <>
      <Rel title="Stock here" rows={stock} cols={stockAtLocation} empty="Nothing on hand here." />
      <Rel title="Inside" rows={children} cols={locationCols} empty="No locations inside this one." />
      {stations.length > 0 && <Rel title="Stations" rows={stations} cols={stationCols} empty="" />}
    </>
  );
}

const qualCols: Col<Qualification>[] = [
  { label: "Skill", cell: (r) => r.skill },
  { label: "Granted", cell: (r) => when(r.granted_at) },
  { label: "Expires", cell: (r) => when(r.expires_at) || "Never" },
];

function PersonRelations({ row }: { row: Person }) {
  const quals = useRelated("qualifications", by.person, row.id);
  return <Rel title="Qualifications" rows={quals} cols={qualCols} empty="No qualifications recorded." />;
}

const WorkOrderRelations = (_: { row: WorkOrder }) => null;

function DocumentRelations({ row }: { row: Row & { body?: string } }) {
  const body = typeof row.body === "string" ? row.body : "";
  return <Section title="Document body"><pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", fontSize: 12 }}>{body.slice(0, 65_536)}</pre>{body.length > 65_536 && <p className="muted">Body preview truncated at 65,536 characters.</p>}</Section>;
}
function ConnectionRelations({ row }: { row: Row & { route?: unknown } }) {
  return <Section title="Recorded route"><pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", fontSize: 12 }}>{JSON.stringify(row.route ?? {}, null, 2).slice(0, 65_536)}</pre></Section>;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const RELATIONS: Record<EntityType, (p: { row: any }) => ReactNode> = {
  part: PartRelations, part_revision: RevisionRelations, serial: SerialRelations, lot: LotRelations, site: SiteRelations,
  installed_asset: InstalledRelations, ncr: NcrRelations, fault: FaultRelations, work_order: WorkOrderRelations,
  commissioning: CommissioningRelations, location: LocationRelations, person: PersonRelations, connection: ConnectionRelations, document: DocumentRelations,
};


