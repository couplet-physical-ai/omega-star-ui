// What a P3 unit is doing, in words: the site EMS controller's readings (systems/status, metrics,
// diagnostics, power-flow) turned into one state sentence, component tiles and readable signal
// labels, and the merged log. Pure, so the tests run it over captured controller answers.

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
const kw = (v: number) => `${v.toLocaleString("en-US", { maximumFractionDigits: v < 10 ? 1 : 0 })} kW`;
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

export function hiveWords(h: Hive): { words: string; tone: Tone; numbers: string | null } {
  const angles = h.az !== null && h.el !== null && (h.az !== 0 || h.el !== 0) ? `az ${Math.round(h.az)}° el ${Math.round(h.el)}°` : null;
  if (h.fault) return { words: h.misaim ? "misaim fault" : "fault", tone: "bad", numbers: angles };
  if (h.misaim) return { words: "misaim fault", tone: "bad", numbers: angles };
  if (h.tracking) return { words: "tracking the sun", tone: "ok", numbers: angles };
  if (h.aligned) return { words: "aligned, not tracking", tone: "busy", numbers: angles };
  return { words: "idle", tone: "idle", numbers: angles };
}

// ---------- the state sentence ----------

const MACHINE: Record<string, string> = {
  INITIALIZING: "initializing",
  STARTING: "starting",
  RUNNING: "running",
  GENERATING: "generating",
  STANDBY: "on standby",
  STOPPING: "stopping",
  STOPPED: "stopped",
  STOWED: "stowed",
  FAULT: "in fault",
  ESTOP: "emergency-stopped",
  MAINTENANCE: "in maintenance",
};
export const machineWords = (s: string | null | undefined) => (s ? (MACHINE[s.toUpperCase()] ?? s.toLowerCase().replace(/_/g, " ")) : "unknown");

export interface StateLine {
  text: string;
  tone: Tone;
  /** Nothing has commanded it and it isn't doing anything yet. */
  idle: boolean;
}

/**
 * "Online · running · making 4.2 kW · battery 63 % · 6 of 6 hives tracking the sun", or
 * "Offline since 18:40 (no data from the controller)", or the idle line when nothing has started it.
 */
export function stateLine(l: Live): StateLine {
  const s = l.status;
  if (!s) return { text: "Not on this site's controller", tone: "off", idle: false };
  if (s.connectivity !== "online") {
    const since = s.last_data_at ? ` since ${hhmm(s.last_data_at)}` : "";
    return { text: `Offline${since} (no data from the controller)`, tone: "bad", idle: false };
  }
  const p = powerKw(l) ?? 0;
  const soc = socPct(l);
  const hs = hives(l.diag?.diag);
  const tracking = hs.filter((h) => h.tracking).length;
  const fault = s.fault_active || sys(l).fault_active === true;
  const parts = ["Online", machineWords(s.machine_status)];
  if (fault) parts.push(`fault ${s.fault_code ?? sys(l).fault_code ?? "?"}`);
  const idle = !fault && p < 0.05 && tracking === 0 && l.commands.length === 0;
  if (idle) return { text: `Online · ${machineWords(s.machine_status)} · waiting to start: nothing has commanded it yet`, tone: "idle", idle: true };
  parts.push(p >= 0.05 ? `making ${kw(p)}` : "not generating");
  if (soc !== null) parts.push(`battery ${pct(soc)}`);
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
export function tiles(l: Live, history: { soc: number | null }[] = []): Tile[] {
  const s = sys(l);
  const pcu = (s.pcu ?? {}) as Record<string, unknown>;
  const engine = (l.metrics?.metrics?.engine ?? {}) as Record<string, unknown>;
  const ePower = num(pcu.engine_electric_power) ?? num(engine.electrical_power) ?? 0;
  const estop = pcu.e_stop_button_state === true;
  const engineOn = ePower > 0 || pcu.signal_engine_ok === true;
  const p = powerKw(l);
  const pctOut = num(s.perf_power_output_pct);
  const soc = socPct(l);
  const tin = num(s.perf_tes_inlet_temp_c);
  const trend = socTrend(history);
  const fault = l.status?.fault_active || s.fault_active === true;
  const out: Tile[] = [
    {
      id: "pcu",
      name: "PCU · engine",
      words: estop ? "e-stop pressed" : pcu.blower_vfd_fault === true ? "blower fault" : engineOn ? "engine running" : "engine off",
      numbers: ePower > 0 ? kw(ePower) : null,
      tone: estop || pcu.blower_vfd_fault === true ? "bad" : engineOn ? "ok" : "idle",
      signals: [...signals(pcu, PCU_KEYS), ...signals(engine)],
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
      name: "Battery · thermal storage",
      words: soc === null ? "no reading" : (trend ?? "charge"),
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
      };
    }),
    {
      id: "control",
      name: "Controller",
      words: fault
        ? `fault ${l.status?.fault_code ?? s.fault_code ?? ""}`.trim()
        : `${machineWords(l.status?.machine_status)} · ${l.status?.mode_detail ?? "mode ?"}`,
      numbers: `mode ${l.diag?.diag?.ModeActual ?? "?"} · sub-state ${l.diag?.diag?.ModeSubState ?? "?"}`,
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
      words: live ? `${live} of ${plant.length} active` : "all at rest",
      numbers: `${plant.length} signals`,
      tone: live ? "busy" : "idle",
      signals: plant,
    });
  }
  return out;
}

