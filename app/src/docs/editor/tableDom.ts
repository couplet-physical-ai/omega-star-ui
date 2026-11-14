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

export function tableFrame(firstRow: CellWidth[], cellMinWidth = CELL_MIN_WIDTH): TableFrame {
  const cols: (number | null)[] = [];
  for (const cell of firstRow) {
    const span = Math.min(spanOf(cell.colspan), MAX_COLUMNS - cols.length);
    for (let j = 0; j < span; j += 1) cols.push(widthOf(cell.colwidth?.[j]));
  }
  const fixed = cols.every((w) => w !== null);
  const total = cols.reduce<number>((t, w) => t + (w ?? cellMinWidth), 0);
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
