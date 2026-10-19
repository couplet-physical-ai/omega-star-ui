// The Parts step: one as-built tree (P3 › black box › sub-assembly › kit) merging the BOM and the lots
// received, each line with what filled it (a link) and when. The BOM table waits behind a disclosure.

import { AlertTriangle, Check, Circle, X } from "lucide-react";
import { MoreDetails, personName } from "../../../ui/human";
import { partsCount, partsTree, type PartNode } from "./model";
import { LotChip, RecordLink } from "./links";
import type { BomLine, Journey } from "./types";
import { fullTime, placeName, shortDay } from "./words";

const STATE: Record<PartNode["state"], { label: string; Icon: typeof Check }> = {
  fitted: { label: "Fitted", Icon: Check },
  partial: { label: "Partly fitted", Icon: AlertTriangle },
  missing: { label: "Missing", Icon: X },
  extra: { label: "Not in the BOM", Icon: AlertTriangle },
};

/** The as-built tree (and the BOM behind a disclosure); null when nothing went in yet. */
export function PartsBody({ j }: { j: Journey }) {
  const tree = partsTree(j);
  // Built for this unit but not in it yet (a planned unit's lens panels), per BOM part.
  const loose = new Map<string, number>();
  for (const u of j.loose ?? []) loose.set(u.part_id, (loose.get(u.part_id) ?? 0) + 1);
  // Before the build is done an unfilled line is still to come, not missing.
  const early = j.journey_status === "planned" || j.journey_status === "in_build";
  if (!tree.length && !j.bom?.length) return null;
  return (
    <>
      {tree.length > 0 && (
        <ul className="jr-tree" aria-label="Parts, as built">
          {tree.map((n) => <Node key={n.key} n={n} early={early} loose={loose} />)}
        </ul>
      )}
      {j.bom?.length ? <Engineering lines={j.bom} /> : null}
    </>
  );
}

/** The section's header badge: "11 of 11 fitted", "2 missing" once the build is done. */
export function partsBadge(j: Journey): { text: string; tone: "good" | "warn" | "neutral" } | null {
  const c = partsCount(j.bom);
  if (!c) return null;
  const early = j.journey_status === "planned" || j.journey_status === "in_build";
  if (c.missing && !early) return { text: `${c.missing} missing`, tone: "warn" };
  if (!c.expected) return { text: `${c.extra} fitted`, tone: "neutral" };
  return { text: `${c.filled} of ${c.expected} fitted`, tone: c.missing ? "neutral" : "good" };
}

function Node({ n, early, loose }: { n: PartNode; early: boolean; loose: ReadonlyMap<string, number> }) {
  const toCome = early && n.state === "missing";
  const built = toCome && n.line?.part_id ? (loose.get(n.line.part_id) ?? 0) : 0;
  const s = toCome ? { label: built ? `${built} built, not fitted yet` : "Not fitted yet", Icon: Circle } : STATE[n.state];
  const f = n.fill;
  const name = f?.kind === "serial" ? <RecordLink type="serial" id={f.id} title={`${f.code} · open the unit`}>{n.name}</RecordLink> : n.name;
  return (
    <li className={`jr-node ${toCome ? "to-come" : n.state}`}>
      <div className="jr-node-row">
        <span className="jr-node-mark" aria-hidden><s.Icon size={12} strokeWidth={2.5} /></span>
        <span className="jr-node-name">{name}</span>
        {n.state !== "fitted" && <span className="jr-node-state">{s.label}{n.qty ? ` · ${n.qty}` : ""}</span>}
        <span className="h-sr">{n.state === "fitted" ? "Fitted" : ""}</span>
        {f?.kind === "lot" && <LotChip id={f.id} code={f.code} />}
        <NodeWhen n={n} />
      </div>
      {n.children.length > 0 && (
        <ul className="jr-tree">
          {n.children.map((c) => <Node key={c.key} n={c} early={early} loose={loose} />)}
        </ul>
      )}
    </li>
  );
}

/** One date per line (fitted / used, else received); the supplier, the other date and who did it on hover. */
function NodeWhen({ n }: { n: PartNode }) {
  const m = n.material;
  const f = n.fill;
  const at = f?.at || m?.received_at;
  if (!at) return null;
  const from = m?.supplier ? ` from ${placeName(m.supplier).replace(/^simulated\s+/i, "")}` : "";
  const hover = [m?.received_at ? `Received ${fullTime(m.received_at)}${from}` : "", f?.at ? `${m ? "Used" : "Fitted"} ${fullTime(f.at)}${f.by ? ` by ${personName(f.by)}` : ""}` : ""].filter(Boolean).join(" · ");
  return <time className="jr-node-meta" dateTime={at} title={hover}>{shortDay(at)}</time>;
}

function Engineering({ lines }: { lines: readonly BomLine[] }) {
  return (
    <MoreDetails label="Engineering detail">
      <div className="h-stack-wrap">
        <table className="table h-stack jr-eng">
          <thead>
            <tr><th>Level</th><th>Into</th><th>Find #</th><th>Part number</th><th className="num">Planned</th><th className="num">Fitted</th></tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={`${l.parent_serial_no}/${l.find_number}/${i}`}>
                <td data-label="Level">{l.level}</td>
                <td data-label="Into" className="mono">{l.parent_part_number ?? l.parent_serial_no}</td>
                <td data-label="Find #">{l.find_number || "—"}</td>
                <td data-label="Part number"><RecordLink type="part" id={l.part_id} title={l.part_name}><span className="mono">{l.part_number}</span></RecordLink></td>
                <td data-label="Planned" className="num">{l.qty_expected} {l.uom}</td>
                <td data-label="Fitted" className="num">{Math.max(0, l.qty_filled)} {l.uom}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </MoreDetails>
  );
}
