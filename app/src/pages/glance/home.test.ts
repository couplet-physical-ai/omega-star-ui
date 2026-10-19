import { describe, expect, it } from "vitest";
import type { Site } from "../commission/contract";
import { units, type GlanceUnits, type RawFault } from "./data";
import {
  failedUnits, foldBadge, foldFact, homeAttention, homeFacts, homeKpis, homeStrip, isStalled, namesIn, NO_MIRROR, sourceRows, spaceBadges, stageGroups, stageOf, stagePage,
  type HomeMirror, type WoRow,
} from "./home";

const NOW = Date.parse("2026-10-19T15:00:00Z");
const DAY = 86_400_000;
const iso = (msAgo: number) => new Date(NOW - msAgo).toISOString();
const site = (id: string, name: string): Site => ({ id, code: id.toUpperCase(), name, ems_site_id: null, address: "", lat: null, lon: null, status: "" });

const base: GlanceUnits = {
  sites: [site("s1", "Austin Lighthouse"), site("s2", "Marfa West")],
  parts: [{ id: "p", part_number: "SIM-P3", name: "P3", part_class: "simulated", attrs: { scenario: "is-manufacturing-sim" } }],
  serials: [
    { id: "a", serial_no: "A", part_id: "p", status: "planned" },
    { id: "b", serial_no: "B", part_id: "p", status: "in_build", updated_at: "2026-10-16T10:00:00Z" },
    { id: "b2", serial_no: "B2", part_id: "p", status: "in_build", updated_at: "2026-10-16T12:00:00Z" },
    { id: "e", serial_no: "E", part_id: "p", status: "installed" },
    { id: "f", serial_no: "F", part_id: "p", status: "installed" },
    { id: "x", serial_no: "X", part_id: "p", status: "installed" },
    { id: "g", serial_no: "G", part_id: "p", status: "installed" },
  ],
  commissionings: [
    { id: "c1", serial_id: "f", site_id: "s1", ems_link_id: "l1", status: "complete", checklist: [{ code: "EMS-ONLINE", status: "pass" }] },
    { id: "c2", serial_id: "x", site_id: "s1", ems_link_id: null, status: "complete" },
    { id: "c3", serial_id: "x", site_id: "s1", ems_link_id: null, status: "failed", completed_at: iso(2 * DAY) },
  ],
  emsLinks: [{ id: "l1", serial_id: "f", active: true }],
  installs: [
    { id: "i1", serial_id: "e", site_id: "s1", valid_to: null },
    { id: "i2", serial_id: "f", site_id: "s1", valid_to: null },
    { id: "i3", serial_id: "x", site_id: "s2", valid_to: null },
  ],
};
const fault = (id: string, severity: string, status = "open", site_id: string | null = "s2"): RawFault => ({ id, site_id, source: "sim", severity, title: `Fault ${id}`, status, occurred_at: iso(3600_000), scenario: null });
const snap = {
  ...base,
  faults: [fault("f1", "critical"), fault("f2", "minor"), fault("f3", "info", "acknowledged"), fault("f4", "major", "closed")],
  connections: [
    { id: "k1", site_id: "s1", cable_part_id: null, status: "planned", scenario: null },
    { id: "k2", site_id: "s1", cable_part_id: null, status: "planned", scenario: null },
    { id: "k3", site_id: "s1", cable_part_id: "cab", status: "planned", scenario: null },
  ],
};
const wo = (id: string, status: WoRow["status"], startedAgo: number, updatedAgo: number, serial_id: string | null = null): WoRow => ({
  id, wo_number: `WO-${id}`, serial_id, status, started_at: iso(startedAgo), completed_at: status === "complete" ? iso(updatedAgo) : null, updated_at: iso(updatedAgo),
});
const mirror: HomeMirror = {
  loaded: true,
  workOrders: [wo("w1", "in_progress", 5 * DAY, 3 * DAY, "b"), wo("w2", "in_progress", 5 * DAY, 3600_000, "b2"), wo("w3", "complete", 4 * DAY, 2 * DAY), wo("w4", "complete", 9 * DAY, 8 * DAY)],
  ncrs: [
    { id: "n1", ncr_number: "NCR-1", title: "Loose lug", serial_id: "b", site_id: null, severity: "minor", status: "open" },
    { id: "n2", ncr_number: "NCR-2", title: "Old one", serial_id: null, site_id: null, severity: "major", status: "closed" },
  ],
  lots: [
    { id: "l1", lot_code: "LOT-1", part_id: "p", status: "quarantined", received_at: iso(DAY) },
    { id: "l2", lot_code: "LOT-2", part_id: "p", status: "received", received_at: iso(DAY) },
  ],
  partName: () => "Busbar",
};

