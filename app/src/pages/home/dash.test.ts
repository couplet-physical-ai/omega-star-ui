import { describe, expect, it } from "vitest";
import type { Commissioning, EmsLink, Fault, InstalledAsset, Lot, Machine, Ncr, Part, Site, StockLevel, WorkOrder } from "../../omega/data/types";
import { ago, buildDash, dashKind, healthySites, lowStock, machineGroups, machineStage, ROWS, settle, siteStage, type Dash, type DashGroup, type Tables } from "./dash";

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
const kpi = (d: Dash, key: string) => d.kpis.find((x) => x.key === key)!;
const stage = (d: Dash, key: string) => d.strip.find((x) => x.key === key)!;
const grp = (d: Dash, key: string) => d.attention.find((g) => g.key === key);
/** [key, label, count, open] for each attention group. */
const groups = (d: Dash) => d.attention.map((g) => [g.key, g.count, !!g.attention]);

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
  it("says how long ago, in the kit's words", () => {
    expect(ago(new Date(NOW - 20_000).toISOString(), NOW)).toBe("just now");
    expect(ago(new Date(NOW - 5 * 60_000).toISOString(), NOW)).toBe("5 min ago");
    expect(ago(new Date(NOW - 3 * 3_600_000).toISOString(), NOW)).toBe("3 h ago");
    expect(ago(new Date(NOW - 37 * 3_600_000).toISOString(), NOW)).toBe("2 d ago");
    expect(ago(null, NOW)).toBe("");
  });
});

describe("every dashboard keeps to the layout (DESIGN §3a)", () => {
  it("3-7 stages or none, at most 4 KPIs, at most two attention groups open, no empty groups", () => {
    const t: Tables = {
      ...empty,
      faults: [fault("1", "critical", "open", null), fault("2", "minor", "open", null, at(1))],
      ncrs: [ncr("a", "critical"), ncr("b", "minor", "open", "s1")],
      lots: [lot("h", "quarantined"), lot("w", "received", at(4))],
      parts: [part("p1", 3), part("p2", 3)],
      stock_levels: [level("p1", 1)],
      work_orders: [wo("6", "in_progress", null, { started_at: at(4), updated_at: at(3) })],
    };
    for (const kind of ["procurement", "manufacturing", "deployment", "operations", "sims", "rnd", "generic"] as const) {
      const d = buildDash(kind, t, NOW, { shipments: [] });
      expect(d.strip.length === 0 || (d.strip.length >= 3 && d.strip.length <= 7), kind).toBe(true);
      expect(d.kpis.length, kind).toBeLessThanOrEqual(4);
      expect(d.kpis.every((k) => k.label.split(/\s+/).length <= 3), kind).toBe(true);
      expect(d.attention.filter((g) => g.attention).length, kind).toBeLessThanOrEqual(2);
      expect(d.attention.every((g) => g.count > 0), kind).toBe(true);
      expect(d.attentionTotal).toBe(d.attention.reduce((n, g) => n + g.count, 0));
      // Rows never say their group's state again (§1.4): no row badge repeats its group's label.
      for (const g of d.attention) for (const r of g.rows) expect(r.badge?.label?.toLowerCase(), `${kind} ${g.key}`).not.toBe(g.label.toLowerCase());
    }
  });
});

