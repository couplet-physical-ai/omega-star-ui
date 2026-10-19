// A lot: what it is (part name, the unit it was packed for), where it came from, what it was built
// into, and what is still on hand. Contradictions between its status and its stock are called out.

import { useMemo } from "react";
import { mirror, useQuery, type Lot, type Page, type StockLevel } from "../../../omega/data";
import { Badge } from "../../../ui/flow";
import { Code, day, explainCode, quantity, statusWord } from "../../../ui/human";
import { ncrCols } from "../cols";
import { unitOfPart } from "../fields";
import { Callout } from "../frame/Callout";
import { SerialNo, serialOfCase } from "../frame/SerialNo";
import { placeName, stockTruth } from "../frame/stock";
import { useTrace } from "../Genealogy";
import { NowLine } from "../frame/Now";
import { EntityChip, RecordRows, Section, StatusPill, unitLabeller, when, type RecordRow } from "../parts";
import { lotLife } from "../records/life";
import { shortDay, siteTitle } from "../records/text";
import { by, Rel, Serials, StockSection, useRelated } from "./common";
import type { TypeModule } from "./types";

type Attrs = Record<string, unknown>;
const attrs = (r: Lot): Attrs => (r.attrs ?? {}) as Attrs;
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
/** "Telescopic conveyor (equipment)" → "Telescopic conveyor". */
const noRole = (s: string) => s.replace(/\s*\((equipment|technician|robot|vehicle|operator|person)\)$/i, "");
const partName = (id: string | null) => (mirror.row("parts", id) as { name?: string } | null)?.name ?? "";

/** The unit the lot was packed for (`case` "X04R1-P3-SIM-0088/frame-kit", or `for_serial`). */
export const forUnit = (r: Lot) => serialOfCase(attrs(r).for_serial) ?? serialOfCase(attrs(r).case);

/** "1 received Oct 16, 2026 at Telescopic conveyor from simulated inbound truck." + where it stands now. */
export function lotLede(r: Lot): string | null {
  const a = attrs(r);
  const n = r.qty_received != null ? quantity(r.qty_received, unitOfPart(r.part_id) ?? "") : "";
  const at = noRole(str(a.received_by));
  const from = str(r.supplier);
  if (!r.received_at) return from ? `Expected from ${from}.` : null;
  const got = [`${n ? `${n} ` : ""}received ${day(r.received_at)}`, at && `at ${at}`, from && `from ${from}`].filter(Boolean).join(" ");
  const now: Record<string, string> = {
    consumed: "It has since been used in a build.",
    released: "Ready to use.",
    quarantined: "On hold until quality decides what to do with it.",
    scrapped: "It has since been scrapped.",
    received: "Waiting to be checked and released.",
  };
  return `${got.charAt(0).toUpperCase()}${got.slice(1)}.${now[r.status] ? ` ${now[r.status]}` : ""}`;
}

/** Stock and status disagree: used up or scrapped but still on hand, or below zero. */
export function lotContradiction(r: Lot, levels: readonly StockLevel[]): { title: string; body: string } | null {
  const t = stockTruth(levels, (l) => l.location_id, unitOfPart(r.part_id) ?? null);
  const label = statusWord("lot", r.status).label.toLowerCase();
  const places = t.groups.map((g) => `${quantity(g.net, t.unit)} at ${placeName(g.key)}`).join(", ");
  if ((r.status === "consumed" || r.status === "scrapped") && t.net !== 0) {
    return { title: "Stock and status disagree", body: `Marked ${label}, but ${places} is still recorded on hand.` };
  }
  if (t.short.length) {
    return { title: "Stock below zero", body: `${t.short.map((g) => `${placeName(g.key)} shows ${quantity(g.net, t.unit)}`).join(", ")}: more moved out than was received there.` };
  }
  if (r.status === "expected" && t.net > 0) return { title: "Stock and status disagree", body: `Marked expected, but ${places} is already on hand.` };
  return null;
}

