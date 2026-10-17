// As-of only: the lots in this serial's build tree, each shown from when it was received (the lot's
// own received_at) and marked consumed once its build edge exists. Both are real timestamps;
// a lot without a received_at appears only when it was consumed.

import { useMemo } from "react";
import { mirror, useQuery, useTypeVersion, type Lot } from "../data";
import { GENEALOGY, TREE_PARAMS, tracePath, type Trace, type TraceNode } from "../../pages/entity/Genealogy";
import { EntityChip, Section } from "../../pages/entity/parts";
import { moment, shortDay } from "../../pages/entity/serial/words";
import { by } from "./asOf";
import { useAsOf } from "./context";

interface LotRow {
  id: string;
  code: string;
  part: string;
  supplier: string | null;
  receivedAt: string | null;
  consumedAt: string | null;
}

/** One row per lot (its earliest edge), as of `at`: received by then, consumed by then. */
export function lotsAsOf(nodes: readonly TraceNode[], lotOf: (id: string) => Lot | null, at: number): LotRow[] {
  const first = new Map<string, TraceNode>();
  for (const n of nodes) if (n.child_type === "lot" && (!first.has(n.child_id) || n.valid_from < first.get(n.child_id)!.valid_from)) first.set(n.child_id, n);
  const rows: LotRow[] = [];
  for (const n of first.values()) {
    const lot = lotOf(n.child_id);
    const receivedAt = lot?.received_at && by(lot.received_at, at) ? lot.received_at : null;
    const consumedAt = by(n.valid_from, at) ? n.valid_from : null;
    if (receivedAt || consumedAt) rows.push({ id: n.child_id, code: n.code, part: n.part_number, supplier: lot?.supplier ?? null, receivedAt, consumedAt });
  }
  return rows.sort((a, b) => (a.receivedAt ?? a.consumedAt ?? "").localeCompare(b.receivedAt ?? b.consumedAt ?? "") || a.code.localeCompare(b.code));
}

/** A part number in words: the mirror's part name (without "(sim)"), else the number. */
const partName = (pn: string) =>
  ((mirror.rows("parts") as unknown as readonly { part_number: string; name: string }[]).find((p) => p.part_number === pn)?.name ?? pn).replace(/\s*\((sim|simulated)\)\s*$/i, "");

export function ReplayLots({ serialId }: { serialId: string }) {
  const a = useAsOf(serialId);
  const trace = useQuery<Trace>(tracePath(serialId), TREE_PARAMS, { types: GENEALOGY }).data;
  const v = useTypeVersion("lots");
  const at = a?.at;
  const rows = useMemo(() => {
    void v;
    return at === undefined ? [] : lotsAsOf(trace?.nodes ?? [], (id) => mirror.row("lots", id) as Lot | null, at);
  }, [trace, at, v]);
  if (!a) return null;
  // A used lot is under "What's in it" already: this card lists the lots still waiting, so the two never repeat.
  const waiting = rows.filter((r) => !r.consumedAt);
  const used = rows.length - waiting.length;
  return (
    <div className="es-card" data-present-card="lots">
      <Section title="Lots in stock" count={waiting.length}>
        {waiting.length ? (
          <div className="ent-table-wrap">
            <table className="table ent-table">
              <thead><tr><th>Part</th><th>Lot</th><th>Received</th></tr></thead>
              <tbody>
                {waiting.map((r) => (
                  <tr key={r.id}>
                    <td data-label="Part" title={r.part}>{partName(r.part)}</td>
                    <td data-label="Lot"><EntityChip type="lot" id={r.id} label={r.code} /></td>
                    <td data-label="Received" title={r.receivedAt ? [moment(r.receivedAt), r.supplier && `from ${r.supplier}`].filter(Boolean).join(" ") : undefined}>{r.receivedAt ? shortDay(r.receivedAt) : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="ent-empty">{used ? `${used === 1 ? "Its one lot is" : `All ${used} lots are`} built in; see What's in it.` : "No lots received for this unit yet."}</p>
        )}
        {waiting.length > 0 && used > 0 && <p className="ent-empty">{used === 1 ? "1 more is" : `${used} more are`} built in already; see What's in it.</p>}
      </Section>
    </div>
  );
}
