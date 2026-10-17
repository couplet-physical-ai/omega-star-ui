// What a P3 unit is doing, in words: the site EMS controller's readings (systems/status, metrics,
// diagnostics, power-flow) turned into one state sentence, component tiles and readable signal
// labels, and the merged log. Pure, so the tests run it over captured controller answers.

import nebula from "../../../../catalog/nebula_v1.json";

// ---------- the PLC's enums (catalog/nebula_v1.json, copied from the site-controller's plc_tags.json) ----------

type EnumName = keyof typeof nebula.enums;
const ENUMS = nebula.enums as Record<EnumName, { values: Record<string, string> }>;
const WORDS = nebula.words as Record<string, Record<string, string>>;

/** The enum's name for a raw value (Diag_ModeActual 5 → "SIMULTANEOUS"), or null when it isn't one. */
export function enumName(e: EnumName, v: unknown): string | null {
  if (typeof v === "string" && Object.values(ENUMS[e].values).includes(v)) return v;
  return typeof v === "number" ? (ENUMS[e].values[String(v)] ?? null) : null;
}

/** What a person reads for a raw value: our words for its name, else the name in lower case; null when unknown. */
export function enumWords(e: EnumName, v: unknown): string | null {
  const n = enumName(e, v);
  return n === null ? null : (WORDS[e]?.[n] ?? n.toLowerCase().replace(/_/g, " "));
}

// ---------- the controller's shapes (site-controller /api/v1) ----------

export interface SystemStatus {
  system_id: string;
  machine_status: string;
  mode_detail?: string | null;
  connectivity: string;
  power_kw: number | null;
  soc_pct: number | null;
  fault_active: boolean;
  fault_code: number | null;
  stowed?: boolean;
  last_data_at: string | null;
  updated_at?: string | null;
  supported_commands?: string[];
}

export interface Metrics {
  observed_at?: string;
  availability?: string;
  metrics?: {
    metadata?: { name?: string };
    system?: Record<string, unknown> & { pcu?: Record<string, unknown> };
    engine?: Record<string, unknown>;
  };
}

export interface Diagnostics {
  observed_at?: string;
  diag?: Record<string, unknown>;
  telemetry?: Record<string, unknown>;
}

export interface Policy {
  engineEnabled?: boolean;
  activeRuleIds?: string[];
  signalHealth?: { missingSignalLabels?: string[] };
  policyName?: string;
  headline?: string;
  blockedReason?: string | null;
  warmedUp?: boolean;
  attributions?: { subject: string; kind: string; cause: string; detail: string }[];
}

export interface Command {
  command_id: string;
  system_id: string | null;
  command: string;
  params: Record<string, unknown> | null;
  state: string;
  reason: string | null;
  created_at: string;
  duration_ms: number | null;
  origin?: string | null;
}

export interface Live {
  status: SystemStatus | null;
  metrics: Metrics | null;
  diag: Diagnostics | null;
  policy: Policy | null;
  commands: Command[];
}

// ---------- numbers ----------

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const kw = (v: number) => `${v.toLocaleString("en-US", { maximumFractionDigits: v < 100 ? 1 : 0 })} kW`;
const pct = (v: number) => `${Math.round(v)} %`;
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

const sys = (l: Live) => l.metrics?.metrics?.system ?? {};

/** The unit's output now: the metrics snapshot, else systems/status. */
export function powerKw(l: Live): number | null {
  return num(sys(l).perf_power_output_k_w) ?? num(l.status?.power_kw);
}

export function socPct(l: Live): number | null {
  return num(sys(l).perf_tess_soc_pct) ?? num(l.status?.soc_pct);
}

// ---------- hives ----------

export interface Hive {
  n: number;
  state: number | null;
  aligned: boolean;
  tracking: boolean;
  fault: boolean;
  misaim: boolean;
  az: number | null;
  el: number | null;
  /** The raw diagnostics names this hive came from. */
  raw: Record<string, unknown>;
}

