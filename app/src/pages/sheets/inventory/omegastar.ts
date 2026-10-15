// Inventory from Omegastar (Settings › Connections), through the same Rust command the Commission
// and Sites pages use. Parts, locations, lots, stock levels and RFID scans are read over REST and
// joined into the page's rows. On hand is a projection of Omegastar's stock ledger, so a counted
// quantity is recorded as an `adjust` stock move (a cycle count), never written over the number.

import { isDesktop } from "../../../omega";
import { asConnectError, devProxy, request, type ConnectError, type Method, type Reply } from "../../../omega/connect";
import type { Settings } from "../../../omega/settings";
import { listItems, nextCursor } from "../../commission/contract";
import type { Item } from "./data";

/** Where the page's rows come from: the generated sample, or Omegastar. */
export type InventorySource = "sample" | "live";

/** One Omegastar call (the Rust command in the app; a fake in tests). Rejects with a ConnectError. */
export type Call = (method: Method, path: string, body?: unknown) => Promise<Reply>;

export const omegastarCall: Call = (method, path, body) => request("omegastar", method, path, body);

/** What live inventory still needs (empty = ready). */
export function omegastarGaps(s: Settings | null): string[] {
  // The dev server's proxy holds the URL and key (a browser on the devbox, OMEGA_DEV_PROXY=1).
  if (devProxy()?.omegastar) return [];
  if (!s) return ["settings"];
  const gaps: string[] = [];
  if (!isDesktop) gaps.push("the desktop app");
  if (!s.omegastar.url) gaps.push("Omegastar URL");
  if (!s.secrets.omegastarKey) gaps.push("Omegastar key");
  return gaps;
}

/** Settings › Connections › Mode, as for Commission: demo keeps the sample, live forces Omegastar, auto = live once it's set up. */
export function inventorySource(s: Settings | null): InventorySource {
  const m = s?.commission.mode ?? "auto";
  if (m === "demo") return "sample";
  if (m === "live") return "live";
  return omegastarGaps(s).length === 0 ? "live" : "sample";
}

export function omegastarHost(s: Settings | null): string {
  const d = devProxy();
  if (d?.omegastar) return `${d.omegastar} (dev proxy)`;
  const url = s?.omegastar.url ?? "";
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

// ---------- the server's shapes (GET /openapi.json) ----------

export interface RawPart {
  id: string;
  part_number: string;
  name: string;
  description?: string;
  part_class?: string;
  trace_level?: string;
  attrs?: Record<string, unknown>;
}
export interface RawLocation {
  id: string;
  code: string;
  name: string;
  kind?: string;
  parent_id: string | null;
}
export interface RawLot {
  id: string;
  lot_code: string;
  part_id: string;
  status?: string;
  supplier?: string | null;
}
export interface RawLevel {
  id: string;
  part_id: string;
  location_id: string;
  lot_id: string | null;
  serial_id: string | null;
  qty: number;
  last_move_id?: string;
  updated_at?: string;
}
export interface RawScan {
  id: string;
  entity_type: string | null;
  entity_id: string | null;
  location_id: string | null;
  meta?: Record<string, unknown>;
  occurred_at: string;
  person_id?: string | null;
  agent_id?: string | null;
}
export interface RawAgent {
  id: string;
  name: string;
}
export interface RawMove {
  id: string;
  kind: string;
  lot_id: string | null;
  serial_id: string | null;
  qty: number;
  from_location_id: string | null;
  to_location_id: string | null;
  reference: string | null;
  occurred_at: string;
  recorded_at: string;
}

export interface Snapshot {
  parts: RawPart[];
  locations: RawLocation[];
  lots: RawLot[];
  levels: RawLevel[];
  scans: RawScan[];
  agents: RawAgent[];
  /** Lists cut off at the page cap (more rows exist on the server). */
  truncated: string[];
}

/** Pages of 200 followed per list; scans are newest first, so 5 pages are the last 1,000 sightings. */
export const MAX_PAGES = 25;
export const SCAN_PAGES = 5;

/** Every item of an Omegastar list, following `next_cursor` up to `maxPages`. */
export async function listPages<T>(call: Call, path: string, query: Record<string, string> = {}, maxPages = MAX_PAGES): Promise<{ items: T[]; truncated: boolean }> {
  const items: T[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < maxPages; page++) {
    const q = new URLSearchParams({ limit: "200", ...query });
    if (cursor) q.set("cursor", cursor);
    const r = await call("GET", `${path}?${q}`);
    items.push(...(listItems(r.body) as T[]));
    cursor = nextCursor(r.body);
    if (!cursor) return { items, truncated: false };
  }
  return { items, truncated: true };
}

/** One read of everything the page shows, in parallel. */
export async function fetchSnapshot(call: Call = omegastarCall): Promise<Snapshot> {
  const lists = [
    ["parts", "/api/v1/parts", MAX_PAGES],
    ["locations", "/api/v1/locations", MAX_PAGES],
    ["lots", "/api/v1/lots", MAX_PAGES],
    ["levels", "/api/v1/stock-levels", MAX_PAGES],
    ["scans", "/api/v1/scans", SCAN_PAGES],
    ["agents", "/api/v1/agents", MAX_PAGES],
  ] as const;
  const got = await Promise.all(lists.map(([, path, pages]) => listPages<unknown>(call, path, {}, pages)));
  const snap = { truncated: [] as string[] } as unknown as Record<(typeof lists)[number][0], unknown[]> & { truncated: string[] };
  lists.forEach(([name], i) => {
    snap[name] = got[i].items;
    // Older scans past the cap only mean an older "last seen"; the other lists must be whole.
    if (got[i].truncated && name !== "scans") snap.truncated.push(name);
  });
  return snap as unknown as Snapshot;
}

// ---------- rows ----------

/** The row's warehouse: the top of its location's parent chain. */
function rootOf(loc: RawLocation, byId: Map<string, RawLocation>): RawLocation {
  let cur = loc;
  for (let i = 0; i < 8 && cur.parent_id && byId.has(cur.parent_id); i++) cur = byId.get(cur.parent_id)!;
  return cur;
}

const numAttr = (v: unknown) => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
};

