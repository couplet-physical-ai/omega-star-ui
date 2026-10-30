// A space Dashboard's live part (DESIGN.md §3a/§4): the process strip, ≤4 KPIs and what needs attention,
// from the Omegastar mirror (dash.ts builds the numbers). SpaceHome.tsx frames it with the header, Go
// deeper, the Plan and the other apps.

import { useEffect, useMemo, useState } from "react";
import { useQuery, useTable } from "../../omega/data";
import { useOperatingSerials } from "../../omega/fleet";
import { Badge, Empty, GroupedList, KpiTiles, Panel, StageStrip, StatusBadge, type GroupDef, type Kpi, type ListRow, type Stage } from "../../ui/flow";
import { dataCall } from "../../ui/dataCall";
import { humanTitle } from "../../ui/human";
import { useSerialNos } from "../deploy/useSerialNos";
import { loadAudit } from "../glance/data";
import { useBoard } from "../transit/data";
import { isSimulated as isSimShipment, statusFilterOf } from "../transit/model";
import { buildDash, FLEET_KINDS, type Dash, type DashBadge, type DashGroup, type DashKind, type ShipmentBrief, type Tables, type Target } from "./dash";

/** Re-renders every `ms` so relative times stay true. */
export function useNow(ms = 60_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

/** The mirrored tables every dashboard reads (no fetch: the mirror keeps them). */
export function useTables(): Tables {
  const work_orders = useTable("work_orders");
  const ncrs = useTable("ncrs");
  const lots = useTable("lots");
  const stock_levels = useTable("stock_levels");
  const parts = useTable("parts");
  const sites = useTable("sites");
  const commissionings = useTable("commissionings");
  const faults = useTable("faults");
  const installed_assets = useTable("installed_assets");
  const ems_links = useTable("ems_links");
  const machines = useTable("machines");
  const purchase_orders = useTable("purchase_orders");
  return useMemo(
    () => ({ work_orders, ncrs, lots, stock_levels, parts, sites, commissionings, faults, installed_assets, ems_links, machines, purchase_orders }),
    [work_orders, ncrs, lots, stock_levels, parts, sites, commissionings, faults, installed_assets, ems_links, machines, purchase_orders],
  );
}

/** Changes written by simulation agents in the last hour (null while counting), every 5 min. */
function useSimChanges(on: boolean): number | null {
  const agents = useTable("agents");
  const [n, setN] = useState<number | null>(null);
  const simIds = useMemo(() => new Set(agents.filter((a) => a.kind === "sim").map((a) => a.id)), [agents]);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => setTick((k) => k + 1), 5 * 60_000);
    return () => clearInterval(t);
  }, [on]);
  useEffect(() => {
    if (!on || !simIds.size) return;
    let alive = true;
    const now = Date.now();
    loadAudit(dataCall({ page: "The Dashboard", maxAgeMs: 60_000 }), now, 10).then(
      (w) => alive && setN(w.rows.filter((r) => r.agent_id && simIds.has(r.agent_id) && r.action !== "machine.heartbeat" && now - Date.parse(r.occurred_at) <= 3_600_000).length),
      () => alive && setN(null),
    );
    return () => {
      alive = false;
    };
  }, [on, simIds, tick]);
  return n;
}

type SerialList = { items: { id: string; serial_no: string; status: string }[] };
const SERIAL_OPTS = { types: ["serials", "installed_assets", "ems_links"], maxAgeMs: 300_000 };
const LIVE = statusFilterOf("live");

/** Deployment's reads beyond the mirror: live shipments (Transit's board), unit names, and serials marked on site. */
function useDeployReads(on: boolean) {
  const board = useBoard({ status: LIVE, scenario: "" }, on);
  const serialNos = useSerialNos(on);
  const installed = useQuery<SerialList>(on ? "/serials" : null, { status: "installed", limit: 500 }, SERIAL_OPTS);
  const shipments = useMemo<ShipmentBrief[] | null>(
    () =>
      board.error && !board.rows.length
        ? null
        : board.rows.map((r) => ({
            id: r.shipment.id,
            title: humanTitle("shipment", r.shipment as unknown as Record<string, unknown>) || `Shipment ${r.shipment.reference}`,
            status: r.shipment.status,
            lateBy: r.eta.late_by_s,
            eta: r.eta.eta,
            destination: r.destination?.name ?? null,
            sim: isSimShipment(r.shipment),
          })),
    [board.rows, board.error],
  );
  const onSite = useMemo(() => installed.data?.items ?? [], [installed.data]);
  // Until the board answers, the stage shows "—" rather than a 0 that turns into 3.
  return { shipments, shipmentsPending: on && board.loading && !board.rows.length, serialNos, onSite };
}

