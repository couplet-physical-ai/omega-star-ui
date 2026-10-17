import { describe, expect, it } from "vitest";
import type { Site } from "../commission/contract";
import {
  ago,
  attention,
  classify,
  FEEDS,
  feedStats,
  health,
  isP3Part,
  lifecycleSentence,
  loadAudit,
  loadGlance,
  needsSentence,
  simLine,
  simShare,
  stageCounts,
  STAGES,
  units,
  unreachableLinks,
  writerName,
  type AuditRow,
  type Call,
  type GlanceSnapshot,
  type GlanceUnits,
  type Unit,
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
        { id: "h", name: "heartbeat-dodo-sim-2" },
      ],
      sites: [],
      audit: {
        rows: [
          row("m", "serial.created", {}, 2),
          row("m", "serial.created", {}, 30),
          row("d", "scan.recorded", {}, 90),
          row("t", "part.created", {}, 5),
          row(null, "part.updated", {}, 5),
          row("h", "machine.heartbeat", {}, 3),
          row("h", "machine.heartbeat", {}, 4),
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
    // Writers in no workstream, in words.
    expect(f.others).toEqual([
      { name: "Sim computer check-ins", lastHour: 2 },
      { name: "exodyne-e2e", lastHour: 1 },
      { name: "People", lastHour: 1 },
    ]);
    expect([health(now - 14 * 60_000, now), health(now - 16 * 60_000, now), health(now - 3 * 3_600_000, now), health(null, now)]).toEqual([
      "active",
      "idle",
      "quiet",
      "quiet",
    ]);
  });

  it("names writers in words and says when, in the kit's style", () => {
    expect(writerName("heartbeat-dodo-sim-3")).toBe("Sim computer check-ins");
    expect(writerName("Omega Star (EXOMAC-FA)#3b39052a")).toBe("Omega Star apps"); // no host names (R1 #33)
    expect(writerName("people")).toBe("People");
    expect(writerName("orb-studio#0a1b2c3d")).toBe("orb-studio");
    expect(writerName("exodyne-e2e")).toBe("exodyne-e2e");
    const now = CAPTURE_NOW;
    expect([ago(null, now), ago(now - 20_000, now), ago(now - 5 * 60_000, now), ago(now - 3 * 3_600_000, now), ago(now - 2 * 86_400_000, now)]).toEqual([
      "—",
      "just now",
      "5 min ago",
      "3 h ago",
      "2 d ago",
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

  it("puts each unit on the rail the way omega/fleet splits installed units (Install / Commission / Operate)", () => {
    const us = units(base);
    expect(Object.fromEntries(us.map((u) => [u.serial, u.stage]))).toEqual({
      A: "procure",
      B: "build",
      C: "build",
      D: "ship",
      E: "commission",
      F: "operate",
      G: null,
      H: null,
    });
    expect(stageCounts(us)).toEqual({ procure: 1, build: 2, ship: 1, deploy: 0, commission: 1, operate: 1 });
    expect(us.find((u) => u.serial === "E")!.site?.code).toBe("SITE-A");
    expect(us.filter((u) => u.simulated).map((u) => u.serial)).toEqual(["A", "B", "C", "D", "E", "F"]);
    // The Overview's definitions (omega/fleet): installed = an open install, online = Operate.
    const f = us.find((u) => u.serial === "F")!;
    expect([f.installed, f.commissioned, f.online]).toEqual([true, true, true]);
    const e = us.find((u) => u.serial === "E")!;
    expect([e.installed, e.commissioned, e.online]).toEqual([true, false, false]);
    // Marked installed with no install record: off the rail, a data check, never "on site".
    const g = us.find((u) => u.serial === "G")!;
    expect([g.installed, g.unplaced]).toEqual([false, true]);
    expect(us.filter((u) => u.unplaced).map((u) => u.serial)).toEqual(["G"]);
  });

  it("splits installed units like the Overview: nothing started → Install, commissioned but not online → Commission", () => {
    const us = units({
      ...base,
      serials: [
        { id: "i", serial_no: "I", part_id: "p", status: "installed" },
        { id: "j", serial_no: "J", part_id: "p", status: "installed" },
        { id: "k", serial_no: "K", part_id: "p", status: "in_deployment" },
      ],
      commissionings: [{ id: "cj", serial_id: "j", site_id: "s1", ems_link_id: null, status: "complete", checklist: [{ code: "EMS-ONLINE", status: "na" }] }],
      emsLinks: [],
      installs: [
        { id: "ii", serial_id: "i", site_id: "s1", valid_to: null },
        { id: "ij", serial_id: "j", site_id: "s1", valid_to: null },
      ],
    });
    expect(us.map((u) => [u.serial, u.stage, u.unplaced])).toEqual([
      ["I", "deploy", false],
      ["J", "commission", false],
      ["K", null, true],
    ]);
    expect(attention({ faults: [], connections: [], sites: base.sites }, us, CAPTURE_NOW)[0]).toMatchObject({
      text: "1 installed unit isn't commissioned yet",
      detail: "1 more is commissioned but not online in a site EMS",
    });
    expect(lifecycleSentence(us)).toBe("3 P3 units: 2 installed (none online yet) and 1 with no install recorded.");
  });

  it("names units as people say them, and marks a minted sim serial simulated even on an unflagged part", () => {
    const us = units({
      ...base,
      parts: [{ id: "q", part_number: "P3-UNIT", name: "P3" }],
      serials: [
        { id: "x", serial_no: "X04R1-P3-SIM-0094", part_id: "q", status: "in_build" },
        { id: "y", serial_no: "SN-REAL-7", part_id: "q", status: "in_build" },
      ],
    });
    expect(us.map((u) => [u.name, u.simulated])).toEqual([
      ["P3 #0094", true],
      ["SN-REAL-7", false],
    ]);
  });

  it("says it in one sentence, in the Overview's words, leaving out empty stages", () => {
    expect(lifecycleSentence(units(base))).toBe("7 P3 units: 1 planned, 2 in build, 1 on the road, 2 installed (1 online) and 1 with no install recorded.");
    expect(lifecycleSentence(units({ ...base, serials: base.serials.slice(0, 2) }))).toBe("2 P3 units: 1 planned and 1 in build.");
    expect(lifecycleSentence([])).toBe("No P3 units in Omega Star yet.");
    expect(STAGES.find((st) => st.id === "deploy")!.hint).toBe("installed, not commissioned yet");
    expect(STAGES.find((st) => st.id === "commission")!.hint).toBe("commissioned or under way, not online yet");
    expect([needsSentence(0), needsSentence(1), needsSentence(3)]).toEqual(["Nothing needs anyone right now.", "1 thing needs someone.", "3 things need someone."]);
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
    const unit = (id: string, patch: Partial<Unit>): Unit => ({
      id, serial: id, name: id, status: "installed", stage: "deploy", site: null, simulated: true, scenario: null, online: false, commissioned: false, installed: true, unplaced: false, ...patch,
    });
    const us = [
      unit("u1", {}),
      unit("u2", {}),
      unit("u3", { commissioned: true, stage: "commission" }),
      unit("u4", { stage: "commission" }),
      unit("u5", { stage: "operate", commissioned: true, online: true }),
      unit("u6", { installed: false, stage: "build", status: "in_build" }),
    ];
    const a = attention(s, us, CAPTURE_NOW);
    expect(a.map((x) => x.text)).toEqual([
      "2 open faults at SITE-A",
      "2 installed units aren't commissioned yet",
      "1 cable run waiting on electrical design for a cable spec",
    ]);
    expect(a[0].detail).toBe("newest: Lens soiling (2 min ago)");
    expect(a[1].detail).toBe("2 more are commissioned or being commissioned but not online in a site EMS");
    expect(a.map((x) => [x.page, x.action])).toEqual([
      ["ops.board", "Review faults"],
      ["deploy.commission", "Commission them"],
      ["deploy.connections", "See the runs"],
    ]);
    // Faults at two sites: the newest says where.
    const two = attention({ ...s, sites: [...s.sites, site("s2", "SITE-B")], faults: [s.faults[0], { ...s.faults[1], site_id: "s2" }] }, [], CAPTURE_NOW);
    expect([two[0].text, two[0].detail]).toEqual(["2 open faults", "newest: Lens soiling at SITE-B (2 min ago)"]);
    expect(attention({ ...s, faults: [], connections: [] }, [], CAPTURE_NOW)).toEqual([]);
    expect(attention({ ...s, faults: [], connections: [] }, [unit("u3", { commissioned: true, stage: "commission" })], CAPTURE_NOW)[0]).toMatchObject({ text: expect.stringMatching(/^1 unit commissioned but not /), action: "Open Commission" });
    expect(attention({ ...s, connectionsTruncated: true }, [], CAPTURE_NOW)[1].text).toBe("1+ cable run waiting on electrical design for a cable spec");
  });

  it("says once how much is simulated, naming the simulations in words", () => {
    const s = { faults: [], connections: [{ id: "c", site_id: "s1", cable_part_id: null, status: "planned", scenario: "wiring-bench/X04R1" }] };
    const base = { id: "u", serial: "u", name: "u", status: "in_build", stage: "build" as const, site: null, online: false, commissioned: false, installed: false, unplaced: false };
    const us: Unit[] = [{ ...base, simulated: true, scenario: null }, { ...base, id: "r", simulated: false, scenario: null }];
    expect(simShare(us, s)).toMatchObject({ sim: 1, total: 2 });
    expect(simShare(us, s).sources).toEqual(["Wiring bench"]);
    expect(simShare(us, { faults: [], connections: [{ ...s.connections[0], scenario: "dodo-sim/X04R1" }] }).sources).toEqual(["Dodo warehouse simulation"]);
    expect(simLine(s, us)).toBe("1 of 2 units come from simulation runs (Wiring bench); 1 is real.");
    expect(simLine({ faults: [], connections: [] }, [us[0]])).toBe("All 1 unit come from simulation runs.");
    expect(simLine({ faults: [], connections: [] }, [us[1]])).toBeNull();
    expect(simLine(s, [])).toMatch(/^The faults and cable runs here come from simulation runs/);
  });

  it("names the site EMSs it can't reach", () => {
    const sites = [{ ...site("s1", "SITE-SIM-MIDEAST-01"), name: "Middle East deployment site", ems_site_id: "site-mideast" }];
    const links = [
      { id: "1", serial_id: "a", active: true, ems_site_id: "site-mideast" },
      { id: "2", serial_id: "b", active: true, ems_site_id: "site-mideast" },
      { id: "3", serial_id: "c", active: true, ems_site_id: "site-here" },
      { id: "4", serial_id: "d", active: false, ems_site_id: "site-mideast" },
    ];
    expect(unreachableLinks(links, ["site-here"], sites)).toEqual([{ site: "site-mideast", name: "Middle East deployment site EMS", units: 2 }]);
  });
});

describe("loadGlance over a fake Omegastar (a devbox capture), end to end", () => {
  it("loads and sums up without errors", async () => {
    let early: GlanceUnits | null = null;
    const snap: GlanceSnapshot = await loadGlance(fakeCall, CAPTURE_NOW, (u) => (early = u));
    // The rail can be drawn from the units before the audit log is read.
    expect(early!.serials).toBe(snap.serials);
    const us = units(snap);
    expect(us.length).toBe(fixture.serials.length);
    expect(lifecycleSentence(us)).toMatch(/^\d+ P3 units: /);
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
    expect(lifecycleSentence(units(snap))).toBe("1 P3 unit: 1 planned.");
  });

  it("also reads the installed units whose part isn't flagged P3, so it counts what the Overview counts", async () => {
    const parts = [
      { id: "a", part_number: "X04R1-SIM-P3", name: "P3", attrs: { unit_kind: "p3" } },
      { id: "old", part_number: "LIVE-SIM-P3", name: "P3 (older run)", attrs: {} },
    ];
    const asked: string[] = [];
    const ok = (body: unknown) => ({ status: 200, body, contentType: "application/json", ms: 0 });
    const call: Call = async (_m, path) => {
      const [p, q = ""] = path.split("?");
      asked.push(p);
      if (p === "/api/v1/audit/head") return ok({ seq: 0 });
      if (p === "/api/v1/serials/s2") return ok({ id: "s2", serial_no: "LIVE-P3-SIM-0002", part_id: "old", status: "installed" });
      if (p === "/api/v1/serials/gone") throw new Error("404");
      const items =
        p === "/api/v1/parts"
          ? parts
          : p === "/api/v1/serials" && new URLSearchParams(q).get("part_id") === "a"
            ? [{ id: "s1", serial_no: "X04R1-P3-SIM-0001", part_id: "a", status: "installed" }]
            : p === "/api/v1/installed-assets"
              ? [
                  { id: "i1", serial_id: "s1", site_id: "x", valid_to: null },
                  { id: "i2", serial_id: "s2", site_id: "x", valid_to: null },
                  { id: "i3", serial_id: "gone", site_id: "x", valid_to: null },
                  { id: "i4", serial_id: "s9", site_id: "x", valid_to: "2026-01-01T00:00:00Z" },
                ]
              : [];
      return ok({ items, next_cursor: null });
    };
    const snap = await loadGlance(call, CAPTURE_NOW);
    expect(snap.serials.map((x) => x.id)).toEqual(["s1", "s2"]);
    expect(snap.parts.map((x) => x.id)).toEqual(["a", "old"]);
    expect(asked).not.toContain("/api/v1/serials/s9");
    expect(units(snap).map((u) => [u.name, u.installed])).toEqual([
      ["P3 #0001", true],
      ["P3 #0002", true],
    ]);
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
