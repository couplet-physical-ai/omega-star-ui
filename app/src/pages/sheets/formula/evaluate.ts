// Evaluates a parsed formula against sheet data supplied by a host (the Engine).
import { FUNCTIONS, type FnCtx } from "./functions";
import type { Node } from "./parser";
import { cellValue, isRange, STRIDE, type RangeRef, type SheetData } from "./range";
import { err, isError, type CellError, type Value } from "./types";
import { compareValues, toNumber, toText } from "./values";

export interface EvalHost {
  /** Resolves a sheet name (case-insensitive); undefined when there is no such sheet. */
  resolveSheet(name: string): SheetData | undefined;
  today(): Date;
}

function arithmetic(op: string, a: Value, b: Value): Value {
  if (isError(a)) return a;
  if (isError(b)) return b;
  if (op === "&") return toText(a) + toText(b);
  switch (op) {
    case "=":
      return compareValues(a, b) === 0;
    case "<>":
      return compareValues(a, b) !== 0;
    case "<":
      return compareValues(a, b) < 0;
    case ">":
      return compareValues(a, b) > 0;
    case "<=":
      return compareValues(a, b) <= 0;
    case ">=":
      return compareValues(a, b) >= 0;
  }
  const x = toNumber(a);
  if (isError(x)) return x;
  const y = toNumber(b);
  if (isError(y)) return y;
  let r: number;
  switch (op) {
    case "+":
      r = x + y;
      break;
    case "-":
      r = x - y;
      break;
    case "*":
      r = x * y;
      break;
    case "/":
      if (y === 0) return err("#DIV/0!");
      r = x / y;
      break;
    case "^":
      if (x === 0 && y === 0) return err("#NUM!");
      if (x === 0 && y < 0) return err("#DIV/0!");
      r = x ** y;
      break;
    default:
      return err("#ERROR!");
  }
  return Number.isFinite(r) ? r : err("#NUM!");
}

class Evaluator implements FnCtx {
  private readonly host: EvalHost;
  private readonly sheet: SheetData;

  constructor(host: EvalHost, sheet: SheetData) {
    this.host = host;
    this.sheet = sheet;
  }

  private sheetOf(name: string | null): SheetData | undefined {
    return name === null ? this.sheet : this.host.resolveSheet(name);
  }

  today(): Date {
    return this.host.today();
  }

  ev(n: Node): Value | RangeRef {
    switch (n.t) {
      case "num":
      case "str":
      case "bool":
        return n.v;
      case "err":
        return err(n.v);
      case "missing":
        return null;
      case "name":
        return err("#NAME?");
      case "ref": {
        const sh = this.sheetOf(n.sheet);
        if (!sh) return err("#REF!");
        const c = sh.cells.get(n.row * STRIDE + n.col);
        return c ? c.value : null;
      }
      case "range": {
        const sh = this.sheetOf(n.sheet);
        if (!sh) return err("#REF!");
        return { kind: "range", sheet: sh, r1: n.r1, c1: n.c1, r2: n.r2, c2: n.c2 };
      }
      case "neg": {
        const x = toNumber(this.scalar(n.e));
        if (isError(x)) return x;
        return x === 0 ? 0 : -x;
      }
      case "pct": {
        const x = toNumber(this.scalar(n.e));
        return isError(x) ? x : x / 100;
      }
      case "bin":
        return arithmetic(n.op, this.scalar(n.l), this.scalar(n.r));
      case "call": {
        const fn = FUNCTIONS[n.name];
        if (!fn) return err("#NAME?");
        return fn(n.args, this);
      }
    }
  }

  /** A range where a single value is expected: a 1x1 range yields its value, anything larger is #VALUE!. */
  scalar(n: Node): Value {
    const v = this.ev(n);
    if (!isRange(v)) return v;
    if (v.r1 === v.r2 && v.c1 === v.c2) return cellValue(v.sheet, v.r1, v.c1);
    return err("#VALUE!");
  }

  asRange(n: Node): RangeRef | CellError {
    if (n.t === "ref") {
      const sh = this.sheetOf(n.sheet);
      if (!sh) return err("#REF!");
      return { kind: "range", sheet: sh, r1: n.row, c1: n.col, r2: n.row, c2: n.col };
    }
    const v = this.ev(n);
    if (isRange(v) || isError(v)) return v;
    return err("#VALUE!");
  }
}

/**
 * Evaluates a formula AST for a cell on `sheet`. Never throws: unexpected failures (e.g. absurdly deep
 * nesting) become #ERROR!. A blank result becomes 0, as in Excel (=A1 with A1 empty shows 0).
 */
export function evaluateFormula(ast: Node, host: EvalHost, sheet: SheetData): Value {
  try {
    const v = new Evaluator(host, sheet).scalar(ast);
    if (v === null) return 0;
    if (typeof v === "number" && !Number.isFinite(v)) return err("#NUM!");
    return v;
  } catch {
    return err("#ERROR!");
  }
}