const NEVER = new Date(0).toISOString();

interface Sighting {
  at: string;
  by: string;
}

/** The newest scan of each lot or serial, and who read it. */
function sightings(scans: RawScan[], agents: Map<string, string>): Map<string, Sighting> {
  const out = new Map<string, Sighting>();
  for (const s of scans) {
    if (!s.entity_id || !s.occurred_at) continue;
    const prev = out.get(s.entity_id);
    if (prev && Date.parse(prev.at) >= Date.parse(s.occurred_at)) continue;
    const meta = s.meta ?? {};
    const by = String(meta.agent ?? meta.device ?? (s.agent_id && agents.get(s.agent_id)) ?? (s.person_id ? "Person" : "—"));
    out.set(s.entity_id, { at: s.occurred_at, by });
  }
  return out;
}

interface Group {
  part: RawPart;
  loc: RawLocation;
  lot: RawLot | null;
  serialIds: string[];
  qty: number;
}

/** Stock levels per (part, location, lot); a serialized part's units at one location share a row. */
function groupLevels(s: Snapshot): Group[] {
  const parts = new Map(s.parts.map((p) => [p.id, p]));
  const locs = new Map(s.locations.map((l) => [l.id, l]));
  const lots = new Map(s.lots.map((l) => [l.id, l]));
  const groups = new Map<string, Group>();
  for (const lv of s.levels) {
    const part = parts.get(lv.part_id);
    const loc = locs.get(lv.location_id);
    if (!part || !loc || !(lv.qty > 0)) continue;
    const key = `${part.id}|${loc.id}|${lv.serial_id ? "serials" : `lot:${lv.lot_id}`}`;
    const g = groups.get(key) ?? { part, loc, lot: lv.serial_id ? null : (lots.get(lv.lot_id ?? "") ?? null), serialIds: [], qty: 0 };
    g.qty += lv.qty;
    if (lv.serial_id) g.serialIds.push(lv.serial_id);
    groups.set(key, g);
  }
  return [...groups.values()];
}

const READ_ONLY_SERIALS = "Serialized: each unit moves on its own (a scan or a stock move per serial), so the count isn't edited here.";
const READ_ONLY_NONE = "No stock anywhere in Omegastar: receive it against a lot first (a receive stock move).";