/** The space's dashboard, live; null until Omega Star is readable (`on`). */
export function useSpaceDash(space: { id: string; name: string }, kind: DashKind, on: boolean): { dash: Dash | null; pending: Set<string> } {
  const t = useTables();
  const now = useNow();
  const operating = useOperatingSerials(on && FLEET_KINDS.has(kind));
  const simChanges = useSimChanges(on && kind === "sims");
  const dep = useDeployReads(on && kind === "deployment");
  const extra = useMemo(
    () => ({ operating, simChanges, spaceId: space.id, shipments: dep.shipments, serialNos: dep.serialNos, onSite: dep.onSite }),
    [operating, simChanges, space.id, dep.shipments, dep.serialNos, dep.onSite],
  );
  const dash = useMemo(() => (on ? buildDash(kind, t, now, extra) : null), [on, kind, t, now, extra]);
  const pending = useMemo(() => new Set(dep.shipmentsPending ? ["ship"] : []), [dep.shipmentsPending]);
  return { dash, pending };
}

// ---------- drawing ----------

type Go = (to: Target) => void;

/** A dash badge as the kit's: a status pill when it names one, else words in a tone. */
export function DashBadgeView({ b }: { b: DashBadge }) {
  if (b.entity && b.value && b.count === undefined) return <StatusBadge entity={b.entity} value={b.value} field={b.field} plain />;
  return (
    <Badge tone={b.tone} count={b.count} tip={b.hint} plain>
      {b.label}
    </Badge>
  );
}

/** Dash groups as the kit's GroupedList groups. */
export function toGroups(groups: readonly DashGroup[], go: Go): GroupDef[] {
  return groups.map((g) => ({
    key: g.key,
    label: g.label,
    count: g.count,
    attention: g.attention,
    open: g.open,
    tone: g.tone,
    fact: g.fact,
    rows: g.rows.map(
      (r): ListRow => ({
        key: r.key,
        title: r.title,
        badge: r.badge ? <DashBadgeView b={r.badge} /> : undefined,
        fact: r.fact,
        sim: r.sim,
        hint: r.hint,
        onOpen: r.to ? () => go(r.to!) : undefined,
      }),
    ),
  }));
}

/** The strip and the KPIs: how the process is going. */
export function DashTop({ dash, pending, go, onStage }: { dash: Dash; pending: ReadonlySet<string>; go: Go; onStage?(key: string): void }) {
  const stages: Stage[] = dash.strip.map((s) => ({
    key: s.key,
    label: s.label,
    count: pending.has(s.key) ? null : s.count,
    attention: s.attention,
    attentionLabel: s.attentionLabel,
    attentionTone: s.attentionTone,
    hint: s.hint,
  }));
  const kpis: Kpi[] = dash.kpis.map((k) => ({ key: k.key, label: k.label, value: k.value, tone: k.tone, hint: k.hint, onClick: k.to ? () => go(k.to!) : undefined }));
  const select = (key: string | null) => {
    if (!key) return;
    const s = dash.strip.find((x) => x.key === key);
    if (s?.to) go(s.to);
    else onStage?.(key);
  };
  return (
    <>
      {stages.length > 0 && <StageStrip label="Process" noun={dash.noun} stages={stages} value={null} onSelect={select} noClear />}
      <KpiTiles items={kpis} />
    </>
  );
}

/** "Needs attention": the groups, worst first, at most two open; calm when there's nothing. */
export function NeedsAttention({ dash, go, spaceId, title = "Needs attention" }: { dash: Dash; go: Go; spaceId: string; title?: string }) {
  return (
    <Panel title={title} count={dash.attentionTotal || null}>
      {dash.attention.length ? (
        <GroupedList groups={toGroups(dash.attention, go)} rowCap={5} persistKey={`space.home.${spaceId}.attention`} label="Needs attention" />
      ) : (
        <Empty good>Nothing needs a look</Empty>
      )}
    </Panel>
  );
}
