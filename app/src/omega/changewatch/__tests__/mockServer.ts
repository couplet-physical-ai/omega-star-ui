// Test-only: a fake ChangeWatch server speaking Omegastar's socket protocol (../types.ts, ../stream.ts).
// Never imported by the app; tests drive the stream and the page with it.

import type { CwConnect, CwSocketHandlers } from "../stream";
import type { ActorKind, ChangeActor, ChangeEvent, ChangeFilters, ChangeLink, ChangeOp, ChangePage, FieldChange, SubscribeFrame } from "../types";

// ---------- deterministic randomness and ids ----------

export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash(s: string, salt = 0): number {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** A stable UUIDv7-shaped id for a mock record ("serial:P3-QRSIM-0003"). */
export function mockId(key: string): string {
  const hex = [0, 1, 2, 3].map((i) => hash(key, i).toString(16).padStart(8, "0")).join("");
  return `0199${hex.slice(0, 4)}-${hex.slice(4, 8)}-7${hex.slice(9, 12)}-8${hex.slice(13, 16)}-${hex.slice(16, 28)}`;
}

// ---------- who ----------

const person = (email: string): ChangeActor => ({ kind: "person", name: email, on_behalf_of: null, person_id: mockId("person:" + email), agent_id: null });
const machine = (kind: ActorKind, name: string, onBehalfOf: string | null = null): ChangeActor => ({
  kind, name, on_behalf_of: onBehalfOf, person_id: onBehalfOf ? mockId("person:" + onBehalfOf) : null, agent_id: kind === "system" ? null : mockId("agent:" + name),
});

export const MOCK_ACTORS = {
  felipe: person("farce@exowatt.com"),
  jordan: person("jordan.lee@exowatt.com"),
  sam: person("sam.okafor@exowatt.com"),
  priya: person("priya.raman@exowatt.com"),
  claude: machine("agent", "claude-code", "farce@exowatt.com"),
  pane: machine("llm", "omega-pane · sonnet", "jordan.lee@exowatt.com"),
  qrSim: machine("sim", "p3-qr-sim"),
  orbSim: machine("sim", "orb-cut-sim"),
  deploySim: machine("sim", "deploy-sim"),
  omegastar: machine("system", "omegastar"),
};

// ---------- what ----------

/** An event before the server numbers it. */
export type Draft = Omit<ChangeEvent, "seq" | "id" | "at" | "recorded_at">;

const link = (type: string, key: string): ChangeLink => ({ type, id: mockId(`${type}:${key}`) });
const ch = (field: string, from: unknown, to: unknown): FieldChange => ({ field, from, to });

interface D {
  action: string;
  op: ChangeOp;
  type: string;
  key: string;
  label: string | null;
  summary: string;
  changes?: FieldChange[];
  actor: ChangeActor;
  scenario?: string | null;
  /** Where a click goes: the row itself (default when openable), another record, or nowhere. */
  open?: ChangeLink | null;
}

const OPENABLE = new Set(["part", "part_revision", "serial", "lot", "site", "installed_asset", "ncr", "fault", "work_order", "commissioning", "location", "person"]);

function draft(d: D): Draft {
  const own: ChangeLink = { type: d.type, id: mockId(`${d.type}:${d.key}`) };
  return {
    op: d.op,
    action: d.action,
    entity_type: d.type,
    entity_id: own.id,
    label: d.label,
    summary: d.summary,
    changes: d.changes ?? [],
    actor: d.actor,
    scenario: d.scenario ?? null,
    link: d.open !== undefined ? d.open : OPENABLE.has(d.type) ? own : null,
  };
}

/** One beat: events that land together (a burst), `gap` ms apart. */
interface Beat {
  events: Draft[];
  gap?: number;
}

const SITES = ["SITE-ALPINE", "SITE-MESA-02", "SITE-BOREAL"];
const SLOTS = ["S-01", "S-02", "S-03", "S-04", "S-05", "S-06", "S-07", "S-08"];
const CHECKLIST = [
  "Anchor bolts torqued", "Receiver lens clean", "DC isolator off", "Ground bond < 0.1 Ω", "Hive tracking homed",
  "PCU fan spin-up", "Thermal loop pressure", "Comms to site EMS", "Label scanned", "E-stop tested",
];
const pad = (n: number, w = 4) => String(n).padStart(w, "0");

/** The QR sim commissioning one P3 at a site slot, step by step (omega-demo/QRSIM-xxxx). */
function qrScenario(n: number, r: () => number): Beat[] {
  const serial = `P3-QRSIM-${pad(n)}`;
  const site = SITES[n % SITES.length];
  const slot = SLOTS[n % SLOTS.length];
  const cx = `CX ${site}/${slot}`;
  const scenario = `omega-demo/QRSIM-${pad(n)}`;
  const a = MOCK_ACTORS.qrSim;
  const s = { actor: a, scenario };
  const toSerial = link("serial", serial);
  const items = 6 + Math.floor(r() * 4);
  const beats: Beat[] = [
    { events: [draft({ ...s, action: "provisioning.scanned", op: "event", type: "provisioning", key: serial, label: serial, summary: `QR scanned at ${site} slot ${slot}`, open: toSerial })] },
    { events: [draft({ ...s, action: "commissioning.created", op: "add", type: "commissioning", key: cx, label: cx, summary: `Commissioning opened for ${serial}`, changes: [ch("status", null, "in_progress")] })], gap: 900 },
    { events: [draft({ ...s, action: "commissioning.items_added", op: "edit", type: "commissioning", key: cx, label: cx, summary: `${items} checklist items added`, changes: [ch("items_total", 0, items)] })], gap: 700 },
  ];
  const burst: Draft[] = [];
  for (let i = 0; i < items; i++)
    burst.push(draft({ ...s, action: "commissioning.item_recorded", op: "edit", type: "commissioning", key: cx, label: cx, summary: `${CHECKLIST[i % CHECKLIST.length]} — pass`, changes: [ch("items_done", i, i + 1)] }));
  beats.push({ events: burst, gap: 1400 });
  const ems = `${site.toLowerCase()}/p3-qrsim-${pad(n)}`;
  beats.push(
    { events: [draft({ ...s, action: "ems_link.created", op: "add", type: "ems_link", key: ems, label: ems, summary: `Linked to EMS system p3-qrsim-${pad(n)}`, changes: [ch("ems_system_id", null, `p3-qrsim-${pad(n)}`)], open: toSerial })], gap: 1600 },
    { events: [draft({ ...s, action: "commissioning.ems_linked", op: "edit", type: "commissioning", key: cx, label: cx, summary: "EMS link confirmed", changes: [ch("ems_linked", false, true)] }),
      draft({ ...s, action: "serial.status_changed", op: "edit", type: "serial", key: serial, label: serial, summary: "Status changed to commissioning", changes: [ch("status", "installed", "commissioning")] })], gap: 1200 },
    { events: [draft({ ...s, action: "commissioning.completed", op: "edit", type: "commissioning", key: cx, label: cx, summary: "Commissioning complete", changes: [ch("status", "in_progress", "complete")] })], gap: 2200 },
    { events: [draft({ ...s, action: "serial.status_changed", op: "edit", type: "serial", key: serial, label: serial, summary: "Status changed to operating", changes: [ch("status", "commissioning", "operating")] })], gap: 900 },
  );
  return beats;
}

/** Orb Cut on line 2: a work order builds a P3, steps and measurements, genealogy, status. */
function orbScenario(n: number, r: () => number): Beat[] {
  const wo = `WO-${pad(430 + n, 6)}`;
  const serial = `P3-${pad(240 + n, 6)}`;
  const pcu = `PCU-2-${pad(410 + n, 5)}`;
  const lot = `LOT-2026-${pad(1000 + (n % 7))}`;
  const scenario = "orb-cut/line-2";
  const s = { actor: MOCK_ACTORS.orbSim, scenario };
  const toSerial = link("serial", serial);
  const steps = ["Frame squared", "Mount PCU", "Route DC harness", "Seat receiver", "Torque check"];
  const beats: Beat[] = [
    { events: [draft({ ...s, action: "work_order.created", op: "add", type: "work_order", key: wo, label: wo, summary: "Build 1 × P3 power unit (rev B) on LINE-2", changes: [ch("status", null, "released"), ch("qty", null, 1)] })] },
    { events: [draft({ ...s, action: "stock_move.recorded", op: "event", type: "stock_move", key: `${wo}-issue`, label: lot, summary: `Issued 48 × HV-CELL-48 from WH-A-01 to LINE-2`, changes: [ch("location", "WH-A-01", "LINE-2")], open: link("lot", lot) })], gap: 1100 },
    { events: [draft({ ...s, action: "serial.created", op: "add", type: "serial", key: serial, label: serial, summary: `Serial created on ${wo}`, changes: [ch("status", null, "in_build")] }),
      draft({ ...s, action: "work_order.updated", op: "edit", type: "work_order", key: wo, label: wo, summary: "Work order started", changes: [ch("status", "released", "in_progress")] })], gap: 900 },
  ];
  beats.push({
    events: steps.map((st, i) => draft({ ...s, action: "step_execution.created", op: "add", type: "step_execution", key: `${serial}-${i}`, label: serial, summary: `Step ${i + 1}/${steps.length} · ${st} — pass`, changes: [ch("result", null, "pass")], open: toSerial })),
    gap: 1500,
  });
  const ir = 400 + Math.floor(r() * 200);
  beats.push(
    { events: [draft({ ...s, action: "genealogy_event.recorded", op: "event", type: "genealogy_event", key: `${pcu}>${serial}`, label: pcu, summary: `${pcu} installed in ${serial}`, open: toSerial })], gap: 1000 },
    { events: [
      draft({ ...s, action: "measurement.created", op: "event", type: "measurement", key: `${serial}-ir`, label: serial, summary: `Insulation resistance ${ir} MΩ (≥ 100)`, changes: [ch("value", null, `${ir} MΩ`)], open: toSerial }),
      draft({ ...s, action: "measurement.created", op: "event", type: "measurement", key: `${serial}-voc`, label: serial, summary: "Open-circuit voltage 812 V (790–830)", changes: [ch("value", null, "812 V")], open: toSerial }),
    ], gap: 1300 },
    { events: [draft({ ...s, action: "scan.recorded", op: "event", type: "scan", key: `${serial}-scan`, label: serial, summary: "RFID scan at LINE-2 end of line", open: toSerial })], gap: 800 },
    { events: [draft({ ...s, action: "serial.status_changed", op: "edit", type: "serial", key: serial, label: serial, summary: "Status changed to built", changes: [ch("status", "in_build", "built")] })], gap: 1200 },
    { events: [draft({ ...s, action: "serial.status_changed", op: "edit", type: "serial", key: serial, label: serial, summary: "Status changed to tested", changes: [ch("status", "built", "tested")] }),
      draft({ ...s, action: "work_order.updated", op: "edit", type: "work_order", key: wo, label: wo, summary: "Work order complete", changes: [ch("status", "in_progress", "complete"), ch("qty_done", 0, 1)] })], gap: 1600 },
  );
  return beats;
}

/** A shipment from the dock to a site and its install (deploy/SITE-…). */
function deployScenario(n: number): Beat[] {
  const serial = `P3-${pad(220 + n, 6)}`;
  const site = SITES[(n + 1) % SITES.length];
  const slot = SLOTS[(n + 4) % SLOTS.length];
  const scenario = `deploy/${site}`;
  const s = { actor: MOCK_ACTORS.deploySim, scenario };
  const st = (from: string, to: string, gap: number): Beat => ({ events: [draft({ ...s, action: "serial.status_changed", op: "edit", type: "serial", key: serial, label: serial, summary: `Status changed to ${to.replace(/_/g, " ")}`, changes: [ch("status", from, to)] })], gap });
  return [
    { events: [draft({ ...s, action: "stock_move.recorded", op: "event", type: "stock_move", key: `${serial}-ship`, label: serial, summary: `Shipped DOCK-1 → ${site}`, changes: [ch("location", "DOCK-1", site)], open: link("serial", serial) })] },
    st("tested", "shipped", 600),
    st("shipped", "in_transit", 2400),
    st("in_transit", "delivered", 2600),
    { events: [draft({ ...s, action: "installed_asset.installed", op: "add", type: "installed_asset", key: `${serial}@${site}`, label: `${site}/${slot}`, summary: `${serial} installed at ${site}/${slot}`, changes: [ch("functional_location", null, `${site}/${slot}`)] })], gap: 1800 },
    st("delivered", "installed", 700),
  ];
}

/** One thing a person, an agent or Omegastar does (no scenario). */
function oneOff(i: number, r: () => number): Beat {
  const A = MOCK_ACTORS;
  const pick = <T,>(xs: T[]) => xs[Math.floor(r() * xs.length)];
  const ncr = `NCR-${pad(14 + (i % 40), 6)}-S`;
  const lot = `LOT-2026-${pad(1000 + (i % 7))}`;
  const site = pick(SITES);
  const make: (() => Draft)[] = [
    () => draft({ actor: A.felipe, action: "ncr.created", op: "add", type: "ncr", key: ncr, label: ncr, summary: pick(["Cracked receiver lens", "Harness chafe at J4", "Torque mark missing on PCU mount"]), changes: [ch("severity", null, pick(["minor", "major"])), ch("status", null, "open")] }),
    () => draft({ actor: A.priya, action: "ncr.dispositioned", op: "edit", type: "ncr", key: ncr, label: ncr, summary: "Dispositioned: use as is", changes: [ch("status", "open", "review"), ch("disposition", null, "use_as_is")] }),
    () => draft({ actor: A.jordan, action: "part_revision.released", op: "edit", type: "part_revision", key: "P3-C", label: "P3 rev C", summary: "Revision released", changes: [ch("status", "draft", "released")] }),
    () => draft({ actor: A.sam, action: "lot.updated", op: "edit", type: "lot", key: lot, label: lot, summary: "Received quantity corrected", changes: [ch("qty_received", 40, 38)] }),
    () => draft({ actor: A.sam, action: "lot.status_changed", op: "edit", type: "lot", key: lot, label: lot, summary: "Lot released to stock", changes: [ch("status", "received", "released")] }),
    () => draft({ actor: A.claude, action: "serial.updated", op: "edit", type: "serial", key: `P3-QRSIM-${pad(1 + (i % 9))}`, label: `P3-QRSIM-${pad(1 + (i % 9))}`, summary: "Firmware updated", changes: [ch("firmware", "1.4.2", "1.4.3")] }),
    () => draft({ actor: A.claude, action: "tuesday_link.created", op: "add", type: "tuesday_link", key: `${ncr}-t`, label: ncr, summary: `${ncr} linked to Tuesday item #${400 + (i % 90)}`, open: link("ncr", ncr) }),
    () => draft({ actor: A.pane, action: "fault.updated", op: "edit", type: "fault", key: `F-${site}`, label: "PCU over-temperature", summary: "Fault acknowledged", changes: [ch("status", "open", "acknowledged")] }),
    () => draft({ actor: A.omegastar, action: "fault.created", op: "add", type: "fault", key: `F-${site}`, label: "PCU over-temperature", summary: `Raised from ${site.toLowerCase()} EMS`, changes: [ch("severity", null, "major")] }),
    () => draft({ actor: A.felipe, action: "location.created", op: "add", type: "location", key: "LINE-3", label: "LINE-3", summary: "Location added: Line 3 bay", changes: [ch("kind", null, "line")] }),
    () => draft({ actor: A.jordan, action: "document.created", op: "add", type: "document", key: `trav-${i}`, label: "Traveler P3 rev C.pdf", summary: "Document attached to P3 rev C", open: link("part_revision", "P3-C") }),
    () => draft({ actor: A.priya, action: "installed_asset.removed", op: "remove", type: "installed_asset", key: "P3-000198@SITE-BOREAL", label: "SITE-BOREAL/S-02", summary: "P3-000198 removed from SITE-BOREAL/S-02", changes: [ch("valid_to", null, "now")] }),
    () => draft({ actor: A.jordan, action: "bom_line.updated", op: "edit", type: "bom_line", key: "P3-C-HV", label: "P3 rev C · HV-CELL-48", summary: "BOM quantity changed", changes: [ch("qty", 44, 48)], open: link("part_revision", "P3-C") }),
    () => draft({ actor: A.felipe, action: "api_key.revoked", op: "remove", type: "api_key", key: `k-${i}`, label: "ci-runner key", summary: "API key revoked" }),
    () => draft({ actor: A.sam, action: "person.signed_in", op: "event", type: "person", key: "sam.okafor@exowatt.com", label: "Sam Okafor", summary: "Signed in with Google" }),
    () => draft({ actor: A.omegastar, action: "tuesday_link.refreshed", op: "edit", type: "tuesday_link", key: `${ncr}-t`, label: ncr, summary: "Tuesday status refreshed", changes: [ch("state", "ok", "late")], open: link("ncr", ncr) }),
    () => draft({ actor: A.omegastar, action: "connection.pulled", op: "event", type: "connection", key: `${site}-c`, label: `${site} · DC-14`, summary: "Wiring pulled from the site EMS" }),
    () => draft({ actor: A.felipe, action: "site.updated", op: "edit", type: "site", key: site, label: site, summary: "Site status changed", changes: [ch("status", "constructing", "commissioning")] }),
  ];
  return { events: [pick(make)()] };
}

// ---------- the generator ----------

export type MockRate = "calm" | "busy" | "storm";
/** Between one-off actions by people, agents and Omegastar (ms). */
const BEAT_MS: Record<MockRate, [number, number]> = { calm: [2500, 9000], busy: [350, 1300], storm: [12, 40] };
/** Between one scenario starting and the next (ms), and how many run at once. */
const SCENARIO_MS: Record<MockRate, [number, number]> = { calm: [25_000, 70_000], busy: [1500, 6000], storm: [0, 50] };
const CONCURRENT: Record<MockRate, number> = { calm: 1, busy: 3, storm: 6 };

interface Run {
  beats: Beat[];
  at: number;
}

/** Interleaves running scenarios with one-off actions; `step(now)` says what lands now and when to call it again. */
export class Synth {
  private r: () => number;
  private runs: Run[] = [];
  private n = { qr: 2, orb: 0, deploy: 0, oneOff: 0 };
  private nextOneOff = 0;
  private nextScenario = 0;

  constructor(seed = 7, private rate: MockRate = "calm") {
    this.r = rng(seed);
  }

  setRate(rate: MockRate) {
    this.rate = rate;
  }

  private gap() {
    const [lo, hi] = BEAT_MS[this.rate];
    return lo + this.r() * (hi - lo);
  }

  private startScenario(now: number) {
    const pick = this.r();
    const beats = pick < 0.45 ? qrScenario(++this.n.qr === 12 ? ++this.n.qr : this.n.qr, this.r) : pick < 0.8 ? orbScenario(++this.n.orb, this.r) : deployScenario(++this.n.deploy);
    this.runs.push({ beats, at: now });
  }

  /** Everything due at `now` (with its time); the next time anything is due. */
  step(now: number): { due: { at: number; events: Draft[] }[]; next: number } {
    const speed = this.rate === "storm" ? 0.05 : this.rate === "busy" ? 0.6 : 1;
    if (this.runs.length < CONCURRENT[this.rate] && this.nextScenario <= now) {
      this.startScenario(now);
      const [lo, hi] = SCENARIO_MS[this.rate];
      this.nextScenario = now + lo + this.r() * (hi - lo);
    }
    const due: { at: number; events: Draft[] }[] = [];
    for (const run of this.runs) {
      while (run.beats.length && run.at <= now) {
        const b = run.beats.shift()!;
        due.push({ at: run.at, events: b.events });
        const nb = run.beats[0];
        if (nb) run.at += (nb.gap ?? 1000) * speed;
      }
    }
    this.runs = this.runs.filter((x) => x.beats.length);
    if (this.nextOneOff <= now) {
      due.push({ at: now, events: oneOff(this.n.oneOff++, this.r).events });
      this.nextOneOff = now + this.gap() * 1.6;
    }
    const free = this.runs.length < CONCURRENT[this.rate] ? [this.nextScenario] : [];
    const next = Math.min(this.nextOneOff, ...free, ...this.runs.map((x) => x.at), now + this.gap());
    return { due: due.sort((a, b) => a.at - b.at), next: Math.max(now + 1, next) };
  }
}

/** Events from a burst land a little apart, like separate commits (≈ 60–220 ms). */
function spread(at: number, n: number, r: () => number): number[] {
  const out: number[] = [];
  let t = at;
  for (let i = 0; i < n; i++) {
    out.push(Math.round(t));
    t += 60 + r() * 160;
  }
  return out;
}

// ---------- server-side filter (same meaning as Omegastar's) ----------

export function matchesFilters(e: ChangeEvent, f: ChangeFilters | undefined): boolean {
  if (!f) return true;
  if (f.entity_type?.length && !f.entity_type.includes(e.entity_type)) return false;
  if (f.op?.length && !f.op.includes(e.op)) return false;
  if (f.actor_kind?.length && !f.actor_kind.includes(e.actor.kind)) return false;
  const q = f.q?.trim().toLowerCase();
  if (q && ![e.label, e.summary, e.action, e.entity_type, e.actor.name, e.scenario].some((s) => s?.toLowerCase().includes(q))) return false;
  return true;
}

// ---------- the mock server ----------

export interface MockOpts {
  seed?: number;
  rate?: MockRate;
  /** Back-dated history (minutes) written before the first socket (default 40). */
  historyMinutes?: number;
  /** Resume cap: further behind than this and the socket hears reset (the contract's 5000). */
  resumeCap?: number;
  /** Simulated network latency, ms (default 25). */
  latencyMs?: number;
  now?: () => number;
}

interface Conn {
  h: CwSocketHandlers;
  sub: SubscribeFrame | null;
  open: boolean;
  ping: ReturnType<typeof setInterval> | null;
}

export class MockServer {
  readonly log: ChangeEvent[] = [];
  private conns = new Set<Conn>();
  private synth: Synth;
  private r: () => number;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running = false;
  private o: Required<Omit<MockOpts, "rate" | "seed">>;

  constructor(opts: MockOpts = {}) {
    this.synth = new Synth(opts.seed ?? 7, opts.rate ?? "calm");
    this.r = rng((opts.seed ?? 7) * 31 + 1);
    this.o = { historyMinutes: opts.historyMinutes ?? 40, resumeCap: opts.resumeCap ?? 5000, latencyMs: opts.latencyMs ?? 25, now: opts.now ?? (() => Date.now()) };
    if (this.o.historyMinutes > 0) this.backdate(this.o.historyMinutes);
  }

  get head(): number {
    return this.log.length ? this.log[this.log.length - 1].seq : 0;
  }

  get sockets(): number {
    return this.conns.size;
  }

  setRate(rate: MockRate) {
    this.synth.setRate(rate);
  }

  private backdate(minutes: number) {
    const end = this.o.now();
    const hist = new Synth(97, "calm");
    let t = end - minutes * 60_000;
    while (t < end) {
      const { due, next } = hist.step(t);
      for (const d of due) this.write(d.events, d.at);
      t = next;
    }
  }

  /** Numbers and stores drafts (as the audit log would) and fans them out to every socket. */
  write(drafts: Draft[], at = this.o.now()): ChangeEvent[] {
    const times = spread(at, drafts.length, this.r);
    const out = drafts.map((d, i) => {
      const seq = this.head + 1;
      const iso = new Date(times[i]).toISOString();
      const e: ChangeEvent = { ...d, seq, id: mockId(`audit:${seq}`), at: iso, recorded_at: iso };
      this.log.push(e);
      return e;
    });
    for (const c of this.conns) this.push(c, out);
    return out;
  }

  /** Starts writing live events (timers); stop() ends it. */
  start() {
    if (this.running) return;
    this.running = true;
    const loop = () => {
      if (!this.running) return;
      const now = this.o.now();
      const { due, next } = this.synth.step(now);
      for (const d of due) this.write(d.events, Math.min(now, d.at));
      this.timer = setTimeout(loop, Math.max(5, next - this.o.now()));
    };
    loop();
  }

  stop() {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  /** Every socket drops as a network blip would (1006); clients reconnect. */
  dropAll(code = 1006, reason = "the mock dropped the connection") {
    for (const c of [...this.conns]) this.end(c, code, reason);
  }

  private end(c: Conn, code: number, reason: string) {
    if (!c.open) return;
    c.open = false;
    if (c.ping) clearInterval(c.ping);
    this.conns.delete(c);
    c.h.closed(code, reason);
  }

  private later(c: Conn, frame: unknown) {
    const text = JSON.stringify(frame);
    setTimeout(() => c.open && c.h.message(text), this.o.latencyMs);
  }

  private push(c: Conn, items: ChangeEvent[]) {
    if (!c.sub) return;
    const mine = items.filter((e) => matchesFilters(e, c.sub!.filters));
    if (mine.length) this.later(c, { type: "events", items: mine });
  }

  private subscribe(c: Conn, f: SubscribeFrame) {
    c.sub = f;
    const head = this.head;
    this.later(c, { type: "hello", head });
    const all = this.log.filter((e) => matchesFilters(e, f.filters));
    if (f.after === null || f.after === undefined) return this.later(c, { type: "events", items: all.slice(-Math.max(0, f.backfill ?? 50)) });
    const after = all.filter((e) => e.seq > f.after!);
    if (after.length > this.o.resumeCap) return this.later(c, { type: "reset", head });
    this.later(c, { type: "events", items: after });
  }

  /** The socket factory (CwConnect). */
  readonly connect: CwConnect = (h) => {
    const c: Conn = { h, sub: null, open: true, ping: null };
    this.conns.add(c);
    setTimeout(() => {
      if (!c.open) return;
      h.open();
      c.ping = setInterval(() => c.open && h.message('{"type":"ping"}'), 20_000);
    }, this.o.latencyMs);
    return {
      send: (text) => {
        if (!c.open) return;
        try {
          const f = JSON.parse(text) as SubscribeFrame;
          if (f?.type === "subscribe") this.subscribe(c, f);
        } catch {
          /* not a frame */
        }
      },
      close: () => {
        if (!c.open) return;
        c.open = false;
        if (c.ping) clearInterval(c.ping);
        this.conns.delete(c);
      },
    };
  };

  /** GET /changewatch, answered from the log (for the poller and changewatch_list). */
  list(q: ChangeFilters & { after?: number | null; before?: number | null; limit?: number } = {}): ChangePage {
    const limit = Math.max(1, Math.min(500, q.limit ?? 100));
    let items = this.log.filter((e) => matchesFilters(e, q) && (q.before == null || e.seq < q.before));
    if (q.after != null) {
      items = items.filter((e) => e.seq > q.after!);
      const page = items.slice(0, limit);
      return { items: page, head: this.head, more: items.length > limit, cursor: page.at(-1)?.seq ?? null };
    }
    const newest = items.slice(-limit).reverse();
    return { items: newest, head: this.head, more: items.length > limit, cursor: newest.at(-1)?.seq ?? null };
  }
}