/** Hive01_State, Hive01_Tracking, … → one record per hive, in order. */
export function hives(diag: Record<string, unknown> | undefined): Hive[] {
  const by = new Map<number, Hive>();
  for (const [k, v] of Object.entries(diag ?? {})) {
    const m = /^Hive(\d+)_(\w+)$/.exec(k);
    if (!m) continue;
    const n = Number(m[1]);
    const h = by.get(n) ?? { n, state: null, aligned: false, tracking: false, fault: false, misaim: false, az: null, el: null, raw: {} };
    h.raw[k] = v;
    const field = m[2];
    if (field === "State") h.state = num(v);
    else if (field === "Aligned") h.aligned = v === true;
    else if (field === "Tracking") h.tracking = v === true;
    else if (field === "Fault") h.fault = v === true;
    else if (field === "MisaimFault") h.misaim = v === true;
    else if (field === "Az_Deg") h.az = num(v);
    else if (field === "El_Deg") h.el = num(v);
    by.set(n, h);
  }
  return [...by.values()].sort((a, b) => a.n - b.n);
}

export type Tone = "ok" | "busy" | "idle" | "warn" | "bad" | "off";

const HIVE_TONE: Record<string, Tone> = { STOWED: "idle", TRACKING: "ok", ALIGNMENT_FAILED: "bad", OFF_TARGET: "warn", REALIGN_REQUIRED: "warn" };

/** The hive's state in words (Diag_Hive_State), its fault flags first; the flags alone when no state is reported. */
const POINTS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];

/** Where a hive points, in words: "pointing 183° (S), 41° up"; null when it reports no aim (0°, 0°). */
export function aimWords(az: number | null, el: number | null): string | null {
  if (az === null || el === null || (az === 0 && el === 0)) return null;
  const p = POINTS[Math.round((((az % 360) + 360) % 360) / 45) % 8];
  return `pointing ${Math.round(az)}° (${p}), ${Math.round(el)}° up`;
}

export function hiveWords(h: Hive): { words: string; tone: Tone; numbers: string | null } {
  const angles = aimWords(h.az, h.el);
  if (h.fault) return { words: h.misaim ? "off target (fault)" : "fault", tone: "bad", numbers: angles };
  if (h.misaim) return { words: "off target (fault)", tone: "bad", numbers: angles };
  const name = enumName("Diag_Hive_State", h.state);
  if (name) return { words: enumWords("Diag_Hive_State", h.state)!, tone: HIVE_TONE[name] ?? "busy", numbers: angles };
  if (h.tracking) return { words: "tracking the sun", tone: "ok", numbers: angles };
  if (h.aligned) return { words: "aligned, not tracking", tone: "busy", numbers: angles };
  return { words: "state not reported", tone: "off", numbers: angles };
}

// ---------- engine and mode ----------

const ENGINE_TONE: Record<string, Tone> = { Stopped: "idle", Running: "ok", "Immediate-stop": "bad" };

/** PCU_Engine_ControlState (diagnostics telemetry): /metrics engine_status is never filled for nebula, so this is the engine's state. */
export function engineState(l: Live): { name: string; words: string; tone: Tone } | null {
  const v = l.diag?.telemetry?.PCU_Engine_ControlState ?? l.diag?.diag?.PCU_Engine_ControlState;
  const name = enumName("PCU_Engine_ControlState", v);
  return name ? { name, words: enumWords("PCU_Engine_ControlState", v)!, tone: ENGINE_TONE[name] ?? "busy" } : null;
}

/** ModeActual (and a DEGRADED sub-state) in words: "charging thermal storage while generating". */
export function modeWords(l: Live): string | null {
  const m = enumWords("Diag_ModeActual", l.diag?.diag?.ModeActual);
  if (!m) return null;
  return enumName("ModeSubState", l.diag?.diag?.ModeSubState) === "DEGRADED" ? `${m} (degraded)` : m;
}

/** "Charging thermal storage while generating, 17.7 kW"; the machine status when no mode is reported. */
export function doingSentence(l: Live): string {
  const what = modeWords(l) ?? machineWords(l.status?.machine_status);
  const p = powerKw(l);
  const text = p !== null && p >= 0.05 ? `${what}, ${kw(p)}` : `${what}, not generating`;
  return text[0].toUpperCase() + text.slice(1);
}

// ---------- the state sentence ----------

