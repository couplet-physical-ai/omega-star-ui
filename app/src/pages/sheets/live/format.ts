// Formatting and small value helpers the live sheet pages (Inventory, Inbound, Manufacturing) share.

import type { Json } from "../../../omega/data";
import type { PageRef } from "../../../omega/types";

const qtyFmt = new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 });
const dateFmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });
const stampFmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });

export const fmtQty = (n: number | null | undefined) => (n === null || n === undefined || !Number.isFinite(n) ? "—" : qtyFmt.format(n));

const valid = (iso: string | null | undefined): iso is string => !!iso && Number.isFinite(Date.parse(iso));

export const fmtDate = (iso: string | null | undefined) => (valid(iso) ? dateFmt.format(new Date(iso)) : "—");
export const fmtStamp = (iso: string | null | undefined) => (valid(iso) ? stampFmt.format(new Date(iso)) : "—");

const UNITS: [number, string][] = [
  [60, "min"],
  [36 * 60, "h"],
];

/** "just now", "12 min ago", "5 h ago", "3 d ago"; "—" without a time. */
export function relTime(iso: string | null | undefined, now = Date.now()): string {
  if (!valid(iso)) return "—";
  const s = Math.max(0, (now - Date.parse(iso)) / 1000);
  if (s < 90) return "just now";
  const m = s / 60;
  if (m < UNITS[0][0]) return `${Math.round(m)} min ago`;
  if (m < UNITS[1][0]) return `${Math.round(m / 60)} h ago`;
  return `${Math.round(m / 1440)} d ago`;
}

/** A duration between two times as "3 d 4 h" / "5 h 10 min" / "12 min". */
export function fmtSpan(from: string | null | undefined, to: string | null | undefined, now = Date.now()): string {
  if (!valid(from)) return "—";
  const end = valid(to) ? Date.parse(to) : now;
  const min = Math.max(0, Math.round((end - Date.parse(from)) / 60000));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 48) return `${h} h ${min % 60} min`;
  return `${Math.floor(h / 24)} d ${h % 24} h`;
}

/** A number from a JSON attr (numbers or numeric strings); null otherwise. */
export function numAttr(v: Json | undefined): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string" || v.trim() === "") return null;
  const n = Number(v.replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

export const textAttr = (v: Json | undefined): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

/** Entity kinds the os.entity page opens (singular). */
export type EntityType = "part" | "part_revision" | "serial" | "lot" | "site" | "installed_asset" | "ncr" | "fault" | "work_order" | "commissioning" | "location" | "person";

/** The entity detail page for one Omegastar row. */
export const entityPage = (type: EntityType, id: string): PageRef => ({ kind: "os.entity", params: { type, id } });

/** Case-insensitive "every word appears in one of the texts". */
export function matchesWords(q: string, ...texts: (string | null | undefined)[]): boolean {
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = texts.filter(Boolean).join("\u0001").toLowerCase();
  return words.every((w) => hay.includes(w));
}

const collator = new Intl.Collator("en-US", { numeric: true, sensitivity: "base" });

/** Compare two sort values: numbers numerically (nulls last), text with a numeric-aware collator. */
export function compareValues(a: string | number | null, b: string | number | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return collator.compare(String(a), String(b));
}

const csvField = (v: string | number | null) => {
  const s = v === null ? "" : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
/** A table (header row first) as CSV text. */
export const csvOf = (rows: (string | number | null)[][]) => rows.map((r) => r.map(csvField).join(",")).join("\r\n") + "\r\n";
