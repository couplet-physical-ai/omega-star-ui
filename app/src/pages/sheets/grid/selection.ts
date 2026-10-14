// Selection math for the grid, kept pure so it can be tested without a DOM.

export interface Cell {
  row: number;
  col: number;
}

/**
 * The active cell (row, col) and the selected range, from its anchor (arow, acol) to the far
 * corner (frow, fcol). Shift+arrows move the far corner; Enter/Tab inside a range move only the
 * active cell.
 */
export interface Sel {
  row: number;
  col: number;
  arow: number;
  acol: number;
  frow: number;
  fcol: number;
}

export interface Rect {
  r0: number;
  c0: number;
  r1: number;
  c1: number;
}

export const single = (row: number, col: number): Sel => ({ row, col, arow: row, acol: col, frow: row, fcol: col });

/** Extend the range from the anchor to (frow, fcol); the active cell goes back to the anchor. */
export const extend = (s: Sel, frow: number, fcol: number): Sel => ({
  row: s.arow,
  col: s.acol,
  arow: s.arow,
  acol: s.acol,
  frow,
  fcol,
});

export const fromRect = (r: Rect): Sel => ({ row: r.r0, col: r.c0, arow: r.r0, acol: r.c0, frow: r.r1, fcol: r.c1 });

export function rect(s: Sel): Rect {
  return {
    r0: Math.min(s.arow, s.frow),
    r1: Math.max(s.arow, s.frow),
    c0: Math.min(s.acol, s.fcol),
    c1: Math.max(s.acol, s.fcol),
  };
}

export const isSingle = (s: Sel) => s.arow === s.frow && s.acol === s.fcol;

export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/**
 * Ctrl/Cmd+arrow: Excel's "jump to the edge of the data region". From a filled cell whose
 * neighbour is filled, go to the last filled cell of that run; otherwise go to the next filled
 * cell; otherwise to the sheet edge.
 */
export function jump(
  from: Cell,
  dr: number,
  dc: number,
  rows: number,
  cols: number,
  filled: (r: number, c: number) => boolean,
): Cell {
  let { row: r, col: c } = from;
  const inside = (rr: number, cc: number) => rr >= 0 && cc >= 0 && rr < rows && cc < cols;
  if (!inside(r + dr, c + dc)) return { row: r, col: c };
  if (filled(r, c) && filled(r + dr, c + dc)) {
    while (inside(r + dr, c + dc) && filled(r + dr, c + dc)) {
      r += dr;
      c += dc;
    }
    return { row: r, col: c };
  }
  r += dr;
  c += dc;
  while (inside(r, c) && !filled(r, c)) {
    if (!inside(r + dr, c + dc)) return { row: r, col: c };
    r += dr;
    c += dc;
  }
  return { row: clamp(r, 0, rows - 1), col: clamp(c, 0, cols - 1) };
}

/** Index of the column containing x, given prefix offsets (offsets[i] = left of column i). */
export function indexAt(offsets: number[], x: number): number {
  let lo = 0;
  let hi = offsets.length - 2;
  if (hi < 0) return 0;
  if (x <= 0) return 0;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (offsets[mid] <= x) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Move the active cell inside a selected range (Enter/Tab with a range selected wraps). */
export function stepInRange(s: Sel, dr: number, dc: number): Sel {
  const r = rect(s);
  let row = s.row + dr;
  let col = s.col + dc;
  if (dc !== 0) {
    if (col > r.c1) {
      col = r.c0;
      row = row + 1 > r.r1 ? r.r0 : row + 1;
    } else if (col < r.c0) {
      col = r.c1;
      row = row - 1 < r.r0 ? r.r1 : row - 1;
    }
  } else if (dr !== 0) {
    if (row > r.r1) {
      row = r.r0;
      col = col + 1 > r.c1 ? r.c0 : col + 1;
    } else if (row < r.r0) {
      row = r.r1;
      col = col - 1 < r.c0 ? r.c1 : col - 1;
    }
  }
  return { ...s, row, col };
}
