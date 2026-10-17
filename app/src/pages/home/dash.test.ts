import { describe, expect, it } from "vitest";
import type { Commissioning, EmsLink, Fault, InstalledAsset, Lot, Machine, Ncr, Part, Site, StockLevel, WorkOrder } from "../../omega/data/types";
import {
  activityFrom, ago, buildDash, daily, dashKind, dueLabel, dueRows, healthySites, inSpace, isoDay, lowStock, realOnly, simSentence,
  type Dash, type Tables,
} from "./dash";

const NOW = new Date(2026, 9, 15, 12, 0).getTime();
const at = (daysAgo: number, h = 10) => new Date(new Date(NOW).setHours(h, 0, 0, 0) - daysAgo * 86_400_000).toISOString();

const wo = (id: string, status: WorkOrder["status"], completed: string | null = null, extra: Partial<WorkOrder> = {}) =>
  ({ id, wo_number: `WO-${id}`, status, completed_at: completed, started_at: at(1), notes: "", created_at: at(5), updated_at: at(0), ...extra }) as WorkOrder;
const ncr = (id: string, severity: Ncr["severity"], status: Ncr["status"] = "open", site_id: string | null = null) =>
  ({ id, ncr_number: `NCR-${id}`, title: `T${id}`, severity, status, site_id, created_at: at(2), updated_at: at(1) }) as Ncr;
const lot = (id: string, status: Lot["status"], received_at: string | null = null, extra: Partial<Lot> = {}) =>
  ({ id, lot_code: `LOT-${id}`, part_id: "p1", status, received_at, supplier: "Lumen", netsuite_po_ref: "PO-1", qty_received: 5, updated_at: at(1), attrs: {}, ...extra }) as Lot;
const part = (id: string, reorder?: string | number, name = `Part ${id}`) => ({ id, part_number: `PN-${id}`, name, attrs: reorder === undefined ? {} : { reorder_point: reorder } }) as Part;
const level = (part_id: string, qty: number) => ({ id: `${part_id}-${qty}`, part_id, qty }) as StockLevel;
const site = (id: string, status: Site["status"], extra: Partial<Site> = {}) => ({ id, code: `S-${id}`, name: `Site ${id}`, status, ...extra }) as Site;
const fault = (id: string, severity: Fault["severity"], status: Fault["status"], site_id: string | null, occurred = at(1), extra: Partial<Fault> = {}) =>
  ({ id, title: `F${id}`, severity, status, site_id, code: `C${id}`, occurred_at: occurred, ...extra }) as Fault;
const install = (id: string, serial_id: string, site_id: string, valid_to: string | null = null) => ({ id, serial_id, site_id, valid_to }) as InstalledAsset;
const ONLINE = [{ code: "EMS-ONLINE", title: "EMS reads it", status: "pass", note: "" }];
const comm = (id: string, serial_id: string, status: Commissioning["status"], completed: string | null = null, extra: Partial<Commissioning> = {}) =>
  ({ id, serial_id, site_id: "s1", status, completed_at: completed, created_at: at(4), updated_at: at(1), ems_link_id: null, checklist: [], ...extra }) as Commissioning;
const link = (id: string, serial_id: string, active = true) => ({ id, serial_id, active, ems_site_id: "ems-1" }) as EmsLink;
const machine = (id: string, kind: Machine["kind"], status: string, seenMinAgo: number | null) =>
  ({ id, name: id, kind, space_id: "dodo", description: "", host: null, agent_id: null, status, last_heartbeat_at: seenMinAgo === null ? null : new Date(NOW - seenMinAgo * 60_000).toISOString() }) as unknown as Machine;

const empty: Tables = { work_orders: [], ncrs: [], lots: [], stock_levels: [], parts: [], sites: [], commissionings: [], faults: [], installed_assets: [], ems_links: [], machines: [] };
const tile = (d: Dash, id: string) => d.tiles.find((x) => x.id === id)!;

