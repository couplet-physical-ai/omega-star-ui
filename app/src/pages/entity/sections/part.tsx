// A part: what it is and how it's tracked, its units (status summary), stock as a net quantity per
// place, its bill of materials (revision switcher, kept in the tab's `rev` param), lots, and where
// it's used. Empty relations fold into one line.

import { useMemo } from "react";
import type { Part, PartRevision } from "../../../omega/data";
import { Code, count, quantity, statusWord, workerName } from "../../../ui/human";
import { bomRows, lotCols, newest, revisionCols, usedInRows } from "../cols";
import { unitOfPart } from "../fields";
import { revWords } from "../frame/title";
import { Badge } from "../../../ui/flow";
import { NowLine } from "../frame/Now";
import { placeName, stockTruth } from "../frame/stock";
import { shortPlaces, splitLevels, STATE_WORD } from "../../sheets/inventory/model";
import { RecordRows, Section } from "../parts";
import { by, Rel, Serials, sortedBom, statusBadges, StockSection, useRelated } from "./common";
import type { SectionView, TypeModule } from "./types";

type Attrs = Record<string, unknown>;
const attrs = (r: Part): Attrs => (r.attrs ?? {}) as Attrs;
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** Latest released revision, else the newest. */
export const currentRev = (revs: readonly PartRevision[]) =>
  [...revs].sort((a, b) => b.created_at.localeCompare(a.created_at)).find((r) => r.status === "released") ?? [...revs].sort((a, b) => b.created_at.localeCompare(a.created_at))[0];

/** `d_class` {"tes":1,"pcu":1,"hives":6} → "1 TES · 1 PCU · 6 Hives (illustrative)". */
export function configText(v: unknown): string | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const NAMES: Record<string, [string, string]> = { tes: ["TES", "TES"], pcu: ["PCU", "PCUs"], hives: ["Hive", "Hives"], hive: ["Hive", "Hives"], bb: ["black box", "black boxes"] };
  const parts = Object.entries(o)
    .filter(([, n]) => typeof n === "number")
    .map(([k, n]) => {
      const [one, many] = NAMES[k] ?? [k.replace(/_/g, " "), k.replace(/_/g, " ")];
      return `${n} ${n === 1 ? one : many}`;
    });
  if (!parts.length) return null;
  const st = str(o.source_status);
  return `${parts.join(" · ")}${st ? ` (${st})` : ""}`;
}

/** "IS-Deployment installation/cable_bom.py sha256:b1e0b76…" → the script with its hash shortened. */
const sourceText = (s: string) => s.replace(/sha256:([0-9a-f]{7})[0-9a-f]{20,}/gi, "sha256:$1…");

function RevSwitch({ revs, cur, view }: { revs: readonly PartRevision[]; cur: PartRevision; view?: SectionView }) {
  if (revs.length < 2 || !view) return null;
  return (
    <label className="ent-rev-switch">
      <span className="h-sr">Revision</span>
      <select className="field" value={cur.id} onChange={(e) => view.setParams({ rev: e.target.value === currentRev(revs)?.id ? "" : e.target.value })}>
        {revs.map((r) => <option key={r.id} value={r.id}>rev {revWords(r.rev)} · {statusWord("part_revision", r.status).label}</option>)}
      </select>
    </label>
  );
}

function PartSections({ row, view }: { row: Part; view?: SectionView }) {
  const revs = useRelated("part_revisions", by.part, row.id);
  const picked = revs.find((r) => r.id === view?.params.rev);
  const cur = picked ?? currentRev(revs);
  const bom = sortedBom(useRelated("bom_lines", by.parentRev, cur?.id ?? null));
  const usedIn = useRelated("bom_lines", by.childPart, row.id);
  const levels = useRelated("stock_levels", by.part, row.id);
  const lotsRaw = useRelated("lots", by.part, row.id);
  const lots = useMemo(() => [...lotsRaw].sort(newest((l) => l.received_at ?? l.created_at)), [lotsRaw]);
  const hasStock = levels.some((l) => Number(l.qty) !== 0);
  const tracked = row.trace_level === "serial";
  return (
    <>
      {tracked && <Serials params={{ part_id: row.id }} empty="No units of this part yet." fold />}
      {hasStock && <StockSection levels={levels} unit={unitOfPart(row.id) ?? null} partId={row.id} />}
      {bom.length > 0 && cur && (
        <Section title="Bill of materials" count={bom.length} id="bom" aside={<RevSwitch revs={revs} cur={cur} view={view} />} badges={revs.length < 2 ? <Badge plain>rev {revWords(cur.rev)}</Badge> : undefined}>
          <BomTable lines={bom} />
        </Section>
      )}
      {lots.length > 0 && <Rel title="Lots" rows={lots} cols={lotCols} empty="" badges={statusBadges("lot", lots.map((l) => l.status))} />}
      {usedIn.length > 0 && (
        <Section title="Used in" count={usedIn.length} id="used-in">
          <RecordRows rows={usedInRows(usedIn)} label="Used in" />
        </Section>
      )}
      {revs.length > 1 && <Rel title="Revisions" rows={revs} cols={revisionCols} empty="" />}
      {!tracked && <Serials params={{ part_id: row.id }} empty="No units of this part." fold />}
    </>
  );
}

