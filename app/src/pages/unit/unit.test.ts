import { describe, expect, it } from "vitest";
import type { Reply } from "../../omega/connect";
import { conventionSystemId, historyLines, loadUnitRecord, resolveEms, siteLive, type EmsCall } from "./data";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import nebula from "../../../../catalog/nebula_v1.json";
import { simDriven } from "./data";
import {
  alarmLines,
  commandLines,
  controlWords,
  doingSentence,
  engineState,
  enumName,
  enumWords,
  eventLines,
  filterLog,
  hives,
  hiveWords,
  ILLUSTRATIVE,
  machineWords,
  mergeLog,
  modeWords,
  policyPhrase,
  signalLabel,
  simLines,
  socTrend,
  stateLine,
  tiles,
  type Live,
  type LogLine,
  type SystemStatus,
} from "./model";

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
    Object.assign(d, {
      [`${k}_State`]: tracking.includes(n) ? 7 : 0,
      [`${k}_Aligned`]: tracking.includes(n),
      [`${k}_Tracking`]: tracking.includes(n),
      [`${k}_Fault`]: false,
      [`${k}_MisaimFault`]: false,
      [`${k}_Az_Deg`]: tracking.includes(n) ? 182.4 : 0,
      [`${k}_El_Deg`]: tracking.includes(n) ? 41.2 : 0,
    });
  }
  return {
    diag: { ...d, ...extra },
    telemetry: { BOP_TT901: 21.5, BOP_FS901: false, REC_TT201_1: 0, ...(tracking.length ? { PCU_Engine_ControlState: 5 } : {}) },
  };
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
  metrics: {
    metrics: {
      system: {
        perf_power_output_k_w: 4.2,
        perf_power_output_pct: 42,
        perf_tess_soc_pct: 63,
        perf_tes_inlet_temp_c: 612,
        pcu: { engine_electric_power: 4.2, signal_engine_ok: true },
      },
    },
  },
  diag: diag([1, 2, 3, 4]),
  commands: [
    {
      command_id: "c",
      system_id: "p3-local-0",
      command: "start",
      params: null,
      state: "ACCEPTED",
      reason: null,
      created_at: "2026-10-15T19:00:00Z",
      duration_ms: 90,
    },
  ],
});

