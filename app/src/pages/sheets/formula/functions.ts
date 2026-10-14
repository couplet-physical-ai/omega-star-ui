// Built-in spreadsheet functions. Each receives its argument AST nodes so it can evaluate lazily
// (IF, IFERROR) or treat references as ranges (aggregates ignore text/booleans inside references).
import type { Node } from "./parser";
import { cellValue, forEachCell, isRange, scanValues, STRIDE, type RangeRef } from "./range";
import { err, isError, type CellError, type Value } from "./types";
import { numEquals, parseNumber, toBool, toNumber, toText } from "./values";

export interface FnCtx {
  ev(n: Node): Value | RangeRef;
  scalar(n: Node): Value;
  /** A reference or range argument as a range; #VALUE! for anything else, #REF! for an unknown sheet. */
  asRange(n: Node): RangeRef | CellError;
  today(): Date;
}

export type Fn = (args: Node[], ctx: FnCtx) => Value;

const VALUE = err("#VALUE!");

function arity(args: Node[], min: number, max: number): boolean {
  return args.length >= min && args.length <= max;
}

/**
 * Collects the numbers for SUM/AVERAGE/MIN/MAX/... Inside ranges and references only numbers count
 * (text, booleans, blanks ignored; errors propagate). Direct scalar arguments are coerced ("3" -> 3, TRUE -> 1).
 */
function collectNumbers(args: Node[], ctx: FnCtx): number[] | CellError {
  const out: number[] = [];
  const st: { e: CellError | null } = { e: null };
  for (const a of args) {
    if (a.t === "missing") continue;
    const v = ctx.ev(a);
    if (isRange(v)) {
      scanValues(v, (x) => {
        if (typeof x === "number") out.push(x);
        else if (isError(x)) {
          st.e = x;
          return true;
        }
      });
      if (st.e) return st.e;
    } else if (a.t === "ref") {
      if (typeof v === "number") out.push(v);
      else if (isError(v)) return v;
    } else {
      if (isError(v)) return v;
      if (v === null) continue;
      const n = toNumber(v);
      if (isError(n)) return n;
      out.push(n);
    }
  }
  return out;
}

function numArg(n: Node, ctx: FnCtx): number | CellError {
  return toNumber(ctx.scalar(n));
}

function textArg(n: Node, ctx: FnCtx): string | CellError {
  const v = ctx.scalar(n);
  return isError(v) ? v : toText(v);
}

function finite(x: number): Value {
  return Number.isFinite(x) ? x : err("#NUM!");
}

/** Half away from zero, negative digits allowed; guards against binary noise (1.005 -> 1.01). */
export function roundHalfAway(x: number, digits: number): number {
  const d = Math.trunc(digits);
  const ax = Math.abs(x);
  let r: number;
  if (d >= 0) {
    const f = 10 ** d;
    const scaled = Number((ax * f).toPrecision(15));
    r = Math.floor(scaled + 0.5) / f;
  } else {
    const f = 10 ** -d;
    const scaled = Number((ax / f).toPrecision(15));
    r = Math.floor(scaled + 0.5) * f;
  }
  r = Number(r.toPrecision(15));
  return x < 0 && r !== 0 ? -r : r;
}

// ---- criteria (SUMIF / COUNTIF) ----

function escapeRe(ch: string): string {
  return ch.replace(/[.*+?^${}()|[\]\\/-]/g, "\\$&");
}

/** Excel wildcard pattern: * any run, ? one char, ~ escapes * ? ~. Case-insensitive, whole-string. */
export function wildcardRegex(p: string): RegExp {
  let out = "";
  for (let i = 0; i < p.length; i++) {
    const ch = p[i];
    if (ch === "~" && i + 1 < p.length && "*?~".includes(p[i + 1])) {
      out += escapeRe(p[i + 1]);
      i++;
    } else if (ch === "*") out += "[\\s\\S]*";
    else if (ch === "?") out += "[\\s\\S]";
    else out += escapeRe(ch);
  }
  return new RegExp("^" + out + "$", "i");
}

function looseNumEq(v: Value, n: number): boolean {
  if (typeof v === "number") return numEquals(v, n);
  if (typeof v === "string") {
    const p = parseNumber(v);
    return p !== null && numEquals(p, n);
  }
  return false;
}

function isBlank(v: Value): boolean {
  return v === null || v === "";
}