describe("Home: the facts it counts", () => {
  const us = units(base);
  const f = homeFacts(snap, us, mirror, NOW);

  it("calls a build stuck when it started and last moved over two days ago", () => {
    expect(isStalled(mirror.workOrders[0], NOW)).toBe(true);
    expect(isStalled(mirror.workOrders[1], NOW)).toBe(false);
    expect(f.stalled.map((w) => w.id)).toEqual(["w1"]);
    expect([...f.stuckUnits]).toEqual(["b"]);
  });

  it("finds units whose newest commissioning failed in the last 30 days", () => {
    expect(failedUnits(base, us, NOW).map((u) => u.serial)).toEqual(["X"]);
    expect(failedUnits(base, us, NOW + 40 * DAY)).toEqual([]);
  });

  it("splits faults: serious (critical/major, not closed) vs new (open, not acknowledged)", () => {
    expect(f.seriousFaults.map((x) => x.id)).toEqual(["f1"]);
    expect(f.newFaults.map((x) => x.id)).toEqual(["f2"]);
    expect(f.openNcrs.map((n) => n.id)).toEqual(["n1"]);
    expect(f.heldLots.map((l) => l.id)).toEqual(["l1"]);
    expect([...f.specRuns]).toEqual([["s1", 2]]);
    expect([f.allSim, f.someSim]).toEqual([true, false]);
  });
});

describe("Home: the strip", () => {
  const us = units(base);
  const f = homeFacts(snap, us, mirror, NOW);

  it("counts every stage and flags at most one thing per stage", () => {
    const s = homeStrip(f);
    expect(s.map((x) => [x.key, x.count])).toEqual([
      ["procure", 1],
      ["build", 2],
      ["ship", 0],
      // A failed commissioning sends the unit back to Install (omega/fleet); Commission flags it.
      ["deploy", 2],
      ["commission", 0],
      ["operate", 1],
    ]);
    expect(s.filter((x) => x.attention).map((x) => [x.key, x.attention, x.attentionLabel, x.attentionTone])).toEqual([
      ["build", 1, "stuck", "warn"],
      ["deploy", 1, "no install", "warn"],
      ["commission", 1, "failed", "bad"],
      ["operate", 1, "fault", "bad"],
    ]);
  });

  it("shows dashes, not zeros, before anything loaded", () => {
    expect(homeStrip(null).every((x) => x.count === null && !x.attention)).toBe(true);
  });

  it("reads stage= from the tab (the old off-rail list lives under Install) and knows each stage's page", () => {
    expect([stageOf("build"), stageOf("unplaced"), stageOf("nope"), stageOf(null)]).toEqual(["build", "deploy", null, null]);
    expect(stagePage("deploy", () => false)).toEqual({ kind: "deploy.sites", params: { stage: "deploy" } });
    expect(stagePage("deploy", (k) => k === "deploy.sites")).toEqual({ kind: "deploy.timeline" });
    expect(stagePage("ship", () => false)).toEqual({ kind: "deploy.transit", params: { stage: "in_transit" } });
  });
});