describe("manufacturing", () => {
  const t: Tables = {
    ...empty,
    work_orders: [
      wo("1", "open"),
      wo("2", "in_progress"),
      wo("3", "complete", at(2), { started_at: at(3) }),
      wo("4", "complete", at(9), { started_at: at(10) }),
      wo("5", "cancelled"),
      wo("6", "in_progress", null, { wo_number: "WO-X04R1-P3-SIM-0094", started_at: at(4), updated_at: at(3) }),
    ],
    ncrs: [ncr("a", "minor"), ncr("b", "critical"), ncr("c", "major", "closed")],
    lots: [lot("h", "quarantined"), lot("r", "released")],
  };
  const d = buildDash("manufacturing", t, NOW);
  it("is the build's life: not started, in build (stuck flagged), built; each stage opens Work orders on it", () => {
    expect(d.strip.map((s) => [s.key, s.label, s.count])).toEqual([["open", "Not started", 1], ["in_progress", "In build", 2], ["complete", "Built", 2]]);
    expect(stage(d, "in_progress")).toMatchObject({ attention: 1, attentionLabel: "stuck", to: { kind: "mfg.sheet", params: { stage: "in_progress" } } });
  });
  it("counts builds this week, quality issues and held lots; the typical build waits for three builds", () => {
    expect(d.kpis.map((k) => [k.label, k.value])).toEqual([["Built this week", 1], ["Quality issues", 2], ["Lots on hold", 1]]);
    expect(kpi(d, "ncrs")).toMatchObject({ tone: "bad", hint: expect.stringMatching(/NCR/) });
    const more = buildDash("manufacturing", { ...t, work_orders: [...t.work_orders, wo("7", "complete", at(5), { started_at: at(6) }), wo("8", "complete", at(1), { started_at: at(2) })] }, NOW);
    expect(kpi(more, "typical")).toMatchObject({ value: "24 h", hint: expect.stringMatching(/^Median .* 4 builds/) });
  });
  it("needs attention: serious NCRs and stuck builds open; other NCRs and held lots wait folded", () => {
    expect(groups(d)).toEqual([["serious", 1, true], ["stuck", 1, true], ["ncrs", 1, false], ["held", 1, false]]);
    expect(grp(d, "stuck")!.rows[0]).toMatchObject({ title: "P3 #0094", fact: "quiet 3 d 2 h", hint: "WO-X04R1-P3-SIM-0094", to: { kind: "os.entity", params: { type: "work_order", id: "6" } } });
    expect(grp(d, "serious")!.rows[0]).toMatchObject({ title: "Tb", hint: "NCR-b", badge: { value: "critical", field: "severity" } });
  });
  it("is calm with no data", () => {
    const e = buildDash("manufacturing", empty, NOW);
    expect(e.strip.map((s) => s.count)).toEqual([0, 0, 0]);
    expect(e.kpis.every((k) => k.value === 0 && k.tone !== "bad")).toBe(true);
    expect([e.attention, e.attentionTotal, e.sim]).toEqual([[], 0, false]);
  });
});

