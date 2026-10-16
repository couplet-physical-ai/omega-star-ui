// Genealogy from the server (never mirrored): a serial's build tree (/trace), what it is built
// into (/where-used) and the units a lot ended up in (/affected-units). Its history is the
// timeline (SerialTimeline.tsx).

import { useMemo } from "react";
import { useQuery, type Page } from "../../omega/data";
import { useTraceAt } from "../../omega/replay/context";
import { EntityChip, RefTable, Section, when, qty, type Col } from "./parts";

export const GENEALOGY = ["genealogy_edges", "genealogy_events", "serials"];
/** One answer per serial, shared by the build tree, the lifecycle rail and the #timeline scroll. */
export const TREE_PARAMS = { limit: 200 };
export const tracePath = (serialId: string) => `/serials/${serialId}/trace`;
export const whereUsedPath = (serialId: string) => `/serials/${serialId}/where-used`;

export interface TraceNode {
  depth: number;
  edge_id: string;
  parent_serial_id: string;
  child_type: string;
  child_id: string;
  code: string;
  part_number: string;
  position: string | null;
  qty: number;
  valid_from: string;
  valid_to: string | null;
}
export interface Trace {
  nodes: TraceNode[];
  truncated: boolean;
}
interface SiteRef {
  site_id: string;
  site_code: string;
  functional_location_code: string;
}
interface UsedIn {
  serial_id: string;
  serial_no: string;
  part_number: string;
  position: string | null;
  depth: number;
  current: boolean;
  site: SiteRef | null;
}
interface AffectedUnit {
  serial_id: string;
  serial_no: string;
  part_number: string;
  status: string;
  site: SiteRef | null;
  via_depth: number;
  consumed_at: string;
}

const siteChip = (s: SiteRef | null) => (s ? <EntityChip type="site" id={s.site_id} label={s.site_code} sub={s.functional_location_code} /> : <span className="muted">Not installed</span>);

/** Rows of the build tree in depth-first order (children under their parent). */
export function treeOrder(rootId: string, nodes: readonly TraceNode[]): TraceNode[] {
  const kids = new Map<string, TraceNode[]>();
  for (const n of nodes) kids.set(n.parent_serial_id, [...(kids.get(n.parent_serial_id) ?? []), n]);
  const out: TraceNode[] = [];
  const walk = (id: string, seen: Set<string>) => {
    for (const n of kids.get(id) ?? []) {
      out.push(n);
      if (!seen.has(n.child_id)) walk(n.child_id, new Set(seen).add(n.child_id));
    }
  };
  walk(rootId, new Set([rootId]));
  return out;
}

function TraceRow({ n }: { n: TraceNode }) {
  const type = n.child_type === "lot" ? "lot" : "serial";
  return (
    <tr className={n.valid_to ? "ent-gone" : undefined}>
      <td>
        <span className="ent-tree" style={{ paddingLeft: (n.depth - 1) * 18 }}>
          <EntityChip type={type} id={n.child_id} label={n.code} />
        </span>
      </td>
      <td className="mono">{n.part_number}</td>
      <td>{n.position ?? ""}</td>
      <td className="num">{qty(n.qty)}</td>
      <td>{n.valid_to ? `Removed ${when(n.valid_to)}` : when(n.valid_from)}</td>
    </tr>
  );
}

/** A serial's build tree (one cached query for every reader), cut at the replay instant when there is one. */
export const useTrace = (serialId: string) => useTraceAt(useQuery<Trace>(tracePath(serialId), TREE_PARAMS, { types: GENEALOGY }), serialId);

export function BuildTree({ serialId }: { serialId: string }) {
  const q = useTrace(serialId);
  const rows = useMemo(() => treeOrder(serialId, q.data?.nodes ?? []), [serialId, q.data]);
  const body = !q.data && q.loading ? <div className="ent-loading" aria-busy="true" /> : rows.length ? (
    <div className="ent-table-wrap">
      <table className="table ent-table">
        <thead><tr><th>Component</th><th>Part</th><th>Position</th><th className="num">Qty</th><th>Since</th></tr></thead>
        <tbody>{rows.map((n) => <TraceRow key={n.edge_id} n={n} />)}</tbody>
      </table>
    </div>
  ) : <p className="ent-empty">{q.error ? `Couldn't load: ${q.error.message}` : "Nothing is built into this serial."}</p>;
  return <Section title="Built from" count={q.data ? rows.length : undefined}>{body}</Section>;
}

const usedCols: Col<UsedIn & { id: string }>[] = [
  { label: "Built into", cell: (r) => <EntityChip type="serial" id={r.serial_id} label={r.serial_no} /> },
  { label: "Part", cell: (r) => <span className="mono">{r.part_number}</span> },
  { label: "Position", cell: (r) => r.position ?? "" },
  { label: "Where", cell: (r) => siteChip(r.site) },
  { label: "", cell: (r) => (r.current ? null : <span className="pill">Past</span>) },
];

const usedId = (r: UsedIn) => `${r.serial_id}:${r.depth}`;
const affectedId = (r: AffectedUnit) => r.serial_id;

export function WhereUsed({ serialId, title = "Built into" }: { serialId: string; title?: string }) {
  return (
    <Section title={title}>
      <IdQueryTable path={whereUsedPath(serialId)} idOf={usedId} cols={usedCols} empty="Not built into anything." />
    </Section>
  );
}

const affectedCols: Col<AffectedUnit & { id: string }>[] = [
  { label: "Unit", cell: (r) => <EntityChip type="serial" id={r.serial_id} label={r.serial_no} /> },
  { label: "Part", cell: (r) => <span className="mono">{r.part_number}</span> },
  { label: "Where", cell: (r) => siteChip(r.site) },
  { label: "Consumed", cell: (r) => when(r.consumed_at) },
  { label: "Levels", num: true, cell: (r) => r.via_depth },
];

export function AffectedUnits({ lotId, title = "Affected units" }: { lotId: string; title?: string }) {
  return (
    <Section title={title}>
      <IdQueryTable path={`/lots/${lotId}/affected-units`} idOf={affectedId} cols={affectedCols} empty="No unit has consumed this lot." />
    </Section>
  );
}

/** QueryTable for answers whose rows have no `id` of their own. */
function IdQueryTable<T>({ path, idOf, cols, empty }: { path: string; idOf(r: T): string; cols: Col<T & { id: string }>[]; empty: string }) {
  const q = useQuery<Page<T>>(path, TREE_PARAMS, { types: GENEALOGY });
  const rows = useMemo(() => (q.data?.items ?? []).map((r) => ({ ...r, id: idOf(r) })), [q.data, idOf]);
  if (!q.data && q.loading) return <div className="ent-loading" aria-busy="true" />;
  if (!q.data && q.error) return <p className="ent-empty bad">Couldn't load: {q.error.message}</p>;
  return <RefTable rows={rows} cols={cols} empty={empty} />;
}