/**
 * "24 on hand at 3 places" / "1 on hand · 1 short at Test lab" / "None on hand", by Inventory's rule (one
 * truth for stock): on hand adds up what is there (levels above zero); a place below zero is short, said
 * apart, never netted against what is on hand elsewhere.
 */
export function partStockWords(levels: Parameters<typeof stockTruth>[0], unit: string | null): string {
  const { onHand } = splitLevels(levels);
  const t = stockTruth(levels, (l) => l.location_id, unit);
  const here = t.groups.filter((g) => g.net > 0).length;
  const has = onHand > 0 ? `${quantity(onHand, t.unit)} on hand${here > 1 ? ` at ${count(here, "place")}` : ""}` : "None on hand";
  const places = shortPlaces(levels);
  if (!places.length) return has;
  const more = places.length > 1 ? ` and ${count(places.length - 1, "other place")}` : "";
  return `${has} · ${quantity(places[0].short, t.unit)} short at ${placeName(places[0].locationId)}${more}`;
}

function PartNow({ row }: { row: Part }) {
  const levels = useRelated("stock_levels", by.part, row.id);
  const short = useMemo(() => shortPlaces(levels).length, [levels]);
  if (row.trace_level === "none" && !levels.length) return null;
  const text = partStockWords(levels, unitOfPart(row.id) ?? null);
  // Inventory's word for a place below zero ("Check count"), with what it means on hover.
  return <NowLine text={text} badge={short ? { label: STATE_WORD.check.label, tone: "warn", tip: STATE_WORD.check.meaning } : null} tip={module.lede?.(row) ?? null} />;
}

const BomTable = ({ lines }: { lines: Parameters<typeof sortedBom>[0] }) => <RecordRows rows={bomRows(lines)} label="Bill of materials" />;

export const module: TypeModule<Part> = {
  Sections: PartSections,
  Now: PartNow,
  tip: "A part is a kind of thing we buy or build; its stock, lots and units are the real items.",
  title: (r) => r.name || null,
  lede: (r) => {
    const how = statusWord("part", r.trace_level, "trace_level").label.toLowerCase();
    const kind = r.part_class && r.part_class !== "simulated" ? statusWord("part", r.part_class, "part_class").label.toLowerCase() : "part";
    const u = unitOfPart(r.id);
    return `A ${kind}${r.trace_level === "none" ? ", not tracked" : `, tracked ${how}`}${u ? `, counted in ${u}` : ""}.`;
  },
  keyFields: ["part_class", "trace_level", "uom", "source_status", "d_class", "cable_class"],
  hiddenFields: ["name", "part_number"],
  facts: (r) => {
    const a = attrs(r);
    return [
      { key: "part_class", value: r.part_class === "simulated" ? null : r.part_class },
      { key: "uom", label: "Counted in", value: unitOfPart(r.id) ?? null },
      { key: "d_class", label: "Configuration", value: configText(a.d_class) },
      { key: "netsuite_item_id", label: "NetSuite item", value: r.netsuite_item_id ? <Code value={r.netsuite_item_id} /> : null, tier: "secondary" },
      { key: "source", label: "Source", value: str(a.source) ? sourceText(str(a.source)) : null, tier: "details" },
      { key: "carrier", label: "Put away by", value: str(a.carrier) ? workerName(str(a.carrier)) : null, tier: "details" },
      { key: "unit_kind", label: "Unit type", value: str(a.unit_kind) ? str(a.unit_kind).toUpperCase() : null, tier: "details" },
      { key: "description", value: null },
    ];
  },
};
