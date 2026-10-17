// One-scan commissioning as a small state machine (PLAN.md › The flow), with no React in it so
// the page, the page tools and the tests run the same code:
//
//   parse → resolve (Omegastar) → locate → scan (Omegastar) → enroll (site EMS) → link (Omegastar) → done
//
// A Run is plain JSON (stored per tab). `advance` runs from the first step that hasn't finished:
// all the way (Run all) or one step (Step through). A failed step keeps its error and hint;
// advancing again retries it, which is safe because both servers are idempotent.

import { asConnectError, ConnectError, type Method, type Reply, type Service } from "../../omega/connect";
import {
  checkSchema,
  readCapabilities,
  readEnrollmentResult,
  readLinkSummary,
  readProvisioningDoc,
  RESULT_SCHEMA,
  type Capabilities,
  type EnrollmentResult,
  type GpsFix,
  type LinkSummary,
  type ProvisioningDoc,
  type ScanInfo,
} from "./contract";
import { parseP3Qr } from "./p3Qr";

export type Mode = "demo" | "live";

/** How the flow reaches the servers: the live connections (Rust) or the demo (demo.ts). */
export interface Transport {
  mode: Mode;
  call(service: Service, method: Method, path: string, body?: unknown): Promise<Reply>;
}

export type StepId = "parse" | "resolve" | "locate" | "scan" | "enroll" | "link" | "done";
export type StepStatus = "idle" | "running" | "ok" | "warn" | "fail";

export interface StepInfo {
  id: StepId;
  title: string;
  /** In a sentence: "Stopped at enroll", "Retry resolve". */
  verb: string;
  /** Where the step runs. */
  where: "This machine" | "Omegastar" | "Site EMS" | "Site relay";
  blurb: string;
}

export const STEPS: StepInfo[] = [
  { id: "parse", title: "Parse", verb: "parse", where: "This machine", blurb: "Read the code offline: hardware version, build date, serial." },
  { id: "resolve", title: "Resolve in Omega Star", verb: "resolve", where: "Omegastar", blurb: "Look up the unit's provisioning: site, slot, OPC UA endpoint, contract." },
  { id: "locate", title: "Locate", verb: "locate", where: "This machine", blurb: "Where the scan happens: location services, else the default position." },
  { id: "scan", title: "Record scan", verb: "record scan", where: "Omegastar", blurb: "Record the scan and open the P3-QR commissioning checklist." },
  { id: "enroll", title: "Enroll in site EMS", verb: "enroll", where: "Site EMS", blurb: "Create or update the P3 system on the site controller." },
  { id: "link", title: "Link back", verb: "link back", where: "Omegastar", blurb: "Link the EMS ids and tick EMS-ENROLL and EMS-ONLINE." },
  { id: "done", title: "Done", verb: "done", where: "This machine", blurb: "The unit is in Omega Star and on the site EMS." },
];
export const STEP_IDS = STEPS.map((s) => s.id);
export const stepInfo = (id: StepId) => STEPS.find((s) => s.id === id)!;

/** In a browser the site relay enrolls the unit (the page can't reach the site EMS); these steps then read Omegastar. */
const RELAY_STEPS: Partial<Record<StepId, Pick<StepInfo, "where" | "blurb">>> = {
  enroll: { where: "Site relay", blurb: "The site relay enrolls the unit on the site controller; this page waits for Omega Star to record it." },
  link: { where: "Omegastar", blurb: "Read back the EMS ids and the checklist: EMS-ENROLL and EMS-ONLINE." },
};
/** The steps as a run shows them: relayed runs wait on Omegastar for the site EMS. */
export const stepsFor = (relay: boolean): StepInfo[] => (relay ? STEPS.map((s) => ({ ...s, ...RELAY_STEPS[s.id] })) : STEPS);

export interface Fact {
  label: string;
  value: string;
  mono?: boolean;
  tone?: "ok" | "warn" | "bad";
  /** A long value (an endpoint, an id): its own row, wrapped rather than cut. */
  wide?: boolean;
}

export interface StepError {
  status: number;
  code: string;
  message: string;
  hint: string;
}

export interface StepState {
  status: StepStatus;
  startedAt?: string;
  ms?: number;
  /** One line under the title (what happened). */
  note?: string;
  facts: Fact[];
  warnings: string[];
  error?: StepError;
  /** How many times it has been run. */
  tries: number;
}

export interface Exchange {
  id: string;
  step: StepId;
  service: Service;
  method: Method;
  path: string;
  request?: unknown;
  status: number;
  ok: boolean;
  response?: unknown;
  ms: number;
  at: string;
}

