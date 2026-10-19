// Shared building blocks for the per-type sections. Mirrored relations come from useIndex
// (instant); tall ones (serials, genealogy) from useQuery. Empty relations render nothing (absent =
// nothing recorded); stock is always the net quantity per place, never a count of level rows.

import { TriangleAlert } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import {
  useIndex, useQuery, type BomLine, type Location, type Ncr, type Page, type Qualification, type Row, type Serial, type StockLevel, type MirrorRows, type MirrorType,
} from "../../../omega/data";
import { Badge, toneOf } from "../../../ui/flow";
import { count, quantity, statusWord } from "../../../ui/human";
import { byCode, byFind, qtyOf } from "../cols";
import { stockTruth, type StockGroup, type StockTruth } from "../frame/stock";
import { splitLevels } from "../../sheets/inventory/model";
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

export function Rel<T extends Row>({ title, rows, cols, empty, sub, id, badges, defaultOpen }: { title: string; rows: readonly T[]; cols: Col<T>[]; empty: string; sub?: ReactNode; id?: string; badges?: ReactNode; defaultOpen?: boolean }) {
  return (
    <Section title={title} count={rows.length} sub={sub} id={id} badges={badges} defaultOpen={defaultOpen}>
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

/** Kept for callers: an absent section already says "nothing recorded" (DESIGN §5), so this renders nothing. */
export function Nothing(_: { what: readonly string[]; lead?: string }) {
  return null;
}

/** Relations with rows get a section each; empty ones are absent. */
export function Rels({ specs }: { specs: RelSpec[] }) {
  return <>{specs.filter((r) => r.rows.length > 0).map((r) => <Rel key={r.title} title={r.title} rows={r.rows} cols={r.cols as Col<Row>[]} empty={r.empty} />)}</>;
}

/** The ≤ 2 commonest statuses as small badges for a section header ("75 tested", "12 deploying"). */
export function statusBadges(entity: string, statuses: readonly (string | null | undefined)[], max = 2): ReactNode {
  const n = new Map<string, number>();
  for (const s of statuses) if (s) n.set(s, (n.get(s) ?? 0) + 1);
  const top = [...n.entries()].sort((a, b) => b[1] - a[1]).slice(0, n.size > 1 ? max : 0);
  if (!top.length) return null;
  return <>{top.map(([s, k]) => { const w = statusWord(entity, s); return <Badge key={s} plain tone={toneOf(w.tone)} count={k} tip={w.meaning || undefined}>{w.label.toLowerCase()}</Badge>; })}</>;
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
    <Section title={title} count={n} id="units" badges={statusBadges("serial", rows.map((r) => r.status))}>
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
  // One part's stock counts as Inventory does: on hand = what is there (levels above zero), short apart.
  const split = useMemo(() => splitLevels(levels), [levels]);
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
  const onHandLabel = groupBy === "location" ? quantity(split.onHand, truth.unit) || "0" : netLabel(truth);
  return (
    <Section title={title} count={onHandLabel} countLabel={`${onHandLabel} on hand`} badges={stockBadges(truth, groupBy === "location" ? split.short : 0)} defaultOpen={truth.negativeRows > 0} id="on-hand">
      <RefTable rows={rows} cols={cols} empty="None in stock." caption={title} />
    </Section>
  );
}

const netLabel = (t: StockTruth) => quantity(t.net, t.unit) || "0";

/** "3 places" and "1 m short" (Inventory's word: a place below zero is short) as header badges (attention opens the section). */
function stockBadges(t: StockTruth, short: number): ReactNode {
  const where = t.groups.length > 1 ? <Badge plain>{count(t.groups.length, "place")}</Badge> : null;
  const neg = short > 0
    ? <Badge plain tone="warn" tip="More left these places than was ever recorded there: count them">{`${quantity(short, t.unit)} short`}</Badge>
    : t.negativeRows ? <Badge plain tone="warn" count={t.negativeRows} tip="Moved out with no receipt recorded">below zero</Badge> : null;
  return where || neg ? <>{neg}{where}</> : null;
}

function NetCell({ g, unit, partId }: { g: StockGroup; unit?: string | null; partId?: string | null }) {
  const of = (n: number) => (unit !== undefined ? quantity(n, unit) : qtyOf(n, partId));
  if (g.net >= 0) return <>{of(g.net)}</>;
  // "1 m short", never "−1 m" (Inventory's rule: below zero is a gap in the records, not negative stock).
  return (
    <span className="ent-neg" title="Short: more moved out than was ever received here">
      <TriangleAlert size={12} aria-hidden /> {of(-g.net)} short
    </span>
  );
}

const rowsWord = (g: StockGroup) => {
  const units = g.rows.filter((r) => r.serial_id).length;
  const lots = g.rows.length - units;
  return [units ? count(units, "unit") : "", lots ? count(lots, "lot") : ""].filter(Boolean).join(" · ");
};
