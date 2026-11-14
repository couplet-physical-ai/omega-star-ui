// Table frame shared by the live TableView and DocStatic: wrapper div, colgroup widths, numbered/layout flags.
export const CELL_MIN_WIDTH = 48;

export interface CellWidth {
  colspan: number;
  colwidth: number[] | null;
}

export interface TableFrame {
  cols: (number | null)[];
  /** Fixed table width when every column has a width, else the min width. */
  width: string;
  minWidth: string;
}

/** schema.json's (and HTML's) colspan bound, and the most columns a table paints, whatever a peer wrote. */
export const MAX_COLSPAN = 1000;
export const MAX_COLUMNS = 1000;

const spanOf = (v: unknown): number => (Number.isInteger(v) && (v as number) > 1 ? Math.min(v as number, MAX_COLSPAN) : 1);
const widthOf = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);

/** The widest table painted (px). Valid widths reach 1000 x 10000 px, so wider ones scale down (at least the
 * minimum per column: 1000 x 48 px fits). */
export const MAX_TABLE_WIDTH = 50_000;

const sumOf = (cols: (number | null)[], min: number) => cols.reduce<number>((t, w) => t + Math.max(w ?? min, min), 0);

/** Stored widths summing past MAX_TABLE_WIDTH, scaled down in proportion. */
function fit(cols: (number | null)[], min: number): (number | null)[] {
  const total = sumOf(cols, min);
  if (total <= MAX_TABLE_WIDTH) return cols;
  return cols.map((w) => (w === null ? null : Math.max(min, Math.floor((Math.max(w, min) * MAX_TABLE_WIDTH) / total))));
}

export function tableFrame(firstRow: CellWidth[], cellMinWidth = CELL_MIN_WIDTH): TableFrame {
  const raw: (number | null)[] = [];
  for (const cell of firstRow) {
    const span = Math.min(spanOf(cell.colspan), MAX_COLUMNS - raw.length);
    for (let j = 0; j < span; j += 1) raw.push(widthOf(cell.colwidth?.[j]));
  }
  const cols = fit(raw, cellMinWidth);
  const fixed = cols.every((w) => w !== null);
  const total = sumOf(cols, cellMinWidth);
  return { cols, width: fixed ? `${total}px` : "", minWidth: fixed ? "" : `${total}px` };
}

export const colStyle = (w: number | null, cellMinWidth = CELL_MIN_WIDTH): string => (w ? `width: ${Math.max(w, cellMinWidth)}px` : `min-width: ${cellMinWidth}px`);

/** Display floor per table (static and live): past it the first rows within it paint, read-only, then
 * "N more rows not shown" and a CSV copy of every row. Layout costs about 15 µs a cell in Chromium. */
export const MAX_TABLE_CELLS = 100_000;
/** Authoring cap: no local paste, insert or create makes a table larger than this (typing never counts). */
export const MAX_AUTHOR_CELLS = 20_000;
/** Cells painted across a page's tables in document order; a table past it paints collapsed behind "Show table". */
export const MAX_PAGE_CELLS = 300_000;

export interface Fit {
  /** Whole rows within the limit, and their cells. */
  rows: number;
  cells: number;
  over: boolean;
}

/** The first rows whose cells stay within the floor: reads row sizes only until the sum passes it. */
export function fitRows(count: number, size: (i: number) => number): Fit {
  let cells = 0;
  for (let i = 0; i < count; i += 1) {
    const next = cells + size(i);
    if (next > MAX_TABLE_CELLS) return { rows: i, cells, over: true };
    cells = next;
  }
  return { rows: count, cells, over: false };
}

const rowWord = (n: number) => (n === 1 ? "row" : "rows");
const num = (n: number) => n.toLocaleString("en-US");
export const moreRowsText = (n: number) => `${num(n)} more ${rowWord(n)} not shown`;
export const showTableText = (n: number) => `Show table (${num(n)} ${rowWord(n)})`;
export const COPY_CSV_TEXT = "Copy table as CSV";

/** Collapsed tables a reader opened, by blockId: static and live alike, so the takeover keeps them open. */
export const shownTables = new Set<string>();

/** Top-level tables that would push the page past MAX_PAGE_CELLS, in document order (shown ones still count).
 * `painted` is a block's painted cells (0 for anything but a table): one pass over the top-level blocks. */
export function pagePlan<N>(blocks: readonly N[], painted: (b: N) => number, shown: (b: N) => boolean): Set<N> {
  const out = new Set<N>();
  let total = 0;
  for (const b of blocks) {
    const c = painted(b);
    if (total + c > MAX_PAGE_CELLS && !shown(b)) out.add(b);
    else total += c;
  }
  return out;
}

/** Attributes on the wrapper div (the table element keeps only width styles). */
export function tableWrapperAttrs(attrs: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = { class: "tableWrapper" };
  if (typeof attrs.blockId === "string" && attrs.blockId) out["data-block-id"] = attrs.blockId;
  if (attrs.numbered === true) out["data-numbered"] = "true";
  if (attrs.layout === "wide" || attrs.layout === "full") out["data-layout"] = attrs.layout;
  return out;
}