describe("Home: a stage's units", () => {
  const us = units(base);
  const f = homeFacts(snap, us, mirror, NOW);

  it("groups build units by the run that made them; the shared day folds onto the group, stuck stays on its row", () => {
    const [g] = stageGroups("build", f, NOW, base.sites);
    expect(g.label).toBe("Manufacturing simulation");
    expect(g.fact).toBe("since Oct 16");
    expect(g.rows.map((r) => [r.unit.serial, r.badge && "label" in r.badge ? r.badge.label : null, r.fact])).toEqual([
      ["B", "Stuck", null],
      ["B2", null, null],
    ]);
    expect(g.attention).toBe(true);
  });

  it("groups Install by site and puts the units with no install record first", () => {
    const gs = stageGroups("deploy", f, NOW, base.sites);
    expect(gs.map((g) => [g.key, g.label, g.rows.map((r) => r.unit.serial)])).toEqual([
      ["unplaced", "No install recorded", ["G"]],
      ["s1", "Austin Lighthouse", ["E"]],
      ["s2", "Marfa West", ["X"]],
    ]);
    expect(gs[2]).toMatchObject({ attention: true, rows: [{ badge: { label: "Commissioning failed", tone: "bad" } }] });
  });

  it("puts the failed commissionings first under Commission", () => {
    const gs = stageGroups("commission", f, NOW, base.sites);
    expect(gs[0]).toMatchObject({ key: "failed", label: "Commissioning failed", attention: true });
    expect(gs[0].rows.map((r) => r.unit.serial)).toEqual(["X"]);
  });

  it("flags a site with serious faults under Operate", () => {
    const withFault = homeFacts({ ...snap, faults: [fault("f9", "major", "open", "s1")] }, us, mirror, NOW);
    const [g] = stageGroups("operate", withFault, NOW, base.sites);
    expect(g).toMatchObject({ key: "s1", attention: true });
    expect(g.mix.find((m) => m.count)).toMatchObject({ label: "fault", count: 1, tone: "bad" });
  });
});

describe("Home: needs attention, numbers, spaces and sources", () => {
  const us = units(base);
  const f = homeFacts(snap, us, mirror, NOW);
  const groups = homeAttention(f, mirror, base.sites, NOW);

  it("lists the problems worst first, one group per kind, only the first two open", () => {
    expect(groups.map((g) => g.key)).toEqual(["serious-faults", "failed", "new-faults", "to-commission", "unplaced", "stuck", "held-lots", "ncrs", "specs"]);
    expect(groups.filter((g) => g.attention).map((g) => g.key)).toEqual(["serious-faults", "failed"]);
    expect(groups.find((g) => g.key === "serious-faults")).toMatchObject({ fact: null, page: { kind: "ops.board" } });
    expect(groups.find((g) => g.key === "specs")!.rows[0]).toMatchObject({ title: "Austin Lighthouse", fact: "2 runs", to: { kind: "deploy.connections" } });
    expect(groups.find((g) => g.key === "stuck")!.rows[0]).toMatchObject({ title: "B", hint: "WO-w1", to: { kind: "os.entity", params: { type: "work_order", id: "w1" } } });
  });

  it("names the space's one kind of problem on the Spaces list, and adds kinds up as 'to check'", () => {
    const b = spaceBadges(groups, f, mirror);
    expect(b.operations).toEqual({ count: 2, label: "to check", tone: "bad" });
    expect(b.procurement).toEqual({ count: 1, label: "on hold", tone: "warn" });
    expect(b.deployment).toMatchObject({ count: 3, tone: "bad" });
  });

  it("counts four things the strip doesn't, and says — while the mirror isn't there", () => {
    const k = homeKpis(f, snap, mirror, NOW);
    expect(k.map((x) => [x.label, x.value, x.tone])).toEqual([
      ["Built this week", 1, "neutral"],
      ["Sites online", 1, "neutral"],
      ["Open faults", 3, "warn"],
      ["Quality issues", 1, "warn"],
    ]);
    const off = homeKpis(homeFacts(snap, us, NO_MIRROR, NOW), snap, NO_MIRROR, NOW);
    expect(off.map((x) => x.value)).toEqual([null, 1, 3, null]);
  });

  it("folds a fact or a badge every row shares onto the group", () => {
    expect(foldFact([{ fact: "Marfa", alt: "2 h ago" }, { fact: "Marfa", alt: null }])).toEqual({ fact: "Marfa", rows: [{ fact: "2 h ago", alt: "2 h ago" }, { fact: null, alt: null }] });
    expect(foldFact([{ fact: "A" }, { fact: "B" }]).fact).toBeNull();
    const b = { label: "Stuck", tone: "warn" as const };
    expect(foldBadge([{ badge: b }, { badge: { ...b } }])).toEqual({ badge: b, rows: [{ badge: null }, { badge: null }] });
    expect(foldBadge([{ badge: b }]).badge).toBeNull();
  });

  it("gives each source one freshness, freshest first", () => {
    const { rows, mix } = sourceRows(
      {
        rows: [
          { id: "q", name: "Quiet one", writes: "", page: "x", health: "quiet", lastHour: 0, lastDay: 0, lastAt: NOW - 22 * 3600_000 } as never,
          { id: "l", name: "Live one", writes: "", page: "y", health: "active", lastHour: 28, lastDay: 40, lastAt: NOW - 60_000 } as never,
        ],
        others: [],
        truncated: false,
      } as never,
      NOW,
    );
    expect(rows.map((r) => [r.name, r.fresh, r.fact])).toEqual([
      ["Live one", "live", "28 changes"],
      ["Quiet one", "quiet", "22 h ago"],
    ]);
    expect(mix).toEqual({ live: 1, idle: 0, quiet: 1 });
  });
});

