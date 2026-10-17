// Genealogy from the server (never mirrored): a serial's build tree (/trace) as a tree of names
// ("What's in it"), what it is fitted into (/where-used) and the units a lot ended up in
// (/affected-units). Its history is the timeline (SerialTimeline.tsx).

import { useMemo, useState } from "react";
import { ChevronRight } from "lucide-react";
import { useQuery, useTable, type Page } from "../../omega/data";
import { useTraceAt } from "../../omega/replay/context";
import { explainCode, Section as HSection } from "../../ui/human";
import { EntityChip, RefTable, Section, when, type Col } from "./parts";
import { clock, componentWords, dayKey, moment, unitWords, utcTip } from "./serial/words";
import "./serial/serial.css";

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

const siteChip = (s: SiteRef | null) => (s ? <EntityChip type="site" id={s.site_id} label={s.site_code} sub={s.functional_location_code} /> : <span className="muted">At the factory</span>);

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

export interface TreeItem {
  n: TraceNode;
  /** "Black box", "Lens panel 2", "Frame + brackets" (a lot: "… lot"). */
  name: string;
  kids: TreeItem[];
}

const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
const bareName = (s: string) => s.replace(/\s*\((sim|simulated|simulated line|P3 core module)\)\s*$/i, "").trim();

/** A node's name: a component by its code ("lens panel 2"), else its part's name, else the code in words. */
export function nodeName(n: Pick<TraceNode, "child_type" | "code" | "part_number">, partName: string | null | undefined): string {
  const comp = n.child_type === "serial" ? componentWords(n.code) : null;
  if (comp) return cap(comp);
  const name = partName ? bareName(partName) : explainCode(n.part_number)?.short ?? explainCode(n.code)?.short.split(" · ")[0] ?? n.part_number;
  return n.child_type === "lot" ? `${name} lot` : name;
}

/** The trace as a tree (children under their parent, cycles cut), named with the parts the mirror knows. */
export function buildTree(rootId: string, nodes: readonly TraceNode[], partName: (partNumber: string) => string | null): TreeItem[] {
  const kids = new Map<string, TraceNode[]>();
  for (const n of nodes) kids.set(n.parent_serial_id, [...(kids.get(n.parent_serial_id) ?? []), n]);
  const walk = (id: string, seen: ReadonlySet<string>): TreeItem[] =>
    (kids.get(id) ?? []).map((n) => ({
      n,
      name: nodeName(n, partName(n.part_number)),
      kids: seen.has(n.child_id) ? [] : walk(n.child_id, new Set(seen).add(n.child_id)),
    }));
  return walk(rootId, new Set([rootId]));
}

/** Open by default: a node whose children have children (a black box of sub-assemblies); a holder of lots starts closed. */
const openByDefault = (t: TreeItem) => t.kids.some((k) => k.kids.length > 0);

function Node({ t, sameDay }: { t: TreeItem; sameDay: boolean }) {
  const [open, setOpen] = useState(() => openByDefault(t));
  const type = t.n.child_type === "lot" ? "lot" : "serial";
  const gone = !!t.n.valid_to;
  const lots = t.kids.filter((k) => k.n.child_type === "lot").length;
  const parts = t.kids.length - lots;
  const inside = [parts && `${parts} part${parts === 1 ? "" : "s"}`, lots && `${lots} lot${lots === 1 ? "" : "s"}`].filter(Boolean).join(" · ");
  const at = gone ? t.n.valid_to! : t.n.valid_from;
  return (
    <li className={gone ? "es-gone" : undefined}>
      <div className="es-node">
        {t.kids.length ? (
          <button type="button" className="es-node-tog" aria-expanded={open} aria-label={`${open ? "Hide" : "Show"} what's in the ${t.name.toLowerCase()}`} onClick={() => setOpen((o) => !o)}>
            <ChevronRight size={14} aria-hidden />
          </button>
        ) : <span aria-hidden />}
        <span className="es-node-name">
          <b>{t.name}</b>
          <EntityChip type={type} id={t.n.child_id} label={t.n.code} />
          {!open && inside && <span>{inside}</span>}
          {t.n.qty !== 1 && <span>× {t.n.qty}</span>}
        </span>
        <span className="es-node-when" title={[t.n.position && `Position ${t.n.position}`, utcTip(at)].filter(Boolean).join(" · ")}>
          {gone ? `Removed ${moment(at)}` : sameDay ? clock(at) : moment(at)}
        </span>
      </div>
      {open && t.kids.length > 0 && (
        <ul>{t.kids.map((k) => <Node key={k.n.edge_id} t={k} sameDay={sameDay} />)}</ul>
      )}
    </li>
  );
}

