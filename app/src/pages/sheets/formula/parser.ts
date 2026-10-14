// Recursive-descent parser producing a small AST. Precedence (low -> high), as in Excel:
// comparisons, &, + -, * /, ^ (left-assoc), postfix %, unary - +, then ranges / primaries.
import { lex, type Tok } from "./lexer";
import { MAX_COLS, MAX_ROWS, type ErrorCode } from "./types";

export type Node =
  | { t: "num"; v: number }
  | { t: "str"; v: string }
  | { t: "bool"; v: boolean }
  | { t: "err"; v: ErrorCode }
  /** sheet: null = the formula's own sheet */
  | { t: "ref"; sheet: string | null; row: number; col: number }
  /** inclusive, normalised (r1<=r2, c1<=c2); whole columns/rows extend to the sheet limits */
  | { t: "range"; sheet: string | null; r1: number; c1: number; r2: number; c2: number }
  | { t: "neg"; e: Node }
  | { t: "pct"; e: Node }
  | { t: "bin"; op: string; l: Node; r: Node }
  | { t: "call"; name: string; args: Node[] }
  | { t: "name"; v: string }
  | { t: "missing" };

class SyntaxError_ extends Error {}

const CMP = new Set(["=", "<>", "<", ">", "<=", ">="]);

class Parser {
  private i = 0;
  private readonly toks: Tok[];
  constructor(toks: Tok[]) {
    this.toks = toks;
  }

  parse(): Node {
    const n = this.compare();
    if (this.i < this.toks.length) throw new SyntaxError_();
    return n;
  }

  private peek(): Tok | undefined {
    return this.toks[this.i];
  }

  private opIs(...ops: string[]): string | null {
    const t = this.toks[this.i];
    if (t && t.k === "op" && ops.includes(t.v)) return t.v;
    return null;
  }

  private expect(k: Tok["k"]): Tok {
    const t = this.toks[this.i];
    if (!t || t.k !== k) throw new SyntaxError_();
    this.i++;
    return t;
  }

  private compare(): Node {
    let l = this.concat();
    for (;;) {
      const t = this.peek();
      if (t && t.k === "op" && CMP.has(t.v)) {
        this.i++;
        l = { t: "bin", op: t.v, l, r: this.concat() };
      } else return l;
    }
  }

  private concat(): Node {
    let l = this.additive();
    while (this.opIs("&")) {
      this.i++;
      l = { t: "bin", op: "&", l, r: this.additive() };
    }
    return l;
  }

  private additive(): Node {
    let l = this.multiplicative();
    let op: string | null;
    while ((op = this.opIs("+", "-"))) {
      this.i++;
      l = { t: "bin", op, l, r: this.multiplicative() };
    }
    return l;
  }

  private multiplicative(): Node {
    let l = this.power();
    let op: string | null;
    while ((op = this.opIs("*", "/"))) {
      this.i++;
      l = { t: "bin", op, l, r: this.power() };
    }
    return l;
  }

  private power(): Node {
    let l = this.postfix();
    while (this.opIs("^")) {
      this.i++;
      l = { t: "bin", op: "^", l, r: this.postfix() };
    }
    return l;
  }

  private postfix(): Node {
    let e = this.unary();
    while (this.opIs("%")) {
      this.i++;
      e = { t: "pct", e };
    }
    return e;
  }

  private unary(): Node {
    const op = this.opIs("-", "+");
    if (op) {
      this.i++;
      const e = this.unary();
      return op === "-" ? { t: "neg", e } : e;
    }
    return this.primary();
  }

  private primary(): Node {
    const t = this.peek();
    if (!t) throw new SyntaxError_();
    this.i++;
    switch (t.k) {
      case "num":
        return { t: "num", v: t.v };
      case "str":
        return { t: "str", v: t.v };
      case "bool":
        return { t: "bool", v: t.v };
      case "err":
        return { t: "err", v: t.v };
      case "name":
        return { t: "name", v: t.v };
      case "(": {
        const e = this.compare();
        this.expect(")");
        return e;
      }
      case "func":
        return this.call(t.v);
      case "sheet":
        return this.reference(t.v, this.next());
      case "cell":
      case "cols":
      case "rows":
        return this.reference(null, t);
      default:
        throw new SyntaxError_();
    }
  }

  private next(): Tok {
    const t = this.toks[this.i++];
    if (!t) throw new SyntaxError_();
    return t;
  }

  private reference(sheet: string | null, t: Tok): Node {
    if (t.k === "cols") {
      return { t: "range", sheet, r1: 0, r2: MAX_ROWS - 1, c1: Math.min(t.c1, t.c2), c2: Math.max(t.c1, t.c2) };
    }
    if (t.k === "rows") {
      return { t: "range", sheet, c1: 0, c2: MAX_COLS - 1, r1: Math.min(t.r1, t.r2), r2: Math.max(t.r1, t.r2) };
    }
    if (t.k !== "cell") throw new SyntaxError_();
    if (this.peek()?.k !== ":") return { t: "ref", sheet, row: t.row, col: t.col };
    this.i++;
    let b = this.next();
    if (b.k === "sheet") {
      // Sheet1!A1:Sheet1!B2 — the second prefix must name the same sheet.
      if (sheet === null || b.v.toLowerCase() !== sheet.toLowerCase()) throw new SyntaxError_();
      b = this.next();
    }
    if (b.k !== "cell") throw new SyntaxError_();
    return {
      t: "range",
      sheet,
      r1: Math.min(t.row, b.row),
      r2: Math.max(t.row, b.row),
      c1: Math.min(t.col, b.col),
      c2: Math.max(t.col, b.col),
    };
  }

  private call(name: string): Node {
    this.expect("(");
    const args: Node[] = [];
    if (this.peek()?.k === ")") {
      this.i++;
      return { t: "call", name, args };
    }
    for (;;) {
      const t = this.peek();
      if (t && (t.k === "," || t.k === ")")) args.push({ t: "missing" });
      else args.push(this.compare());
      const sep = this.next();
      if (sep.k === ")") break;
      if (sep.k !== ",") throw new SyntaxError_();
    }
    return { t: "call", name, args };
  }
}

/** Parses formula text (with or without its leading "="). Returns null on a syntax error. */
export function parseFormula(raw: string): Node | null {
  const toks = lex(raw, raw.startsWith("=") ? 1 : 0);
  if (!toks || toks.length === 0) return null;
  try {
    return new Parser(toks).parse();
  } catch {
    return null;
  }
}
