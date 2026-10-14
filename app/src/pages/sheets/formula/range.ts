// Sheet data as seen by the evaluator, plus range iteration helpers.
import type { Value } from "./types";

/** Cells are keyed row * STRIDE + col. */
export const STRIDE = 16384;

export interface CellData {
  readonly value: Value;
}

export interface SheetData {
  readonly cells: ReadonlyMap<number, CellData>;
  /** 1 + max used row index (0 when empty) */
  usedRows(): number;
  /** 1 + max used col index (0 when empty) */
  usedCols(): number;
}

export interface RangeRef {
  readonly kind: "range";
  readonly sheet: SheetData;
  readonly r1: number;
  readonly c1: number;
  readonly r2: number;
  readonly c2: number;
}

export function isRange(v: unknown): v is RangeRef {
  return typeof v === "object" && v !== null && (v as { kind?: unknown }).kind === "range";
}

export function cellValue(sheet: SheetData, row: number, col: number): Value {
  const c = sheet.cells.get(row * STRIDE + col);
  return c ? c.value : null;
}

/**
 * Visits the values of the non-empty cells inside `r` (order unspecified). Return true from `fn` to stop.
 * Only the part of the range inside the sheet's used bounds is looked at.
 */
export function scanValues(r: RangeRef, fn: (v: Value) => boolean | void): void {
  const sh = r.sheet;
  const r2 = Math.min(r.r2, sh.usedRows() - 1);
  const c2 = Math.min(r.c2, sh.usedCols() - 1);
  if (r2 < r.r1 || c2 < r.c1) return;
  const cells = sh.cells;
  const area = (r2 - r.r1 + 1) * (c2 - r.c1 + 1);
  if (area > cells.size * 2) {
    for (const [k, cell] of cells) {
      const row = Math.floor(k / STRIDE);
      if (row < r.r1 || row > r2) continue;
      const col = k - row * STRIDE;
      if (col < r.c1 || col > c2) continue;
      if (fn(cell.value) === true) return;
    }
    return;
  }
  for (let row = r.r1; row <= r2; row++) {
    const base = row * STRIDE;
    for (let col = r.c1; col <= c2; col++) {
      const cell = cells.get(base + col);
      if (cell && fn(cell.value) === true) return;
    }
  }
}

/**
 * Visits every position of `r` within the used bounds in row-major order, blanks included (value null).
 * Return true from `fn` to stop.
 */
export function forEachCell(
  r: RangeRef,
  fn: (v: Value, row: number, col: number) => boolean | void,
  clampToUsed = true,
): void {
  const sh = r.sheet;
  const r2 = clampToUsed ? Math.min(r.r2, sh.usedRows() - 1) : r.r2;
  const c2 = clampToUsed ? Math.min(r.c2, sh.usedCols() - 1) : r.c2;
  const cells = sh.cells;
  for (let row = r.r1; row <= r2; row++) {
    const base = row * STRIDE;
    for (let col = r.c1; col <= c2; col++) {
      const cell = cells.get(base + col);
      if (fn(cell ? cell.value : null, row, col) === true) return;
    }
  }
}