/** A serial's build tree (one cached query for every reader), cut at the replay instant when there is one. */
export const useTrace = (serialId: string) => useTraceAt(useQuery<Trace>(tracePath(serialId), TREE_PARAMS, { types: GENEALOGY }), serialId);

/** part_number → name, from the mirror. */
function usePartNames(): (partNumber: string) => string | null {
  const parts = useTable("parts");
  return useMemo(() => {
    const m = new Map(parts.map((p) => [p.part_number, p.name]));
    return (pn: string) => m.get(pn) ?? null;
  }, [parts]);
}

/** "What's in it": part names first, sub-assemblies open, their lots one click away. Hidden when nothing is built in. */
export function BuildTree({ serialId, title = "What's in it" }: { serialId: string; title?: string }) {
  const q = useTrace(serialId);
  const partName = usePartNames();
  const tree = useMemo(() => buildTree(serialId, q.data?.nodes ?? [], partName), [serialId, q.data, partName]);
  const nodes = q.data?.nodes ?? [];
  const sameDay = new Set(nodes.map((n) => dayKey(n.valid_from))).size <= 1;
  if (!q.data && q.loading) return <HSection title={title} className="ent-section es-sec"><div className="ent-loading" aria-busy="true" /></HSection>;
  if (!q.data && q.error) return <HSection title={title} className="ent-section es-sec"><p className="ent-empty bad">Couldn't load what's in this unit.</p></HSection>;
  if (!tree.length) return null;
  const first = sameDay && nodes[0] ? `Fitted on ${moment(nodes[0].valid_from).replace(/,.*$/, "")}` : null;
  return (
    <HSection title={title} count={nodes.length} className="ent-section es-sec" action={first ? <span className="es-muted es-num">{first}</span> : undefined}>
      <ul className="es-tree" aria-label={title}>{tree.map((t) => <Node key={t.n.edge_id} t={t} sameDay={sameDay} />)}</ul>
      {q.data?.truncated && <p className="ent-empty">Showing the first {nodes.length} parts.</p>}
    </HSection>
  );
}

const usedCols: Col<UsedIn & { id: string }>[] = [
  { label: "Fitted into", cell: (r) => <EntityChip type="serial" id={r.serial_id} label={unitWords(r.serial_no)} /> },
  { label: "Where that unit is", cell: (r) => siteChip(r.site) },
  { label: "", cell: (r) => (r.current ? null : <span className="pill">Removed</span>) },
];

const usedId = (r: UsedIn) => `${r.serial_id}:${r.depth}`;
const affectedId = (r: AffectedUnit) => r.serial_id;

/** Where a part went (a fault's or NCR's part, a lot's serials): the units it is fitted into. */
export function WhereUsed({ serialId, title = "Fitted into" }: { serialId: string; title?: string }) {
  return (
    <Section title={title}>
      <IdQueryTable path={whereUsedPath(serialId)} idOf={usedId} cols={usedCols} empty="Not fitted into another unit." />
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
  if (!q.data && q.error) return <p className="ent-empty bad">Couldn't load this list.</p>;
  return <RefTable rows={rows} cols={cols} empty={empty} />;
}