/** systems/status machine_status (the PLC's SystemStatus) in words. */
export const machineWords = (s: string | null | undefined) =>
  s ? (enumWords("SystemStatus", s.toUpperCase()) ?? s.toLowerCase().replace(/_/g, " ")) : "unknown";

export interface StateLine {
  text: string;
  tone: Tone;
  /** Nothing has commanded it and it isn't doing anything yet. */
  idle: boolean;
}

/**
 * The hero sentence: "Running, making 4.2 kW · heat storage 63 % · 6 of 6 hives tracking the sun",
 * "Offline since 18:40: no data from the site controller", or the idle line when nothing has started it.
 * Red (bad) is for faults only; offline is a warning.
 */
export function stateLine(l: Live): StateLine {
  const s = l.status;
  if (!s) return { text: "Not on this site's controller", tone: "off", idle: false };
  if (s.connectivity !== "online") {
    const since = s.last_data_at ? ` since ${hhmm(s.last_data_at)}` : "";
    return { text: `Offline${since}: no data from the site EMS`, tone: "warn", idle: false };
  }
  const p = powerKw(l) ?? 0;
  const soc = socPct(l);
  const hs = hives(l.diag?.diag);
  const tracking = hs.filter((h) => h.tracking).length;
  const fault = s.fault_active || sys(l).fault_active === true;
  const status = cap(machineWords(s.machine_status));
  const idle = !fault && p < 0.05 && tracking === 0 && l.commands.length === 0;
  if (idle) return { text: `${status} and waiting to start: nothing has commanded it yet`, tone: "idle", idle: true };
  const parts = [`${status}${fault ? ` with fault ${s.fault_code ?? sys(l).fault_code ?? "?"}` : ""}, ${p >= 0.05 ? `making ${kw(p)}` : "not generating"}`];
  if (soc !== null) parts.push(`heat storage ${pct(soc)}`);
  if (hs.length) parts.push(`${tracking} of ${hs.length} hives tracking the sun`);
  return { text: parts.join(" · "), tone: fault ? "bad" : p >= 0.05 ? "ok" : "busy", idle: false };
}

// ---------- components ----------

export interface Tile {
  id: string;
  name: string;
  words: string;
  numbers: string | null;
  tone: Tone;
  /** [readable label, raw name, value] */
  signals: [string, string, unknown][];
  /** A caveat on where the values come from (e.g. illustrative, written by the sim driver). */
  note?: string;
}

const SIGNAL: Record<string, string> = {
  engine_status: "Engine status code",
  engine_electric_power: "Engine electric power",
  e_stop_button_state: "E-stop pressed",
  blower_vfd_fault: "Blower drive fault",
  signal_engine_ok: "Engine OK signal",
  system_green_light_signal: "Green light",
  system_red_light_signal: "Red light",
  perf_power_output_k_w: "Power output (kW)",
  perf_available_power_k_w: "Available power (kW)",
  perf_power_output_pct: "Output (% of rating)",
  perf_reactive_power_k_var: "Reactive power (kVAr)",
  perf_tess_soc_pct: "Storage charge (%)",
  perf_tes_inlet_temp_c: "Storage inlet temperature (°C)",
  perf_tes_outlet_temp_c: "Storage outlet temperature (°C)",
  perf_thermal_perf_ratio: "Thermal performance ratio",
  rated_power_kw: "Rated power (kW)",
  system_status: "System status code",
  operating_mode: "Operating mode code",
  opt_intent_actual: "Optics intent code",
  health: "Health code",
  fault_active: "Fault active",
  fault_code: "Fault code",
  trip_latched: "Trip latched",
  alarm_active_count: "Active alarms",
  alarm_last_message: "Last alarm message",
  ModeActual: "Mode (actual)",
  ModeSubState: "Mode sub-state",
  heater_head_temperature: "Heater head temperature",
  helium_temperature: "Helium temperature",
  electrical_power: "Electrical power",
  cooling_power: "Cooling power",
  flow_rate: "Flow rate",
  process_pressure: "Process pressure",
  buffer_pressure: "Buffer pressure",
  step: "Sequence step",
  status: "Status",
};

