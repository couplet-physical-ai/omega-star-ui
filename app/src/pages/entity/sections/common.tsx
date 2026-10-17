// Shared building blocks for the per-type sections. Mirrored relations come from useIndex
// (instant); tall ones (serials, genealogy) from useQuery. Empty relations fold into one quiet
// line; stock is always the net quantity per place, never a count of level rows.

import { TriangleAlert } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import {
  useIndex, useQuery, type BomLine, type Location, type Ncr, type Page, type Qualification, type Row, type Serial, type StockLevel, type MirrorRows, type MirrorType,
} from "../../../omega/data";
import { count, quantity, statusWord } from "../../../ui/human";
import { byCode, byFind, qtyOf } from "../cols";
import { stockTruth, type StockGroup, type StockTruth } from "../frame/stock";
import { DateCell, EntityChip, QueryTable, RefTable, Section, StatusPill, unitLabeller, type Col } from "../parts";

const NONE: never[] = [];
type KeyFn<K extends MirrorType> = (r: MirrorRows[K]) => string | null;

/** Rows of `type` whose key equals `id` (built once per type version). */
export function useRelated<K extends MirrorType>(type: K, keyFn: KeyFn<K>, id: string | null): MirrorRows[K][] {
  return useIndex(type, keyFn).get(id) ?? NONE;
}

