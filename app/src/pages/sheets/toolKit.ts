// Argument parsing, tab lookup and per-key locking the sheet page tools share
// (mfgTools, inventoryTools, ordersTools, inboundTools).

import type { ToolContext } from "../tools";
import type { Tab } from "../../omega/types";

export type Args = Record<string, unknown>;

export function optString(args: Args, name: string): string | undefined {
  const v = args[name];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string") throw new Error(`${name} must be a string`);
  return v;
}

export function optNumber(v: unknown, name: string): number | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v.replace(/,/g, "").trim()) : NaN;
  if (!Number.isFinite(n)) throw new Error(`${name} must be a number`);
  return n;
}

export function limitOf(args: Args, def: number, max: number): number {
  const n = optNumber(args.limit, "limit");
  if (n === undefined) return def;
  if (!Number.isInteger(n) || n < 1) throw new Error("limit must be a whole number ≥ 1");
  return Math.min(n, max);
}

export async function readTab(ctx: ToolContext, kind: string, title: string, args: Args): Promise<Tab> {
  const t = await ctx.findTab(kind, optString(args, "tab"));
  if (!t) throw new Error(`No ${title} tab is open; open one with omega_open_page {"kind": "${kind}"}`);
  return t;
}

export const writeTab = (ctx: ToolContext, kind: string, args: Args) => ctx.ensureTab(kind, optString(args, "tab"));

/** One read-modify-write at a time per key, so parallel tool calls don't lose each other's edits. */
const locks = new Map<string, Promise<unknown>>();
export function locked<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(key) ?? Promise.resolve();
  const p = prev.then(fn, fn);
  locks.set(key, p);
  const done = () => {
    if (locks.get(key) === p) locks.delete(key);
  };
  p.then(done, done);
  return p;
}