const INSTRUMENT: Record<string, string> = {
  TT: "temperature",
  DPT: "differential pressure",
  PT: "pressure",
  FT: "flow",
  FS: "flow switch",
  LS: "level switch",
  MOV: "valve",
  XV: "valve",
  CMP: "compressor",
  HTR: "heater",
  P: "pump",
};

/** "BOP_TT901" → "Plant temperature TT901"; "Hive02_Az_Deg" → "Azimuth (°)"; known names from the table; else spaced words. */
export function signalLabel(raw: string): string {
  if (SIGNAL[raw]) return SIGNAL[raw];
  const hive = /^Hive\d+_(\w+)$/.exec(raw);
  if (hive)
    return (
      (
        {
          State: "State code",
          Aligned: "Aligned",
          Tracking: "Tracking",
          Fault: "Fault",
          MisaimFault: "Misaim fault",
          Az_Deg: "Azimuth (°)",
          El_Deg: "Elevation (°)",
        } as Record<string, string>
      )[hive[1]] ?? hive[1]
    );
  const inst = /^(BOP|REC)_([A-Z]+)(\d+(?:_\d+)?)(?:_(Cmd|Run|Enable))?$/.exec(raw);
  if (inst) {
    const where = inst[1] === "BOP" ? "Plant" : "Receiver";
    const what = INSTRUMENT[inst[2]] ?? inst[2];
    const verb = inst[4] === "Cmd" ? " command" : inst[4] === "Run" ? " running" : inst[4] === "Enable" ? " enabled" : "";
    return `${where} ${what}${verb} ${inst[2]}${inst[3]}`;
  }
  return raw
    .replace(/_/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/^./, (c) => c.toUpperCase());
}

const signals = (o: Record<string, unknown> | undefined, keys?: string[]): [string, string, unknown][] =>
  Object.entries(o ?? {})
    .filter(([k, v]) => (keys ? keys.includes(k) : typeof v !== "object" || v === null))
    .map(([k, v]) => [signalLabel(k), k, v]);

const PCU_KEYS = [
  "engine_status",
  "engine_electric_power",
  "e_stop_button_state",
  "blower_vfd_fault",
  "signal_engine_ok",
  "system_green_light_signal",
  "system_red_light_signal",
];
const STORAGE_KEYS = ["perf_tess_soc_pct", "perf_tes_inlet_temp_c", "perf_tes_outlet_temp_c", "perf_thermal_perf_ratio"];
const OUTPUT_KEYS = ["perf_power_output_k_w", "perf_available_power_k_w", "perf_power_output_pct", "perf_reactive_power_k_var", "rated_power_kw"];
const CONTROL_KEYS = [
  "system_status",
  "operating_mode",
  "opt_intent_actual",
  "health",
  "fault_active",
  "fault_code",
  "trip_latched",
  "alarm_active_count",
  "alarm_last_message",
];

/** Charging, discharging or steady, from the last few SOC readings. */
export function socTrend(history: { soc: number | null }[]): "charging" | "discharging" | "steady" | null {
  const xs = history.map((h) => h.soc).filter((x): x is number => x !== null);
  if (xs.length < 2) return null;
  const d = xs[xs.length - 1] - xs[Math.max(0, xs.length - 6)];
  return d > 0.05 ? "charging" : d < -0.05 ? "discharging" : "steady";
}

/** The unit's anatomy from the controller: PCU and engine, output, storage, each hive, and the control state. */
/** What the sim driver writes, not the simulator: shown on the hive and engine tiles. */
export const ILLUSTRATIVE = "illustrative (sim driver)";

/**
 * The unit's anatomy. `illustrative` marks the hive and engine tiles whose values the sim driver
 * writes (exodyne-ems-day overlays them from sim power, SOC and the sun; see ./data.ts).
 */
