// Token-level formula rewrites: shifting relative references (copy/paste) and renaming sheets.
import { colToName } from "./a1";
import { lex, type Tok } from "./lexer";
import { MAX_COLS, MAX_ROWS } from "./types";
import { isFormula } from "./values";

interface Edit {
  s: number;
  e: number;
  text: string;
}

function applyEdits(raw: string, edits: Edit[]): string {
  if (edits.length === 0) return raw;
  edits.sort((a, b) => a.s - b.s);
  let out = "";
  let last = 0;
  for (const ed of edits) {
    out += raw.slice(last, ed.s) + ed.text;
    last = ed.e;
  }
  return out + raw.slice(last);
}

const UNQUOTED_SHEET = /^[A-Za-z_][A-Za-z0-9_.]*$/;
const CELL_LIKE = /^\$?[A-Za-z]{1,3}\$?\d+$/;
const R1C1_LIKE = /^[Rr]\d*[Cc]\d*$/;

/** Returns `name` as it must appear before "!" in a formula: quoted with '…' (and '' escaping) when needed. */
export function quoteSheetName(name: string): string {
  if (UNQUOTED_SHEET.test(name) && !CELL_LIKE.test(name) && !R1C1_LIKE.test(name) && !/^(true|false)$/i.test(name)) {
    return name;
  }
  return "'" + name.replace(/'/g, "''") + "'";
}

function inRow(r: number): boolean {
  return r >= 0 && r < MAX_ROWS;
}
function inCol(c: number): boolean {
  return c >= 0 && c < MAX_COLS;
}

/** The shifted text for one reference token, or null when it falls off the sheet. */
function shiftTok(t: Tok, raw: string, dRow: number, dCol: number): string | null {
  const orig = raw.slice(t.s, t.e);
  switch (t.k) {
    case "cell": {
      const row = t.absRow ? t.row : t.row + dRow;
      const col = t.absCol ? t.col : t.col + dCol;
      if (!inRow(row) || !inCol(col)) return null;
      if (row === t.row && col === t.col) return orig;
      return `${t.absCol ? "$" : ""}${colToName(col)}${t.absRow ? "$" : ""}${row + 1}`;
    }
    case "cols": {
      const c1 = t.abs1 ? t.c1 : t.c1 + dCol;
      const c2 = t.abs2 ? t.c2 : t.c2 + dCol;
      if (!inCol(c1) || !inCol(c2)) return null;
      if (c1 === t.c1 && c2 === t.c2) return orig;
      return `${t.abs1 ? "$" : ""}${colToName(c1)}:${t.abs2 ? "$" : ""}${colToName(c2)}`;
    }
    case "rows": {
      const r1 = t.abs1 ? t.r1 : t.r1 + dRow;
      const r2 = t.abs2 ? t.r2 : t.r2 + dRow;
      if (!inRow(r1) || !inRow(r2)) return null;
      if (r1 === t.r1 && r2 === t.r2) return orig;
      return `${t.abs1 ? "$" : ""}${r1 + 1}:${t.abs2 ? "$" : ""}${r2 + 1}`;
    }
    default:
      return orig;
  }
}

/**
 * Adjusts a formula's relative references by (dRow, dCol) for copy/paste. $-anchored parts stay put; a reference
 * (or range) that would leave the sheet becomes #REF!. Strings, function names and sheet prefixes are untouched,
 * and so is the spacing. Non-formulas (and formulas that do not tokenize) come back unchanged.
 */
export function shiftFormula(raw: string, dRow: number, dCol: number): string {
  if (!isFormula(raw) || (dRow === 0 && dCol === 0)) return raw;
  const toks = lex(raw, 1);
  if (!toks) return raw;
  const edits: Edit[] = [];
  for (let i = 0; i < toks.length; i++) {
    const start = toks[i];
    let j = start.k === "sheet" ? i + 1 : i;
    const a = toks[j];
    if (!a || (a.k !== "cell" && a.k !== "cols" && a.k !== "rows")) continue;
    const parts: Tok[] = [a];
    if (a.k === "cell" && toks[j + 1]?.k === ":") {
      let q = j + 2;
      if (toks[q]?.k === "sheet") q++;
      const b = toks[q];
      if (b && b.k === "cell") {
        parts.push(b);
        j = q;
      }
    }
    const repl = parts.map((p) => shiftTok(p, raw, dRow, dCol));
    if (repl.some((r) => r === null)) {
      edits.push({ s: start.s, e: toks[j].e, text: "#REF!" });
    } else {
      parts.forEach((p, k) => {
        const text = repl[k] as string;
        if (text !== raw.slice(p.s, p.e)) edits.push({ s: p.s, e: p.e, text });
      });
    }
    i = j;
  }
  return applyEdits(raw, edits);
}

/** Rewrites every `from!` sheet prefix (case-insensitive) in a formula to `to`, quoting as needed. */
export function renameSheetInFormula(raw: string, from: string, to: string): string {
  if (!isFormula(raw)) return raw;
  const toks = lex(raw, 1);
  if (!toks) return raw;
  const lower = from.toLowerCase();
  const edits: Edit[] = [];
  for (const t of toks) {
    if (t.k === "sheet" && t.v.toLowerCase() === lower) edits.push({ s: t.s, e: t.e, text: quoteSheetName(to) + "!" });
  }
  return applyEdits(raw, edits);
}
