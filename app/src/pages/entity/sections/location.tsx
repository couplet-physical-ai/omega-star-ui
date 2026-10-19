// A location: its name, the path of places it sits in, what is on hand here (net per part, places
// below zero flagged), the places it contains grouped by kind, and its workstations.

import { useMemo } from "react";
import { mirror, useIndex, type Location, type StockLevel, type Station } from "../../../omega/data";
import { count, quantity, statusWord } from "../../../ui/human";
import { unitOfPart } from "../fields";
import { Callout } from "../frame/Callout";
import { stockTruth } from "../frame/stock";
import { EntityChip, RefTable, Section, type Col } from "../parts";
import { Badge } from "../../../ui/flow";
import { NowLine } from "../frame/Now";
import { by, StockSection, useRelated } from "./common";
import type { TypeModule } from "./types";

const loc = (id: string | null) => mirror.row("locations", id) as Location | null;
const kindWord = (k: string | null | undefined) => (k ? statusWord("location", k, "kind").label : "Place");
const KIND_PLURAL: Record<string, [string, string]> = {
  bin: ["shelf or bin", "shelves and bins"], station: ["workstation", "workstations"], vehicle: ["vehicle", "vehicles"],
  warehouse: ["warehouse", "warehouses"], site: ["site", "sites"],
};
const kindCount = (k: string, n: number) => {
  const [one, many] = KIND_PLURAL[k] ?? [kindWord(k).toLowerCase(), `${kindWord(k).toLowerCase()}s`];
  return `${n.toLocaleString()} ${n === 1 ? one : many}`;
};

/** The places above this one, outermost first (stops on a loop or after 8). */
export function pathOf(r: Location): Location[] {
  const out: Location[] = [];
  const seen = new Set([r.id]);
  let cur = loc(r.parent_id);
  while (cur && !seen.has(cur.id) && out.length < 8) {
    out.unshift(cur);
    seen.add(cur.id);
    cur = loc(cur.parent_id);
  }
  return out;
}

function Path({ row }: { row: Location }) {
  const path = pathOf(row);
  if (!path.length) return null;
  return (
    <nav className="ent-crumbs" aria-label="Inside">
      {path.map((p, i) => (
        <span key={p.id} className="ent-crumb">
          {i > 0 && <span className="ent-crumb-sep" aria-hidden>›</span>}
          <EntityChip type="location" id={p.id} />
        </span>
      ))}
    </nav>
  );
}

type Child = Location & { onHand: string };

function ContainsSection({ rows }: { rows: readonly Location[] }) {
  const byLoc = useIndex("stock_levels", (l: StockLevel) => l.location_id);
  const items = useMemo<Child[]>(() => {
    const net = new Map<string, number>();
    for (const r of rows) net.set(r.id, (byLoc.get(r.id) ?? []).reduce((s, l) => s + Number(l.qty || 0), 0));
    return [...rows]
      .sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name, undefined, { numeric: true }))
      .map((r) => ({ ...r, onHand: net.get(r.id) ? quantity(Math.round(net.get(r.id)! * 1000) / 1000, null) : "" }));
  }, [rows, byLoc]);
  const kinds = useMemo(() => {
    const n = new Map<string, number>();
    for (const r of rows) n.set(r.kind, (n.get(r.kind) ?? 0) + 1);
    return [...n.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([k, c]) => kindCount(k, c));
  }, [rows]);
  const cols: Col<Child>[] = [
    { label: "Place", cell: (r) => <EntityChip type="location" id={r.id} label={r.name || r.code} title={r.code} /> },
    { label: "Kind", cell: (r) => kindWord(r.kind), same: (r) => kindWord(r.kind) },
    { label: "On hand", num: true, cell: (r) => (r.onHand.startsWith("−") ? <span className="ent-neg">{r.onHand}</span> : r.onHand), same: (r) => r.onHand },
  ];
  return (
    <Section title="Contains" count={rows.length} id="contains" badges={rows.length > 1 && kinds.length > 1 ? <>{kinds.map((k) => <Badge key={k} plain>{k}</Badge>)}</> : undefined}>
      <RefTable rows={items} cols={cols} empty="" caption="Places inside this one" />
    </Section>
  );
}