export interface LogLine {
  at: string;
  step: StepId;
  level: "info" | "ok" | "warn" | "error";
  text: string;
}

export interface Run {
  v: 1;
  id: string;
  qr: string;
  mode: Mode;
  /** The site relay enrolls (a browser run): the page waits on Omegastar instead of calling the site EMS. */
  relay?: boolean;
  startedAt: string;
  finishedAt?: string;
  steps: Record<StepId, StepState>;
  serial?: string;
  hw?: string;
  manufacturedOn?: string;
  resolved?: ProvisioningDoc;
  gps?: GpsFix | null;
  gpsNote?: string;
  scanned?: ProvisioningDoc;
  capabilities?: Capabilities | null;
  result?: EnrollmentResult;
  linked?: LinkSummary;
  exchanges: Exchange[];
  log: LogLine[];
}

export type Outcome = "running" | "done" | "warn" | "failed" | "ready";

/**
 * How long the enroll step waits for a unit that enrolled but isn't online yet (the site answers
 * `connected: false` when its first OPC UA read takes longer than a few seconds), polling
 * GET /enrollments/{serial}. Omegastar ticks EMS-ONLINE and completes the commissioning only
 * from a connected result, so the flow waits for one before linking back.
 */
export interface OnlineWait {
  waitMs: number;
  pollMs: number;
}
export const ONLINE_WAIT: Record<Mode, OnlineWait> = { live: { waitMs: 120_000, pollMs: 3_000 }, demo: { waitMs: 20_000, pollMs: 1_500 } };
/** How long a browser run waits for the site relay to enroll the scanned unit and see it online. */
export const RELAY_WAIT: OnlineWait = { waitMs: 180_000, pollMs: 2_000 };

/** What the flow needs from outside. */
export interface Deps {
  transport: Transport;
  /** A position, or null with why (the step warns and carries on). */
  locate(run: Run): Promise<{ fix: GpsFix | null; note: string }>;
  operator: string | null;
  device: ScanInfo["device"];
  now?(): Date;
  /** Waiting for a unit to come online after enrolling; none (or waitMs 0): don't wait. */
  online?: OnlineWait;
  /** Set when the site relay enrolls (the page can't reach the site EMS): how long to wait on Omegastar for it. */
  relay?: OnlineWait;
  /** For tests. */
  sleep?(ms: number): Promise<void>;
}

const blank = (): StepState => ({ status: "idle", facts: [], warnings: [], tries: 0 });

let seq = 0;
export const newRunId = () => `run-${Date.now().toString(36)}-${(seq++).toString(36)}`;

export function newRun(qr: string, mode: Mode, now = new Date(), relay = false): Run {
  return {
    v: 1,
    id: newRunId(),
    qr: qr.trim(),
    mode,
    ...(relay ? { relay } : {}),
    startedAt: now.toISOString(),
    steps: Object.fromEntries(STEP_IDS.map((id) => [id, blank()])) as Record<StepId, StepState>,
    exchanges: [],
    log: [],
  };
}

/** The first step that hasn't finished (ok or warn), or null when all have. */
export function nextStep(run: Run): StepId | null {
  return STEP_IDS.find((id) => !["ok", "warn"].includes(run.steps[id].status)) ?? null;
}

export function outcome(run: Run): Outcome {
  const st = STEP_IDS.map((id) => run.steps[id].status);
  if (st.includes("running")) return "running";
  if (st.includes("fail")) return "failed";
  if (st.every((s) => s === "ok" || s === "warn")) return st.includes("warn") ? "warn" : "done";
  return "ready";
}

export const failedStep = (run: Run): StepId | null => STEP_IDS.find((id) => run.steps[id].status === "fail") ?? null;

// ---------- formatting ----------

export const coord = (n: number, axis: "lat" | "lon") =>
  `${Math.abs(n).toFixed(5)}° ${axis === "lat" ? (n >= 0 ? "N" : "S") : n >= 0 ? "E" : "W"}`;
export const fmtGps = (g: { lat: number; lon: number }) => `${coord(g.lat, "lat")}, ${coord(g.lon, "lon")}`;
export const fmtMs = (ms: number | undefined) => (ms === undefined ? "" : ms < 1 ? "<1 ms" : ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);
/** A path for the log: long ids shortened. */
const logPath = (path: string) => path.split("?")[0].replace(/^\/api\/v1/, "").replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, (m) => shortId(m));
export const shortId = (id: string | null | undefined) => (id ? (id.length > 13 ? `${id.slice(0, 8)}…${id.slice(-4)}` : id) : "—");

// ---------- running ----------

type Emit = (run: Run) => void;