describe("procurement", () => {
  it("finds low stock from reorder points across locations", () => {
    const parts = [part("a", "2"), part("b", 5), part("c"), part("d", "x"), part("e", 0)];
    const levels = [level("a", 1), level("a", 1), level("b", 10), level("c", 0)];
    expect(lowStock(parts, levels).map((s) => [s.part.id, s.onHand, s.reorderAt])).toEqual([["a", 2, 2], ["e", 0, 0]]);
  });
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
      lot("8", "received", at(4), { supplier: "simulated inbound truck" }),
    ],
    parts: [part("p1", 3, "PCU power-stage kit"), part("p2", 2, "Lens panel")],
    stock_levels: [level("p1", 1)],
    purchase_orders: [{ id: "po1", status: "ordered" }, { id: "po2", status: "closed" }] as unknown as Tables["purchase_orders"],
  };
  const d = buildDash("procurement", t, NOW);
  it("is the lot's life, a held lot flagged on Received; each stage opens Inbound on it", () => {
    expect(d.strip.map((s) => [s.key, s.count])).toEqual([["expected", 2], ["received", 3], ["released", 1], ["consumed", 2]]);
    expect(stage(d, "received")).toMatchObject({ attention: 1, attentionLabel: "on hold", attentionTone: "bad", to: { kind: "procurement.inbound", params: { stage: "received" } } });
  });
  it("says what's short and what waits, and opens Inventory on it", () => {
    expect(d.kpis.map((k) => [k.label, k.value])).toEqual([["Running low", 1], ["Out of stock", 1], ["Received this week", 4], ["Waiting 2+ days", 1]]);
    expect(kpi(d, "out")).toMatchObject({ tone: "bad", to: { kind: "inventory.sheet", params: { stage: "out" } } });
  });
  it("out of stock and running low open; held and waiting lots by part with their supplier and age", () => {
    expect(groups(d)).toEqual([["out", 1, true], ["low", 1, true], ["held", 1, false], ["waiting", 1, false]]);
    expect(grp(d, "out")!.rows[0]).toMatchObject({ title: "Lens panel", fact: "reorder at 2", hint: "PN-p2", to: { kind: "os.entity", params: { type: "part", id: "p2" } } });
    expect(grp(d, "low")!.rows[0]).toMatchObject({ title: "PCU power-stage kit", fact: "1 on hand" });
    expect(grp(d, "waiting")!.rows[0]).toMatchObject({ hint: "LOT-8", fact: "inbound truck · 4 d ago" });
    expect(grp(d, "waiting")!.rows[0].title).toMatch(/PCU power-stage kit|LOT-8/);
  });
  it("Go deeper says what's short on Inventory, else what's in stock; open purchase orders", () => {
    expect(d.deeper["inventory.sheet"]).toEqual({ badge: { label: "out", tone: "bad", count: 1 } });
    expect(d.deeper["procurement.orders"]).toEqual({ count: 1 });
    expect(buildDash("procurement", { ...empty, parts: [part("p1")], stock_levels: [level("p1", 4)] }, NOW).deeper["inventory.sheet"]).toEqual({ count: 1 });
  });
  it("says Sim once, in the header, when every lot is simulated; else marks each simulated row", () => {
    const sim = { attrs: { classification: "simulated" } };
    const all = buildDash("procurement", { ...empty, parts: [part("p1")], lots: [lot("1", "quarantined", at(0), sim), lot("2", "quarantined", at(0), sim)] }, NOW);
    expect(all.sim).toBe(true);
    expect(grp(all, "held")!.rows.every((r) => !r.sim)).toBe(true);
    const mixed = buildDash("procurement", { ...empty, parts: [part("p1")], lots: [lot("1", "quarantined", at(0), sim), lot("2", "quarantined", at(0))] }, NOW);
    expect(mixed.sim).toBe(false);
    expect(grp(mixed, "held")!.rows.map((r) => !!r.sim).sort()).toEqual([false, true]);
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
  const names = new Map([["u3", "X04R1-P3-SIM-0003"], ["u2", "X04R1-P3-SIM-0002"]]);
  const ships = [
    { id: "sh1", title: "Shipment LV0021", status: "in_transit", lateBy: 7200, eta: at(-1), destination: "Site s1", sim: false },
    { id: "sh2", title: "Shipment LV0022", status: "planned", lateBy: null, eta: at(-20), destination: "Site s2", sim: false },
  ];
  const d = buildDash("deployment", t, NOW, { operating: new Set(["u5"]), serialNos: names, shipments: ships, onSite: [{ id: "u7", serial_no: "X04R1-P3-SIM-0007", status: "installed" }] });
  it("is the unit's life: on the way, installed, commissioning, online; the same counts as Home and Sites", () => {
    expect(d.strip.map((s) => [s.key, s.label, s.count])).toEqual([["ship", "On the way", 1], ["deploy", "Installed", 1], ["commission", "Commissioning", 2], ["operate", "Online", 2]]);
    expect(stage(d, "ship")).toMatchObject({ attention: 1, attentionLabel: "late", to: { kind: "deploy.transit", params: { stage: "in_transit" } } });
    expect(stage(d, "deploy")).toMatchObject({ attention: 1, attentionLabel: "no install record", to: { kind: "deploy.sites", params: { stage: "deploy" } } });
    expect(stage(d, "commission")).toMatchObject({ attention: 1, attentionLabel: "failed", attentionTone: "bad" });
    // No Transit board: no shipment stage, rather than a zero that isn't known.
    expect(buildDash("deployment", t, NOW).strip.map((s) => s.key)).toEqual(["deploy", "commission", "operate"]);
  });
  it("counts sites live by their units, units commissioned with the checklist runs in the hint, and arrivals", () => {
    expect(d.kpis.map((k) => [k.label, k.value])).toEqual([["Sites live", "1 of 2"], ["Commissioned", 2], ["Arriving this week", 1], ["Units on site", 5]]);
    expect(kpi(d, "commissioned").hint).toMatch(/\(4 checklist runs\)/);
  });
  it("needs attention: failed commissionings, then units not commissioned and not online, named by serial", () => {
    expect(groups(d)).toEqual([["failed", 1, true], ["not-commissioned", 1, true], ["not-online", 2, false], ["late", 1, false], ["unplaced", 1, false], ["behind", 1, false]]);
    expect(grp(d, "not-commissioned")!.rows[0]).toMatchObject({ title: "P3 #0003", fact: "Site s1", hint: "X04R1-P3-SIM-0003", to: { kind: "os.entity", params: { type: "serial", id: "u3" } } });
    // A unit with no serial number known yet is a unit, never its id.
    expect(grp(d, "not-online")!.rows.map((r) => r.title)).toEqual(["P3 #0002", "P3 unit"]);
    expect(grp(d, "late")!.rows[0]).toMatchObject({ title: "Shipment LV0021", fact: "Site s1 · 2 h late" });
  });
  it("a site whose record lags its units is behind, said once on its row", () => {
    expect(siteStage("constructing", { installed: 5, online: 2, notOnlineYet: 2 })).toBe("operating");
    expect(siteStage("operating", undefined)).toBe("operating");
    expect(grp(d, "behind")!.rows[0]).toMatchObject({ title: "Site s1", badge: { label: "Marked Under construction", tone: "warn" }, fact: "5 units installed" });
    expect(d.deeper["deploy.sites"]).toEqual({ badge: { label: "behind", tone: "warn", count: 1 } });
    expect(d.deeper["deploy.transit"]).toEqual({ badge: { label: "late", tone: "warn", count: 1 } });
  });
});

