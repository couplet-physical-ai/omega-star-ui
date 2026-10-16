import { describe, expect, it } from "vitest";
import type { Commissioning, Fault, Lot, Ncr, Part, Site, StockLevel, WorkOrder } from "../../omega/data/types";
import {
  activityFrom, activityRows, ago, buildDash, daily, dashKind, dueLabel, dueRows, entityLabels, healthySites, isoDay, lowStock,
  type AuditEvent, type Namer, type Tables,
} from "./dash";

const NOW = new Date(2026, 9, 15, 12, 0).getTime();
const at = (daysAgo: number, h = 10) => new Date(new Date(NOW).setHours(h, 0, 0, 0) - daysAgo * 86_400_000).toISOString();

const wo = (id: string, status: WorkOrder["status"], completed: string | null = null) =>
  ({ id, wo_number: `WO-${id}`, status, completed_at: completed, started_at: at(3), notes: "", created_at: at(5), updated_at: at(1) }) as WorkOrder;
const ncr = (id: string, severity: Ncr["severity"], status: Ncr["status"] = "open", site_id: string | null = null) =>
  ({ id, ncr_number: `NCR-${id}`, title: `T${id}`, severity, status, site_id, created_at: at(2), updated_at: at(1) }) as Ncr;
const lot = (id: string, status: Lot["status"], received_at: string | null = null) =>
  ({ id, lot_code: `LOT-${id}`, part_id: "p1", status, received_at, supplier: "Lumen", netsuite_po_ref: "PO-1", qty_received: 5, updated_at: at(1) }) as Lot;
const part = (id: string, reorder?: string | number) => ({ id, part_number: `PN-${id}`, name: `Part ${id}`, attrs: reorder === undefined ? {} : { reorder_point: reorder } }) as Part;
const level = (part_id: string, qty: number) => ({ id: `${part_id}-${qty}`, part_id, qty }) as StockLevel;
const site = (id: string, status: Site["status"]) => ({ id, code: `S-${id}`, name: `Site ${id}`, status }) as Site;
const fault = (id: string, severity: Fault["severity"], status: Fault["status"], site_id: string | null, occurred = at(1)) =>
  ({ id, title: `F${id}`, severity, status, site_id, code: `C${id}`, occurred_at: occurred }) as Fault;
const comm = (id: string, status: Commissioning["status"], completed: string | null = null) =>
  ({ id, site_id: "s1", status, completed_at: completed, created_at: at(4), checklist: [{ code: "a", title: "A", status: "done", note: "" }, { code: "b", title: "B", status: "pending", note: "" }] }) as Commissioning;

const empty: Tables = { work_orders: [], ncrs: [], lots: [], stock_levels: [], parts: [], sites: [], commissionings: [], faults: [], installed_assets: [] };
const value = (t: { tiles: { id: string; value: number }[] }, id: string) => t.tiles.find((x) => x.id === id)?.value;

describe("dashKind", () => {
  it("follows the lifecycle ids, then the name, else generic", () => {
    expect(dashKind({ id: "procurement", name: "x" })).toBe("procurement");
    expect(dashKind({ id: "operations", name: "Continued Ops" })).toBe("operations");
    expect(dashKind({ id: "s-1", name: "Field maintenance" })).toBe("operations");
    expect(dashKind({ id: "s-2", name: "Line build" })).toBe("manufacturing");
    expect(dashKind({ id: "s-3", name: "Site commissioning crew" })).toBe("deployment");
    expect(dashKind({ id: "dodo", name: "Dodo" })).toBe("generic");
  });
});

describe("time helpers", () => {
  it("buckets per local day, today last; null when nothing falls inside", () => {
    const days = daily([at(0), at(0, 1), at(13), at(14), null, "junk"], NOW)!;
    expect(days).toHaveLength(14);
    expect(days[13]).toBe(2);
    expect(days[0]).toBe(1);
    expect(days.reduce((a, b) => a + b)).toBe(3);
    expect(daily([at(20)], NOW)).toBeNull();
  });
  it("says how long ago", () => {
    expect(ago(new Date(NOW - 20_000).toISOString(), NOW)).toBe("just now");
    expect(ago(new Date(NOW - 5 * 60_000).toISOString(), NOW)).toBe("5m ago");
    expect(ago(new Date(NOW - 3 * 3_600_000).toISOString(), NOW)).toBe("3h ago");
    expect(ago(new Date(NOW - 37 * 3_600_000).toISOString(), NOW)).toBe("2d ago");
    expect(ago(null, NOW)).toBe("");
  });
  it("labels due dates by calendar day", () => {
    expect(dueLabel(isoDay(NOW, -2), NOW)).toEqual({ text: "Overdue 2d", tone: "bad" });
    expect(dueLabel(isoDay(NOW, 0), NOW)).toEqual({ text: "Due today", tone: "warn" });
    expect(dueLabel(isoDay(NOW, 1), NOW).text).toBe("Due tomorrow");
    expect(dueLabel(`${isoDay(NOW, 5)}T00:00:00Z`, NOW)).toEqual({ text: "Due in 5d", tone: "" });
    expect(activityFrom(0)).toBe(0);
    expect(activityFrom(210)).toBe(100);
    expect(activityFrom(249)).toBe(100);
  });
});

