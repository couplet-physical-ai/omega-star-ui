import { describe, expect, it } from "vitest";
import type { Site } from "../commission/contract";
import {
  attention,
  classify,
  FEEDS,
  feedStats,
  health,
  isP3Part,
  lifecycleSentence,
  loadAudit,
  loadGlance,
  simLine,
  stageCounts,
  units,
  type AuditRow,
  type Call,
  type GlanceSnapshot,
} from "./data";
import { CAPTURE_NOW, fakeCall } from "./__tests__/fakeOmegastar";
import fixture from "./__tests__/fixtures/omegastar-local.json";

const site = (id: string, code: string): Site => ({ id, code, name: code, ems_site_id: null, address: "", lat: null, lon: null, status: "" });
const row = (agent: string | null, action: string, payload: Record<string, unknown> = {}, minsAgo = 1, seq = 1): AuditRow => ({
  seq,
  agent_id: agent,
  entity_type: action.split(".")[0],
  action,
  occurred_at: new Date(CAPTURE_NOW - minsAgo * 60_000).toISOString(),
  payload,
});
const codeOf = (codes: Record<string, string>) => (id: string) => codes[id] ?? "";

describe("which workstream an audit row feeds (catalog/feeds.json)", () => {
  const codes = codeOf({ bench: "X04R1-WIR-BENCH-01", mideast: "SITE-SIM-MIDEAST-01" });
  it("splits is-deployment-sim by site, scenario and code, then by entity type", () => {
    expect(classify(row("a", "connection.created", { site_id: "bench", scenario: "wiring-bench/X04R1" }), "is-deployment-sim", codes)).toBe("wiring");
    expect(classify(row("a", "functional_location.created", { site_id: "bench", code: "X04R1-B01-GG" }), "is-deployment-sim", codes)).toBe("wiring");
    expect(classify(row("a", "fault.created", { scenario: "wiring-bench/X04R1" }), "is-deployment-sim", codes)).toBe("wiring");
    expect(classify(row("a", "connection.created", { site_id: "mideast", scenario: "mideast-deployment-sim" }), "is-deployment-sim", codes)).toBe("cables");
    expect(classify(row("a", "stock_move.recorded"), "is-deployment-sim", codes)).toBe("logistics");
    expect(classify(row("a", "installed_asset.installed", { site_id: "mideast" }), "is-deployment-sim", codes)).toBe("construction");
  });

  it("maps the other agents by name, and leaves unknown ones out", () => {
    const by = (agent: string, action = "scan.recorded") => classify(row("a", action), agent, codes);
    expect(by("is-manufacturing-sim", "work_order.created")).toBe("manufacturing");
    expect([by("dodo-sim"), by("dexi-5-01")]).toEqual(["dodo", "dodo"]);
    expect([by("ems-sim"), by("ems-bridge")]).toEqual(["ems", "ems"]);
    expect([by("orb-omegastar"), by("commissioner-sim")]).toEqual(["orb", "orb"]);
    expect([by("exodyne-e2e"), by("people", "work_order.created")]).toEqual([null, null]);
  });

  it("puts people's scans and the site relay's QR enrollments in P3 QR commissioning", () => {
    const qr = codeOf({ bench: "X04R1-SITE-QR-01", mideast: "SITE-SIM-MIDEAST-01" });
    expect(classify(row(null, "scan.recorded"), "people", qr)).toBe("qr");
    expect(classify(row(null, "provisioning.scanned", { site_id: "mideast" }), "people", qr)).toBe("qr");
    expect(classify(row("a", "provisioning.enrolled", { site_id: "bench" }), "ems-sim", qr)).toBe("qr");
    expect(classify(row("a", "commissioning.completed", { scenario: "p3-qr-commissioning/X04R1" }), "commissioner-sim", qr)).toBe("qr");
    expect(classify(row("a", "ems_link.created", { site_id: "mideast" }), "ems-sim", qr)).toBe("ems");
  });

  it("lists every workstream a rule points at, in the page's order", () => {
    const ids = FEEDS.workstreams.map((w) => w.id);
    expect(ids).toEqual(["manufacturing", "construction", "cables", "wiring", "logistics", "dodo", "qr", "ems", "orb"]);
    for (const r of FEEDS.rules) expect(ids).toContain(r.to);
  });
});