describe("operations", () => {
  const sites = [site("s1", "operating"), site("s2", "operating"), site("s3", "planned")];
  const faults = [
    fault("1", "minor", "open", "s1", at(1)),
    fault("2", "major", "acknowledged", "s2"),
    fault("3", "critical", "closed", "s1", at(2), { closed_at: at(1) }),
    fault("4", "critical", "open", null, at(0)),
    fault("5", "minor", "open", "s1", new Date(NOW - 10 * 60_000).toISOString()),
  ];
  const t: Tables = { ...empty, sites, faults, ncrs: [ncr("n", "major", "open", "s1"), ncr("m", "major")] };
  const d = buildDash("operations", t, NOW);
  it("is the fault's life: new (serious flagged), being handled, closed in 30 days; each opens Faults & work", () => {
    expect(healthySites(sites, faults)).toEqual({ healthy: 1, operating: 2 });
    expect(d.strip.map((s) => [s.key, s.count])).toEqual([["open", 3], ["acknowledged", 1], ["closed", 1]]);
    expect(stage(d, "open")).toMatchObject({ attention: 1, attentionLabel: "serious", to: { kind: "ops.board", params: { stage: "open" } } });
  });
  it("counts units online, healthy sites, serious faults and NCRs at sites", () => {
    expect(d.kpis.map((k) => [k.label, k.value])).toEqual([["Units online", 0], ["Healthy sites", "1 of 2"], ["Serious faults", 2], ["Site quality issues", 1]]);
    expect(kpi(d, "healthy").tone).toBe("warn");
    // No site operating: a zero, never "0 of 0".
    expect(kpi(buildDash("operations", { ...empty, sites: [site("s", "planned")] }, NOW), "healthy").value).toBe(0);
  });
  it("serious faults first, then new ones nobody has looked at for an hour, then NCRs at sites", () => {
    expect(groups(d)).toEqual([["serious", 2, true], ["new", 1, true], ["ncrs", 1, false]]);
    expect(grp(d, "serious")!.rows.map((r) => r.key)).toEqual(["4", "2"]);
    expect(grp(d, "serious")!.rows[1]).toMatchObject({ hint: "C2", fact: "Site s2 · 1 d ago", badge: { value: "major", field: "severity" } });
    expect(grp(d, "new")!.rows.map((r) => r.key)).toEqual(["1"]);
  });
  it("strips the simulated tail from fault titles; Sim is said once", () => {
    const simSite = [site("x", "planned", { code: "X04R1-SITE-SIM-MARFAW-01", name: "Marfa West candidate parcel" })];
    const s = buildDash("operations", { ...empty, sites: simSite, faults: [fault("1", "major", "open", "x", at(1), { title: "Ponding after grading (simulated site prep)" })] }, NOW);
    expect(grp(s, "serious")!.rows[0]).toMatchObject({ title: "Ponding after grading", fact: "Marfa West candidate parcel · 1 d ago", sim: false });
    expect(s.sim).toBe(true);
  });
});