const stationCols: Col<Station>[] = [
  { label: "Workstation", cell: (r) => <span title={r.code}>{r.name || r.code}</span> },
  { label: "Code", cell: (r) => <span className="mono ent-sub-code">{r.code}</span> },
];

function LocationCallouts({ row }: { row: Location }) {
  const levels = useRelated("stock_levels", by.location, row.id);
  const t = useMemo(() => stockTruth(levels, (l) => l.part_id, null), [levels]);
  if (!t.short.length) return null;
  const what = t.short.map((g) => `${(mirror.row("parts", g.key) as { name?: string } | null)?.name ?? "a part"} (${quantity(g.net, unitOfPart(g.key) ?? null)})`).join(", ");
  return (
    <Callout title="Stock below zero here">
      {what}: more moved out of {row.name || "this place"} than was ever received here. {count(t.negativeRows, "row")} need a receipt or a count correction.
    </Callout>
  );
}

function LocationSections({ row }: { row: Location }) {
  const children = useRelated("locations", by.parent, row.id);
  const levels = useRelated("stock_levels", by.location, row.id);
  const stationsRaw = useRelated("stations", by.location, row.id);
  // A station whose code is the location's own is this place itself.
  const stations = useMemo(() => stationsRaw.filter((s) => s.code !== row.code), [stationsRaw, row.code]);
  const hasStock = levels.some((l) => Number(l.qty) !== 0);
  return (
    <>
      {hasStock && <StockSection levels={levels} groupBy="part" title="On hand here" />}
      {children.length > 0 && <ContainsSection rows={children} />}
      {stations.length > 0 && (
        <Section title="Workstations" count={stations.length} id="workstations">
          <RefTable rows={stations} cols={stationCols} empty="" caption="Workstations here" />
        </Section>
      )}
    </>
  );
}

/** "12 lots, 2 units" on hand here (loose stock: "7,165.2 m of Hive power cable"); else "Holds 4 places"; else "Empty". */
export function locationNowText(levels: readonly Pick<StockLevel, "qty" | "lot_id" | "serial_id" | "part_id">[], places: number, loose?: (partId: string, qty: number) => string): string {
  const held = levels.filter((l) => Number(l.qty) > 0);
  const lots = new Set(held.filter((l) => l.lot_id && !l.serial_id).map((l) => l.lot_id)).size;
  const units = new Set(held.filter((l) => l.serial_id).map((l) => l.serial_id)).size;
  const free = held.filter((l) => !l.lot_id && !l.serial_id);
  const parts = new Set(free.map((l) => l.part_id));
  const one = parts.size === 1 && loose ? loose(free[0].part_id, free.reduce((s, l) => s + Number(l.qty), 0)) : "";
  const what = [lots && count(lots, "lot"), units && count(units, "unit"), parts.size && (one || count(parts.size, "part"))].filter(Boolean).join(", ");
  if (what) return what;
  return places ? `Holds ${count(places, "place")}` : "Empty";
}

const looseWords = (partId: string, qty: number) => `${quantity(Math.round(qty * 1000) / 1000, unitOfPart(partId) ?? null)} of ${(mirror.row("parts", partId) as { name?: string } | null)?.name ?? "a part"}`;

function LocationNow({ row }: { row: Location }) {
  const levels = useRelated("stock_levels", by.location, row.id);
  const children = useRelated("locations", by.parent, row.id);
  return <NowLine text={locationNowText(levels, children.length, looseWords)} tip={module.lede?.(row) ?? null} />;
}

export const module: TypeModule<Location> = {
  Sections: LocationSections,
  Now: LocationNow,
  tip: "A place in our buildings or vehicles where stock sits: a warehouse, a shelf or bin, a workstation.",
  Callouts: LocationCallouts,
  title: (r) => r.name || r.code || null,
  lede: (r) => {
    const parent = loc(r.parent_id);
    const k = kindWord(r.kind);
    return parent ? `${k} in ${parent.name || parent.code}.` : null;
  },
  keyFields: ["parent_id", "kind"],
  hiddenFields: ["name"],
  facts: (r) => [
    { key: "parent_id", label: "In", value: r.parent_id ? <Path row={r} /> : null, wide: true },
    { key: "code", value: null },
  ],
};