describe("dashKind", () => {
  it("follows the space ids, then the name, else generic; R&D and Simulations get their own", () => {
    expect(dashKind({ id: "procurement", name: "x" })).toBe("procurement");
    expect(dashKind({ id: "operations", name: "Continued Ops" })).toBe("operations"); // the one test pinning an old name (R5 F44)
    expect(dashKind({ id: "rnd", name: "R&D" })).toBe("rnd");
    expect(dashKind({ id: "dodo", name: "Simulations" })).toBe("sims");
    expect(dashKind({ id: "s-1", name: "Field maintenance" })).toBe("operations");
    expect(dashKind({ id: "s-2", name: "Line build" })).toBe("manufacturing");
    expect(dashKind({ id: "s-3", name: "Site commissioning crew" })).toBe("deployment");
    expect(dashKind({ id: "s-4", name: "Side quest" })).toBe("generic");
  });
});

describe("time helpers", () => {
  it("buckets per local day, today last; null when nothing falls inside", () => {
    const days = daily([at(0), at(0, 1), at(13), at(14), null, "junk"], NOW)!;
    expect(days).toHaveLength(14);
    expect(days[13]).toBe(2);
    expect(days[0]).toBe(1);
    expect(daily([at(20)], NOW)).toBeNull();
  });
  it("says how long ago, in the kit's words", () => {
    expect(ago(new Date(NOW - 20_000).toISOString(), NOW)).toBe("just now");
    expect(ago(new Date(NOW - 5 * 60_000).toISOString(), NOW)).toBe("5 min ago");
    expect(ago(new Date(NOW - 3 * 3_600_000).toISOString(), NOW)).toBe("3 h ago");
    expect(ago(new Date(NOW - 37 * 3_600_000).toISOString(), NOW)).toBe("2 d ago");
    expect(ago(null, NOW)).toBe("");
  });
  it("labels due dates by calendar day", () => {
    expect(dueLabel(isoDay(NOW, -2), NOW)).toMatchObject({ text: "2 days overdue", tone: "bad" });
    expect(dueLabel(isoDay(NOW, -1), NOW).text).toBe("1 day overdue");
    expect(dueLabel(isoDay(NOW, 0), NOW)).toMatchObject({ text: "Due today", tone: "warn" });
    expect(dueLabel(isoDay(NOW, 1), NOW).text).toBe("Due tomorrow");
    expect(dueLabel(`${isoDay(NOW, 5)}T00:00:00Z`, NOW)).toMatchObject({ text: "Due in 5 days", tone: "" });
    expect(activityFrom(0)).toBe(0);
    expect(activityFrom(210)).toBe(100);
  });
});

describe("manufacturing", () => {
  it("counts builds, quality issues, units built and held lots; only real problems need you", () => {
    const t: Tables = {
      ...empty,
      work_orders: [
        wo("1", "open"),
        wo("2", "in_progress"),
        wo("3", "complete", at(2)),
        wo("4", "complete", at(9)),
        wo("5", "cancelled"),
        wo("6", "in_progress", null, { started_at: at(4), updated_at: at(3) }),
      ],
      ncrs: [ncr("a", "minor"), ncr("b", "critical"), ncr("c", "major", "closed")],
      lots: [lot("h", "quarantined"), lot("r", "released")],
    };
    const d = buildDash("manufacturing", t, NOW);
    expect(d.tiles.map((x) => [x.label, x.value])).toEqual([["Builds in progress", 2], ["Units built", 1], ["Quality issues open", 2], ["Lots on hold", 1]]);
    expect(tile(d, "wip").sub).toBe("+1 waiting to start");
    expect(tile(d, "ncrs").hint).toMatch(/NCR/);
    // NCRs by severity, the held lot, then the stalled build: nothing routine.
    expect(d.needs.map((r) => r.id)).toEqual(["b", "a", "h", "6"]);
    expect(d.needs[3].badge).toEqual({ label: "Stalled", tone: "warn" });
    // The list says what it is; the stalled build is already under Needs you.
    expect(d.list!.title).toBe("Open builds (3)");
    expect(d.list!.rows.map((r) => r.id)).toEqual(["2", "1"]);
    expect(d.list!.rows[0]).toMatchObject({ code: "WO-2", meta: "started 1 d ago, last change 2 h ago" });
    expect(d.breakdown?.bars.map((b) => [b.key, b.value])).toEqual([["open", 1], ["in_progress", 2]]);
    expect(d.breakdown?.note).toMatch(/^So far: 2 /);
  });
  it("is calm with no data", () => {
    const d = buildDash("manufacturing", empty, NOW);
    expect(d.tiles.every((x) => x.value === 0 && x.trend === null)).toBe(true);
    expect(d.needs).toEqual([]);
    expect(d.calm).toBe("Nothing needs anyone right now.");
    expect(d.breakdown).toBeNull();
    expect(d.list!.rows).toEqual([]);
    expect(d.sim).toBeNull();
  });
});