class Flow {
  run: Run;
  constructor(
    run: Run,
    readonly deps: Deps,
    private emit: Emit,
  ) {
    this.run = run;
  }
  now() {
    return (this.deps.now?.() ?? new Date()).toISOString();
  }
  set(fn: (r: Run) => Run) {
    this.run = fn(this.run);
    this.emit(this.run);
  }
  step(id: StepId, patch: Partial<StepState>) {
    this.set((r) => ({ ...r, steps: { ...r.steps, [id]: { ...r.steps[id], ...patch } } }));
  }
  log(step: StepId, level: LogLine["level"], text: string) {
    this.set((r) => ({ ...r, log: [...r.log, { at: this.now(), step, level, text }].slice(-200) }));
  }
  /** A call that is neither logged nor recorded (a status poll); `record` keeps the one that matters. */
  async peek(step: StepId, service: Service, method: Method, path: string): Promise<{ exchange: Exchange; body?: unknown; error?: ConnectError }> {
    const at = this.now();
    const base = { id: "", step, service, method, path, at };
    try {
      const reply = await this.deps.transport.call(service, method, path);
      return { exchange: { ...base, status: reply.status, ok: true, response: reply.body, ms: reply.ms }, body: reply.body };
    } catch (e) {
      const error = asConnectError(e);
      return { exchange: { ...base, status: error.status, ok: false, response: error.body ?? error.toJSON(), ms: error.ms }, error };
    }
  }
  record(x: Exchange) {
    this.set((r) => ({ ...r, exchanges: [...r.exchanges, { ...x, id: `x${r.exchanges.length + 1}` }] }));
  }
  /** One call, recorded (request, answer, time) for the Payload view and the log. */
  async call(step: StepId, service: Service, method: Method, path: string, body?: unknown): Promise<unknown> {
    const id = `x${this.run.exchanges.length + 1}`;
    const at = this.now();
    const where = service === "omegastar" ? "Omegastar" : "site EMS";
    this.log(step, "info", `${method} ${logPath(path)} → ${where}`);
    try {
      const reply = await this.deps.transport.call(service, method, path, body);
      this.set((r) => ({
        ...r,
        exchanges: [...r.exchanges, { id, step, service, method, path, request: body, status: reply.status, ok: true, response: reply.body, ms: reply.ms, at }],
      }));
      this.log(step, "ok", `${reply.status} from ${where} in ${fmtMs(reply.ms)}`);
      return reply.body;
    } catch (e) {
      const err = service === "site-ems" ? explainSiteError(asConnectError(e)) : asConnectError(e);
      this.set((r) => ({
        ...r,
        exchanges: [
          ...r.exchanges,
          { id, step, service, method, path, request: body, status: err.status, ok: false, response: err.body ?? err.toJSON(), ms: err.ms, at },
        ],
      }));
      this.log(step, "error", `${err.status || "no answer"} from ${where}: ${err.message}`);
      throw err;
    }
  }
}

/**
 * The site controller answers errors as FastAPI `detail` text, which already says what went wrong.
 * Name the common ones (the code shows on the error) and say what to change, and where.
 */
const SITE_ERRORS: [RegExp, string, string][] = [
  [/^system id .*(already|config\.json)/, "system_id_taken", "Give the provisioning another EMS system id in Omega Star, then Retry."],
  [
    /is already (enrolled for serial|attached as system)/,
    "endpoint_taken",
    "Two units can't share an OPC UA endpoint. Fix this unit's host or port in Omega Star, or unenroll the other unit on the site, then Retry.",
  ],
  [/^wrong site/i, "wrong_site", "This unit is provisioned for another site. Point Settings › Connections at that site's EMS, or move the provisioning in Omega Star."],
  [/plc_contract_version .* is not supported/, "unsupported_contract", "Set the provisioning's PLC contract to one this site supports, or update the site controller, then Retry."],
  [/outside every configured site network/, "outside_site_network", "Change the unit's host in Omega Star to an address on the site network, then Retry."],
  [/is enrolled as system .*unenroll it/, "enrolled_as_other", "The unit is on the site under another system id. Make Omega Star's EMS system id match, or unenroll it on the site, then Retry."],
  [/system management unavailable/i, "ems_unavailable", "The site EMS is starting or its database is off. Wait a minute, then Retry."],
];
const GENERIC = new Set(["conflict", "unprocessable", "server_error", "http_error", "error"]);

export function explainSiteError(e: ConnectError): ConnectError {
  if (!GENERIC.has(e.code)) return e;
  const hit = SITE_ERRORS.find(([re]) => re.test(e.message));
  return hit ? new ConnectError({ ...e.toJSON(), code: hit[1], hint: hit[2], body: e.body, ms: e.ms }) : e;
}

