// Tokenizer for formula text. Tokens keep their source span so shiftFormula / renameSheet can
// rewrite only the reference tokens and leave the user's spacing and strings untouched.
import { nameToCol } from "./a1";
import { MAX_COLS, MAX_ROWS, type ErrorCode } from "./types";

interface Span {
  /** start offset in the source (inclusive) */
  s: number;
  /** end offset in the source (exclusive) */
  e: number;
}

export type Tok = Span &
  (
    | { k: "num"; v: number }
    | { k: "str"; v: string }
    | { k: "bool"; v: boolean }
    | { k: "err"; v: ErrorCode }
    | { k: "cell"; row: number; col: number; absRow: boolean; absCol: boolean }
    | { k: "cols"; c1: number; c2: number; abs1: boolean; abs2: boolean }
    | { k: "rows"; r1: number; r2: number; abs1: boolean; abs2: boolean }
    /** sheet prefix including its "!" (v is the unescaped name) */
    | { k: "sheet"; v: string }
    /** identifier immediately followed by "(" (v is upper-cased) */
    | { k: "func"; v: string }
    | { k: "name"; v: string }
    | { k: "op"; v: string }
    | { k: "(" }
    | { k: ")" }
    | { k: "," }
    | { k: ":" }
  );

const WS = /\s+/y;
const NUM = /(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y;
const COLS = /(\$?)([A-Za-z]{1,3}):(\$?)([A-Za-z]{1,3})(?![\p{L}\p{N}_.(!$])/uy;
const ROWS = /(\$?)(\d+):(\$?)(\d+)(?![\p{L}\p{N}_.(])/uy;
const WORD = /[\p{L}_\\$][\p{L}\p{N}_.$]*/uy;
const CELL = /^(\$?)([A-Za-z]{1,3})(\$?)(\d+)$/;
const ERR_RE = /#(?:REF!|DIV\/0!|NAME\?|VALUE!|CYCLE!|N\/A|NUM!|ERROR!)/iy;

function at(re: RegExp, src: string, i: number): RegExpExecArray | null {
  re.lastIndex = i;
  return re.exec(src);
}

function isDigit(ch: string): boolean {
  return ch >= "0" && ch <= "9";
}

/** Reads a quote-delimited run starting at `i` (the opening quote) with doubled-quote escaping. */
function readQuoted(src: string, i: number, q: string): { v: string; end: number } | null {
  let j = i + 1;
  let v = "";
  for (;;) {
    if (j >= src.length) return null;
    const ch = src[j];
    if (ch === q) {
      if (src[j + 1] === q) {
        v += q;
        j += 2;
        continue;
      }
      return { v, end: j + 1 };
    }
    v += ch;
    j++;
  }
}

/** Tokenizes `src` from offset `start` (pass 1 to skip a formula's leading "="). Returns null on a lexical error. */
export function lex(src: string, start = 0): Tok[] | null {
  const out: Tok[] = [];
  const n = src.length;
  let i = start;
  while (i < n) {
    const ch = src[i];
    let m: RegExpExecArray | null;
    if ((m = at(WS, src, i))) {
      i += m[0].length;
      continue;
    }
    if (ch === '"') {
      const q = readQuoted(src, i, '"');
      if (!q) return null;
      out.push({ k: "str", v: q.v, s: i, e: q.end });
      i = q.end;
      continue;
    }
    if (ch === "'") {
      const q = readQuoted(src, i, "'");
      if (!q || src[q.end] !== "!" || q.v === "") return null;
      out.push({ k: "sheet", v: q.v, s: i, e: q.end + 1 });
      i = q.end + 1;
      continue;
    }
    if (ch === "#") {
      m = at(ERR_RE, src, i);
      if (!m) return null;
      out.push({ k: "err", v: m[0].toUpperCase() as ErrorCode, s: i, e: i + m[0].length });
      i += m[0].length;
      continue;
    }
    if (isDigit(ch) || ch === "$") {
      m = at(ROWS, src, i);
      if (m) {
        const r1 = parseInt(m[2], 10) - 1;
        const r2 = parseInt(m[4], 10) - 1;
        if (r1 < 0 || r2 < 0 || r1 >= MAX_ROWS || r2 >= MAX_ROWS) return null;
        out.push({ k: "rows", r1, r2, abs1: m[1] === "$", abs2: m[3] === "$", s: i, e: i + m[0].length });
        i += m[0].length;
        continue;
      }
    }
    if (isDigit(ch) || ch === ".") {
      m = at(NUM, src, i);
      if (m) {
        out.push({ k: "num", v: Number(m[0]), s: i, e: i + m[0].length });
        i += m[0].length;
        continue;
      }
    }
    if (ch === "$" || /[A-Za-z]/.test(ch)) {
      m = at(COLS, src, i);
      if (m) {
        const c1 = nameToCol(m[2]);
        const c2 = nameToCol(m[4]);
        if (c1 >= MAX_COLS || c2 >= MAX_COLS) return null;
        out.push({ k: "cols", c1, c2, abs1: m[1] === "$", abs2: m[3] === "$", s: i, e: i + m[0].length });
        i += m[0].length;
        continue;
      }
    }
    if ((m = at(WORD, src, i))) {
      const w = m[0];
      const e = i + w.length;
      const next = src[e];
      if (next === "!") {
        if (w.includes("$")) return null;
        out.push({ k: "sheet", v: w, s: i, e: e + 1 });
        i = e + 1;
        continue;
      }
      if (next === "(") {
        out.push({ k: "func", v: w.toUpperCase(), s: i, e });
        i = e;
        continue;
      }
      const c = CELL.exec(w);
      if (c) {
        const col = nameToCol(c[2]);
        const row = parseInt(c[4], 10) - 1;
        if (col < MAX_COLS && row >= 0 && row < MAX_ROWS) {
          out.push({ k: "cell", row, col, absCol: c[1] === "$", absRow: c[3] === "$", s: i, e });
          i = e;
          continue;
        }
      }
      const up = w.toUpperCase();
      if (up === "TRUE" || up === "FALSE") out.push({ k: "bool", v: up === "TRUE", s: i, e });
      else out.push({ k: "name", v: w, s: i, e });
      i = e;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (two === "<=" || two === ">=" || two === "<>") {
      out.push({ k: "op", v: two, s: i, e: i + 2 });
      i += 2;
      continue;
    }
    if ("+-*/^&=<>%".includes(ch)) {
      out.push({ k: "op", v: ch, s: i, e: i + 1 });
      i++;
      continue;
    }
    if (ch === "(" || ch === ")" || ch === "," || ch === ":") {
      out.push({ k: ch, s: i, e: i + 1 });
      i++;
      continue;
    }
    return null;
  }
  return out;
}