describe("procurement", () => {
  it("finds low stock from reorder points across locations", () => {
    const parts = [part("a", "2"), part("b", 5), part("c"), part("d", "x"), part("e", 0)];
    const levels = [level("a", 1), level("a", 1), level("b", 10), level("c", 0)];
    expect(lowStock(parts, levels).map((s) => [s.part.id, s.onHand, s.reorderAt])).toEqual([["a", 2, 2], ["e", 0, 0]]);
  });
  it("leads lots with the part, keeps throughput out of the sub, and leaves used lots out of the bars", () => {
    const t: Tables = {
      ...empty,
      lots: [
        lot("1", "expected"),
        lot("2", "expected"),
        lot("3", "received", at(1)),
        lot("4", "quarantined", at(10)),
        lot("5", "released", at(20)),
        lot("6", "consumed", at(1)),
        lot("7", "consumed", at(1)),
      ],
      parts: [part("p1", 3, "PCU power-stage kit")],
      stock_levels: [level("p1", 1)],
    };
    const d = buildDash("procurement", t, NOW);
    expect(d.tiles.map((x) => [x.label, x.value])).toEqual([["On the way", 2], ["Waiting for release", 1], ["On hold", 1], ["Running low", 1]]);
    expect(tile(d, "received").sub).toBe("received, not yet checked");
    expect(d.needs.map((r) => r.id)).toEqual(["p1", "4"]);
    expect(d.needs[0]).toMatchObject({ title: "PCU power-stage kit", code: "PN-p1", meta: "1 on hand · reorder at 3", badge: { label: "Running low", tone: "warn" } });
    expect(d.list!.title).toBe("Inbound (3)");
    expect(d.list!.rows.map((r) => r.id)).toEqual(["3", "1", "2"]);
    expect(d.list!.rows[0].title).toMatch(/PCU power-stage kit/);
    expect(d.list!.rows[0]).toMatchObject({ code: "LOT-3", meta: "5 received 1 d ago · from Lumen · PO-1" });
    expect(d.breakdown?.bars.map((b) => b.key)).toEqual(["expected", "received", "quarantined", "released"]);
    expect(d.breakdown?.note).toMatch(/^So far: 2 /);
  });
  it("says a simulated supplier once, with the Sim chip", () => {
    const t = { ...empty, parts: [part("p1")], lots: [lot("1", "received", at(0), { supplier: "simulated inbound truck", attrs: { classification: "simulated" } })] };
    const d = buildDash("procurement", t, NOW);
    expect(d.list!.rows[0]).toMatchObject({ sim: true, meta: "5 received 2 h ago · from inbound truck · PO-1" });
    expect(d.sim).toEqual({ sim: 1, total: 1, noun: "lots" });
    expect(simSentence(d.sim!)).toBe("All 1 lot here come from simulation runs.");
    expect(buildDash("procurement", realOnly(t), NOW).list!.rows).toEqual([]);
  });
});