describe("feed stats", () => {
  it("counts the last hour, keeps the latest write and rates health", () => {
    const now = CAPTURE_NOW;
    const s = {
      agents: [
        { id: "m", name: "is-manufacturing-sim" },
        { id: "d", name: "dodo-sim" },
        { id: "t", name: "exodyne-e2e" },
      ],
      sites: [],
      audit: {
        rows: [
          row("m", "serial.created", {}, 2),
          row("m", "serial.created", {}, 30),
          row("d", "scan.recorded", {}, 90),
          row("t", "part.created", {}, 5),
          row(null, "part.updated", {}, 5),
        ],
        truncated: false,
      },
    };
    const f = feedStats(s, now);
    const m = f.rows.find((r) => r.id === "manufacturing")!;
    expect([m.lastHour, m.health]).toEqual([2, "active"]);
    expect(m.lastAt).toBe(now - 2 * 60_000);
    const d = f.rows.find((r) => r.id === "dodo")!;
    expect([d.lastHour, d.health]).toEqual([0, "idle"]);
    expect(f.rows.find((r) => r.id === "ems")!.health).toBe("quiet");
    expect(f.others).toEqual([
      { name: "exodyne-e2e", lastHour: 1 },
      { name: "people", lastHour: 1 },
    ]);
    expect([health(now - 14 * 60_000, now), health(now - 16 * 60_000, now), health(now - 3 * 3_600_000, now), health(null, now)]).toEqual([
      "active",
      "idle",
      "quiet",
      "quiet",
    ]);
  });

  it("reads the audit log back from its head until it covers an hour", async () => {
    const seen: string[] = [];
    const call: Call = (m, p, b) => (seen.push(p), fakeCall(m, p, b));
    const w = await loadAudit(call, CAPTURE_NOW);
    expect(w.rows.length).toBe(fixture.audit.rows.length);
    expect(new Set(w.rows.map((r) => r.seq)).size).toBe(w.rows.length);
    expect(seen[0]).toBe("/api/v1/audit/head");
    const small = await loadAudit(call, CAPTURE_NOW, 2);
    expect(small.rows.length).toBeLessThanOrEqual(400);
    expect(small.truncated).toBe(true);
  });
});

describe("the P3 lifecycle", () => {
  const base = {
    sites: [site("s1", "SITE-A")],
    parts: [
      { id: "p", part_number: "SIM-P3", name: "P3", part_class: "simulated" },
      { id: "q", part_number: "P3-UNIT", name: "P3" },
    ],
    serials: [
      { id: "a", serial_no: "A", part_id: "p", status: "planned" },
      { id: "b", serial_no: "B", part_id: "p", status: "in_build" },
      { id: "c", serial_no: "C", part_id: "p", status: "tested" },
      { id: "d", serial_no: "D", part_id: "p", status: "shipped" },
      { id: "e", serial_no: "E", part_id: "p", status: "installed" },
      { id: "f", serial_no: "F", part_id: "p", status: "installed" },
      { id: "g", serial_no: "G", part_id: "q", status: "installed" },
      { id: "h", serial_no: "H", part_id: "q", status: "retired" },
    ],
    commissionings: [
      { id: "c1", serial_id: "f", site_id: "s1", ems_link_id: "l1", status: "complete", checklist: [{ code: "EMS-ONLINE", status: "pass" }] },
      { id: "c2", serial_id: "g", site_id: "s1", ems_link_id: null, status: "complete" },
      { id: "c3", serial_id: "e", site_id: "s1", ems_link_id: null, status: "open" },
    ],
    emsLinks: [{ id: "l1", serial_id: "f", active: true }],
    installs: [
      { id: "i1", serial_id: "e", site_id: "s1", valid_to: null },
      { id: "i2", serial_id: "f", site_id: "s1", valid_to: null },
    ],
  };

  it("puts each unit on the serial page's rail, derived as the serial page derives it", () => {
    const us = units(base);
    expect(Object.fromEntries(us.map((u) => [u.serial, u.stage]))).toEqual({
      A: "procure",
      B: "build",
      C: "build",
      D: "ship",
      E: "commission",
      F: "operate",
      G: "deploy",
      H: null,
    });
    expect(stageCounts(us)).toEqual({ procure: 1, build: 2, ship: 1, deploy: 1, commission: 1, operate: 1 });
    expect(us.find((u) => u.serial === "E")!.site?.code).toBe("SITE-A");
    expect(us.filter((u) => u.simulated).map((u) => u.serial)).toEqual(["A", "B", "C", "D", "E", "F"]);
  });

  it("says it in one sentence, leaving out empty stages", () => {
    expect(lifecycleSentence(units(base))).toBe("7 P3 units tracked: 1 planned, 2 in build, 1 shipping, 1 installed, 1 commissioning and 1 operating.");
    expect(lifecycleSentence(units({ ...base, serials: base.serials.slice(0, 2) }))).toBe("2 P3 units tracked: 1 planned and 1 in build.");
    expect(lifecycleSentence([])).toBe("No P3 units in Omegastar yet.");
  });
});

