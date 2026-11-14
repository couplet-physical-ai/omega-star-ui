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

/** Attributes on the wrapper div (the table element keeps only width styles). */
export function tableWrapperAttrs(attrs: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = { class: "tableWrapper" };
  if (typeof attrs.blockId === "string" && attrs.blockId) out["data-block-id"] = attrs.blockId;
  if (attrs.numbered === true) out["data-numbered"] = "true";
  if (attrs.layout === "wide" || attrs.layout === "full") out["data-layout"] = attrs.layout;
  return out;
}