/** Omegastar's records as the page's rows (pure: the tests feed it captured server JSON). */
export function toItems(s: Snapshot): Item[] {
  const locs = new Map(s.locations.map((l) => [l.id, l]));
  const seen = sightings(s.scans, new Map(s.agents.map((a) => [a.id, a.name])));
  const base = (p: RawPart) => ({
    part: p.part_number,
    desc: p.name,
    category: p.part_class ?? "",
    reserved: 0,
    reorder: numAttr(p.attrs?.reorder_point),
    uom: typeof p.attrs?.uom === "string" ? p.attrs.uom : "ea",
    source: "Omegastar" as const,
  });
  const items: Item[] = groupLevels(s).map((g) => {
    const ids = g.lot ? [g.lot.id] : g.serialIds;
    const last = ids.map((id) => seen.get(id)).filter((x): x is Sighting => !!x).sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0];
    return {
      ...base(g.part),
      key: `${g.part.id}|${g.loc.id}|${g.lot?.id ?? "serials"}`,
      warehouse: rootOf(g.loc, locs).name,
      bin: g.loc.code,
      lot: g.lot ? g.lot.lot_code : `${g.serialIds.length} serial${g.serialIds.length === 1 ? "" : "s"}`,
      onHand: Math.round(g.qty * 1000) / 1000,
      rfidAt: last?.at ?? NEVER,
      rfidBy: last?.by ?? "—",
      live: { partId: g.part.id, locationId: g.loc.id, lotId: g.lot?.id ?? null, serialIds: g.serialIds, lotStatus: g.lot?.status ?? null, readOnly: g.lot ? null : READ_ONLY_SERIALS },
    };
  });
  // Stocked parts (a reorder point) with nothing on hand anywhere still belong on the page: Out.
  const stocked = new Set(items.map((it) => it.live!.partId));
  for (const p of s.parts)
    if (p.attrs?.reorder_point !== undefined && !stocked.has(p.id))
      items.push({
        ...base(p),
        key: `${p.id}|none`,
        warehouse: "—",
        bin: "—",
        onHand: 0,
        rfidAt: NEVER,
        rfidBy: "—",
        live: { partId: p.id, locationId: null, lotId: null, serialIds: [], lotStatus: null, readOnly: READ_ONLY_NONE },
      });
  return withPartTotals(items);
}

/** Each row's part total across locations (status compares it with the part's reorder point). */
export function withPartTotals(items: Item[]): Item[] {
  const total = new Map<string, number>();
  for (const it of items) total.set(it.part, (total.get(it.part) ?? 0) + it.onHand - it.reserved);
  return items.map((it) => ({ ...it, partOnHand: Math.round((total.get(it.part) ?? 0) * 1000) / 1000 }));
}

// ---------- writes ----------