const asStepError = (e: unknown): StepError => {
  const x = e as { status?: number; code?: string; message?: string; hint?: string };
  return {
    status: typeof x?.status === "number" ? x.status : 0,
    code: x?.code || "error",
    message: x?.message || String(e),
    hint: x?.hint || "Retry; it is safe, every step is idempotent.",
  };
};

const fail = (code: string, message: string, hint: string) => Object.assign(new Error(message), { status: 0, code, hint });

/**
 * Run from the first unfinished step: every remaining step, or just one (`single`). Emits the
 * run after every change and resolves with the final one. Never throws.
 */
export async function advance(start: Run, deps: Deps, emit: Emit, opts: { single?: boolean } = {}): Promise<Run> {
  const f = new Flow(start, deps, emit);
  for (;;) {
    const id = nextStep(f.run);
    if (!id) break;
    const ok = await runStep(f, id);
    if (!ok || opts.single) break;
  }
  if (!nextStep(f.run)) f.set((r) => ({ ...r, finishedAt: r.finishedAt ?? f.now() }));
  return f.run;
}

async function runStep(f: Flow, id: StepId): Promise<boolean> {
  const t0 = performance.now();
  const prev = f.run.steps[id];
  f.step(id, { status: "running", startedAt: f.now(), error: undefined, note: undefined, facts: [], warnings: [], tries: prev.tries + 1, ms: undefined });
  if (prev.tries > 0) f.log(id, "info", `Retrying ${stepInfo(id).verb} (try ${prev.tries + 1})`);
  try {
    const out = await STEP_RUN[id](f);
    const ms = performance.now() - t0;
    const warn = out.warnings.length > 0 || out.warn === true;
    f.step(id, { status: warn ? "warn" : "ok", ms, note: out.note, facts: out.facts, warnings: out.warnings });
    f.log(id, warn ? "warn" : "ok", `${stepInfo(id).title}: ${out.note ?? "done"}`);
    return true;
  } catch (e) {
    const error = asStepError(e);
    f.step(id, { status: "fail", ms: performance.now() - t0, error, note: error.message });
    f.log(id, "error", `${stepInfo(id).title} failed: ${error.message}`);
    return false;
  }
}

interface StepOut {
  note?: string;
  facts: Fact[];
  warnings: string[];
  warn?: boolean;
}

const need = <T>(v: T | undefined, what: string): T => {
  if (v === undefined) throw fail("out_of_order", `${what} is missing`, "Start again from the scan.");
  return v;
};