describe("Simulations and R&D", () => {
  const t: Tables = {
    ...empty,
    sites: [site("x", "planned", { code: "X04R1-SITE-SIM-MARFAW-01" })],
    faults: [fault("1", "minor", "open", "x"), fault("2", "minor", "open", null)],
    machines: [machine("h1", "sim_host", "online", 2), machine("h2", "sim_host", "online", 60), machine("h3", "sim_host", "fault", 1), machine("h4", "sim_host", "busy", 3), machine("r1", "robot", "unknown", null)],
  };
  const d = buildDash("sims", t, NOW, { simChanges: 326, spaceId: "dodo" });
  it("its machines' states as a read-only strip, by fresh heartbeats", () => {
    expect(d.strip.map((s) => [s.key, s.count, s.to])).toEqual([["online", 1, null], ["busy", 1, null], ["quiet", 2, null], ["fault", 1, null]]);
    expect(machineStage({ status: "online", last_heartbeat_at: new Date(NOW - 16 * 60_000).toISOString() }, NOW)).toBe("quiet");
  });
  it("counts sim computers and robots, the sims' changes and their findings; no Sim badge on a page about simulations", () => {
    expect(d.kpis.map((k) => [k.label, k.value])).toEqual([["Sim computers online", "2 of 4"], ["Robots connected", "0 of 1"], ["Changes last hour", 326], ["Open sim findings", 1]]);
    // Activity on what sims wrote, every other filter of a reused Activity tab cleared.
    expect(kpi(d, "changes").to).toMatchObject({ kind: "changewatch", params: { who: "sims", stage: "", q: "", hide: "" } });
    expect(buildDash("sims", t, NOW, { simChanges: null }).kpis[2].value).toBeNull();
    expect(d.sim).toBe(false);
  });
  it("needs attention: a machine in fault, one that stopped reporting (not one never connected), sim findings", () => {
    expect(groups(d)).toEqual([["fault", 1, true], ["quiet", 1, true], ["findings", 1, false]]);
    expect(grp(d, "quiet")!.rows[0]).toMatchObject({ title: "h2", fact: "heartbeat 1 h ago", badge: null });
  });
  it("the Machines panel: sim computers then robots, both open, reporting ones first", () => {
    const g = machineGroups(t.machines!, NOW);
    expect(g.map((x) => [x.label, x.count, x.open])).toEqual([["Sim computers", 4, true], ["Robots", 1, true]]);
    expect(g[0].rows.map((r) => [r.title, r.badge?.label])).toEqual([["h1", "Online"], ["h4", "Running"], ["h2", "Not reporting"], ["h3", "Fault"]]);
    expect(g[1].rows[0]).toMatchObject({ badge: { label: "Never connected" }, fact: "no heartbeat yet" });
  });
  it("R&D shows no borrowed numbers", () => {
    const r = buildDash("rnd", { ...empty, parts: [part("a")], faults: [fault("1", "major", "open", null)] }, NOW);
    expect([r.strip, r.kpis, r.attention, r.sim]).toEqual([[], [], [], false]);
  });
  it("has a generic dashboard for any other space", () => {
    const g = buildDash("generic", { ...empty, faults: [fault("1", "major", "open", null)] }, NOW);
    expect(g.kpis.map((x) => x.value)).toEqual([1, 0, 0, 0]);
    expect(groups(g)).toEqual([["faults", 1, true]]);
  });
});

/** Rows that count every field read: a join gone quadratic reads them rows × rows times, however busy the box is.
 *  Past `cap` the read throws, so such a change fails at the bound instead of running for minutes. */
function counted<T extends object>(rows: T[], reads: { n: number; cap: number }): T[] {
  const read = (o: T, k: string | symbol, rc: unknown) => {
    if (++reads.n > reads.cap) throw new Error(`more than ${reads.cap} field reads: the work grows faster than the rows`);
    return Reflect.get(o, k, rc);
  };
  return rows.map((r) => new Proxy(r, { get: read }));
}