export const by = {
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

/** Level rows that hold something (positive or negative). Count them only as rows, never as stock. */
export const onHand = (levels: StockLevel[]) => levels.filter((l) => Number(l.qty) !== 0);
export const sortedBom = (lines: BomLine[]) => [...lines].sort(byFind);

export function Rel<T extends Row>({ title, rows, cols, empty, sub, id }: { title: string; rows: readonly T[]; cols: Col<T>[]; empty: string; sub?: ReactNode; id?: string }) {
  return (
    <Section title={title} count={rows.length} sub={sub} id={id}>
      <RefTable rows={rows} cols={cols} empty={empty} caption={title} />
    </Section>
  );
}

export interface RelSpec {
  title: string;
  rows: readonly Row[];
  cols: Col<never>[];
  empty: string;
  /** Words for the folded line when empty ("quality reports"); default: the title in lower case. */
  none?: string;
}

/** "Nothing else recorded: no quality reports, no units made from it." */
export function Nothing({ what, lead = "Nothing else recorded" }: { what: readonly string[]; lead?: string }) {
  if (!what.length) return null;
  return <p className="ent-empty ent-none">{lead}: {what.map((w) => `no ${w}`).join(", ")}.</p>;
}

/** Relations with rows get a section each; the empty ones share one quiet line. */
export function Rels({ specs }: { specs: RelSpec[] }) {
  const empty = specs.filter((r) => r.rows.length === 0);
  return (
    <>
      {specs.filter((r) => r.rows.length > 0).map((r) => <Rel key={r.title} title={r.title} rows={r.rows} cols={r.cols as Col<Row>[]} empty={r.empty} />)}
      <Nothing what={empty.map((r) => r.none ?? r.title.toLowerCase())} />
    </>
  );
}

/** "75 tested · 12 deploying · 1 in build": statuses by count, most first, in the glossary's words. */
export function statusSummary(entity: string, statuses: readonly (string | null | undefined)[]): string {
  const n = new Map<string, number>();
  for (const s of statuses) if (s) n.set(s, (n.get(s) ?? 0) + 1);
  return [...n.entries()].sort((a, b) => b[1] - a[1]).map(([s, k]) => `${k.toLocaleString()} ${statusWord(entity, s).label.toLowerCase()}`).join(" · ");
}

const serialColsFor = (rows: readonly Serial[]): Col<Serial>[] => {
  const name = unitLabeller(rows.map((r) => r.serial_no));
  return [{ label: "Unit", cell: (r) => <EntityChip type="serial" id={r.id} label={name(r.serial_no)} title={`${r.serial_no} · open unit`} /> }, ...serialCols];
};
const serialCols: Col<Serial>[] = [
  { label: "Status", cell: (r) => <StatusPill entity="serial" status={r.status} /> },
  { label: "Lot", cell: (r) => <EntityChip type="lot" id={r.lot_id} />, same: (r) => (r.lot_id ? "" : "none") },
  { label: "Updated", cell: (r) => <DateCell iso={r.updated_at} /> },
];

/** Units of a part / from a lot: count + status summary in the header, sorted by number, first 10. */
export function Serials({ params, empty, title = "Units", fold }: { params: Record<string, string | number>; empty: string; title?: string; fold?: boolean }) {
  const q = useQuery<Page<Serial>>("/serials", { ...params, limit: 200 }, { types: ["serials"] });
  const rows = useMemo(() => [...(q.data?.items ?? [])].sort(byCode((r) => r.serial_no)), [q.data]);
  const cols = useMemo(() => {
    const all = serialColsFor(rows);
    return rows.every((r) => !r.lot_id) ? all.filter((c) => c.label !== "Lot") : all;
  }, [rows]);
  const more = !!q.data?.next_cursor;
  const n = q.data ? (more ? `${rows.length}+` : rows.length) : undefined;
  if (fold && q.data && !rows.length) return null;
  return (
    <Section title={title} count={n} sub={rows.length ? statusSummary("serial", rows.map((r) => r.status)) : undefined}>
      {!q.data && q.loading ? <div className="ent-loading" aria-busy="true" /> : !q.data && q.error ? (
        <p className="ent-empty bad" title={q.error.message}>Couldn't load the units. Check your connection and open the record again.</p>
      ) : <RefTable rows={rows} cols={cols} empty={empty} caption={title} />}
    </Section>
  );
}

/** Units of a part / from a lot via the server, as a plain table (kept for callers that want no summary). */
export const SerialsTable = ({ params, empty }: { params: Record<string, string | number>; empty: string }) => (
  <QueryTable<Serial> path="/serials" params={{ ...params, limit: 100 }} cols={serialCols} empty={empty} sort={byCode((r) => r.serial_no)} />
);

// ---------- stock ----------

type GroupRow = StockGroup & { id: string };

/**
 * Stock as the net quantity per place (or per part on a location page), places below zero flagged.
 * The rows behind a place (one per lot / unit) open from "Show n rows".
 */
export function StockSection({ levels, groupBy = "location", unit, title = "On hand", partId }: { levels: readonly StockLevel[]; groupBy?: "location" | "part"; unit?: string | null; title?: string; partId?: string | null }) {
  const truth = useMemo(
    () => stockTruth(levels, groupBy === "part" ? (l) => l.part_id : (l) => l.location_id, unit),
    [levels, groupBy, unit],
  );
  if (!truth.groups.length) return null;
  const rows: GroupRow[] = truth.groups.map((g) => ({ ...g, id: g.key }));
  const all: Col<GroupRow>[] = [
    groupBy === "part"
      ? { label: "Part", cell: (g) => <EntityChip type="part" id={g.key} code /> }
      : { label: "Place", cell: (g) => <EntityChip type="location" id={g.key || null} /> },
    { label: "On hand", num: true, cell: (g) => <NetCell g={g} unit={groupBy === "part" ? undefined : truth.unit} partId={groupBy === "part" ? g.key : partId} /> },
    { label: "Made of", cell: (g) => rowsWord(g) },
  ];
  const cols = all.filter((c) => c.label !== "Made of" || truth.groups.some((g) => g.rows.length > 1));
  return (
    <Section title={title} count={netLabel(truth)} countLabel={`${netLabel(truth)} on hand`} sub={stockSub(truth)} id="on-hand">
      <RefTable rows={rows} cols={cols} empty="None in stock." caption={title} />
    </Section>
  );
}

const netLabel = (t: StockTruth) => quantity(t.net, t.unit) || "0";

function stockSub(t: StockTruth): ReactNode {
  const where = t.groups.length > 1 ? `In ${count(t.groups.length, "place")}` : null;
  const neg = t.negativeRows ? (
    <span className="ent-warn-text"><TriangleAlert size={12} aria-hidden /> {count(t.negativeRows, "row")} below zero: moved out with no receipt recorded</span>
  ) : null;
  if (!where && !neg) return null;
  // Two lines, not "In 2 places ·" with the warning wrapped under a dangling separator.
  // .ent-sub is a wrapping flex row: a full-width break puts the warning on its own line.
  return <>{where}{where && neg ? <span className="ent-sub-break" aria-hidden /> : null}{neg}</>;
}

function NetCell({ g, unit, partId }: { g: StockGroup; unit?: string | null; partId?: string | null }) {
  const text = unit !== undefined ? quantity(g.net, unit) : qtyOf(g.net, partId);
  if (g.net >= 0) return <>{text}</>;
  return (
    <span className="ent-neg" title="Below zero: more moved out than was ever received here">
      <TriangleAlert size={12} aria-hidden /> {text}
    </span>
  );
}

const rowsWord = (g: StockGroup) => {
  const units = g.rows.filter((r) => r.serial_id).length;
  const lots = g.rows.length - units;
  return [units ? count(units, "unit") : "", lots ? count(lots, "lot") : ""].filter(Boolean).join(" · ");
};