const STEP_RUN: Record<StepId, (f: Flow) => Promise<StepOut>> = {
  async parse(f) {
    const p = parseP3Qr(f.run.qr);
    if (!p.ok) throw fail("bad_qr", p.error, "Check the label and scan it again, or paste the code exactly as printed.");
    f.set((r) => ({ ...r, qr: p.qr, serial: p.serial, hw: p.hw, manufacturedOn: p.manufacturedOn }));
    return {
      note: `${p.serial}, hardware ${p.hw}`,
      facts: [
        { label: "Serial", value: p.serial, mono: true },
        { label: "Hardware", value: p.hw, mono: true },
        { label: "Manufactured", value: p.manufacturedOn, mono: true },
      ],
      warnings: Object.keys(p.params).length ? [`Ignored reserved parameters: ${Object.keys(p.params).join(", ")}`] : [],
    };
  },

  async resolve(f) {
    const raw = await f.call("resolve", "omegastar", "GET", `/api/v1/p3/resolve?qr=${encodeURIComponent(f.run.qr)}`);
    const doc = readProvisioningDoc(raw);
    const warnings = [...doc.warnings];
    if (f.run.serial && doc.unit.serial_no && doc.unit.serial_no !== f.run.serial)
      warnings.push(`Omega Star answered for ${doc.unit.serial_no}, the label says ${f.run.serial}.`);
    if (f.run.hw && doc.unit.hw_version && doc.unit.hw_version !== f.run.hw)
      warnings.push(`The label says hardware ${f.run.hw}; Omega Star has ${doc.unit.hw_version}.`);
    f.set((r) => ({ ...r, resolved: doc }));
    const d = doc.deployment, p = doc.provisioning;
    return {
      note: `${d.site_name ?? d.site_code ?? "site"} · slot ${d.slot_code ?? "—"}`,
      facts: [
        { label: "Site", value: [d.site_name, d.site_code].filter(Boolean).join(" · ") || "—", wide: true },
        { label: "Endpoint", value: `${p.protocol}://${p.host}:${p.port}`, mono: true, wide: true },
        { label: "Slot", value: d.slot_code ?? "—", mono: true },
        { label: "Contract", value: p.plc_contract_version || "—", mono: true },
        { label: "Module", value: p.module_id === null ? "—" : String(p.module_id), mono: true },
        { label: "EMS system", value: p.ems_system_id ?? "derived by the site", mono: !!p.ems_system_id },
        ...(d.scenario ? [{ label: "Scenario", value: d.scenario, mono: true }] : []),
        { label: "Provisioning", value: p.omegastar_provisioning_id, mono: true, wide: true },
      ],
      warnings,
    };
  },

  async locate(f) {
    const { fix, note } = await f.deps.locate(f.run);
    f.set((r) => ({ ...r, gps: fix, gpsNote: note }));
    if (!fix) return { note, facts: [{ label: "Position", value: "none", tone: "warn" }], warnings: [note] };
    return {
      note,
      facts: [
        { label: "Position", value: fmtGps(fix), mono: true, wide: true },
        { label: "Accuracy", value: fix.accuracy_m === null ? "unknown" : `±${fix.accuracy_m.toFixed(1)} m` },
        { label: "Source", value: fix.source, mono: true },
      ],
      warnings: [],
    };
  },

  async scan(f) {
    const doc = need(f.run.resolved, "The resolved provisioning");
    const id = doc.provisioning.omegastar_provisioning_id;
    const scan: ScanInfo = { scanned_at: f.now(), operator: f.deps.operator, gps: f.run.gps ?? null, device: f.deps.device };
    // ScanBody: {qr, gps, device, operator}; Omegastar stamps scanned_at and prefers the key's own email as operator.
    const body = { qr: f.run.qr, gps: scan.gps, device: scan.device, operator: scan.operator };
    const raw = await f.call("scan", "omegastar", "POST", `/api/v1/provisionings/${encodeURIComponent(id)}/scan`, body);
    const scanned = readProvisioningDoc(raw);
    f.set((r) => ({ ...r, scanned }));
    const cid = scanned.commissioning.omegastar_commissioning_id;
    const warnings = [...scanned.warnings];
    if (!(scanned.scan?.operator ?? scan.operator)) warnings.push("No operator recorded: set your email in Settings › Connections.");
    return {
      note: cid ? `commissioning ${shortId(cid)} open` : "scan recorded",
      facts: [
        { label: "Commissioning", value: cid ?? "—", mono: true, wide: true },
        {
          label: "Scanned at",
          value: new Date(scanned.scan?.scanned_at ?? scan.scanned_at).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }),
        },
        { label: "Operator", value: scanned.scan?.operator ?? scan.operator ?? "—" },
        { label: "Device", value: scan.device.app, mono: true },
      ],
      warnings,
    };
  },

  async enroll(f) {
    const doc = need(f.run.scanned, "The scanned provisioning");
    if (f.deps.relay) return awaitRelay(f, doc, f.deps.relay);
    const p = doc.provisioning;
    // Pre-flight: can this site take it? (An older site-controller has no capabilities route.)
    let caps: Capabilities | null = null;
    const warnings: string[] = [];
    try {
      caps = readCapabilities(await f.call("enroll", "site-ems", "GET", "/api/v1/enrollments/capabilities"));
    } catch (e) {
      const err = asConnectError(e);
      if (err.status !== 404) throw err;
      warnings.push("The site EMS has no capabilities route; skipped the pre-check.");
    }
    f.set((r) => ({ ...r, capabilities: caps }));
    if (caps) {
      const want = doc.deployment.ems_site_id;
      if (want && caps.ems_site_id && want !== caps.ems_site_id)
        throw fail(
          "wrong_site",
          `This unit belongs to ${want}; the site EMS in Settings is ${caps.ems_site_id}.`,
          `Point Settings › Connections › Site EMS at ${want}'s EMS, or fix the unit's site in Omega Star.`,
        );
      if (caps.protocols.length && !caps.protocols.includes(p.protocol))
        throw fail("unsupported_protocol", `The site EMS doesn't speak ${p.protocol} (it has ${caps.protocols.join(", ")}).`, "Fix the provisioning's protocol in Omega Star.");
      if (caps.plc_contract_versions.length && p.plc_contract_version && !caps.plc_contract_versions.includes(p.plc_contract_version))
        throw fail(
          "unsupported_contract",
          `The site EMS doesn't support PLC contract ${p.plc_contract_version} (it has ${caps.plc_contract_versions.join(", ")}).`,
          "Update the site controller, or fix the contract version in Omega Star.",
        );
    }
    const raw = await f.call("enroll", "site-ems", "POST", "/api/v1/enrollments", doc);
    checkSchema(raw, RESULT_SCHEMA);
    const first = readEnrollmentResult(raw);
    let result = first;
    f.set((r) => ({ ...r, result }));
    let online: { ms: number; polls: number } | null = null;
    if (!first.connected) {
      const waited = await waitOnline(f, doc, first);
      if (waited) {
        // The site's answer now (its first one's "no answer yet" warnings are stale).
        result = waited.result;
        online = waited;
        f.set((r) => ({ ...r, result }));
        warnings.push(...result.warnings);
        if (!result.connected) warnings.push("The site reported the unit online, then answered connected: false. Run again from Enroll.");
      } else {
        warnings.push(...first.warnings);
        const secs = Math.round((f.deps.online?.waitMs ?? 0) / 1000);
        warnings.push(
          `${first.serial_no || doc.unit.serial_no} isn't online${secs ? ` after ${secs} s` : " yet"}: the site EMS can't read its PLC. It stays enrolled, and EMS-ONLINE stays open until it is; run again from Enroll once the PLC answers.`,
        );
      }
    } else warnings.push(...first.warnings);
    return { ...enrolledOut(first, result, p, online?.ms ?? null), warnings, warn: !result.connected };
  },

  async link(f) {
    const doc = need(f.run.scanned, "The scanned provisioning");
    const result = need(f.run.result, "The enrollment result");
    const id = doc.provisioning.omegastar_provisioning_id;
    const path = `/api/v1/provisionings/${encodeURIComponent(id)}`;
    // Relayed: the relay already posted the site's result, so read the provisioning back instead.
    const raw = f.deps.relay ? { provisioning: await f.call("link", "omegastar", "GET", path) } : await f.call("link", "omegastar", "POST", `${path}/enrolled`, result);
    let linked = readLinkSummary(raw);
    const warnings: string[] = [];
    // Omegastar answers with the provisioning document; the checklist and status are read back.
    const cid = linked.commissioningId ?? doc.commissioning.omegastar_commissioning_id;
    if (!linked.checklist.length && cid) {
      try {
        const c = readLinkSummary({ commissioning: await f.call("link", "omegastar", "GET", `/api/v1/commissionings/${encodeURIComponent(cid)}`) });
        linked = { ...linked, commissioningId: linked.commissioningId ?? cid, commissioningStatus: linked.commissioningStatus ?? c.commissioningStatus, checklist: c.checklist };
      } catch (e) {
        warnings.push(`Couldn't read the checklist back: ${asConnectError(e).message}`);
      }
    }
    if (!linked.status) {
      try {
        linked = { ...linked, status: readLinkSummary(await f.call("link", "omegastar", "GET", `/api/v1/provisionings/${encodeURIComponent(id)}`)).status };
      } catch (e) {
        warnings.push(`Couldn't read the status back: ${asConnectError(e).message}`);
      }
    }
    f.set((r) => ({ ...r, linked }));
    const open = linked.checklist.filter((c) => c.status !== "pass" && c.status !== "na");
    warnings.push(...open.map((c) => `${c.code} is ${c.status}${c.note ? `: ${c.note}` : ""}`));
    return {
      note: `${linked.status ?? "linked"}${linked.commissioningStatus ? ` · commissioning ${linked.commissioningStatus}` : ""}`,
      facts: [
        { label: "Status", value: linked.status ?? "—", tone: linked.status === "enrolled" ? "ok" : undefined },
        { label: "EMS link", value: `${linked.emsSiteId ?? result.ems_site_id ?? "—"} / ${linked.emsSystemId ?? result.ems_system_id ?? "—"}`, mono: true, wide: true },
      ],
      warnings,
    };
  },

  async done(f) {
    const r = f.run;
    const earlier = STEP_IDS.filter((s) => s !== "done" && r.steps[s].status === "warn");
    const open = openItems(r);
    if (open.length)
      return {
        note: `${r.serial ?? "The unit"} is enrolled; the commissioning stays open until ${open.map((c) => c.code).join(", ")} pass${open.length === 1 ? "es" : ""}`,
        facts: [],
        warnings: [],
        warn: true,
      };
    return {
      note: earlier.length
        ? `${r.serial ?? "The unit"} is commissioned, with notes on ${earlier.map((s) => stepInfo(s).verb).join(", ")}`
        : `${r.serial ?? "The unit"} is commissioned`,
      facts: [],
      warnings: [],
      warn: earlier.length > 0,
    };
  },
};

