// ChangeWatch wire types: the server's ChangeEvent and the /changewatch/ws protocol
// (docs: wt/cw-CONTRACT.md rev 1). Everything the client assumes about the wire lives here and in
// ./stream.ts, so a server-side tweak is a change in one place. Parsing is lenient: an unknown
// field is ignored, a missing optional one gets its default, a frame that isn't ours is dropped.

export type ChangeOp = "add" | "edit" | "remove" | "event";
export const CHANGE_OPS: readonly ChangeOp[] = ["add", "edit", "remove", "event"];

export type ActorKind = "person" | "agent" | "sim" | "llm" | "system";
export const ACTOR_KINDS: readonly ActorKind[] = ["person", "agent", "sim", "llm", "system"];

export interface FieldChange {
  field: string;
  from?: unknown;
  to?: unknown;
}

export interface ChangeActor {
  kind: ActorKind;
  /** An email for a person, an agent / sim name otherwise ("p3-qr-sim"). */
  name: string;
  on_behalf_of: string | null;
  person_id: string | null;
  agent_id: string | null;
}

export interface ChangeLink {
  /** An entity page kind the client can open ("serial", "lot", …) or anything else. */
  type: string;
  id: string;
}

/**
 * Display-ready facts of the five fact types (stock moves, scans, measurements, steps, genealogy), every key
 * optional; the kit's `eventSentence` reads them ("…moved to Rack slot A7L", "Cycle time 37.1 s (failed)").
 */
export interface ChangeFacts {
  /** Stock move receive / issue / move / ship / adjust / return; genealogy install / remove / consume. */
  kind?: string;
  qty?: number;
  unit?: string;
  from_label?: string;
  to_label?: string;
  value?: number;
  pass?: boolean;
  result?: string;
  scan_kind?: string;
  location_label?: string;
  device?: string;
  child_label?: string;
}

export interface ChangeEvent {
  /** audit.log seq: commit order, gap-free on the server. The client's cursor. */
  seq: number;
  /** The audit row's uuid. */
  id: string;
  /** occurred_at, RFC 3339. */
  at: string;
  recorded_at: string;
  op: ChangeOp;
  /** The raw audit action ("serial.status_changed"). */
  action: string;
  entity_type: string;
  entity_id: string;
  /** Best display name (serial_no, lot code, site code, …), or null. */
  label: string | null;
  summary: string;
  changes: FieldChange[];
  actor: ChangeActor;
  scenario: string | null;
  link: ChangeLink | null;
  /** Absent on servers before facts, and on records that aren't facts. */
  facts?: ChangeFacts;
}

/** Server-side filters (subscribe and GET /changewatch); every field optional. */
export interface ChangeFilters {
  entity_type?: string[];
  op?: ChangeOp[];
  actor_kind?: ActorKind[];
  q?: string;
}

/** GET /api/v1/changewatch: newest first without `after`, oldest first with it. */
export interface ChangePage {
  items: ChangeEvent[];
  head: number;
  more: boolean;
  /** The last seq the server scanned: the next page's `after`/`before` (a filtered page can be empty yet move on). */
  cursor: number | null;
}

// ---------- the socket protocol (JSON text frames) ----------

export interface SubscribeFrame {
  type: "subscribe";
  after: number | null;
  filters: ChangeFilters;
  backfill: number;
}

export type ServerFrame =
  | { type: "hello"; head: number }
  | { type: "events"; items: ChangeEvent[] }
  | { type: "ping" }
  | { type: "reset"; head: number }
  | { type: "error"; code: string; message: string };

// ---------- lenient parsing ----------

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown, d = "") => (typeof v === "string" ? v : v == null ? d : String(v));
const strOrNull = (v: unknown) => (typeof v === "string" && v ? v : null);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() && Number.isFinite(Number(v)) ? Number(v) : NaN);

const OP_OF = new Set<string>(CHANGE_OPS);
const KIND_OF = new Set<string>(ACTOR_KINDS);

/** The op from the raw action when the server didn't say (the contract's own mapping). */
export function opOfAction(action: string): ChangeOp {
  const verb = action.split(".").pop() ?? "";
  if (/^(create|created|insert|inserted|add|added|register|registered|recorded_new)$/.test(verb)) return "add";
  if (/^(delete|deleted|retire|retired|remove|removed|revoke|revoked)$/.test(verb)) return "remove";
  if (/^(update|updated|patch|patched|set_status|status_changed|slot_updated|released|closed|dispositioned|completed|enrolled|refreshed)$/.test(verb)) return "edit";
  return "event";
}

function parseActor(v: unknown): ChangeActor {
  const a = isObj(v) ? v : {};
  const kind = str(a.kind);
  return {
    kind: (KIND_OF.has(kind) ? kind : "system") as ActorKind,
    name: str(a.name) || (kind === "system" || !kind ? "Omega Star (automatic)" : "Someone"),
    on_behalf_of: strOrNull(a.on_behalf_of),
    person_id: strOrNull(a.person_id),
    agent_id: strOrNull(a.agent_id),
  };
}

