// A part: what it is and how it's tracked, its units (status summary), stock as a net quantity per
// place, its bill of materials (revision switcher, kept in the tab's `rev` param), lots, and where
// it's used. Empty relations fold into one line.

import { useMemo } from "react";
import type { Part, PartRevision } from "../../../omega/data";
import { Code, statusWord, workerName } from "../../../ui/human";
import { bomCols, lotCols, newest, revisionCols, usedInCols } from "../cols";
import { unitOfPart } from "../fields";
import { revWords } from "../frame/title";
import { RefTable, Section } from "../parts";
import { by, Nothing, Rel, Serials, sortedBom, StockSection, statusSummary, useRelated } from "./common";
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
  const none = [
    !bom.length && "bill of materials",
    !hasStock && "stock on hand",
    !lots.length && "lots",
    !usedIn.length && "assemblies using it",
    !revs.length && "revisions",
  ].filter(Boolean) as string[];
  return (
    <>
      {tracked && <Serials params={{ part_id: row.id }} empty="No units of this part yet." fold />}
      {hasStock && <StockSection levels={levels} unit={unitOfPart(row.id) ?? null} partId={row.id} />}
      {bom.length > 0 && cur && (
        <Section title="Bill of materials" count={bom.length} id="bom" aside={<RevSwitch revs={revs} cur={cur} view={view} />} sub={revs.length < 2 ? `Revision ${revWords(cur.rev)}` : undefined}>
          <BomTable lines={bom} />
        </Section>
      )}
      {lots.length > 0 && <Rel title="Lots" rows={lots} cols={lotCols} empty="" sub={statusSummary("lot", lots.map((l) => l.status))} />}
      {usedIn.length > 0 && <Rel title="Used in" rows={usedIn} cols={usedInCols} empty="" />}
      {revs.length > 1 && <Rel title="Revisions" rows={revs} cols={revisionCols} empty="" />}
      {!tracked && <Serials params={{ part_id: row.id }} empty="No units of this part." fold />}
      <Nothing what={none} />
    </>
  );
}

const BomTable = ({ lines }: { lines: Parameters<typeof sortedBom>[0] }) => <RefTable rows={lines} cols={bomCols} empty="" caption="Bill of materials" />;

export const module: TypeModule<Part> = {
  Sections: PartSections,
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