/** Builds a predicate from a SUMIF/COUNTIF criterion such as 5, ">5", "<>x", "=x", "a*", ">=2.5". */
export function makeCriterion(c: Exclude<Value, CellError>): (v: Value) => boolean {
  if (typeof c === "number") return (v) => looseNumEq(v, c);
  if (typeof c === "boolean") return (v) => v === c;
  const s = c ?? "";
  const m = /^(<=|>=|<>|=|<|>)?([\s\S]*)$/.exec(s)!;
  const op = m[1] ?? "";
  const operand = m[2];
  if (operand === "") {
    if (op === "" || op === "=") return isBlank;
    if (op === "<>") return (v) => !isBlank(v);
    return () => false;
  }
  const num = parseNumber(operand);
  if (num !== null) {
    switch (op) {
      case "":
      case "=":
        return (v) => looseNumEq(v, num);
      case "<>":
        return (v) => !looseNumEq(v, num);
      case "<":
        return (v) => typeof v === "number" && v < num;
      case "<=":
        return (v) => typeof v === "number" && (v < num || numEquals(v, num));
      case ">":
        return (v) => typeof v === "number" && v > num && !numEquals(v, num);
      default:
        return (v) => typeof v === "number" && v >= num;
    }
  }
  const up = operand.toUpperCase();
  if (up === "TRUE" || up === "FALSE") {
    const b = up === "TRUE";
    if (op === "" || op === "=") return (v) => v === b;
    if (op === "<>") return (v) => v !== b;
    return () => false;
  }
  if (op === "" || op === "=") {
    const re = wildcardRegex(operand);
    return (v) => typeof v === "string" && re.test(v);
  }
  if (op === "<>") {
    const re = wildcardRegex(operand);
    return (v) => !(typeof v === "string" && re.test(v));
  }
  const lo = operand.toLowerCase();
  return (v) => {
    if (typeof v !== "string") return false;
    const x = v.toLowerCase();
    if (op === "<") return x < lo;
    if (op === "<=") return x <= lo;
    if (op === ">") return x > lo;
    return x >= lo;
  };
}

function conditional(args: Node[], ctx: FnCtx, sum: boolean): Value {
  if (!arity(args, 2, sum ? 3 : 2)) return VALUE;
  const range = ctx.asRange(args[0]);
  if (isError(range)) return range;
  const cv = ctx.scalar(args[1]);
  if (isError(cv)) return cv;
  let target = range;
  if (args.length === 3 && args[2].t !== "missing") {
    const t = ctx.asRange(args[2]);
    if (isError(t)) return t;
    target = t;
  }
  const test = makeCriterion(cv);
  const st: { total: number; e: CellError | null } = { total: 0, e: null };
  // Iteration is normally clamped to the used bounds; when blanks match, extend it so the sum range's own
  // used area is covered too, and count the blank positions beyond for COUNTIF.
  let scan = range;
  const blanksMatch = test(null);
  if (blanksMatch) {
    const rEnd = Math.min(range.r2, Math.max(range.sheet.usedRows() - 1, range.r1 + target.sheet.usedRows() - 1 - target.r1));
    const cEnd = Math.min(range.c2, Math.max(range.sheet.usedCols() - 1, range.c1 + target.sheet.usedCols() - 1 - target.c1));
    if (!sum) {
      const full = (range.r2 - range.r1 + 1) * (range.c2 - range.c1 + 1);
      const seen = Math.max(0, rEnd - range.r1 + 1) * Math.max(0, cEnd - range.c1 + 1);
      st.total += full - seen;
    }
    scan = { ...range, r2: rEnd, c2: cEnd };
  }
  forEachCell(scan, (v, row, col) => {
    if (!test(v)) return;
    if (!sum) {
      st.total++;
      return;
    }
    const x = cellValue(target.sheet, target.r1 + (row - range.r1), target.c1 + (col - range.c1));
    if (typeof x === "number") st.total += x;
    else if (isError(x)) {
      st.e = x;
      return true;
    }
  }, !blanksMatch);
  return st.e ?? st.total;
}

function lookupEquals(a: Value, b: Value): boolean {
  if (typeof a === "number") return typeof b === "number" && numEquals(a, b);
  if (typeof a === "string") return typeof b === "string" && a.toLowerCase() === b.toLowerCase();
  if (typeof a === "boolean") return a === b;
  return false;
}

function serialDay(d: Date): number {
  return Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(1899, 11, 30)) / 86400000);
}