describe("deployment: units, not records", () => {
  // u1: installed, commissioned 3 times, online. u2: installed, commissioned, the EMS doesn't read it.
  // u3: installed, nothing yet. u4: installed, commissioning open. u5: the server says operating.
  const t: Tables = {
    ...empty,
    sites: [site("s1", "constructing"), site("s2", "planned"), site("s3", "decommissioned")],
    installed_assets: [install("i1", "u1", "s1"), install("i2", "u2", "s1"), install("i3", "u3", "s1"), install("i4", "u4", "s1"), install("i5", "u5", "s1"), install("i0", "u1", "s2", at(9))],
    commissionings: [
      comm("c1a", "u1", "complete", at(20), { ems_link_id: "l1", checklist: ONLINE }),
      comm("c1b", "u1", "complete", at(10), { ems_link_id: "l1", checklist: ONLINE }),
      comm("c1c", "u1", "complete", at(3), { ems_link_id: "l1", checklist: ONLINE }),
      comm("c2", "u2", "complete", at(2), { checklist: [] }),
      comm("c4", "u4", "open"),
      comm("cf", "u9", "failed", at(1)),
    ],
    ems_links: [link("l1", "u1")],
  };
  const d = buildDash("deployment", t, NOW, { operating: new Set(["u5"]) });
  it("counts distinct units, says checklist runs in the hint, and online by the shared definition", () => {
    expect(d.tiles.map((x) => [x.label, x.value])).toEqual([["Units installed", 5], ["Being commissioned", 1], ["Units commissioned", 2], ["Units online", 2]]);
    expect(tile(d, "installed").sub).toBe("at 1 site");
    expect(tile(d, "commissioned").hint).toMatch(/\(4 checklist runs\)/);
    // Where the online units are, never the sites' own status: Sites says the same per site.
    expect(tile(d, "online").sub).toBe("at 1 site");
    expect(tile(d, "online").to).toEqual({ kind: "exodyne.glance", params: { stage: "operate" } });
  });
  it("needs you: failed commissionings, then units not commissioned and not online", () => {
    expect(d.needs.map((r) => r.id)).toEqual(["cf", "not-commissioned", "not-online"]);
    expect(d.needs[1]).toMatchObject({ title: "1 unit installed, not commissioned yet", badge: null, to: { kind: "exodyne.glance", params: { stage: "deploy" } } });
    // One commissioned-not-online plus one being commissioned: At a glance's Commission stage holds both.
    expect(d.needs[2]).toMatchObject({ title: "2 units being commissioned or waiting on the site EMS", to: { kind: "exodyne.glance", params: { stage: "commission" } } });
  });
  it("lists sites with their units, leaving decommissioned ones to the note", () => {
    expect(d.list!.rows.map((r) => r.id)).toEqual(["s1", "s2"]);
    expect(d.list!.rows[0]).toMatchObject({ title: "Site s1", code: "S-s1", meta: "5 units installed · 2 online · 1 being commissioned" });
    expect(d.list!.rows[1].meta).toBe("no units installed yet");
    // Sites by stage from their units: s1 has units online, so it counts as operating whatever its record says.
    expect(d.breakdown?.bars.map((b) => [b.key, b.value])).toEqual([["planned", 1], ["constructing", 0], ["commissioning", 0], ["operating", 1]]);
    expect(d.breakdown?.note).toMatch(/^From each site's units: 1 site is further along than its record says\. So far: 1 /);
    expect(d.list!.rows[0].badge).toMatchObject({ label: "Still marked Under construction", tone: "warn", hint: "Its units say operating (2 online); update the site's stage." });
  });
});

describe("operations", () => {
  it("counts open and serious faults, units online and quality issues at sites; serious faults need you", () => {
    const sites = [site("s1", "operating"), site("s2", "operating"), site("s3", "planned")];
    const faults = [fault("1", "minor", "open", "s1"), fault("2", "major", "acknowledged", "s2"), fault("3", "critical", "closed", "s1"), fault("4", "critical", "open", null, at(0))];
    expect(healthySites(sites, faults)).toEqual({ healthy: 1, operating: 2 });
    const d = buildDash("operations", { ...empty, sites, faults, ncrs: [ncr("n", "major", "open", "s1"), ncr("m", "major")] }, NOW);
    expect(d.tiles.map((x) => [x.label, x.value])).toEqual([["Open faults", 3], ["Serious faults", 2], ["Units online", 0], ["Quality issues at sites", 1]]);
    expect(tile(d, "faults").sub).toBe("2 not acknowledged yet");
    expect(tile(d, "online").sub).toBe("1 of 2 operating sites healthy");
    expect(d.needs.map((r) => r.id)).toEqual(["4", "2"]);
    expect(d.needs[1]).toMatchObject({ code: "C2", meta: "Site s2 · reported 1 d ago · acknowledged", badge: { value: "major", field: "severity" } });
    // Already under Needs you, so the list keeps only the rest.
    expect(d.list!.rows.map((r) => r.id)).toEqual(["1"]);
    expect(d.list!.rows[0].meta).toBe("Site s1 · reported 1 d ago · not acknowledged");
    expect(d.breakdown?.bars.map((b) => b.value)).toEqual([1, 1, 1, 0]);
  });
  it("strips the simulated tail from fault titles and shows the Sim chip instead", () => {
    const sites = [site("x", "planned", { code: "X04R1-SITE-SIM-MARFAW-01", name: "Marfa West candidate parcel" })];
    const d = buildDash("operations", { ...empty, sites, faults: [fault("1", "minor", "open", "x", at(1), { title: "Ponding after grading (simulated site prep)" })] }, NOW);
    expect(d.list!.rows[0]).toMatchObject({ title: "Ponding after grading", sim: true, meta: "Marfa West candidate parcel · reported 1 d ago · not acknowledged" });
    expect(d.sim).toEqual({ sim: 1, total: 1, noun: "open faults" });
  });
  it("says where units are online rather than a bold zero of healthy sites", () => {
    const d = buildDash("operations", { ...empty, sites: [site("s", "planned")] }, NOW);
    expect(tile(d, "online").sub).toBe("none yet");
    expect(d.list).not.toBeNull();
  });
});

describe("Simulations and R&D", () => {
  it("counts sim computers and robots by fresh heartbeats, the sims' changes and their findings", () => {
    const t: Tables = {
      ...empty,
      sites: [site("x", "planned", { code: "X04R1-SITE-SIM-MARFAW-01" })],
      faults: [fault("1", "minor", "open", "x"), fault("2", "minor", "open", null)],
      machines: [machine("h1", "sim_host", "online", 2), machine("h2", "sim_host", "online", 60), machine("h3", "sim_host", "fault", 1), machine("r1", "robot", "unknown", null)],
    };
    const d = buildDash("sims", t, NOW, { simChanges: 326, spaceId: "dodo" });
    expect(d.tiles.map((x) => [x.label, x.value, x.sub])).toEqual([
      ["Sim computers online", 1, "of 3"],
      ["Robots connected", 0, "of 1 · none reporting yet"],
      ["Sim changes, last hour", 326, "written by simulations"],
      ["Open sim findings", 1, "from simulated sites"],
    ]);
    expect(tile(d, "hosts")).toMatchObject({ to: null, anchor: "machines" });
    expect(d.needs.map((r) => r.title)).toEqual(["h3 reports a fault"]);
    expect(d.sim?.note).toMatch(/robots and sim computers are real machines/);
    expect(buildDash("sims", t, NOW, { simChanges: null }).tiles[2]).toMatchObject({ value: null, sub: "counting…" });
  });
  it("R&D shows no borrowed numbers", () => {
    const d = buildDash("rnd", { ...empty, parts: [part("a")], faults: [fault("1", "major", "open", null)] }, NOW);
    expect([d.tiles, d.needs, d.list, d.breakdown, d.sim]).toEqual([[], [], null, null, null]);
  });
  it("has a generic dashboard for any other space", () => {
    const d = buildDash("generic", { ...empty, faults: [fault("1", "major", "open", null)] }, NOW);
    expect(d.tiles.map((x) => x.value)).toEqual([1, 0, 0, 0]);
    expect(d.needs.map((r) => r.id)).toEqual(["1"]);
    expect(d.list).toBeNull();
  });
});

describe("due in Tuesday", () => {
  const linkable = new Set(["site", "fault", "lot"]);
  const items = [
    { kind: "node", id: 1, title: "Later", status: "not_started", end_date: isoDay(NOW, 9), board: "[I] O&M", url: "https://t/1" },
    { kind: "node", id: 2, title: "Done", status: "done", end_date: isoDay(NOW, 0), board: "O&M", url: null },
    { kind: "task", id: 3, title: "Soon", status: "in_progress", end_date: isoDay(NOW, -1), board: "Software", url: null, links: [{ entity_type: "blob", entity_id: "b" }, { entity_type: "fault", entity_id: "f1" }] },
    { kind: "node", id: 4, title: "No date", status: null, end_date: null, board: "O&M", url: null },
    { kind: "node", id: 5, title: "Kener status page", status: "not_started", end_date: isoDay(NOW, -30), board: "[I] Internal Tools", url: null },
    { kind: "node", id: 6, title: "Yubikeys", status: "not_started", end_date: isoDay(NOW, -3), board: "Purchasing", url: null },
  ];
  it("keeps only this space's boards (or items tracking its records), soonest first", () => {
    const rows = dueRows(items, NOW, "operations", linkable);
    expect(rows.map((r) => r.title)).toEqual(["Soon", "Later"]);
    expect(rows[0]).toMatchObject({ due: "1 day overdue", tone: "bad", overdue: true, to: { kind: "os.entity", params: { type: "fault", id: "f1" } } });
    expect(rows[1]).toMatchObject({ board: "O&M", overdue: false, to: null, url: "https://t/1" });
    expect(dueRows(items, NOW, "procurement", linkable).map((r) => r.title)).toEqual(["Yubikeys"]);
    // Software boards belong to no lifecycle space.
    expect(["procurement", "manufacturing", "deployment", "operations", "rnd", "dodo"].some((s) => inSpace(items[4], s))).toBe(false);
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
      installed_assets: Array.from({ length: 5000 }, (_, i) => install(`i${i}`, `u${i}`, "s1")),
    };
    for (const kind of ["procurement", "operations", "deployment", "generic"] as const) {
      const t0 = performance.now();
      const d = buildDash(kind, t, NOW);
      const took = performance.now() - t0;
      expect(d.list?.rows.length ?? 0).toBeLessThanOrEqual(6);
      expect(d.needs.length).toBeLessThanOrEqual(5);
      expect(took, kind).toBeLessThan(400);
    }
  });
});

describe("same-number units in one list (R1 #22, R5 F9)", () => {
  it("adds the run only where two units in the list share a number", async () => {
    const { distinctTitles } = await import("./words");
    const rows = [
      { title: "PCU power-stage kit for P3 #0001", code: "LIVE2-E280-6894-0001-00A3" },
      { title: "PCU power-stage kit for P3 #0001", code: "X04R1-E280-6894-0001-00A4" },
      { title: "Frame kit for P3 #0002", code: "X04R1-E280-6894-0002-00A5" },
    ];
    const out = distinctTitles(rows, (r) => r.code).map((r) => r.title);
    expect(out[2]).toBe("Frame kit for P3 #0002");
    expect(out[0]).not.toBe(out[1]);
    expect(out[1]).toBe("PCU power-stage kit for P3 #0001 · Middle East");
  });
});