describe("the state sentence", () => {
  it("says plainly when nothing has started the unit", () => {
    const s = stateLine(live());
    expect(s).toEqual({ text: "Initializing and waiting to start: nothing has commanded it yet", tone: "idle", idle: true });
  });

  it("reads like a status line when it runs", () => {
    expect(stateLine(running).text).toBe("Running, making 4.2 kW · heat storage 63 % · 4 of 4 hives tracking the sun");
    expect(stateLine(running).tone).toBe("ok");
  });

  it("says offline since when, and names a fault", () => {
    const off = stateLine(live({ status: status({ connectivity: "offline" }) }));
    expect(off.text).toMatch(/^Offline since \d\d:\d\d.*: no data from the site EMS$/);
    // Offline is a warning; red is for faults only.
    expect(off.tone).toBe("warn");
    const f = stateLine(live({ status: status({ fault_active: true, fault_code: 812, power_kw: 0 }) }));
    expect(f.text).toBe("Initializing with fault 812, not generating · heat storage 100 % · 0 of 4 hives tracking the sun");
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
    expect(Object.keys(hs[0].raw)).toEqual([
      "Hive01_State",
      "Hive01_Aligned",
      "Hive01_Tracking",
      "Hive01_Fault",
      "Hive01_MisaimFault",
      "Hive01_Az_Deg",
      "Hive01_El_Deg",
    ]);
    expect(hs.map((h) => hiveWords(h).words)).toEqual(["stowed", "tracking the sun", "fault", "off target (fault)"]);
    expect(hiveWords(hs[1]).numbers).toBe("pointing 182° (S), 41° up");
    expect(hiveWords(hs[0]).numbers).toBeNull();
  });

  it("shows each component in words with one or two numbers, and its raw signals", () => {
    const ts = tiles(running, [{ soc: 60 }, { soc: 61 }, { soc: 63 }]);
    const by = Object.fromEntries(ts.map((t) => [t.id, t]));
    expect(by.pcu).toMatchObject({ name: "Engine", words: "running", numbers: "4.2 kW", tone: "ok" });
    expect(by.output.numbers).toBe("4.2 kW · 42 % of rating");
    expect(by.storage).toMatchObject({ name: "Heat storage", words: "charging", numbers: "63 % · 612 °C in" });
    expect(by["hive-3"]).toMatchObject({ name: "Hive 3", words: "tracking the sun" });
    expect(by.plant).toMatchObject({ words: "All 4 sensors reporting", numbers: "2 active, 2 at rest", tone: "ok" });
    // Busy is never the fault colour: the controller tile works in blue (busy), the fault tone is red only.
    expect(by.control.tone).toBe("busy");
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
    const merged = mergeLog(
      [line("a", "2026-10-15T18:00:00Z"), line("b", "2026-10-15T20:00:00Z")],
      [line("c", "2026-10-15T19:00:00Z", "ems"), line("a", "2026-10-15T18:00:00Z")],
      [line("d", "garbage", "commands")],
    );
    expect(merged.map((l) => l.id)).toEqual(["b", "c", "a", "d"]);
    expect(filterLog(merged, new Set(["ems", "commands"])).map((l) => l.id)).toEqual(["c", "d"]);
    expect(filterLog(merged, new Set())).toHaveLength(4);
  });

  it("writes controller records as sentences", () => {
    const alarms = alarmLines([
      {
        id: "x",
        severity: "CRITICAL",
        message: "System p3-local-0 is offline (no data received)",
        system_id: "p3-local-0",
        raised_at: "2026-10-15T18:40:17Z",
        acknowledged: true,
        acknowledged_by: "system:auto-recovery",
        acknowledged_at: "2026-10-15T19:56:34Z",
      },
    ]);
    expect(alarms.map((l) => [l.text, l.level])).toEqual([
      ["Critical alarm: the unit is offline (no data received)", "critical"],
      ["Alarm acknowledged by automatic recovery: the unit is offline (no data received)", "info"],
    ]);
    const cmds = commandLines([
      {
        command_id: "c",
        system_id: "s",
        command: "nebula_set_demand",
        params: { setpoint_pct: 45 },
        state: "ACCEPTED",
        reason: null,
        created_at: "2026-10-15T18:30:04Z",
        duration_ms: 384,
      },
    ]);
    expect(cmds[0].text).toBe("Set demand to 45 % · accepted");
    expect(cmds[0].text).not.toMatch(/nebula/);
    const manual = commandLines([
      {
        command_id: "m",
        system_id: "s",
        command: "nebula_manual_mode",
        params: { mode: 3, sub_param: 0, demand_pct: 35 },
        state: "ACCEPTED",
        reason: null,
        created_at: "t",
        duration_ms: 373,
      },
    ]);
    expect(manual[0].text).toBe("Manual mode: charge and generate at 35 % · accepted");
    expect(
      commandLines([{ ...manual[0], command_id: "o", command: "nebula_set_optical_intent", params: { intent: 1 }, state: "REJECTED", reason: "interlock: hive 4 misaim", created_at: "t", duration_ms: 120, system_id: "s" } as never])[0].text,
    ).toBe("Stow the hives · refused (interlock: hive 4 misaim)");
    expect(alarmLines([{ id: "m", severity: "MINOR", message: "Hive 4 misaim: off target by 1.8°", system_id: "s", raised_at: "t", acknowledged: false, acknowledged_by: null, acknowledged_at: null }])[0].text).toBe(
      "Minor alarm: hive 4 is 1.8° off target",
    );
    expect([controlWords("AUTO"), controlWords("MANUAL -- STOWED")]).toEqual(["auto control", "manual control (stowed)"]);
    const evs = eventLines(
      [
        { id: "1", at: "t", source: "p3-local-0", kind: "status-change", message: "p3-local-0 → RUNNING" },
        { id: "2", at: "t", source: "p3-local-0", kind: "alarm", message: "dup of an alarm" },
        { id: "3", at: "t", source: "another", kind: "status-change", message: "not ours" },
      ],
      "p3-local-0",
    );
    expect(evs.map((l) => l.text)).toEqual(["Now running"]);
  });
});