function parseChanges(v: unknown): FieldChange[] {
  if (!Array.isArray(v)) return [];
  return v.filter(isObj).filter((c) => typeof c.field === "string" && c.field).map((c) => ({ field: c.field as string, from: c.from, to: c.to }));
}

const FACT_TEXT = ["kind", "unit", "from_label", "to_label", "result", "scan_kind", "location_label", "device", "child_label"] as const;

function parseFacts(v: unknown): ChangeFacts | undefined {
  if (!isObj(v)) return undefined;
  const out: ChangeFacts = {};
  for (const k of FACT_TEXT) if (typeof v[k] === "string" && v[k]) out[k] = v[k] as string;
  for (const k of ["qty", "value"] as const) if (typeof v[k] === "number" && Number.isFinite(v[k])) out[k] = v[k] as number;
  if (typeof v.pass === "boolean") out.pass = v.pass;
  return Object.keys(out).length ? out : undefined;
}

function parseLink(v: unknown): ChangeLink | null {
  if (!isObj(v) || typeof v.type !== "string" || typeof v.id !== "string" || !v.type || !v.id) return null;
  return { type: v.type, id: v.id };
}

/** One ChangeEvent, or null when it has no seq (nothing to order or resume by). */
export function parseEvent(v: unknown): ChangeEvent | null {
  if (!isObj(v)) return null;
  const seq = num(v.seq);
  if (!Number.isInteger(seq) || seq < 0) return null;
  const action = str(v.action);
  const op = str(v.op);
  const at = str(v.at) || str(v.occurred_at) || str(v.recorded_at);
  return {
    seq,
    id: str(v.id) || `seq-${seq}`,
    at,
    recorded_at: str(v.recorded_at) || at,
    op: OP_OF.has(op) ? (op as ChangeOp) : opOfAction(action),
    action,
    entity_type: str(v.entity_type) || action.split(".")[0] || "record",
    entity_id: str(v.entity_id),
    label: strOrNull(v.label),
    summary: str(v.summary),
    changes: parseChanges(v.changes),
    actor: parseActor(v.actor),
    scenario: strOrNull(v.scenario),
    link: parseLink(v.link),
    ...(isObj(v.facts) ? { facts: parseFacts(v.facts) } : {}),
  };
}

export const parseEvents = (v: unknown): ChangeEvent[] => (Array.isArray(v) ? v.map(parseEvent).filter((e): e is ChangeEvent => !!e) : []);

/** A server frame from its text, or null for anything else (not JSON, not ours). */
export function parseFrame(text: string): ServerFrame | null {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObj(v)) return null;
  switch (v.type) {
    case "hello":
    case "reset": {
      const head = num(v.head);
      return { type: v.type, head: Number.isFinite(head) ? head : 0 };
    }
    case "events":
      return { type: "events", items: parseEvents(v.items) };
    case "ping":
      return { type: "ping" };
    case "error": {
      const e = isObj(v.error) ? v.error : v;
      return { type: "error", code: str(e.code, "error"), message: str(e.message, "the server refused the subscription") };
    }
    default:
      return null;
  }
}

export function parsePage(v: unknown): ChangePage {
  const o = isObj(v) ? v : {};
  const head = num(o.head);
  const cursor = num(o.cursor);
  return { items: parseEvents(o.items), head: Number.isFinite(head) ? head : 0, more: o.more === true, cursor: Number.isFinite(cursor) ? cursor : null };
}

/** Filters without empty lists or blank text (what goes on the wire). */
export function wireFilters(f: ChangeFilters): ChangeFilters {
  const out: ChangeFilters = {};
  if (f.entity_type?.length) out.entity_type = [...f.entity_type];
  if (f.op?.length) out.op = [...f.op];
  if (f.actor_kind?.length) out.actor_kind = [...f.actor_kind];
  if (f.q?.trim()) out.q = f.q.trim();
  return out;
}

/** GET /changewatch query params (lists comma-joined, as the contract says). */
export function listQuery(p: ChangeFilters & { after?: number | null; before?: number | null; limit?: number }): Record<string, string | number> {
  const q: Record<string, string | number> = {};
  if (p.after != null) q.after = p.after;
  if (p.before != null) q.before = p.before;
  if (p.limit != null) q.limit = Math.max(1, Math.min(500, Math.floor(p.limit)));
  const f = wireFilters(p);
  if (f.entity_type) q.entity_type = f.entity_type.join(",");
  if (f.op) q.op = f.op.join(",");
  if (f.actor_kind) q.actor_kind = f.actor_kind.join(",");
  if (f.q) q.q = f.q;
  return q;
}
