import { describe, expect, it } from "vitest";
import type { Reply } from "../../omega/connect";
import { conventionSystemId, loadUnitRecord, resolveEms, siteLive, type EmsCall } from "./data";
import { alarmLines, commandLines, eventLines, filterLog, hives, hiveWords, mergeLog, signalLabel, socTrend, stateLine, tiles, type Live, type LogLine, type SystemStatus } from "./model";

const status = (over: Partial<SystemStatus> = {}): SystemStatus => ({
  system_id: "p3-local-0",
  machine_status: "INITIALIZING",
  mode_detail: "AUTO",
  connectivity: "online",
  power_kw: 0,
  soc_pct: 100,
  fault_active: false,
  fault_code: 0,
  last_data_at: "2026-10-15T18:40:17Z",
  supported_commands: ["estop"],
  ...over,
});

// The shape of a captured /systems/{id}/diagnostics (four hives, as the nebula sim reports).
const diag = (tracking: number[] = [], extra: Record<string, unknown> = {}) => {
  const d: Record<string, unknown> = { ModeActual: 0, ModeSubState: 0, PortEnabled_Modbus: false };
  for (const n of [1, 2, 3, 4]) {
    const k = `Hive0${n}`;
    Object.assign(d, { [`${k}_State`]: 0, [`${k}_Aligned`]: tracking.includes(n), [`${k}_Tracking`]: tracking.includes(n), [`${k}_Fault`]: false, [`${k}_MisaimFault`]: false, [`${k}_Az_Deg`]: tracking.includes(n) ? 182.4 : 0, [`${k}_El_Deg`]: tracking.includes(n) ? 41.2 : 0 });
  }
  return { diag: { ...d, ...extra }, telemetry: { BOP_TT901: 21.5, BOP_FS901: false, REC_TT201_1: 0 } };
};

const live = (over: Partial<Live> = {}): Live => ({
  status: status(),
  metrics: { metrics: { system: { perf_power_output_k_w: 0, perf_tess_soc_pct: 100, pcu: { engine_electric_power: 0, e_stop_button_state: false } } } },
  diag: diag(),
  policy: null,
  commands: [],
  ...over,
});

const running = live({
  status: status({ machine_status: "RUNNING", power_kw: 4.2, soc_pct: 63 }),
  metrics: { metrics: { system: { perf_power_output_k_w: 4.2, perf_power_output_pct: 42, perf_tess_soc_pct: 63, perf_tes_inlet_temp_c: 612, pcu: { engine_electric_power: 4.2, signal_engine_ok: true } } } },
  diag: diag([1, 2, 3, 4]),
  commands: [{ command_id: "c", system_id: "p3-local-0", command: "start", params: null, state: "ACCEPTED", reason: null, created_at: "2026-10-15T19:00:00Z", duration_ms: 90 }],
});

describe("the state sentence", () => {
  it("says plainly when nothing has started the unit", () => {
    const s = stateLine(live());
    expect(s).toEqual({ text: "Online · initializing · waiting to start: nothing has commanded it yet", tone: "idle", idle: true });
  });

  it("reads like a status line when it runs", () => {
    expect(stateLine(running).text).toBe("Online · running · making 4.2 kW · battery 63 % · 4 of 4 hives tracking the sun");
    expect(stateLine(running).tone).toBe("ok");
  });

  it("says offline since when, and names a fault", () => {
    const off = stateLine(live({ status: status({ connectivity: "offline" }) }));
    expect(off.text).toMatch(/^Offline since \d\d:\d\d.* \(no data from the controller\)$/);
    expect(off.tone).toBe("bad");
    const f = stateLine(live({ status: status({ fault_active: true, fault_code: 812, power_kw: 0 }) }));
    expect(f.text).toBe("Online · initializing · fault 812 · not generating · battery 100 % · 0 of 4 hives tracking the sun");
    expect(f.tone).toBe("bad");
    expect(stateLine(live({ status: null })).text).toBe("Not on this site's controller");
  });

  it("is not idle once a command has gone to it, even at 0 kW", () => {
    const s = stateLine(live({ commands: running.commands }));
    expect(s.idle).toBe(false);
    expect(s.text).toContain("not generating");
  });
});