/** The enroll step's note and facts for the site's first answer and its latest (after waiting to come online). */
function enrolledOut(first: EnrollmentResult, result: EnrollmentResult, p: ProvisioningDoc["provisioning"], onlineMs: number | null) {
  const onlineNote = result.connected ? (onlineMs !== null ? ` · online after ${fmtMs(onlineMs)}` : " · online") : " · not online yet";
  const facts: Fact[] = [
    { label: "Result", value: first.result, tone: first.result === "created" ? "ok" : undefined },
    { label: "EMS site", value: result.ems_site_id ?? "—", mono: true },
    { label: "EMS system", value: result.ems_system_id ?? "—", mono: true },
    { label: "Connected", value: result.connected ? (onlineMs !== null ? `yes, after ${fmtMs(onlineMs)}` : "yes") : "not yet", tone: result.connected ? "ok" : "warn" },
    ...(result.outside_site_network ? [{ label: "Network", value: "outside the site network", tone: "warn" as const }] : []),
    { label: "Contract", value: result.plc_contract_version ?? p.plc_contract_version, mono: true },
    ...(result.site_controller_version ? [{ label: "Controller", value: result.site_controller_version.slice(0, 12), mono: true }] : []),
  ];
  return { note: `${first.result} · ${result.ems_system_id ?? "—"}${onlineNote}`, facts };
}