export function tiles(l: Live, history: { soc: number | null }[] = [], opts: { illustrative?: boolean } = {}): Tile[] {
  const note = opts.illustrative ? ILLUSTRATIVE : undefined;
  const s = sys(l);
  const pcu = (s.pcu ?? {}) as Record<string, unknown>;
  const engine = (l.metrics?.metrics?.engine ?? {}) as Record<string, unknown>;
  // The engine's own power reading (diagnostics telemetry, watts) when /metrics leaves it at 0.
  const engineW = num(l.diag?.telemetry?.PCU_Engine_Power_W);
  const ePower = num(pcu.engine_electric_power) || (engineW ? engineW / 1000 : 0) || num(engine.electrical_power) || 0;
  const estop = pcu.e_stop_button_state === true;
  const eng = engineState(l);
  const headC = num(l.diag?.telemetry?.PCU_Engine_HeadTemp_Control_C);
  const engineSignals = signals(
    l.diag?.telemetry,
    Object.keys(l.diag?.telemetry ?? {}).filter((k) => k.startsWith("PCU_Engine_")),
  );
  const p = powerKw(l);
  const pctOut = num(s.perf_power_output_pct);
  const soc = socPct(l);
  const tin = num(s.perf_tes_inlet_temp_c);
  const trend = socTrend(history);
  const fault = l.status?.fault_active || s.fault_active === true;
  const out: Tile[] = [
    {
      id: "pcu",
      name: "Engine",
      words: estop ? "emergency stop pressed" : pcu.blower_vfd_fault === true ? "blower fault" : eng ? eng.words : "state not reported",
      numbers: [ePower > 0 ? kw(ePower) : null, headC ? `head ${Math.round(headC)} °C` : null].filter(Boolean).join(" · ") || null,
      tone: estop || pcu.blower_vfd_fault === true ? "bad" : (eng?.tone ?? "off"),
      signals: [...engineSignals, ...signals(pcu, PCU_KEYS), ...signals(engine)],
      note,
    },
    {
      id: "output",
      name: "Output",
      words: p && p >= 0.05 ? "exporting power" : "not generating",
      numbers: p !== null ? `${kw(p)}${pctOut ? ` · ${Math.round(pctOut)} % of rating` : ""}` : null,
      tone: p && p >= 0.05 ? "ok" : "idle",
      signals: signals(s, OUTPUT_KEYS),
    },
    {
      id: "storage",
      name: "Heat storage",
      words: soc === null ? "no reading" : (trend ?? "holding"),
      numbers: [soc !== null ? pct(soc) : null, tin ? `${Math.round(tin)} °C in` : null].filter(Boolean).join(" · ") || null,
      tone: soc === null ? "off" : soc < 15 ? "warn" : "ok",
      signals: signals(s, STORAGE_KEYS),
    },
    ...hives(l.diag?.diag).map((h): Tile => {
      const w = hiveWords(h);
      return {
        id: `hive-${h.n}`,
        name: `Hive ${h.n}`,
        words: w.words,
        numbers: w.numbers,
        tone: w.tone,
        signals: Object.entries(h.raw).map(([k, v]) => [signalLabel(k), k, v]),
        note,
      };
    }),
    {
      id: "control",
      name: "Controller",
      words: fault ? `fault ${l.status?.fault_code ?? s.fault_code ?? ""}`.trim() : (modeWords(l) ?? machineWords(l.status?.machine_status)),
      numbers: `${machineWords(l.status?.machine_status)}${l.status?.mode_detail ? ` · ${controlWords(l.status.mode_detail)}` : ""}`,
      tone: fault ? "bad" : l.status?.connectivity === "online" ? "busy" : "off",
      signals: [...signals(s, CONTROL_KEYS), ...signals(l.diag?.diag, ["ModeActual", "ModeSubState", "PortEnabled_Modbus"])],
    },
  ];
  const plant = signals(l.diag?.telemetry);
  if (plant.length) {
    const live = plant.filter(([, , v]) => v !== 0 && v !== false).length;
    out.push({
      id: "plant",
      name: "Plant sensors",
      words: `All ${plant.length} sensor${plant.length === 1 ? "" : "s"} reporting`,
      numbers: live === plant.length ? "all active" : live ? `${live} active, ${plant.length - live} at rest` : "all at rest",
      tone: "ok",
      signals: plant,
    });
  }
  return out;
}

// ---------- the log ----------

