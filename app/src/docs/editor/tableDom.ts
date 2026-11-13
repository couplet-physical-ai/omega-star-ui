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

export function tableFrame(firstRow: CellWidth[], cellMinWidth = CELL_MIN_WIDTH): TableFrame {
  const cols: (number | null)[] = [];
  let total = 0;
  let fixed = true;
  for (const cell of firstRow) {
    for (let j = 0; j < (cell.colspan || 1); j += 1) {
      const w = cell.colwidth?.[j] ?? null;
      cols.push(w);
      total += w || cellMinWidth;
      if (!w) fixed = false;
    }
  }
  return { cols, width: fixed ? `${total}px` : "", minWidth: fixed ? "" : `${total}px` };
}

export const colStyle = (w: number | null, cellMinWidth = CELL_MIN_WIDTH): string => (w ? `width: ${Math.max(w, cellMinWidth)}px` : `min-width: ${cellMinWidth}px`);

/** Attributes on the wrapper div (the table element keeps only width styles). */
export function tableWrapperAttrs(attrs: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = { class: "tableWrapper" };
  if (attrs.blockId) out["data-block-id"] = String(attrs.blockId);
  if (attrs.numbered) out["data-numbered"] = "true";
  if (attrs.layout && attrs.layout !== "default") out["data-layout"] = String(attrs.layout);
  return out;
}
