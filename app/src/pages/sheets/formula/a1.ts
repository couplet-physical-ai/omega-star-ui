// A1-notation helpers (0-based rows and columns).
import { MAX_COLS, MAX_ROWS } from "./types";

/** 0 -> "A", 25 -> "Z", 26 -> "AA". Returns "" for negative input. */
export function colToName(col: number): string {
  let n = Math.floor(col) + 1;
  if (!(n >= 1)) return "";
  let s = "";
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/** "A" -> 0, "AA" -> 26 (case-insensitive). Returns -1 when `name` is not letters only. */
export function nameToCol(name: string): number {
  if (!/^[A-Za-z]+$/.test(name)) return -1;
  let n = 0;
  for (let i = 0; i < name.length; i++) n = n * 26 + ((name.charCodeAt(i) | 32) - 96);
  return n - 1;
}

/** (0,0) -> "A1". */
export function toA1(row: number, col: number): string {
  return colToName(col) + (row + 1);
}

const A1_RE = /^\$?([A-Za-z]{1,3})\$?(\d+)$/;

/** "B3" -> {row:2,col:1}; accepts "$B$3"; null if invalid or outside the sheet limits. */
export function fromA1(a1: string): { row: number; col: number } | null {
  const m = A1_RE.exec(a1.trim());
  if (!m) return null;
  const col = nameToCol(m[1]);
  const row = parseInt(m[2], 10) - 1;
  if (row < 0 || row >= MAX_ROWS || col < 0 || col >= MAX_COLS) return null;
  return { row, col };
}