/** The site's result the relay posted, once Omegastar has the unit enrolled (null before, or if it isn't readable). */
export function relayedResult(row: unknown): EnrollmentResult | null {
  const p = (row && typeof row === "object" ? row : {}) as { status?: unknown; last_result?: unknown };
  if (p.status !== "enrolled" || !p.last_result) return null;
  try {
    return readEnrollmentResult(p.last_result);
  } catch {
    return null;
  }
}

const STOP_WAITING = new Set([401, 403, 404]);

/**
 * Relayed enroll: poll the provisioning until the relay has posted a connected result (or the
 * time runs out). Enrolled but not online in time is a warning, as in the direct flow.
 */
async function awaitRelay(f: Flow, doc: ProvisioningDoc, wait: OnlineWait): Promise<StepOut> {
  const serial = doc.unit.serial_no;
  const path = `/api/v1/provisionings/${encodeURIComponent(doc.provisioning.omegastar_provisioning_id)}`;
  const sleep = f.deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const t0 = performance.now();
  f.log("enroll", "info", `Waiting for the site relay to enroll ${serial}: GET ${logPath(path)} every ${fmtMs(wait.pollMs)} for up to ${fmtMs(wait.waitMs)}`);
  let last: Awaited<ReturnType<Flow["peek"]>> | null = null;
  let result: EnrollmentResult | null = null;
  for (let polls = 1; polls === 1 || performance.now() - t0 < wait.waitMs; polls++) {
    last = await f.peek("enroll", "omegastar", "GET", path);
    if (last.error && STOP_WAITING.has(last.error.status)) break;
    result = last.error ? result : (relayedResult(last.body) ?? result);
    if (result?.connected) break;
    const waited = fmtMs(performance.now() - t0);
    f.step("enroll", { note: result ? `${result.result} · waiting for the unit to come online (${waited})` : `waiting for the site relay (${waited})` });
    await sleep(wait.pollMs);
  }
  if (last) f.record(last.exchange);
  if (last?.error && STOP_WAITING.has(last.error.status)) throw last.error;
  if (!result)
    throw fail(
      "relay_pending",
      `The site relay hasn't enrolled ${serial} after ${fmtMs(performance.now() - t0)}`,
      "The scan is recorded in Omega Star and the relay picks it up when it next runs. Retry from Enroll to keep waiting.",
    );
  f.set((r) => ({ ...r, result: result! }));
  f.log("enroll", result.connected ? "ok" : "warn", `${serial} enrolled by the site relay as ${result.ems_system_id ?? "—"}${result.connected ? ", online" : ", not online yet"}`);
  const warnings = [...result.warnings];
  if (!result.connected) warnings.push(`${serial} is enrolled, not online yet: EMS-ONLINE stays open until the site reads its PLC. Retry from Enroll to keep waiting.`);
  return { ...enrolledOut(result, result, doc.provisioning, result.connected ? performance.now() - t0 : null), warnings, warn: !result.connected };
}

/** The run with `step` and every step after it back to idle (Run again from here). */
export function resetFrom(run: Run, step: StepId): Run {
  const from = STEP_IDS.indexOf(step);
  return {
    ...run,
    finishedAt: undefined,
    steps: Object.fromEntries(
      STEP_IDS.map((id, i) => [id, i < from ? run.steps[id] : { ...run.steps[id], status: "idle", error: undefined, note: undefined, facts: [], warnings: [], ms: undefined }]),
    ) as Run["steps"],
  };
}