describe("hives and components", () => {
  it("maps Hive0N_* signals to one record per hive, in order", () => {
    const hs = hives(diag([2], { Hive03_Fault: true, Hive04_MisaimFault: true }).diag);
    expect(hs.map((h) => h.n)).toEqual([1, 2, 3, 4]);
    expect(hs[1]).toMatchObject({ tracking: true, aligned: true, az: 182.4, el: 41.2 });
    expect(Object.keys(hs[0].raw)).toEqual(["Hive01_State", "Hive01_Aligned", "Hive01_Tracking", "Hive01_Fault", "Hive01_MisaimFault", "Hive01_Az_Deg", "Hive01_El_Deg"]);
    expect(hs.map((h) => hiveWords(h).words)).toEqual(["idle", "tracking the sun", "fault", "misaim fault"]);
    expect(hiveWords(hs[1]).numbers).toBe("az 182° el 41°");
  });

  it("shows each component in words with one or two numbers, and its raw signals", () => {
    const ts = tiles(running, [{ soc: 60 }, { soc: 61 }, { soc: 63 }]);
    const by = Object.fromEntries(ts.map((t) => [t.id, t]));
    expect(by.pcu).toMatchObject({ words: "engine running", numbers: "4.2 kW", tone: "ok" });
    expect(by.output.numbers).toBe("4.2 kW · 42 % of rating");
    expect(by.storage).toMatchObject({ words: "charging", numbers: "63 % · 612 °C in" });
    expect(by["hive-3"]).toMatchObject({ name: "Hive 3", words: "tracking the sun" });
    expect(by.plant).toMatchObject({ words: "1 of 3 active", numbers: "3 signals" });
    expect(by.pcu.signals.find(([, raw]) => raw === "engine_electric_power")).toEqual(["Engine electric power", "engine_electric_power", 4.2]);
    expect(socTrend([{ soc: 70 }, { soc: 60 }])).toBe("discharging");
    expect(socTrend([{ soc: 60 }])).toBeNull();
  });

  it("labels raw signal names for people, keeping unknown ones readable", () => {
    expect(signalLabel("BOP_TT901")).toBe("Plant temperature TT901");
    expect(signalLabel("BOP_MOV903_Cmd")).toBe("Plant valve command MOV903");
    expect(signalLabel("REC_TT201_1")).toBe("Receiver temperature TT201_1");
    expect(signalLabel("Hive02_Az_Deg")).toBe("Azimuth (°)");
    expect(signalLabel("perf_tess_soc_pct")).toBe("Storage charge (%)");
    expect(signalLabel("someNewSignal_here")).toBe("Some New Signal here");
  });
});

describe("the merged log", () => {
  const line = (id: string, at: string, source: LogLine["source"] = "omegastar"): LogLine => ({ id, at, source, text: id });

  it("is newest first across sources, once per id, with unparseable times last", () => {
    const merged = mergeLog([line("a", "2026-10-15T18:00:00Z"), line("b", "2026-10-15T20:00:00Z")], [line("c", "2026-10-15T19:00:00Z", "ems"), line("a", "2026-10-15T18:00:00Z")], [line("d", "garbage", "commands")]);
    expect(merged.map((l) => l.id)).toEqual(["b", "c", "a", "d"]);
    expect(filterLog(merged, new Set(["ems", "commands"])).map((l) => l.id)).toEqual(["c", "d"]);
    expect(filterLog(merged, new Set())).toHaveLength(4);
  });

  it("writes controller records as sentences", () => {
    const alarms = alarmLines([
      { id: "x", severity: "CRITICAL", message: "System p3-local-0 is offline (no data received)", system_id: "p3-local-0", raised_at: "2026-10-15T18:40:17Z", acknowledged: true, acknowledged_by: "system:auto-recovery", acknowledged_at: "2026-10-15T19:56:34Z" },
    ]);
    expect(alarms.map((l) => [l.text, l.level])).toEqual([
      ["EMS raised CRITICAL: System p3-local-0 is offline (no data received)", "critical"],
      ["EMS alarm acknowledged by system:auto-recovery: System p3-local-0 is offline (no data received)", "info"],
    ]);
    const cmds = commandLines([{ command_id: "c", system_id: "s", command: "nebula_set_demand", params: { setpoint_pct: 45 }, state: "ACCEPTED", reason: null, created_at: "2026-10-15T18:30:04Z", duration_ms: 384 }]);
    expect(cmds[0].text).toBe("Command nebula set demand (setpoint pct 45): accepted in 384 ms");
    const evs = eventLines(
      [
        { id: "1", at: "t", source: "p3-local-0", kind: "status-change", message: "p3-local-0 → RUNNING" },
        { id: "2", at: "t", source: "p3-local-0", kind: "alarm", message: "dup of an alarm" },
        { id: "3", at: "t", source: "another", kind: "status-change", message: "not ours" },
      ],
      "p3-local-0",
    );
    expect(evs.map((l) => l.text)).toEqual(["EMS status-change: p3-local-0 → RUNNING"]);
  });
});