describe("finding the unit's controller (ems_site routing)", () => {
  const reply = (body: unknown): Reply => ({ status: 200, body, contentType: "application/json", ms: 1 });
  const systems: Record<string, string[]> = { "site-exodyne-local": ["p3-local-0", "p3-p3-qrsim-x04-0003"], "site-exodyne-wiring": ["p3-x04r1-wir-p3-0003"] };
  const asked: string[] = [];
  const ems: EmsCall = async (site, path) => {
    asked.push(`${site}${path}`);
    if (!systems[site]) throw Object.assign(new Error("no such site"), { status: 404 });
    if (path.startsWith("/api/v1/systems/status"))
      return reply({ systems: systems[site].map((system_id) => status({ system_id, power_kw: 10, soc_pct: 50 })) });
    if (path === "/api/v1/site/power-flow") return reply({ policy: { headline: "Policy v1 'Site default' is warming up" } });
    throw new Error(`unexpected ${path}`);
  };

  it("uses the EMS link when there is one, and says whether this window reaches it", async () => {
    expect(
      await resolveEms(ems, ["site-exodyne-local"], "P3-QRSIM-X04-0003", { ems_site_id: "site-exodyne-local", ems_system_id: "p3-p3-qrsim-x04-0003" }, null),
    ).toEqual({
      site: "site-exodyne-local",
      system: "p3-p3-qrsim-x04-0003",
      via: "ems_link",
      reachable: true,
    });
    const away = await resolveEms(
      ems,
      ["site-exodyne-local"],
      "P3-SIM-0042",
      { ems_site_id: "SIM-EMU-mideast-deployment", ems_system_id: "SIM-EMU-mideast-deployment/P3-SIM-0042" },
      null,
    );
    expect(away?.reachable).toBe(false);
  });

  it("else finds the site whose controller runs p3-<serial>", async () => {
    expect(conventionSystemId("X04R1-WIR-P3-0003")).toBe("p3-x04r1-wir-p3-0003");
    expect(await resolveEms(ems, Object.keys(systems), "X04R1-WIR-P3-0003", null, null)).toEqual({
      site: "site-exodyne-wiring",
      system: "p3-x04r1-wir-p3-0003",
      via: "convention",
      reachable: true,
    });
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
      phrase: "standing by, defaults apply",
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

describe("the PLC's enums (catalog/nebula_v1.json)", () => {
  it("are the site-controller's plc_tags.json enums, when that file is on this machine", () => {
    const src = `${homedir()}/projects/ems-local/site-controller/src/lib/adapters/der_systems/nebula_v1/plc_tags.json`;
    if (!existsSync(src)) return;
    const tags = JSON.parse(readFileSync(src, "utf8")).enums as Record<string, { values: Record<string, string> }>;
    for (const [k, e] of Object.entries(nebula.enums)) if (tags[k]) expect(e.values, k).toEqual(tags[k].values);
  });

  it("puts every value into words", () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((v) => enumWords("Diag_ModeActual", v))).toEqual([
      "starting up",
      "ready, idle",
      "pre-heating",
      "aligning hives",
      "charging thermal storage",
      "charging thermal storage while generating",
      "generating from thermal storage",
      "resetting the thermocline",
      "in maintenance",
      "hot stop",
      "cold stop",
      "in fault",
    ]);
    expect([0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((v) => enumWords("Diag_Hive_State", v))).toEqual([
      "stowed",
      "aligning",
      "aligned",
      "alignment failed",
      "acquiring the sun",
      "settling",
      "verifying its aim",
      "tracking the sun",
      "off target",
      "needs realigning",
    ]);
    expect([0, 1, 2, 3, 4, 5, 6, 7, 8].map((v) => enumWords("PCU_Engine_ControlState", v))).toEqual([
      "stopped",
      "pre-heating",
      "synchronising",
      "bypass",
      "closing onto the mains",
      "running",
      "coasting down",
      "shutting down",
      "immediate stop",
    ]);
    expect(["INITIALIZING", "STANDBY", "OPERATING", "DEGRADED", "FAULTED", "STOPPED"].map(machineWords)).toEqual([
      "initializing",
      "on standby",
      "operating",
      "degraded",
      "faulted",
      "stopped",
    ]);
    expect([enumName("Diag_ModeActual", 42), enumWords("Diag_Hive_State", null)]).toEqual([null, null]);
  });

  it("says what the unit is doing from its mode, not its mode number", () => {
    const doing = live({
      status: status({ machine_status: "OPERATING", power_kw: 17.7 }),
      metrics: { metrics: { system: { perf_power_output_k_w: 17.7 } } },
      diag: { diag: { ModeActual: 5, ModeSubState: 0 } },
    });
    expect(doingSentence(doing)).toBe("Charging thermal storage while generating, 17.7 kW");
    expect(modeWords(live({ diag: { diag: { ModeActual: 4, ModeSubState: 1 } } }))).toBe("charging thermal storage (degraded)");
    expect(doingSentence(live({ diag: { diag: { ModeActual: 1 } } }))).toBe("Ready, idle, not generating");
    expect(doingSentence(live({ diag: { diag: {} } }))).toBe("Initializing, not generating");
  });
});

describe("the engine tile", () => {
  const exporting = (telemetry: Record<string, unknown>) =>
    live({
      status: status({ machine_status: "OPERATING", power_kw: 38 }),
      metrics: { metrics: { system: { perf_power_output_k_w: 38, pcu: { engine_status: 0, engine_electric_power: 0 } } } },
      diag: { diag: {}, telemetry },
    });

  it("reads PCU_Engine_ControlState, not the never-filled /metrics engine_status", () => {
    const pcu = tiles(exporting({ PCU_Engine_ControlState: 5, PCU_Engine_HeadTemp_Control_C: 520.4 })).find((t) => t.id === "pcu")!;
    expect(pcu).toMatchObject({ words: "running", numbers: "head 520 °C", tone: "ok" });
    expect(pcu.signals[0]).toEqual(["PCU Engine Control State", "PCU_Engine_ControlState", 5]);
    expect(engineState(exporting({ PCU_Engine_ControlState: 1 }))?.words).toBe("pre-heating");
    expect(tiles(exporting({ PCU_Engine_ControlState: 5, PCU_Engine_Power_W: 30289.4 })).find((t) => t.id === "pcu")!.numbers).toBe("30.3 kW");
  });

  it("says the state isn't reported instead of saying off", () => {
    const pcu = tiles(exporting({})).find((t) => t.id === "pcu")!;
    expect(pcu.words).toBe("state not reported");
    expect(pcu.words).not.toContain("off");
    expect(pcu.tone).toBe("off");
  });

  it("marks the sim driver's values as illustrative, on the hive and engine tiles only", () => {
    const ts = tiles(running, [], { illustrative: true });
    expect(ts.filter((t) => t.note === ILLUSTRATIVE).map((t) => t.id)).toEqual(["pcu", "hive-1", "hive-2", "hive-3", "hive-4"]);
    expect(tiles(running).some((t) => t.note)).toBe(false);
  });

  it("knows which units the driver writes: its state file, else the site it drives", async () => {
    const t = { site: "site-exodyne-local", system: "p3-local-4", via: "ems_link" as const, reachable: true };
    expect(await simDriven(t, Promise.resolve(["p3-local-4"]))).toBe(true);
    expect(await simDriven({ ...t, system: "p3-local-9" }, Promise.resolve(["p3-local-4"]))).toBe(false);
    expect(await simDriven(t, Promise.resolve(null))).toBe(true);
    expect(await simDriven({ ...t, site: "site-exodyne-wiring" }, Promise.resolve(null))).toBe(false);
  });
});

describe("the sim driver's journal", () => {
  it("gives each command its reason, in words", () => {
    const lines = simLines([
      {
        at: "2026-10-15T20:44:09Z",
        kind: "command",
        command: "nebula_manual_mode",
        params: { mode: 3, sub_param: 0, demand_pct: 40 },
        state: "ACCEPTED",
        why: "afternoon: switch to SIMULTANEOUS",
      },
      { at: "2026-10-15T20:44:10Z", kind: "command", command: "nebula_set_optical_intent", params: { intent: 1 }, state: "REJECTED", why: "park: stow" },
      { at: "2026-10-15T20:44:11Z", kind: "misaim", hive: 1, stage: "OFF_TARGET" },
      { at: "2026-10-15T20:44:12Z", kind: "trip" },
      { at: "2026-10-15T20:44:13Z", kind: "reset" },
    ]);
    expect(lines.map((l) => [l.source, l.text, l.level ?? "info"])).toEqual([
      ["sim", "Manual mode: charge and generate at 40 % (afternoon: switch to simultaneous)", "info"],
      ["sim", "Stow the hives · refused (park: stow)", "warning"],
      ["sim", "Scripted misaim: hive 1 off target", "warning"],
      ["sim", "Scripted engine trip (coolant over-temperature)", "critical"],
      ["sim", "Operator reset after the trip", "info"],
    ]);
  });
});

describe("the site policy in a phrase", () => {
  it("names the decision; the headline stays for the hover", () => {
    expect(policyPhrase({ warmedUp: true, activeRuleIds: ["charge-storage-from-surplus"], headline: "…" })).toBe("storing surplus in the battery");
    expect(policyPhrase({ warmedUp: true, activeRuleIds: ["stop-charging-at-storage-ceiling"] })).toBe("battery full, charging stopped");
    expect(policyPhrase({ warmedUp: false, signalHealth: { missingSignalLabels: ["fleet battery charge"] } })).toBe(
      "warming up: waiting for fleet battery charge",
    );
    expect(policyPhrase({ warmedUp: true, activeRuleIds: [] })).toBe("standing by, defaults apply");
    expect(policyPhrase({ warmedUp: true, activeRuleIds: ["shave-the-peak"] })).toBe("shave the peak");
    expect(policyPhrase({ engineEnabled: false })).toBe("policy engine off");
    expect(policyPhrase(null)).toBeNull();
  });
});

describe("the Omega Star side of the log", () => {
  it("is the serial's history, as the serial page's timeline reads it", () => {
    const lines = historyLines(
      [
        {
          at: "2026-10-15T22:37:11Z",
          kind: "fault",
          title: "critical fault: PCU engine coolant over-temp trip 424 (sim)",
          ref: { kind: "fault", id: "f", code: "EMS-ALARM", title: "" },
          agent_id: "a",
        },
        {
          at: "2026-10-15T14:06:03Z",
          kind: "commissioning_completed",
          title: "commissioning complete",
          ref: { kind: "commissioning", id: "c", code: "", title: "" },
        },
      ],
      new Map([["a", "ems-bridge"]]),
    );
    expect(lines.map((l) => [l.source, l.text, l.level, l.by])).toEqual([
      ["omegastar", "Critical fault: PCU engine coolant over-temp trip 424 (sim)", "critical", "ems-bridge"],
      ["omegastar", "Commissioning complete", "info", null],
    ]);
  });
});