describe("manufacturing", () => {
  it("counts WIP, open NCRs, this week's builds and held lots; lists NCRs by severity then WIP", () => {
    const t: Tables = {
      ...empty,
      work_orders: [wo("1", "open"), wo("2", "in_progress"), wo("3", "complete", at(2)), wo("4", "complete", at(9)), wo("5", "cancelled")],
      ncrs: [ncr("a", "minor"), ncr("b", "critical"), ncr("c", "major", "closed")],
      lots: [lot("1", "quarantined"), lot("2", "released")],
    };
    const d = buildDash("manufacturing", t, NOW);
    expect(d.tiles.map((x) => [x.id, x.value])).toEqual([["wip", 2], ["ncrs", 2], ["built", 1], ["held", 1]]);
    expect(d.tiles[2].trend?.days.reduce((a, b) => a + b)).toBe(2);
    expect(d.tiles[0].to).toEqual({ kind: "mfg.sheet" });
    expect(d.list.rows.map((r) => r.id)).toEqual(["b", "a", "1", "2"]);
    expect(d.list.rows[0].to).toEqual({ kind: "os.entity", params: { type: "ncr", id: "b" } });
    expect(d.list.rows[0].badge).toEqual({ label: "critical", tone: "bad" });
    expect(d.breakdown?.bars.map((b) => [b.key, b.value])).toEqual([["open", 1], ["in_progress", 1], ["complete", 2], ["cancelled", 1]]);
  });
  it("is calm and honest with no data", () => {
    const d = buildDash("manufacturing", empty, NOW);
    expect(d.tiles.every((x) => x.value === 0 && x.trend === null)).toBe(true);
    expect(d.breakdown).toBeNull();
    expect(d.list.rows).toEqual([]);
  });
});

describe("procurement", () => {
  it("finds low stock from reorder points across locations", () => {
    const parts = [part("a", "2"), part("b", 5), part("c"), part("d", "x"), part("e", 0)];
    const levels = [level("a", 1), level("a", 1), level("b", 10), level("c", 0)];
    const low = lowStock(parts, levels);
    expect(low.map((s) => [s.part.id, s.onHand, s.reorderAt])).toEqual([["a", 2, 2], ["e", 0, 0]]);
  });
  it("counts lots by state, low stock, and lists both", () => {
    const t: Tables = {
      ...empty,
      lots: [lot("1", "expected"), lot("2", "expected"), lot("3", "received", at(1)), lot("4", "quarantined", at(10)), lot("5", "released", at(20))],
      parts: [part("p1", 3)],
      stock_levels: [level("p1", 1)],
    };
    const d = buildDash("procurement", t, NOW);
    expect([value(d, "expected"), value(d, "received"), value(d, "quarantined"), value(d, "low")]).toEqual([2, 1, 1, 1]);
    expect(d.tiles[1].sub).toContain("1 in 7 days");
    expect(d.list.rows.map((r) => r.id)).toEqual(["p1", "4", "3", "1", "2"]);
    expect(d.list.rows[0].to.params).toEqual({ type: "part", id: "p1" });
  });
});

describe("deployment", () => {
  it("counts sites by stage, commissioning in progress and done in 30 days", () => {
    const t: Tables = {
      ...empty,
      sites: [site("s1", "operating"), site("s2", "planned"), site("s3", "commissioning"), site("s4", "decommissioned")],
      commissionings: [comm("c1", "open"), comm("c2", "complete", at(3)), comm("c3", "complete", at(45))],
      installed_assets: [{ id: "i1", site_id: "s1", valid_to: null }, { id: "i2", site_id: "s1", valid_to: at(1) }] as unknown as Tables["installed_assets"],
    };
    const d = buildDash("deployment", t, NOW);
    expect([value(d, "sites"), value(d, "commissioning"), value(d, "commissioned"), value(d, "installed")]).toEqual([3, 1, 1, 1]);
    expect(d.breakdown?.bars.map((b) => [b.key, b.value])).toEqual([["planned", 1], ["constructing", 0], ["commissioning", 1], ["operating", 1], ["decommissioned", 1]]);
    expect(d.list.rows[0]).toMatchObject({ title: "Commissioning at Site s1", meta: "1/2 checks · opened 4d ago" });
  });
});