function LotCallouts({ row }: { row: Lot }) {
  const levels = useRelated("stock_levels", by.lot, row.id);
  const c = useMemo(() => lotContradiction(row, levels), [row, levels]);
  return c ? <Callout title={c.title}>{c.body}</Callout> : null;
}

// ---------- built into ----------

interface Affected {
  id: string;
  serial_id: string;
  serial_no: string;
  part_number: string;
  status: string;
  site: { site_id: string; site_code: string; functional_location_code: string } | null;
  via_depth: number;
  consumed_at: string;
}

/** The assemblies between the lot and the unit: "TESS subassembly → Black box → P3 #0088". */
function Through({ unit, lotId, depth }: { unit: string; lotId: string; depth: number }) {
  const trace = useTrace(unit);
  const nodes = trace.data?.nodes;
  const chain = useMemo(() => {
    if (!nodes || depth <= 1) return [];
    const parentOf = new Map(nodes.map((n) => [n.child_id, n] as const));
    const out: string[] = [];
    let cur = parentOf.get(lotId)?.parent_serial_id;
    while (cur && cur !== unit && out.length < 8) {
      const n = parentOf.get(cur);
      if (!n) break;
      // "TESS sub-assembly · P3 #0088" → "TESS sub-assembly": the unit is already the row's first column.
      out.push((explainCode(n.code)?.short ?? n.code).split(" · ")[0]);
      cur = n.parent_serial_id;
    }
    return out;
  }, [nodes, lotId, unit, depth]);
  if (depth <= 1) return <span className="muted">Directly</span>;
  if (!chain.length) return <span className="muted">Through {depth - 1} {depth === 2 ? "assembly" : "assemblies"}</span>;
  return <span className="ent-path">{chain.join(" → ")}</span>;
}

const AFFECTED_TYPES = ["genealogy_edges", "genealogy_events", "serials"];
const useAffected = (lotId: string) => useQuery<Page<Omit<Affected, "id">>>(`/lots/${lotId}/affected-units`, { limit: 200 }, { types: AFFECTED_TYPES });