function logical(args: Node[], ctx: FnCtx, isAnd: boolean): Value {
  if (args.length === 0) return VALUE;
  let seen = false;
  let acc = isAnd;
  const st: { e: CellError | null } = { e: null };
  const take = (b: boolean) => {
    seen = true;
    acc = isAnd ? acc && b : acc || b;
  };
  for (const a of args) {
    const v = ctx.ev(a);
    if (isRange(v)) {
      scanValues(v, (x) => {
        if (isError(x)) {
          st.e = x;
          return true;
        }
        if (typeof x === "number" || typeof x === "boolean") take(toBool(x) as boolean);
      });
      if (st.e) return st.e;
    } else if (a.t === "ref") {
      if (isError(v)) return v;
      if (typeof v === "number" || typeof v === "boolean") take(toBool(v) as boolean);
    } else {
      if (a.t === "missing") continue;
      const b = toBool(v);
      if (isError(b)) return b;
      take(b);
    }
  }
  return seen ? acc : VALUE;
}

function textFn(f: (s: string) => Value): Fn {
  return (args, ctx) => {
    if (args.length !== 1) return VALUE;
    const s = textArg(args[0], ctx);
    return isError(s) ? s : f(s);
  };
}

function isFn(pred: (v: Value) => boolean): Fn {
  return (args, ctx) => {
    if (args.length !== 1) return VALUE;
    const v = ctx.ev(args[0]);
    return pred(isRange(v) ? cellValue(v.sheet, v.r1, v.c1) : v);
  };
}

function concat(args: Node[], ctx: FnCtx): Value {
  let s = "";
  const st: { e: CellError | null } = { e: null };
  for (const a of args) {
    const v = ctx.ev(a);
    if (isRange(v)) {
      forEachCell(v, (x) => {
        if (isError(x)) {
          st.e = x;
          return true;
        }
        s += toText(x);
      });
      if (st.e) return st.e;
    } else {
      if (isError(v)) return v;
      s += toText(v);
    }
  }
  return s;
}