describe("operations", () => {
  it("counts active faults, serious ones and healthy sites", () => {
    const sites = [site("s1", "operating"), site("s2", "operating"), site("s3", "planned")];
    const faults = [fault("1", "minor", "open", "s1"), fault("2", "major", "acknowledged", "s2"), fault("3", "critical", "closed", "s1"), fault("4", "critical", "open", null, at(0))];
    expect(healthySites(sites, faults)).toEqual({ healthy: 1, operating: 2 });
    const d = buildDash("operations", { ...empty, sites, faults, ncrs: [ncr("n", "major", "open", "s1"), ncr("m", "major")] }, NOW);
    expect([value(d, "faults"), value(d, "serious"), value(d, "healthy"), value(d, "ncrs")]).toEqual([3, 2, 1, 1]);
    expect(d.tiles.find((x) => x.id === "healthy")?.sub).toBe("of 2 operating sites");
    expect(d.list.rows.map((r) => r.id)).toEqual(["4", "2", "1"]);
    expect(d.list.rows[1].meta).toBe("S-s2 · C2 · acknowledged · 1d ago");
    expect(d.breakdown?.bars.map((b) => b.value)).toEqual([1, 1, 1, 0]);
  });
  it("has a generic dashboard for any other space", () => {
    const d = buildDash("generic", { ...empty, parts: [part("a")], faults: [fault("1", "major", "open", null)] }, NOW);
    expect(d.tiles.map((x) => x.value)).toEqual([1, 0, 0, 1]);
    expect(d.list.rows).toHaveLength(1);
  });
});

describe("activity and due soon", () => {
  const ev = (seq: number, action: string, entity_type: string, payload: Record<string, unknown> = {}): AuditEvent => ({
    seq, id: `e${seq}`, action, entity_type, entity_id: `id${seq}`, payload, person_id: "p1", agent_id: seq % 2 ? "a1" : null, occurred_at: at(0, 9),
  });
  const namer: Namer = {
    who: (p, a) => (a ? `Ada via ${a}` : p ? "Ada" : "Omegastar"),
    label: (type, id) => (type === "lot" ? `LOT for ${id}` : ""),
  };
  it("keeps the space's types, newest first, in words, linking what the entity page shows", () => {
    const events = [
      ev(1, "ncr.created", "ncr", { ncr_number: "NCR-1" }),
      ev(2, "api_key.created", "api_key"),
      ev(3, "lot.status_changed", "lot", { status: "quarantined" }),
      ev(4, "ncr.dispositioned", "ncr", { disposition: "use_as_is" }),
      ev(5, "stock_move.recorded", "stock_move"),
    ];
    const rows = activityRows(events, ["ncr", "lot", "stock_move"], namer, NOW);
    expect(rows.map((r) => r.id)).toEqual(["e5", "e4", "e3", "e1"]);
    expect(rows[1]).toMatchObject({ what: "NCR", name: "", detail: "dispositioned → use as is", who: "Ada", to: { kind: "os.entity", params: { type: "ncr", id: "id4" } } });
    expect(rows[2]).toMatchObject({ name: "LOT for id3", detail: "status changed → quarantined", who: "Ada via a1" });
    expect(rows[0].to).toBeNull();
    expect(rows[3].name).toBe("NCR-1");
  });
  it("labels mirrored entities", () => {
    const labels = entityLabels({ ncrs: [ncr("x", "minor")], lots: [lot("y", "expected")] });
    expect(labels.get("ncr:x")).toBe("NCR-x");
    expect(labels.get("lot:y")).toBe("LOT-y");
  });
  it("lists open Tuesday items by due date and opens their linked entity", () => {
    const items = [
      { kind: "node", id: 1, title: "Later", status: "not_started", end_date: isoDay(NOW, 9), board: "O&M", url: "https://t/1" },
      { kind: "node", id: 2, title: "Done", status: "done", end_date: isoDay(NOW, 0), board: null, url: null },
      { kind: "task", id: 3, title: "Soon", status: "in_progress", end_date: isoDay(NOW, -1), board: "Deploy", url: null,
        links: [{ entity_type: "blob", entity_id: "b" }, { entity_type: "site", entity_id: "s1" }] },
      { kind: "node", id: 4, title: "No date", status: null, end_date: null, board: null, url: null },
    ];
    const rows = dueRows(items, NOW);
    expect(rows.map((r) => r.title)).toEqual(["Soon", "Later"]);
    expect(rows[0]).toMatchObject({ due: "Overdue 1d", tone: "bad", status: "in progress", to: { kind: "os.entity", params: { type: "site", id: "s1" } } });
    expect(rows[1]).toMatchObject({ to: null, url: "https://t/1" });
  });
});

describe("scale", () => {
  it("builds every dashboard from 100k stock levels and 20k rows well inside a frame budget", () => {
    const parts = Array.from({ length: 5000 }, (_, i) => part(`p${i}`, i % 7));
    const t: Tables = {
      ...empty,
      parts,
      stock_levels: Array.from({ length: 100_000 }, (_, i) => level(`p${i % 5000}`, i % 3)),
      lots: Array.from({ length: 20_000 }, (_, i) => lot(`l${i}`, (["expected", "received", "quarantined"] as const)[i % 3], at(i % 20))),
      faults: Array.from({ length: 20_000 }, (_, i) => fault(`f${i}`, (["info", "minor", "major", "critical"] as const)[i % 4], "open", null, at(i % 20))),
    };
    for (const kind of ["procurement", "operations", "generic"] as const) {
      const t0 = performance.now();
      const d = buildDash(kind, t, NOW);
      const took = performance.now() - t0;
      expect(d.list.rows.length).toBeLessThanOrEqual(6);
      expect(took).toBeLessThan(250);
    }
  });
});