describe("scale", () => {
  // The bound was 400 ms of wall time per dashboard: it failed whenever the box was busy. What it protected is the
  // work staying linear in the rows (no parts × stock levels join): field reads say that without a clock.
  it("builds every dashboard from 100k stock levels and 20k rows in work linear in the rows, a page of rows per group", () => {
    const rows = 150_000;
    const reads = { n: 0, cap: READS_PER_ROW * rows };
    const parts = counted(Array.from({ length: 5000 }, (_, i) => part(`p${i}`, i % 7)), reads);
    const t: Tables = {
      ...empty,
      parts,
      stock_levels: counted(Array.from({ length: 100_000 }, (_, i) => level(`p${i % 5000}`, i % 3)), reads),
      lots: counted(Array.from({ length: 20_000 }, (_, i) => lot(`l${i}`, (["expected", "received", "quarantined"] as const)[i % 3], at(i % 20))), reads),
      faults: counted(Array.from({ length: 20_000 }, (_, i) => fault(`f${i}`, (["info", "minor", "major", "critical"] as const)[i % 4], "open", null, at(i % 20))), reads),
      installed_assets: counted(Array.from({ length: 5000 }, (_, i) => install(`i${i}`, `u${i}`, "s1")), reads),
    };
    const t0 = performance.now();
    for (const kind of ["procurement", "operations", "deployment", "generic"] as const) {
      reads.n = 0;
      const d = buildDash(kind, t, NOW);
      for (const g of d.attention) {
        expect(g.rows.length, `${kind} ${g.key}`).toBeLessThanOrEqual(ROWS + 1);
        // Past a page, the last row opens the page that has them all.
        if (g.count > ROWS) expect(g.rows.at(-1)!.title, `${kind} ${g.key}`).toBe(`See all ${g.count.toLocaleString("en-US")}`);
      }
      expect(reads.n, kind).toBeLessThan(READS_PER_ROW * rows);
    }
    // Liveness only (a hang fails, a busy box doesn't): far above any load the box has seen.
    expect(performance.now() - t0).toBeLessThan(60_000);
  }, 120_000);
});
/** About 8 now; a per-part scan of stock levels measured 6,675 (proof-read-bounds.txt). */
const READS_PER_ROW = 40;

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

describe("a group's rows never repeat what the group says (W2: 'P3 #0001 · Middle East' under Middle East)", () => {
  const unit = (n: string, run: string, place?: string) => ({ key: `${run}-${n}`, title: `P3 #${n}`, place, unitCode: `${run}-P3-SIM-${n}`, to: { kind: "os.entity", params: { type: "serial", id: n } } });
  it("a place every row shares moves to the header; the rows stay plain names", () => {
    const g: DashGroup = { key: "g", label: "Installed, not commissioned", count: 2, rows: [unit("0001", "QRB", "P3 QR commissioning bench"), unit("0002", "QRB", "P3 QR commissioning bench")] };
    const s = settle(g);
    expect(s.fact).toBe("P3 QR commissioning bench");
    expect(s.rows.map((r) => [r.title, r.fact])).toEqual([["P3 #0001", undefined], ["P3 #0002", undefined]]);
  });
  it("same-number units at different places keep plain names (the place tells them apart)", () => {
    const g: DashGroup = { key: "g", label: "Commissioned, not online", count: 2, rows: [unit("0001", "QRB", "P3 QR commissioning bench"), unit("0001", "X04R1", "Middle East deployment site")] };
    const s = settle(g);
    expect(s.fact).toBeUndefined();
    expect(s.rows.map((r) => [r.title, r.fact])).toEqual([["P3 #0001", "P3 QR commissioning bench"], ["P3 #0001", "Middle East deployment site"]]);
  });
  it("same-number units in one place get their run; a place leads the row's own fact", () => {
    const g: DashGroup = { key: "g", label: "x", count: 3, rows: [unit("0001", "QRB", "Bench"), unit("0001", "X04R1", "Bench"), { ...unit("0003", "X04R1", "Field"), fact: "2 h ago" }] };
    const s = settle(g);
    expect(s.rows[0].title).not.toBe(s.rows[1].title);
    expect(s.rows[1].title).toBe("P3 #0001 · Middle East");
    expect(s.rows[2]).toMatchObject({ title: "P3 #0003", fact: "Field · 2 h ago" });
  });
  it("doesn't claim a shared place for rows it didn't build (count past the rows)", () => {
    const g: DashGroup = { key: "g", label: "x", count: 40, rows: [unit("0001", "QRB", "Bench"), unit("0002", "QRB", "Bench"), { key: "g:all", title: "See all 40", to: { kind: "deploy.sites" } }] };
    const s = settle(g);
    expect(s.fact).toBeUndefined();
    expect(s.rows[0].fact).toBe("Bench");
  });
  it("on the Operations dashboard, faults at one site say the site once", () => {
    const t: Tables = { ...empty, sites: [site("x", "operating", { name: "Marfa West candidate parcel" })], faults: ["1", "2"].map((id) => fault(id, "minor", "open", "x", at(4))) };
    const g = grp(buildDash("operations", t, NOW), "new")!;
    expect(g.fact).toBe("Marfa West candidate parcel");
    expect(g.rows.map((r) => r.fact)).toEqual(["4 d ago", "4 d ago"]);
  });
});
