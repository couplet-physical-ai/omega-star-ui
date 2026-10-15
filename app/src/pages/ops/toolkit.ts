// Helpers the O&M board and deployment timeline page tools share: the mirror as an input,
// site lookup, Tuesday status, and sending a write with its optimistic rows.

import { data, mirror, type EmsLink, type LocalChange, type Site } from "../../omega/data";
import type { ToolContext } from "../toolTypes";
import type { WriteReq } from "./board";
import type { SampleInput } from "./sample";
import { tuesdayWritable, type LinkRow, type TuesdayStatusInfo } from "./tuesday";

type R<T> = readonly T[];

/** Every mirrored row the board and timeline read, after the first mirror load. */
export async function readInput(): Promise<SampleInput> {
  const st = await data.status();
  if (!st.signedIn) throw new Error("Not signed in to Omegastar: sign in from Settings › Account first.");
  await mirror.ready();
  const rows = <T>(t: string) => mirror.rows(t) as unknown as R<T>;
  return {
    sites: rows("sites"),
    faults: rows("faults"),
    ncrs: rows("ncrs"),
    installed: rows("installed_assets"),
    commissionings: rows("commissionings"),
    emsLinks: rows<EmsLink>("ems_links"),
    fls: rows("functional_locations"),
    links: rows<LinkRow>("tuesday_links"),
    people: rows("people"),
    agents: rows("agents"),
  };
}

export async function me() {
  const st = await data.status();
  return { email: st.account?.email ?? null, personId: st.account?.personId ?? null };
}

/** A site by id, code or name (case-insensitive). */
export function findSite(sites: readonly Site[], arg: unknown): Site {
  if (typeof arg !== "string" || !arg.trim()) throw new Error("site is required (an id, code or name; see ops_list)");
  const q = arg.trim().toLowerCase();
  const s = sites.find((x) => x.id === arg || x.code.toLowerCase() === q || x.name.toLowerCase() === q);
  if (!s) throw new Error(`no site ${JSON.stringify(arg)}; known: ${sites.map((x) => x.code).join(", ") || "none"}`);
  return s;
}

export async function tuesdayStatus(): Promise<TuesdayStatusInfo | null> {
  try {
    return await data.query<TuesdayStatusInfo>("/tuesday/status", undefined, { maxAgeMs: 300_000 });
  } catch {
    return null;
  }
}

/** Throws the reason Tuesday writes are off, if they are. */
export async function requireTuesdayWrites() {
  const t = await tuesdayStatus();
  if (!t?.enabled) throw new Error("Tuesday is not connected to this Omegastar server, so planned work cannot be created or changed here.");
  if (!tuesdayWritable(t)) throw new Error("Omegastar reads Tuesday as a service here; change Tuesday items in Tuesday itself.");
}

/** Sends a write as the calling agent, with its optimistic rows shown until the server answers. */
export async function send<T = unknown>(req: Pick<WriteReq, "method" | "path" | "body"> & { optimistic?: LocalChange[] }, ctx: ToolContext): Promise<T> {
  const local = req.optimistic?.length ? mirror.local(req.optimistic) : null;
  try {
    const out = await data.write<T>(req.method, req.path, req.body, { agent: ctx.caller?.name });
    local?.done();
    return out;
  } catch (e) {
    local?.undo();
    throw e;
  }
}

export function optStr(v: unknown, name: string): string | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string") throw new Error(`${name} must be a string`);
  return v;
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** "YYYY-MM-DD", "" (clear → null) or undefined. */
export function optDay(v: unknown, name: string): string | null | undefined {
  const s = optStr(v, name)?.trim();
  if (s === undefined) return undefined;
  if (s === "") return null;
  if (!ISO_DAY.test(s) || Number.isNaN(Date.parse(s))) throw new Error(`${name} must be a date "YYYY-MM-DD" (got ${JSON.stringify(s)})`);
  return s;
}

export function oneOf<T extends string>(v: unknown, name: string, allowed: readonly T[]): T | undefined {
  if (v === undefined || v === null) return undefined;
  if (!allowed.includes(v as T)) throw new Error(`${name} must be one of ${allowed.join(", ")}`);
  return v as T;
}
