// DOM specs shared by the live editor (toDOM/renderHTML) and DocStatic, so both paint the same DOM.
import type { DOMOutputSpec } from "@tiptap/pm/model";

type Attrs = Record<string, unknown>;
type Spec = (attrs: Attrs) => DOMOutputSpec;

const s = (v: unknown): string | undefined => (v === null || v === undefined || v === "" ? undefined : String(v));

/** Attributes every blockId node writes: `data-block-id` (+ `id="h-…"` on headings for native anchors). */
export function blockAttrs(attrs: Attrs, extra: Record<string, string | undefined> = {}): Record<string, string> {
  const out: Record<string, string> = {};
  const id = s(attrs.blockId);
  if (id) out["data-block-id"] = id;
  for (const [k, v] of Object.entries(extra)) if (v !== undefined) out[k] = v;
  return out;
}

function textBlockAttrs(attrs: Attrs, extra: Record<string, string | undefined> = {}): Record<string, string> {
  const indent = Number(attrs.indent) || 0;
  const align = s(attrs.textAlign);
  return blockAttrs(attrs, {
    ...extra,
    "data-indent": indent > 0 ? String(indent) : undefined,
    style: align ? `text-align: ${align}` : undefined,
  });
}

const LEVELS = ["h1", "h2", "h3", "h4", "h5", "h6"] as const;

export const NODE_DOM: Record<string, Spec> = {
  paragraph: (a) => ["p", textBlockAttrs(a), 0],
  heading: (a) => {
    const level = Math.min(6, Math.max(1, Number(a.level) || 1));
    const id = s(a.blockId);
    return [LEVELS[level - 1], textBlockAttrs(a, { id: id ? `h-${id}` : undefined }), 0];
  },
  bulletList: (a) => ["ul", blockAttrs(a), 0],
  orderedList: (a) => {
    const start = Number(a.start ?? 1);
    return ["ol", blockAttrs(a, { start: start !== 1 ? String(start) : undefined, type: s(a.type) }), 0];
  },
  listItem: (a) => ["li", blockAttrs(a), 0],
  taskList: (a) => ["ul", blockAttrs(a, { "data-type": "taskList" }), 0],
  decisionList: (a) => ["ul", blockAttrs(a, { "data-type": "decisionList" }), 0],
  blockquote: (a) => ["blockquote", blockAttrs(a), 0],
  horizontalRule: (a) => ["hr", blockAttrs(a)],
  tableRow: () => ["tr", 0],
  tableCell: (a) => ["td", cellAttrs(a), 0],
  tableHeader: (a) => ["th", cellAttrs(a), 0],
  columns: (a) => ["div", blockAttrs(a, { "data-type": "columns", class: "os-columns" }), 0],
  column: (a) => ["div", { "data-type": "column", class: "os-column", ...(a.width ? { "data-width": String(a.width), style: `flex: ${a.width} 1 0%` } : {}) }, 0],
  hardBreak: () => ["br"],
};

export function cellAttrs(a: Attrs): Record<string, string> {
  const out: Record<string, string> = {};
  const colspan = Number(a.colspan ?? 1);
  const rowspan = Number(a.rowspan ?? 1);
  if (colspan !== 1) out.colspan = String(colspan);
  if (rowspan !== 1) out.rowspan = String(rowspan);
  if (Array.isArray(a.colwidth) && a.colwidth.length) out["data-colwidth"] = a.colwidth.join(",");
  if (a.background) out["data-background"] = String(a.background);
  return out;
}

export const MARK_DOM: Record<string, Spec> = {
  bold: () => ["strong", 0],
  italic: () => ["em", 0],
  underline: () => ["u", 0],
  strike: () => ["s", 0],
  code: () => ["code", 0],
  link: (a) => ["a", { href: s(a.href) ?? "", target: "_blank", rel: "noopener noreferrer nofollow" }, 0],
  textColor: (a) => ["span", { "data-type": "textColor", "data-color": s(a.color) ?? "gray" }, 0],
  highlight: (a) => ["mark", { "data-color": s(a.color) ?? "yellow" }, 0],
  subscript: () => ["sub", 0],
  superscript: () => ["sup", 0],
};

/** Content width class for the page width (narrow | wide | full). */
export const widthClass = (w: string): string => `os-doc--${w === "wide" || w === "full" ? w : "narrow"}`;
