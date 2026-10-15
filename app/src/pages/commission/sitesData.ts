// Sites and their provisionings, from Omegastar (or the demo). Omegastar's provisioning rows
// carry ids, not names (serial_id, functional_location_id), so a page of rows is joined with the
// site's functional locations and the serials it names, the same way live and in the demo.

import { asConnectError } from "../../omega/connect";
import { listItems, nextCursor, readProvisioningRow, readSite, type ProvisioningRow, type Site } from "./contract";
import type { Transport } from "./flow";
import { formatP3Qr } from "./p3Qr";

/** Pages followed at most (a site with soak runs has hundreds of retired rows). */
export const MAX_PAGES = 25;

/** Every item of an Omegastar list, following `next_cursor` (up to MAX_PAGES pages). */
export async function listAll(t: Transport, path: string, query: Record<string, string>): Promise<unknown[]> {
  const items: unknown[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const q = new URLSearchParams(query);
    if (cursor) q.set("cursor", cursor);
    const r = await t.call("omegastar", "GET", `${path}?${q}`);
    items.push(...listItems(r.body));
    cursor = nextCursor(r.body);
    if (!cursor) break;
  }
  return items;
}

export async function loadSites(t: Transport): Promise<Site[]> {
  return (await listAll(t, "/api/v1/sites", { limit: "200" }))
    .map(readSite)
    .filter((s): s is Site => !!s)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export interface ProvisioningFilter {
  status?: string | null;
  scenario?: string | null;
}

interface SerialInfo {
  serial: string;
  hw: string | null;
  made: string | null;
}

const serialCache = new Map<string, SerialInfo>();

async function serialInfo(t: Transport, id: string): Promise<SerialInfo | null> {
  const key = `${t.mode}:${id}`;
  const hit = serialCache.get(key);
  if (hit) return hit;
  try {
    const r = await t.call("omegastar", "GET", `/api/v1/serials/${encodeURIComponent(id)}`);
    const b = r.body as Record<string, unknown>;
    const info = { serial: String(b.serial_no ?? id), hw: (b.hw_version as string) ?? null, made: (b.manufactured_on as string) ?? null };
    serialCache.set(key, info);
    return info;
  } catch {
    return null;
  }
}

/** Run `fn` over `items`, at most `n` at a time. */
async function pool<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) {
        const k = i++;
        out[k] = await fn(items[k]);
      }
    }),
  );
  return out;
}

export async function loadProvisionings(t: Transport, siteId: string, f: ProvisioningFilter = {}): Promise<ProvisioningRow[]> {
  const q: Record<string, string> = { site_id: siteId, limit: "200" };
  if (f.status) q.status = f.status;
  if (f.scenario) q.scenario = f.scenario;
  const [rows, flReply] = await Promise.all([
    listAll(t, "/api/v1/provisionings", q),
    t.call("omegastar", "GET", `/api/v1/functional-locations?site_id=${encodeURIComponent(siteId)}&limit=500`).catch((e) => {
      if (asConnectError(e).status === 404) return null;
      throw e;
    }),
  ]);
  const raw = rows as Record<string, unknown>[];
  const slots = new Map<string, string>();
  for (const fl of listItems(flReply?.body) as Record<string, unknown>[]) if (fl.id && fl.code) slots.set(String(fl.id), String(fl.code));
  const serialIds = [...new Set(raw.map((r) => r.serial_id).filter((x): x is string => typeof x === "string" && !hasSerial(raw, x)))];
  const infos = new Map<string, SerialInfo | null>();
  await pool(serialIds, 8, async (id) => void infos.set(id, await serialInfo(t, id)));
  return raw
    .map((r) => {
      const row = readProvisioningRow(r);
      if (!row) return null;
      const info = typeof r.serial_id === "string" ? infos.get(r.serial_id) : null;
      if (info) {
        row.serial = info.serial;
        row.hw = row.hw ?? info.hw;
        row.manufacturedOn = row.manufacturedOn ?? info.made;
      }
      if (!row.slot && typeof r.functional_location_id === "string") row.slot = slots.get(r.functional_location_id) ?? null;
      if (!row.qr && row.hw && row.manufacturedOn && row.serial !== "—") row.qr = formatP3Qr(row.hw, row.manufacturedOn, row.serial);
      return row;
    })
    .filter((r): r is ProvisioningRow => !!r)
    .sort((a, b) => (a.slot ?? "~").localeCompare(b.slot ?? "~", undefined, { numeric: true }) || a.serial.localeCompare(b.serial));
}

/** Rows that already carry their serial number don't need a lookup. */
function hasSerial(raw: Record<string, unknown>[], serialId: string): boolean {
  return raw.some((r) => r.serial_id === serialId && typeof r.serial_no === "string");
}

/** The label for one unit: Omegastar's qr.svg, else drawn here from the row. */
export async function labelSvg(t: Transport, row: ProvisioningRow): Promise<{ svg: string; source: "omegastar" | "local" } | null> {
  try {
    const r = await t.call("omegastar", "GET", `/api/v1/provisionings/${encodeURIComponent(row.id)}/qr.svg`);
    if (typeof r.body === "string" && r.body.includes("<svg")) return { svg: r.body, source: "omegastar" };
  } catch {
    /* fall back to drawing it */
  }
  if (!row.qr) return null;
  const { localQrSvg } = await import("./demo");
  const svg = await localQrSvg(row.qr, [row.serial, [row.hw && `v${row.hw}`, row.manufacturedOn].filter(Boolean).join(" · ")]);
  return { svg, source: "local" };
}