describe("finding the unit's controller (ems_site routing)", () => {
  const reply = (body: unknown): Reply => ({ status: 200, body, contentType: "application/json", ms: 1 });
  const systems: Record<string, string[]> = { "site-exodyne-local": ["p3-local-0", "p3-p3-qrsim-x04-0003"], "site-exodyne-wiring": ["p3-x04r1-wir-p3-0003"] };
  const asked: string[] = [];
  const ems: EmsCall = async (site, path) => {
    asked.push(`${site}${path}`);
    if (!systems[site]) throw Object.assign(new Error("no such site"), { status: 404 });
    if (path.startsWith("/api/v1/systems/status")) return reply({ systems: systems[site].map((system_id) => status({ system_id, power_kw: 10, soc_pct: 50 })) });
    if (path === "/api/v1/site/power-flow") return reply({ policy: { headline: "Policy v1 'Site default' is warming up" } });
    throw new Error(`unexpected ${path}`);
  };

  it("uses the EMS link when there is one, and says whether this window reaches it", async () => {
    expect(await resolveEms(ems, ["site-exodyne-local"], "P3-QRSIM-X04-0003", { ems_site_id: "site-exodyne-local", ems_system_id: "p3-p3-qrsim-x04-0003" }, null)).toEqual({
      site: "site-exodyne-local",
      system: "p3-p3-qrsim-x04-0003",
      via: "ems_link",
      reachable: true,
    });
    const away = await resolveEms(ems, ["site-exodyne-local"], "P3-SIM-0042", { ems_site_id: "SIM-EMU-mideast-deployment", ems_system_id: "SIM-EMU-mideast-deployment/P3-SIM-0042" }, null);
    expect(away?.reachable).toBe(false);
  });

  it("else finds the site whose controller runs p3-<serial>", async () => {
    expect(conventionSystemId("X04R1-WIR-P3-0003")).toBe("p3-x04r1-wir-p3-0003");
    expect(await resolveEms(ems, Object.keys(systems), "X04R1-WIR-P3-0003", null, null)).toEqual({ site: "site-exodyne-wiring", system: "p3-x04r1-wir-p3-0003", via: "convention", reachable: true });
    expect(await resolveEms(ems, Object.keys(systems), "NOWHERE-1", null, null)).toBeNull();
  });

  it("sums a site for the glance strip", async () => {
    expect(await siteLive(ems, "site-exodyne-local")).toEqual({
      site: "site-exodyne-local",
      units: 2,
      online: 2,
      kw: 20,
      avgSoc: 50,
      headline: "Policy v1 'Site default' is warming up",
      systems: ["p3-local-0", "p3-p3-qrsim-x04-0003"],
    });
  });

  it("opens a unit only the controller knows, and says so", async () => {
    const none = async () => ({ status: 200, body: { items: [] }, contentType: "application/json", ms: 1 }) as Reply;
    const r = await loadUnitRecord(none, ems, { serial: "LOCAL-0", system: "p3-local-0", ems: "site-exodyne-local" }, ["site-exodyne-local"]);
    expect(r).toMatchObject({ notInOmegaStar: true, ems: { site: "site-exodyne-local", system: "p3-local-0" } });
    expect(await loadUnitRecord(none, ems, { serial: "LOCAL-0" }, [])).toBeNull();
  });
});