// ---------- the log ----------

export type LogSource = "omegastar" | "ems" | "wiring" | "commands";
export const LOG_SOURCES: { id: LogSource; label: string }[] = [
  { id: "omegastar", label: "Omega Star" },
  { id: "ems", label: "EMS" },
  { id: "wiring", label: "Wiring" },
  { id: "commands", label: "Commands" },
];

export interface LogLine {
  /** Unique across sources (for React keys and de-duplication). */
  id: string;
  at: string;
  source: LogSource;
  text: string;
  level?: "critical" | "warning" | "info";
  by?: string | null;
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

export function alarmLines(alarms: EmsAlarm[]): LogLine[] {
  return alarms.flatMap((a) => [
    { id: `alarm:${a.id}`, at: a.raised_at, source: "ems" as const, text: `EMS raised ${a.severity}: ${a.message}`, level: levelOf(a.severity) },
    ...(a.acknowledged && a.acknowledged_at
      ? [
          {
            id: `alarm-ack:${a.id}`,
            at: a.acknowledged_at,
            source: "ems" as const,
            text: `EMS alarm acknowledged${a.acknowledged_by ? ` by ${a.acknowledged_by}` : ""}: ${a.message}`,
            level: "info" as const,
          },
        ]
      : []),
  ]);
}

const paramWords = (p: Record<string, unknown> | null) =>
  Object.entries(p ?? {})
    .map(([k, v]) => `${k.replace(/_/g, " ")} ${typeof v === "number" ? Math.round(v * 10) / 10 : String(v)}`)
    .join(", ");

export function commandLines(cmds: Command[]): LogLine[] {
  return cmds.map((c) => {
    const params = paramWords(c.params);
    const how = c.duration_ms !== null && c.duration_ms !== undefined ? ` in ${c.duration_ms} ms` : "";
    return {
      id: `cmd:${c.command_id}`,
      at: c.created_at,
      source: "commands",
      text: `Command ${c.command.replace(/_/g, " ")}${params ? ` (${params})` : ""}: ${c.state.toLowerCase()}${how}${c.reason ? ` (${c.reason})` : ""}`,
      level: /REJECT|FAIL/i.test(c.state) ? "warning" : "info",
      by: c.origin ?? null,
    };
  });
}

export function eventLines(events: { id: string; at: string; source: string; kind: string; message: string }[], systemId: string): LogLine[] {
  return events
    .filter((e) => e.source === systemId && e.kind !== "alarm")
    .map((e) => ({ id: `evt:${e.id}`, at: e.at, source: "ems", text: `EMS ${e.kind}: ${e.message}`, level: "info" }));
}

export function emsLogLines(
  logs: { ts?: string; timestamp?: string; at?: string; level?: string; message?: string; msg?: string; component?: string }[],
): LogLine[] {
  return logs.map((g, i) => {
    const at = g.ts ?? g.timestamp ?? g.at ?? "";
    return { id: `log:${at}:${i}`, at, source: "ems", text: `${g.component ? `${g.component}: ` : ""}${g.message ?? g.msg ?? ""}`, level: levelOf(g.level) };
  });
}