export type LogSource = "omegastar" | "ems" | "wiring" | "commands" | "sim";
export const LOG_SOURCES: { id: LogSource; label: string; hint: string }[] = [
  { id: "omegastar", label: "Records", hint: "What Omega Star recorded: build, shipping, install, commissioning" },
  { id: "ems", label: "Site EMS", hint: "Alarms and events from the unit's site EMS" },
  { id: "wiring", label: "Cables", hint: "Faults on the cables at its slot" },
  { id: "commands", label: "Commands", hint: "Commands sent to the unit" },
  { id: "sim", label: "Simulator", hint: "What the simulator scripted" },
];

export interface LogLine {
  /** Unique across sources (for React keys and de-duplication). */
  id: string;
  at: string;
  source: LogSource;
  text: string;
  level?: "critical" | "warning" | "info";
  by?: string | null;
  /** The history row's kind (status, step, ems_linked, …), for folding same-second bursts. */
  kind?: string;
  /** The producer's own words, before they were put into people's words. */
  raw?: string;
  /** Folded lines: what the burst said, one sentence each. */
  more?: string[];
  /** A bill of lading the line mentions (a link to Transit). */
  shipment?: string | null;
}

/** All sources in one list, newest first; the same id twice is kept once; times that don't parse go last. */
export function mergeLog(...lists: LogLine[][]): LogLine[] {
  const seen = new Set<string>();
  const t = (l: LogLine) => {
    const x = Date.parse(l.at);
    return Number.isFinite(x) ? x : -Infinity;
  };
  return lists
    .flat()
    .filter((l) => (seen.has(l.id) ? false : (seen.add(l.id), true)))
    .sort((a, b) => t(b) - t(a) || a.id.localeCompare(b.id));
}

export function filterLog(lines: LogLine[], sources: Set<LogSource>): LogLine[] {
  return sources.size ? lines.filter((l) => sources.has(l.source)) : lines;
}

const LEVEL: Record<string, LogLine["level"]> = {
  CRITICAL: "critical",
  MAJOR: "critical",
  ERROR: "critical",
  WARNING: "warning",
  WARN: "warning",
  MINOR: "warning",
};
export const levelOf = (s: string | null | undefined): LogLine["level"] => LEVEL[(s ?? "").toUpperCase()] ?? "info";

export interface EmsAlarm {
  id: string;
  severity: string;
  message: string;
  system_id: string | null;
  raised_at: string;
  acknowledged: boolean;
  acknowledged_by: string | null;
  acknowledged_at: string | null;
}

const SEVERITY: Record<string, string> = { CRITICAL: "Critical", MAJOR: "Major", MINOR: "Minor", WARNING: "Warning", WARN: "Warning", INFO: "Info", ERROR: "Error" };
const severityWord = (s: string) => SEVERITY[s.toUpperCase()] ?? cap(s.toLowerCase());
/** "system:auto-recovery" → "automatic recovery". */
const ackWho = (s: string) => (/^system:auto-recovery$/i.test(s) ? "automatic recovery" : s.replace(/^system:/, "").replace(/-/g, " "));

/** An alarm message without the controller ids: "System p3-local-0 is offline" → "The unit is offline"; "Hive 4 misaim: off target by 1.8°" → "hive 4 is 1.8° off target". */
export function alarmText(message: string, systemId?: string | null): string {
  let m = message.trim();
  const off = /^Hive\s*0?(\d+) misaim: off target by ([\d.]+)\s*°$/i.exec(m);
  if (off) return `hive ${off[1]} is ${off[2]}° off target`;
  if (systemId) m = m.split(`System ${systemId}`).join("the unit");
  m = m.replace(/\bSystem p3-[\w-]+\b/g, "the unit");
  return m && !/^[A-Z]{2}/.test(m) ? m[0].toLowerCase() + m.slice(1) : m;
}

export function alarmLines(alarms: EmsAlarm[]): LogLine[] {
  return alarms.flatMap((a) => [
    { id: `alarm:${a.id}`, at: a.raised_at, source: "ems" as const, text: `${severityWord(a.severity)} alarm: ${alarmText(a.message, a.system_id)}`, level: levelOf(a.severity) },
    ...(a.acknowledged && a.acknowledged_at
      ? [
          {
            id: `alarm-ack:${a.id}`,
            at: a.acknowledged_at,
            source: "ems" as const,
            text: `Alarm acknowledged${a.acknowledged_by ? ` by ${ackWho(a.acknowledged_by)}` : ""}: ${alarmText(a.message, a.system_id)}`,
            level: "info" as const,
          },
        ]
      : []),
  ]);
}