/** A UUIDv7 (Omegastar takes client ids; a retried POST with the same id answers 409, not a second move). */
export function uuidv7(now = Date.now(), rand: Uint8Array = crypto.getRandomValues(new Uint8Array(10))): string {
  const b = new Uint8Array(16);
  let t = now;
  for (let i = 5; i >= 0; i--) {
    b[i] = t % 256;
    t = Math.floor(t / 256);
  }
  b.set(rand.subarray(0, 10), 6);
  b[6] = 0x70 | (b[6] & 0x0f);
  b[8] = 0x80 | (b[8] & 0x3f);
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export interface AdjustTarget {
  lotId: string;
  locationId: string;
}

export const COUNT_REFERENCE = "cycle-count · Omega Star Inventory";

/**
 * The stock move that takes a lot at a location from `current` to `counted`: kind adjust, the
 * difference as a positive qty, into the location (to_location_id) when it grew, out of it
 * (from_location_id) when it shrank, as Omegastar's own demo records a cycle count. null when equal.
 */
export function adjustmentBody(target: AdjustTarget, current: number, counted: number, id = uuidv7()) {
  const delta = Math.round((counted - current) * 1000) / 1000;
  if (delta === 0) return null;
  return {
    id,
    kind: "adjust" as const,
    lot_id: target.lotId,
    qty: Math.abs(delta),
    ...(delta > 0 ? { to_location_id: target.locationId } : { from_location_id: target.locationId }),
    reference: `${COUNT_REFERENCE}: counted ${counted}, was ${current}`,
  };
}

export class NotAdjustable extends Error {
  code = "not_adjustable";
}

/** The lot's quantity at the location now (0 when it has no level there). */
export async function currentQty(call: Call, t: AdjustTarget): Promise<number> {
  const q = new URLSearchParams({ lot_id: t.lotId, location_id: t.locationId, nonzero: "false", limit: "200" });
  const r = await call("GET", `/api/v1/stock-levels?${q}`);
  return (listItems(r.body) as RawLevel[]).filter((l) => !l.serial_id).reduce((s, l) => s + l.qty, 0);
}

export interface CountResult {
  move: RawMove | null;
  before: number;
  after: number;
}

/**
 * Record a cycle count for one row: read the server's quantity now (someone may have moved stock
 * since the page loaded), then post the adjust move for the difference.
 */
export async function recordCount(call: Call, it: Item, counted: number): Promise<CountResult> {
  const lv = it.live;
  if (!lv?.lotId || !lv.locationId) throw new NotAdjustable(lv?.readOnly ?? "This row has no lot and location to adjust.");
  const target = { lotId: lv.lotId, locationId: lv.locationId };
  const before = Math.round((await currentQty(call, target)) * 1000) / 1000;
  const body = adjustmentBody(target, before, counted);
  if (!body) return { move: null, before, after: counted };
  const r = await call("POST", "/api/v1/stock-moves", body);
  return { move: r.body as RawMove, before, after: counted };
}

/** A part's reorder point lives in its attrs (master data, PATCHable); attrs are replaced whole, so read them first. */
export async function setReorderPoint(call: Call, partId: string, reorder: number): Promise<RawPart> {
  const cur = (await call("GET", `/api/v1/parts/${encodeURIComponent(partId)}`)).body as RawPart;
  const attrs = { ...(cur.attrs ?? {}) };
  attrs.reorder_point = typeof attrs.reorder_point === "number" ? reorder : String(reorder);
  return (await call("PATCH", `/api/v1/parts/${encodeURIComponent(partId)}`, { attrs })).body as RawPart;
}

// ---------- the shared live copy (page and tools) ----------

interface Cache {
  server: string;
  at: number;
  items: Item[];
  truncated: string[];
}

let cache: Cache | null = null;
let inflight: { server: string; p: Promise<Cache> } | null = null;
const subs = new Set<() => void>();

export function subscribeLive(fn: () => void): () => void {
  subs.add(fn);
  return () => void subs.delete(fn);
}
const notify = () => subs.forEach((f) => f());

export interface LiveOptions {
  /** The Omegastar URL (a different server never reuses the cache). */
  server: string;
  /** Reuse a copy at most this old (default 0: always read). */
  maxAgeMs?: number;
  call?: Call;
}

/** Omegastar's rows: a fresh read, or the shared copy if it's recent enough. */
export async function liveInventory(o: LiveOptions): Promise<Cache> {
  if (cache && cache.server === o.server && Date.now() - cache.at <= (o.maxAgeMs ?? 0)) return cache;
  if (inflight && inflight.server === o.server) return inflight.p;
  const p = fetchSnapshot(o.call ?? omegastarCall).then((snap) => {
    cache = { server: o.server, at: Date.now(), items: toItems(snap), truncated: snap.truncated };
    notify();
    return cache;
  });
  inflight = { server: o.server, p };
  try {
    return await p;
  } finally {
    if (inflight?.p === p) inflight = null;
  }
}

/** The shared copy, if any (the page shows it at once while a fresh read runs). */
export const cachedInventory = (server: string): Cache | null => (cache?.server === server ? cache : null);

/** After a write: change the shared copy's rows and tell the page. */
export function patchLive(server: string, fn: (items: Item[]) => Item[]) {
  if (!cache || cache.server !== server) return;
  cache = { ...cache, items: withPartTotals(fn(cache.items)) };
  notify();
}

/** For tests. */
export function resetLive() {
  cache = null;
  inflight = null;
}

export const rowKey = (it: Item) => it.key ?? it.part;

/** A failure as the page and tools show it. */
export function explain(e: unknown): ConnectError {
  if (e instanceof NotAdjustable) return asConnectError({ code: e.code, message: e.message, hint: "" });
  const err = asConnectError(e);
  if (err.status === 401 && !err.hint) err.hint = "Omegastar refused the key: paste a valid os_… key in Settings › Connections.";
  return err;
}
