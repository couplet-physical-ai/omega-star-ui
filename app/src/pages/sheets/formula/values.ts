// Literal parsing, display formatting and the coercion / comparison rules used by operators.
import { err, isError, type CellError, type Value } from "./types";

const PLAIN_NUM = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;
const GROUPED_NUM = /^[+-]?\d{1,3}(?:,\d{3})+(?:\.\d*)?$/;

/** Parses "12", " -1.5e3 ", "12%", "1,234.5". Returns null when `s` is not a number. */
export function parseNumber(s: string): number | null {
  let t = s.trim();
  if (!t) return null;
  let pct = false;
  if (t.endsWith("%")) {
    pct = true;
    t = t.slice(0, -1).trimEnd();
  }
  let n: number;
  if (PLAIN_NUM.test(t)) n = Number(t);
  else if (GROUPED_NUM.test(t)) n = Number(t.replace(/,/g, ""));
  else return null;
  if (!Number.isFinite(n)) return null;
  return pct ? n / 100 : n;
}

/** Parses the raw text of a non-formula cell. */
export function parseLiteral(raw: string): Value {
  if (raw === "") return null;
  if (raw[0] === "'") return raw.slice(1);
  const t = raw.trim();
  if (!t) return null;
  const n = parseNumber(t);
  if (n !== null) return n;
  const up = t.toUpperCase();
  if (up === "TRUE") return true;
  if (up === "FALSE") return false;
  return raw;
}

function trimZeros(s: string): string {
  if (!s.includes(".")) return s;
  s = s.replace(/0+$/, "");
  return s.endsWith(".") ? s.slice(0, -1) : s;
}

/** Formats a number with at most `sig` significant digits, Excel "General" style. */
export function formatNumber(x: number, sig = 10): string {
  if (Number.isNaN(x)) return "#NUM!";
  if (!Number.isFinite(x)) return "#NUM!";
  if (x === 0) return "0";
  const ax = Math.abs(x);
  if (ax >= 1e15 || ax < 1e-9) {
    const [m, e] = x.toExponential(sig - 1).split("e");
    const exp = Number(e);
    return `${trimZeros(m)}E${exp < 0 ? "-" : "+"}${String(Math.abs(exp)).padStart(2, "0")}`;
  }
  if (Number.isInteger(x)) return String(x);
  const p = Number(x.toPrecision(sig));
  if (p === 0) return "0";
  let s = String(p);
  if (s.includes("e")) {
    const digits = Math.min(100, Math.max(0, sig - 1 - Math.floor(Math.log10(Math.abs(p)))));
    s = trimZeros(p.toFixed(digits));
  }
  return s;
}

export function formatValue(v: Value): string {
  if (v === null) return "";
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  if (typeof v === "number") return formatNumber(v, 10);
  if (typeof v === "string") return v;
  return v.error;
}

export function isFormula(raw: string): boolean {
  return raw.length > 1 && raw[0] === "=";
}

/** Text conversion used by & and CONCAT (15 significant digits, like Excel). Caller handles errors. */
export function toText(v: Value): string {
  if (v === null) return "";
  if (typeof v === "string") return v;
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  if (typeof v === "number") return formatNumber(v, 15);
  return v.error;
}

/** Arithmetic coercion: blank -> 0, booleans -> 1/0, numeric strings parse, other text -> #VALUE!. */
export function toNumber(v: Value): number | CellError {
  if (typeof v === "number") return v;
  if (v === null) return 0;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (typeof v === "string") {
    const n = parseNumber(v);
    return n === null ? err("#VALUE!") : n;
  }
  return v;
}

/** Logical coercion used by IF / AND / OR / NOT. */
export function toBool(v: Value): boolean | CellError {
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return v !== 0;
  if (v === null) return false;
  if (typeof v === "string") {
    const up = v.trim().toUpperCase();
    if (up === "TRUE") return true;
    if (up === "FALSE") return false;
    return err("#VALUE!");
  }
  return v;
}

/** Numbers equal to 15 significant digits (so 0.1+0.2 = 0.3, like Excel). */
export function numEquals(a: number, b: number): boolean {
  if (a === b) return true;
  return Number(a.toPrecision(15)) === Number(b.toPrecision(15));
}

function rank(v: number | string | boolean): number {
  return typeof v === "number" ? 0 : typeof v === "string" ? 1 : 2;
}

/**
 * Excel comparison: numbers < strings < booleans; strings case-insensitive;
 * a blank takes the "zero" of the other side's type (0, "", FALSE). Errors must be handled by the caller.
 */
export function compareValues(a: Value, b: Value): number {
  if (isError(a) || isError(b)) return 0;
  let x = a;
  let y = b;
  if (x === null) x = y === null ? 0 : typeof y === "string" ? "" : typeof y === "boolean" ? false : 0;
  if (y === null) y = typeof x === "string" ? "" : typeof x === "boolean" ? false : 0;
  const rx = rank(x as number | string | boolean);
  const ry = rank(y as number | string | boolean);
  if (rx !== ry) return rx < ry ? -1 : 1;
  if (typeof x === "number") {
    const yn = y as number;
    if (numEquals(x, yn)) return 0;
    return x < yn ? -1 : 1;
  }
  if (typeof x === "string") {
    const lx = x.toLowerCase();
    const ly = (y as string).toLowerCase();
    return lx < ly ? -1 : lx > ly ? 1 : 0;
  }
  return Number(x) - Number(y as boolean);
}