function BuiltInto({ lotId }: { lotId: string }) {
  const q = useAffected(lotId);
  const rows = useMemo<Affected[]>(() => (q.data?.items ?? []).map((r) => ({ ...r, id: r.serial_id })), [q.data]);
  // One line a unit: "P3 #0088 · TESS sub-assembly → Black box", its status, when it was used; the serial number on hover.
  const lines = useMemo<RecordRow[]>(() => {
    const name = unitLabeller(rows.map((r) => r.serial_no));
    return rows.map((r) => ({
      key: r.serial_id, type: "serial", id: r.serial_id, hint: r.serial_no,
      title: <>{name(r.serial_no)}<span className="ent-row-via"> · <Through unit={r.serial_id} lotId={lotId} depth={r.via_depth} />{r.site ? ` · at ${siteTitle((mirror.row("sites", r.site.site_id) as { name?: string } | null)?.name ?? r.site.site_code)}` : null}</span></>,
      badge: <StatusPill entity="serial" status={r.status} />,
      fact: shortDay(r.consumed_at),
    }));
  }, [lotId, rows]);
  if (!q.data && q.loading) return <Section title="Built into"><div className="ent-loading" aria-busy="true" /></Section>;
  if (!rows.length && !q.error) return null;
  return (
    <Section title="Built into" count={rows.length} id="built-into">
      {q.error && !q.data ? <p className="ent-empty bad" title={q.error.message}>Couldn't load what this lot was built into.</p> : <RecordRows rows={lines} label="Units this lot was built into" />}
    </Section>
  );
}

// ---------- the page ----------

function LotSections({ row }: { row: Lot }) {
  const ncrs = useRelated("ncrs", by.lot, row.id);
  const levels = useRelated("stock_levels", by.lot, row.id);
  const made = useQuery<Page<{ id: string }>>("/serials", { lot_id: row.id, limit: 1 }, { types: ["serials"] });
  const hasStock = levels.some((l) => Number(l.qty) !== 0);
  const hasUnits = !!made.data?.items?.length;
  const open = ncrs.filter((n) => n.status !== "closed").length;
  return (
    <>
      <BuiltInto lotId={row.id} />
      {hasStock && <StockSection levels={levels} unit={unitOfPart(row.part_id) ?? null} partId={row.part_id} />}
      {ncrs.length > 0 && <Rel title="Quality reports" id="ncrs" rows={ncrs} cols={ncrCols} empty="" defaultOpen={open > 0} badges={open ? <Badge plain tone="warn" count={open}>open</Badge> : undefined} />}
      {hasUnits && <Serials title="Units made from this lot" params={{ lot_id: row.id }} empty="" />}
    </>
  );
}

/** Where the lot is now: the unit it went into, the place it sits, or who it's expected from. */
function LotNow({ row }: { row: Lot }) {
  const q = useAffected(row.id);
  const levels = useRelated("stock_levels", by.lot, row.id);
  const into = useMemo(() => [...(q.data?.items ?? [])].sort((a, b) => a.via_depth - b.via_depth), [q.data]);
  const tip = lotLede(row);
  if (into.length) {
    const u = into[0];
    const more = into.length > 1 ? ` and ${into.length - 1} more` : "";
    const name = unitLabeller(into.map((r) => r.serial_no))(u.serial_no);
    return <NowLine text={<>Used in <EntityChip type="serial" id={u.serial_id} label={name} title={`${u.serial_no} · open unit`} />{more}</>} at={u.consumed_at} tip={tip} />;
  }
  const t = stockTruth(levels, (l) => l.location_id, unitOfPart(row.part_id) ?? null);
  const here = t.groups.filter((g) => g.net > 0);
  if (here.length === 1) return <NowLine text={<>At <EntityChip type="location" id={here[0].key || null} label={placeName(here[0].key) || undefined} /></>} tip={tip} />;
  if (here.length > 1) return <NowLine text={`At ${here.length} places`} tip={tip} />;
  const from = str(row.supplier);
  if (row.status === "expected") return <NowLine text={from ? `Expected from ${from}` : "Not received yet"} tip={tip} />;
  return row.received_at ? <NowLine text={`Received ${day(row.received_at)}`} at={row.received_at} tip={tip} /> : null;
}

const caseFact = (r: Lot) => {
  const no = forUnit(r);
  return no ? <SerialNo no={no} /> : null;
};

export const module: TypeModule<Lot> = {
  Sections: LotSections,
  Callouts: LotCallouts,
  life: lotLife,
  Now: LotNow,
  tip: "A lot is one supplier kit or batch, from arrival to the build it went into.",
  lede: lotLede,
  keyFields: ["part_id", "case", "qty_received", "received_at", "supplier", "part_revision_id"],
  hiddenFields: ["lot_code", "part_number"],
  facts: (r) => {
    const a = attrs(r);
    const where = noRole(str(a.received_by));
    const pallet = str(a.pallet).replace(/^pallet[-_ ]?/i, "");
    return [
      { key: "part_id", label: "What", value: r.part_id ? <EntityChip type="part" id={r.part_id} title={partName(r.part_id) || undefined} /> : null },
      { key: "case", label: "For", value: caseFact(r) },
      { key: "for_serial", value: null },
      { key: "received_at", value: r.received_at ? <span title={when(r.received_at, true)}>{when(r.received_at)}{where ? ` · ${where}` : ""}</span> : null },
      { key: "part_revision_id", value: r.part_revision_id ? <EntityChip type="part_revision" id={r.part_revision_id} label={`rev ${(mirror.row("part_revisions", r.part_revision_id) as { rev?: string } | null)?.rev ?? ""}`.trim()} /> : null },
      { key: "received_by", label: "Received by (as recorded)", value: str(a.received_by) || null, tier: "details" },
      { key: "pallet", label: "Pallet", value: pallet || null, tier: "details" },
      { key: "rfid_epc", label: "RFID tag", value: str(a.rfid_epc) ? <Code value={str(a.rfid_epc)} /> : null, tier: "secondary" },
    ];
  },
};