describe("needs attention and the simulated line", () => {
  it("has at most three data-driven lines", () => {
    const s = {
      sites: [site("s1", "SITE-A")],
      faults: [
        {
          id: "1",
          site_id: "s1",
          source: "ems",
          severity: "major",
          title: "Old",
          status: "open",
          occurred_at: new Date(CAPTURE_NOW - 3_600_000).toISOString(),
          scenario: null,
        },
        {
          id: "2",
          site_id: "s1",
          source: "robot",
          severity: "minor",
          title: "Lens soiling",
          status: "acknowledged",
          occurred_at: new Date(CAPTURE_NOW - 120_000).toISOString(),
          scenario: "dodo-sim/X04R1",
        },
      ],
      connections: [
        { id: "c", site_id: "s1", cable_part_id: null, status: "planned", scenario: "x" },
        { id: "d", site_id: "s2", cable_part_id: null, status: "removed", scenario: "x" },
        { id: "e", site_id: "s2", cable_part_id: "p", status: "planned", scenario: "x" },
      ],
    };
    const us = [{ id: "u", serial: "U", status: "installed", stage: "deploy" as const, site: null, simulated: true }];
    const a = attention(s, us, CAPTURE_NOW);
    expect(a.map((x) => x.text)).toEqual([
      "2 open faults",
      "1 unit installed but not commissioned",
      "1 cable run waiting on electrical design for a cable spec",
    ]);
    expect(a[0].detail).toBe("Newest: Lens soiling at SITE-A, 2 min ago");
    expect(a.map((x) => x.page)).toEqual(["ops.board", "deploy.sites", "deploy.connections"]);
    expect(attention({ ...s, faults: [], connections: [] }, [], CAPTURE_NOW)).toEqual([]);
    expect(attention({ ...s, connectionsTruncated: true }, [], CAPTURE_NOW)[1].text).toBe("1+ cable run waiting on electrical design for a cable spec");
    expect(simLine(s, us)).toBe("Mostly simulated: 1 of 1 units are simulated parts (scenarios: dodo-sim/X04R1, x).");
    expect(simLine({ faults: [s.faults[1]], connections: [s.connections[0]] }, us)).toBe("All data on this page is simulated (scenarios: dodo-sim/X04R1, x).");
  });
});

describe("loadGlance over a fake Omegastar (a devbox capture), end to end", () => {
  it("loads and sums up without errors", async () => {
    const snap: GlanceSnapshot = await loadGlance(fakeCall, CAPTURE_NOW);
    const us = units(snap);
    expect(us.length).toBe(fixture.serials.length);
    expect(lifecycleSentence(us)).toMatch(/^\d+ P3 units tracked: /);
    const f = feedStats(snap, CAPTURE_NOW);
    expect(f.rows.find((r) => r.id === "manufacturing")!.health).toBe("active");
    expect(f.rows.reduce((n, r) => n + r.lastHour, 0)).toBeGreaterThan(100);
    expect(attention(snap, us, CAPTURE_NOW).length).toBeGreaterThan(0);
  });

  it("tracks the parts Omegastar flags attrs.unit_kind p3, whatever their part number", async () => {
    const parts = [
      { id: "a", part_number: "X04R1-SIM-P3", name: "P3", attrs: { unit_kind: "p3" } },
      { id: "b", part_number: "P3-UNIT", name: "P3, unflagged", attrs: {} },
      { id: "c", part_number: "HIVE-LENS", name: "Lens" },
    ];
    const serialsAsked: string[] = [];
    const call: Call = async (_m, path) => {
      const [p, q = ""] = path.split("?");
      if (p === "/api/v1/audit/head") return { status: 200, body: { seq: 0 }, contentType: "application/json", ms: 0 };
      if (p === "/api/v1/serials") serialsAsked.push(new URLSearchParams(q).get("part_id") ?? "");
      const items = p === "/api/v1/parts" ? parts : p === "/api/v1/serials" ? [{ id: "s", serial_no: "X04R1-P3-SIM-0001", part_id: "a", status: "planned" }] : [];
      return { status: 200, body: { items, next_cursor: null }, contentType: "application/json", ms: 0 };
    };
    expect(parts.filter(isP3Part).map((p) => p.id)).toEqual(["a"]);
    const snap = await loadGlance(call, CAPTURE_NOW);
    expect(snap.parts.map((p) => p.id)).toEqual(["a"]);
    expect(serialsAsked).toEqual(["a"]);
    expect(lifecycleSentence(units(snap))).toBe("1 P3 unit tracked: 1 planned.");
  });
});

describe("no bundled data in the app", () => {
  it("keeps the captures under __tests__, imported by tests only", () => {
    const files = Object.entries(import.meta.glob(["../**/*.{ts,tsx}", "../../omega/**/*.{ts,tsx}", "../../shell/**/*.{ts,tsx}"], { query: "?raw", import: "default", eager: true }) as Record<string, string>);
    const app = files.filter(([f]) => !/\.test\.tsx?$|\/__tests__\//.test(f));
    expect(app.length).toBeGreaterThan(50);
    const offenders = app.filter(([, src]) => /from\s+["'][^"']*(__tests__|fixtures\/omegastar-local)/.test(src)).map(([f]) => f);
    expect(offenders).toEqual([]);
  });
});
