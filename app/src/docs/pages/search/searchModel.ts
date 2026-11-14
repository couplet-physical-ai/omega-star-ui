// docs.search's state: the tab params (q, ds, label, author, after, in) to an API query, the searches you ran last
// (this machine, last 8), and highlight ranges to text runs.

import type { SearchQuery } from "../../data/types";

export type Updated = "" | "7d" | "30d" | "1y";
export type Where = "" | "title" | "body";

export interface SearchParams {
  q: string;
  ds: string;
  label: string;
  author: string;
  after: Updated;
  in: Where;
}

const UPDATED: Record<Exclude<Updated, "">, number> = { "7d": 7, "30d": 30, "1y": 365 };
const isUpdated = (v: string | undefined): v is Updated => v === "" || (!!v && Object.hasOwn(UPDATED, v));
const isWhere = (v: string | undefined): v is Where => v === "" || v === "title" || v === "body";

export function readParams(p: Record<string, string> | undefined): SearchParams {
  const x = p ?? {};
  return { q: x.q ?? "", ds: x.ds ?? "", label: x.label ?? "", author: x.author ?? "", after: isUpdated(x.after) ? x.after : "", in: isWhere(x.in) ? x.in : "" };
}

/** Filters other than the words and the space (what "Clear filters" clears). */
export const hasFilters = (p: SearchParams) => !!(p.label || p.author || p.after || p.in);

/** The start of the UTC day `days` ago: stable all day, so the query (and its cache key) is too. */
export function since(after: Updated, today: Date = new Date()): string | undefined {
  if (!after) return undefined;
  const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
  d.setUTCDate(d.getUTCDate() - UPDATED[after]);
  return d.toISOString();
}

export function toQuery(p: SearchParams, today?: Date): SearchQuery | null {
  const q = p.q.trim();
  if (!q) return null;
  return {
    q,
    ...(p.ds ? { space: p.ds } : {}),
    ...(p.label ? { label: p.label } : {}),
    ...(p.author ? { author: p.author } : {}),
    ...(p.after ? { updated_after: since(p.after, today) } : {}),
    ...(p.in ? { in: p.in } : {}),
  };
}

// ---------- recent searches ----------

const KEY = "omega-star.docs.searches.v1";
const KEEP = 8;

export function recentSearches(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, KEEP) : [];
  } catch {
    return [];
  }
}

export function rememberSearch(q: string): string[] {
  const w = q.trim();
  if (!w) return recentSearches();
  const next = [w, ...recentSearches().filter((x) => x.toLowerCase() !== w.toLowerCase())].slice(0, KEEP);
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* storage off: nothing kept */
  }
  return next;
}

export function forgetSearches() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* nothing kept */
  }
}

// ---------- highlights ----------

/** `text` cut at the highlight ranges ([start, end) in characters, as the server counts them). */
export function runs(text: string, ranges: readonly (readonly [number, number])[]): { text: string; hit: boolean }[] {
  const chars = Array.from(text);
  const on = new Array<boolean>(chars.length).fill(false);
  for (const [a, b] of ranges) for (let i = Math.max(0, a); i < Math.min(b, chars.length); i++) on[i] = true;
  const out: { text: string; hit: boolean }[] = [];
  chars.forEach((c, i) => {
    const last = out[out.length - 1];
    if (last && last.hit === on[i]) last.text += c;
    else out.push({ text: c, hit: on[i] });
  });
  return out;
}
