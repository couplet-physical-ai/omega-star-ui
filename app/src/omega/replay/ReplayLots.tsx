// As-of only: the lots in this serial's build tree, each shown from when it was received (the lot's
// own received_at) and marked consumed once its build edge exists. Both are real timestamps;
// a lot without a received_at appears only when it was consumed.

import { useMemo } from "react";
import { mirror, useQuery, useTypeVersion, type Lot } from "../data";
import { GENEALOGY, TREE_PARAMS, tracePath, type Trace, type TraceNode } from "../../pages/entity/Genealogy";
import { EntityChip, Section, StatusPill, when } from "../../pages/entity/parts";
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
  return (
    <Section title="Lots" count={rows.length}>
      {rows.length ? (
        <div className="ent-table-wrap">
          <table className="table ent-table">
            <thead><tr><th>Lot</th><th>Part</th><th>Supplier</th><th>Received</th><th>State</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td><EntityChip type="lot" id={r.id} label={r.code} /></td>
                  <td className="mono">{r.part}</td>
                  <td>{r.supplier ?? ""}</td>
                  <td>{when(r.receivedAt, true)}</td>
                  <td>{r.consumedAt ? <StatusPill status="consumed" label={`Consumed ${when(r.consumedAt, true)}`} /> : <StatusPill status="received" />}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="ent-empty">No lots received for this unit yet.</p>
      )}
    </Section>
  );
}