/** Checklist items Omegastar still has open after the link (EMS-ONLINE while the PLC is quiet). */
export const openItems = (run: Run) => (run.linked?.checklist ?? []).filter((c) => c.status !== "pass" && c.status !== "na");

/** Whether Omegastar has the commissioning complete (or, without a checklist, nothing says otherwise). */
export const commissioned = (run: Run) =>
  outcome(run) !== "failed" && !nextStep(run) && openItems(run).length === 0 && (run.linked?.commissioningStatus ?? "complete") === "complete";

/**
 * Poll the site until the unit is online, then enroll the same document again (idempotent:
 * `unchanged`) for a result that says so, which is what Omegastar needs to pass EMS-ONLINE.
 * Null when it didn't come online in time (or there's no waiting configured).
 */
async function waitOnline(f: Flow, doc: ProvisioningDoc, first: EnrollmentResult): Promise<{ result: EnrollmentResult; ms: number; polls: number } | null> {
  const { waitMs, pollMs } = f.deps.online ?? { waitMs: 0, pollMs: 0 };
  if (waitMs <= 0) return null;
  const serial = first.serial_no || doc.unit.serial_no;
  const path = `/api/v1/enrollments/${encodeURIComponent(serial)}`;
  const sleep = f.deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const maxPolls = Math.max(1, Math.ceil(waitMs / Math.max(pollMs, 1)));
  const t0 = performance.now();
  // A slow site makes each check take seconds: stop at the time limit too (after one check at least).
  const deadline = t0 + waitMs;
  f.log("enroll", "info", `${serial} enrolled, not online yet; checking GET ${logPath(path)} every ${fmtMs(pollMs)} for up to ${fmtMs(waitMs)}`);
  let last: Awaited<ReturnType<Flow["peek"]>> | null = null;
  for (let polls = 1; polls <= maxPolls && (polls === 1 || performance.now() < deadline); polls++) {
    await sleep(pollMs);
    f.step("enroll", { note: `${first.result} · waiting for the unit to come online (${fmtMs(performance.now() - t0)})` });
    last = await f.peek("enroll", "site-ems", "GET", path);
    if (last.error) {
      const e = explainSiteError(last.error);
      // Signed out, refused or the enrollment is gone: say so. A blip (no answer, 5xx) is polled through.
      if ([401, 403, 404, 422].includes(e.status)) {
        f.record(last.exchange);
        f.log("enroll", "error", `${e.status} from site EMS: ${e.message}`);
        throw e;
      }
      continue;
    }
    const rec = last.body as { connected?: unknown } | null;
    if (rec?.connected === true) {
      const ms = performance.now() - t0;
      f.record(last.exchange);
      f.log("enroll", "ok", `${serial} is online after ${fmtMs(ms)} (${polls} check${polls === 1 ? "" : "s"})`);
      const again = await f.call("enroll", "site-ems", "POST", "/api/v1/enrollments", doc);
      checkSchema(again, RESULT_SCHEMA);
      return { result: readEnrollmentResult(again), ms, polls };
    }
  }
  if (last) f.record(last.exchange);
  f.log("enroll", "warn", `${serial} still isn't online after ${fmtMs(performance.now() - t0)}`);
  return null;
}

/** A short line for history and tools. */
export function summary(run: Run) {
  const failed = failedStep(run);
  return {
    id: run.id,
    qr: run.qr,
    serial: run.serial ?? null,
    mode: run.mode,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt ?? null,
    outcome: outcome(run),
    /** Omegastar has the commissioning complete (every checklist item passed). */
    commissioned: commissioned(run),
    /** Checklist items still open after linking back (EMS-ONLINE while the PLC is quiet). */
    openItems: openItems(run).map((c) => c.code),
    failedStep: failed,
    error: failed ? run.steps[failed].error ?? null : null,
    site: run.resolved?.deployment.site_name ?? null,
    slot: run.resolved?.deployment.slot_code ?? null,
    provisioningId: run.resolved?.provisioning.omegastar_provisioning_id ?? null,
    commissioningId: run.linked?.commissioningId ?? run.scanned?.commissioning.omegastar_commissioning_id ?? null,
    emsSiteId: run.result?.ems_site_id ?? null,
    emsSystemId: run.result?.ems_system_id ?? null,
    steps: STEP_IDS.map((id) => ({ id, status: run.steps[id].status, ms: run.steps[id].ms === undefined ? null : Math.round(run.steps[id].ms!), note: run.steps[id].note ?? null })),
  };
}
export type RunSummary = ReturnType<typeof summary>;