// ---------- commands in words ----------

const STATE_WORD: Record<string, string> = {
  ACCEPTED: "accepted",
  REJECTED: "refused",
  FAILED: "failed",
  PENDING: "waiting",
  QUEUED: "waiting",
  SENT: "sent",
  COMPLETED: "done",
  SUCCEEDED: "done",
  TIMEOUT: "timed out",
  TIMED_OUT: "timed out",
};

/** A command's state in a word: "accepted", "refused", "timed out". */
export const commandState = (s: string) => STATE_WORD[s.toUpperCase()] ?? s.toLowerCase().replace(/_/g, " ");

const pctOf = (v: unknown) => (typeof v === "number" ? `${Math.round(v)} %` : String(v));

/** What a command asks, in words, never its codename: "Manual mode: charge and generate at 35 %", "Stow the hives". */
export function commandWhat(command: string, params: Record<string, unknown> | null | undefined): string {
  const p = params ?? {};
  switch (command) {
    case "nebula_manual_mode": {
      const mode = enumWords("Manual_Mode", p.mode) ?? `mode ${String(p.mode)}`;
      return `Manual mode: ${mode}${typeof p.demand_pct === "number" ? ` at ${pctOf(p.demand_pct)}` : ""}`;
    }
    case "nebula_set_operating_mode": {
      const m = enumWords("OperatingMode", p.mode);
      return m === "auto" ? "Switch to automatic control" : m === "manual" ? "Switch to manual control" : `Switch control mode (${String(p.mode)})`;
    }
    case "nebula_set_optical_intent": {
      const i = enumWords("OpticalIntent", p.intent);
      return i === "stow" ? "Stow the hives" : i === "track the sun" ? "Point the hives at the sun" : `Set the hives (${String(p.intent)})`;
    }
    case "nebula_set_demand":
      return `Set demand to ${pctOf(p.setpoint_pct ?? p.demand_pct ?? p.value)}`;
    case "nebula_reset":
    case "reset":
      return "Reset";
    case "estop":
      return "Emergency stop";
    case "start":
      return "Start";
    case "stop":
      return "Stop";
    case "bess_set_power":
      return typeof p.setpoint_kw === "number" ? `Set battery power to ${p.setpoint_kw} kW` : "Set battery power";
    default: {
      const name = cap(command.replace(/^nebula_/, "").replace(/_/g, " "));
      const args = Object.entries(p)
        .map(([k, v]) => `${k.replace(/_/g, " ")} ${typeof v === "number" ? Math.round(v * 10) / 10 : String(v)}`)
        .join(", ");
      return args ? `${name} (${args})` : name;
    }
  }
}

/** "Stow the hives · refused (interlock: hive 4 misaim)" */
export function commandLine(c: Pick<Command, "command" | "params" | "state" | "reason">): string {
  return `${commandWhat(c.command, c.params)} · ${commandState(c.state)}${c.reason ? ` (${c.reason})` : ""}`;
}

export function commandLines(cmds: Command[]): LogLine[] {
  return cmds.map((c) => ({
    id: `cmd:${c.command_id}`,
    at: c.created_at,
    source: "commands",
    text: commandLine(c),
    raw: `${c.command} ${c.state}${c.duration_ms !== null && c.duration_ms !== undefined ? ` in ${c.duration_ms} ms` : ""}`,
    level: /REJECT|FAIL/i.test(c.state) ? "warning" : "info",
    by: c.origin ?? null,
  }));
}

/** "status-change: p3-local-0 → RUNNING" → "Now running"; other events keep their message, ids dropped. */
function eventText(kind: string, message: string): string {
  const to = /→\s*([A-Z_]+)\s*$/.exec(message);
  if (kind === "status-change" && to) return `Now ${machineWords(to[1])}`;
  return `${cap(kind.replace(/[-_]/g, " "))}: ${alarmText(message)}`;
}