export const FUNCTIONS: Record<string, Fn> = {
  SUM(args, ctx) {
    const xs = collectNumbers(args, ctx);
    if (isError(xs)) return xs;
    let t = 0;
    for (const x of xs) t += x;
    return finite(t);
  },
  PRODUCT(args, ctx) {
    const xs = collectNumbers(args, ctx);
    if (isError(xs)) return xs;
    let t = 1;
    for (const x of xs) t *= x;
    return xs.length ? finite(t) : 0;
  },
  AVERAGE(args, ctx) {
    const xs = collectNumbers(args, ctx);
    if (isError(xs)) return xs;
    if (xs.length === 0) return err("#DIV/0!");
    let t = 0;
    for (const x of xs) t += x;
    return finite(t / xs.length);
  },
  MIN(args, ctx) {
    const xs = collectNumbers(args, ctx);
    if (isError(xs)) return xs;
    if (xs.length === 0) return 0;
    let m = Infinity;
    for (const x of xs) if (x < m) m = x;
    return m;
  },
  MAX(args, ctx) {
    const xs = collectNumbers(args, ctx);
    if (isError(xs)) return xs;
    if (xs.length === 0) return 0;
    let m = -Infinity;
    for (const x of xs) if (x > m) m = x;
    return m;
  },
  MEDIAN(args, ctx) {
    const xs = collectNumbers(args, ctx);
    if (isError(xs)) return xs;
    if (xs.length === 0) return err("#NUM!");
    xs.sort((a, b) => a - b);
    const mid = xs.length >> 1;
    return xs.length % 2 ? xs[mid] : (xs[mid - 1] + xs[mid]) / 2;
  },
  COUNT(args, ctx) {
    let n = 0;
    for (const a of args) {
      if (a.t === "missing") continue;
      const v = ctx.ev(a);
      if (isRange(v)) {
        scanValues(v, (x) => {
          if (typeof x === "number") n++;
        });
      } else if (a.t === "ref") {
        if (typeof v === "number") n++;
      } else if (typeof v === "number" || typeof v === "boolean" || (typeof v === "string" && parseNumber(v) !== null)) {
        n++;
      }
    }
    return n;
  },
  COUNTA(args, ctx) {
    let n = 0;
    for (const a of args) {
      if (a.t === "missing") continue;
      const v = ctx.ev(a);
      if (isRange(v)) {
        scanValues(v, (x) => {
          if (x !== null) n++;
        });
      } else if (a.t === "ref") {
        if (v !== null) n++;
      } else n++;
    }
    return n;
  },
  IF(args, ctx) {
    if (!arity(args, 2, 3)) return VALUE;
    const c = toBool(ctx.scalar(args[0]));
    if (isError(c)) return c;
    if (c) return ctx.scalar(args[1]);
    return args.length === 3 ? ctx.scalar(args[2]) : false;
  },
  IFERROR(args, ctx) {
    if (args.length !== 2) return VALUE;
    const v = ctx.scalar(args[0]);
    return isError(v) ? ctx.scalar(args[1]) : v;
  },
  AND: (args, ctx) => logical(args, ctx, true),
  OR: (args, ctx) => logical(args, ctx, false),
  NOT(args, ctx) {
    if (args.length !== 1) return VALUE;
    const b = toBool(ctx.scalar(args[0]));
    return isError(b) ? b : !b;
  },
  TRUE: (args) => (args.length ? VALUE : true),
  FALSE: (args) => (args.length ? VALUE : false),
  ROUND(args, ctx) {
    if (!arity(args, 1, 2)) return VALUE;
    const x = numArg(args[0], ctx);
    if (isError(x)) return x;
    const d = args.length > 1 ? numArg(args[1], ctx) : 0;
    if (isError(d)) return d;
    return finite(roundHalfAway(x, d));
  },
  ABS(args, ctx) {
    if (args.length !== 1) return VALUE;
    const x = numArg(args[0], ctx);
    return isError(x) ? x : Math.abs(x);
  },
  INT(args, ctx) {
    if (args.length !== 1) return VALUE;
    const x = numArg(args[0], ctx);
    return isError(x) ? x : Math.floor(x);
  },
  MOD(args, ctx) {
    if (args.length !== 2) return VALUE;
    const x = numArg(args[0], ctx);
    if (isError(x)) return x;
    const y = numArg(args[1], ctx);
    if (isError(y)) return y;
    if (y === 0) return err("#DIV/0!");
    return finite(x - y * Math.floor(x / y));
  },
  SQRT(args, ctx) {
    if (args.length !== 1) return VALUE;
    const x = numArg(args[0], ctx);
    if (isError(x)) return x;
    return x < 0 ? err("#NUM!") : Math.sqrt(x);
  },
  CONCAT: concat,
  CONCATENATE: concat,
  LEN: textFn((s) => s.length),
  UPPER: textFn((s) => s.toUpperCase()),
  LOWER: textFn((s) => s.toLowerCase()),
  TRIM: textFn((s) => s.trim().replace(/ {2,}/g, " ")),
  ISBLANK: isFn((v) => v === null),
  ISERROR: isFn((v) => isError(v)),
  ISNUMBER: isFn((v) => typeof v === "number"),
  ISTEXT: isFn((v) => typeof v === "string"),
  SUMIF: (args, ctx) => conditional(args, ctx, true),
  COUNTIF: (args, ctx) => conditional(args, ctx, false),
  /**
   * VLOOKUP(value, range, col_index, [range_lookup]).
   * NOTE: always an exact match — range_lookup is evaluated (errors propagate) but otherwise ignored, so an
   * omitted or TRUE range_lookup also does an exact match (no approximate / sorted lookup). Text compares
   * case-insensitively without wildcards. #N/A when not found, #VALUE! for col_index < 1, #REF! past the range width.
   */
  VLOOKUP(args, ctx) {
    if (!arity(args, 3, 4)) return VALUE;
    const needle = ctx.scalar(args[0]);
    if (isError(needle)) return needle;
    const range = ctx.asRange(args[1]);
    if (isError(range)) return range;
    const ci = numArg(args[2], ctx);
    if (isError(ci)) return ci;
    if (args.length === 4 && args[3].t !== "missing") {
      const rl = ctx.scalar(args[3]);
      if (isError(rl)) return rl;
    }
    const idx = Math.trunc(ci);
    if (idx < 1) return VALUE;
    if (idx > range.c2 - range.c1 + 1) return err("#REF!");
    const sh = range.sheet;
    const last = Math.min(range.r2, sh.usedRows() - 1);
    for (let row = range.r1; row <= last; row++) {
      const c = sh.cells.get(row * STRIDE + range.c1);
      if (c && lookupEquals(needle, c.value)) return cellValue(sh, row, range.c1 + idx - 1);
    }
    return err("#N/A");
  },
  /** Excel serial date (days since 1899-12-30) of the local date. */
  TODAY(args, ctx) {
    if (args.length) return VALUE;
    return serialDay(ctx.today());
  },
  NOW(args, ctx) {
    if (args.length) return VALUE;
    const d = ctx.today();
    const secs = d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds() + d.getMilliseconds() / 1000;
    return serialDay(d) + secs / 86400;
  },
};