describe("Home: rows don't repeat their group; being installed isn't a problem (W2)", () => {
  it("a unit says its run only beside a same-number unit in the same list", () => {
    const me = { id: "1", serial: "X04R1-P3-SIM-0001", name: "P3 #0001 · Middle East" };
    const two = { id: "2", serial: "X04R1-P3-SIM-0002", name: "P3 #0002" };
    const qr = { id: "3", serial: "QRB-P3-SIM-0001", name: "P3 #0001 · QR bench" };
    expect([...namesIn([me, two]).values()]).toEqual(["P3 #0001", "P3 #0002"]);
    expect([...namesIn([me, qr]).values()]).toEqual(["P3 #0001 · Middle East", "P3 #0001 · QR bench"]);
  });

  const deploying: GlanceUnits = { ...base, serials: [...base.serials, { id: "d", serial_no: "D", part_id: "p", status: "in_deployment" }] };
  const us = units(deploying);
  const f = homeFacts({ ...snap, ...deploying }, us, mirror, NOW);

  it("lists a unit being installed (no site yet) under Install, closed, without flagging it", () => {
    const gs = stageGroups("deploy", f, NOW, base.sites);
    expect(gs.map((g) => [g.key, g.rows.map((r) => r.unit.serial), g.attention])).toEqual([
      ["unplaced", ["G"], true],
      ["s1", ["E"], false],
      ["s2", ["X"], true],
      ["installing", ["D"], false],
    ]);
    expect(homeStrip(f).find((x) => x.key === "deploy")).toMatchObject({ count: 2, attention: 1, attentionLabel: "no install" });
    expect(homeAttention(f, mirror, base.sites, NOW).find((g) => g.key === "unplaced")!.rows.map((r) => r.hint)).toEqual(["G"]);
  });

  it("counts sites online where the Operate units are, as the Dashboards do", () => {
    expect(homeKpis(f, snap, mirror, NOW).find((k) => k.key === "sites")!.value).toBe(1);
    expect(homeKpis(null, snap, mirror, NOW).find((k) => k.key === "sites")!.value).toBe(1);
  });
});