export function eventLines(events: { id: string; at: string; source: string; kind: string; message: string }[], systemId: string): LogLine[] {
  return events
    .filter((e) => e.source === systemId && e.kind !== "alarm")
    .map((e) => ({ id: `evt:${e.id}`, at: e.at, source: "ems", text: eventText(e.kind, e.message), raw: `${e.kind}: ${e.message}`, level: "info" }));
}

export function emsLogLines(
  logs: { ts?: string; timestamp?: string; at?: string; level?: string; message?: string; msg?: string; component?: string }[],
): LogLine[] {
  return logs.map((g, i) => {
    const at = g.ts ?? g.timestamp ?? g.at ?? "";
    return { id: `log:${at}:${i}`, at, source: "ems", text: `${g.component ? `${g.component}: ` : ""}${g.message ?? g.msg ?? ""}`, level: levelOf(g.level) };
  });
}

// ---------- the sim driver's journal (exodyne-ems-day events.jsonl) ----------

const cap = (t: string) => (t ? t[0].toUpperCase() + t.slice(1) : t);

/** The driver's journal as sentences, each command with its reason ("Afternoon: …: charge and generate, demand 40 %"). */
export function simLines(events: Record<string, unknown>[]): LogLine[] {
  return events.map((e, i) => {
    const at = String(e.at ?? "");
    const id = `sim:${at}:${String(e.kind)}:${i}`;
    const kind = String(e.kind ?? "");
    if (kind === "command") {
      const state = String(e.state ?? "");
      const what = commandWhat(String(e.command ?? ""), (e.params ?? {}) as Record<string, unknown>);
      // The driver's reasons name modes in capitals ("switch to SIMULTANEOUS"): words, not enums.
      const why = typeof e.why === "string" && e.why ? ` (${e.why.replace(/^./, (c) => c.toLowerCase()).replace(/\b[A-Z][A-Z_]{3,}\b/g, (w) => w.toLowerCase().replace(/_/g, " "))})` : "";
      return {
        id,
        at,
        source: "sim",
        text: `${what}${state && state !== "ACCEPTED" ? ` · ${commandState(state)}` : ""}${why}`,
        level: state && state !== "ACCEPTED" ? "warning" : "info",
      };
    }
    if (kind === "misaim")
      return {
        id,
        at,
        source: "sim",
        text: `Scripted misaim: hive ${String(e.hive)} ${enumWords("Diag_Hive_State", e.stage) ?? String(e.stage).toLowerCase()}`,
        level: "warning",
      };
    if (kind === "trip") return { id, at, source: "sim", text: "Scripted engine trip (coolant over-temperature)", level: "critical" };
    if (kind === "reset") return { id, at, source: "sim", text: "Operator reset after the trip" };
    if (kind === "alarm_ack") return { id, at, source: "sim", text: "Alarm acknowledged by the driver" };
    return { id, at, source: "sim", text: cap(kind.replace(/_/g, " ")) };
  });
}

// ---------- the site policy in a phrase ----------

/** The site-default policy's rules (site-controller entities/site_default_policy.py), as a person would put them. */
const RULE_PHRASE: Record<string, string> = {
  "charge-storage-from-surplus": "storing surplus in the battery",
  "stop-charging-at-storage-ceiling": "battery full, charging stopped",
};

/** The policy decision in a few words ("storing surplus in the battery"); the headline says the rest. */
export function policyPhrase(p: Policy | null): string | null {
  if (!p) return null;
  if (p.engineEnabled === false) return "policy engine off";
  if (p.warmedUp === false) {
    const missing = p.signalHealth?.missingSignalLabels ?? [];
    return missing.length ? `warming up: waiting for ${missing.join(", ")}` : "warming up";
  }
  const rule = p.activeRuleIds?.[0];
  if (rule) return RULE_PHRASE[rule] ?? rule.replace(/-/g, " ");
  return "standing by, defaults apply";
}

/** systems/status mode_detail ("AUTO", "MANUAL -- STOWED") as "auto control", "manual control (stowed)". */
export function controlWords(detail: string): string {
  const [head, ...rest] = detail.split(/\s*--\s*/);
  return `${head.toLowerCase()} control${rest.length ? ` (${rest.join(", ").toLowerCase()})` : ""}`;
}
