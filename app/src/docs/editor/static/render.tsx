// JSON → React, producing the same DOM the live editor produces (toDOM specs, node-view wrappers, PM's textblock hacks).
import { cloneElement, createElement, Fragment, isValidElement, type ReactElement, type ReactNode } from "react";
import type { DOMOutputSpec } from "@tiptap/pm/model";
import { MARK_DOM, NODE_DOM } from "../dom";
import { VIEWS } from "../views/registry";
import { colStyle, tableFrame, tableWrapperAttrs } from "../tableDom";
import { taskItemLabel } from "../a11y";
import { urlAllowed } from "../../schema/url";

export interface JNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: JNode[];
  marks?: JMark[];
  text?: string;
  /** Version diff state (DocDiff only): rendered as `data-diff` on the node's element. */
  diff?: string;
}
export interface JMark {
  type: string;
  attrs?: Record<string, unknown>;
}

const LINK_SCHEMES = ["http", "https", "mailto", "tel", "omegastar"];
const TEXTBLOCKS = new Set(["paragraph", "heading", "decisionItem", "codeBlock", "mathBlock", "diagram"]);
const VOID = new Set(["br", "hr", "img", "input", "col"]);

function cssToObject(css: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of css.split(";")) {
    const i = part.indexOf(":");
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (!k || !v) continue;
    out[k.startsWith("--") ? k : k.replace(/-([a-z])/g, (_m, c: string) => c.toUpperCase())] = v;
  }
  return out;
}

const RENAME: Record<string, string> = { class: "className", colspan: "colSpan", rowspan: "rowSpan", contenteditable: "contentEditable", spellcheck: "spellCheck", for: "htmlFor" };

function domProps(attrs: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined) continue;
    if (k === "style") out.style = cssToObject(String(v));
    else out[RENAME[k] ?? k] = String(v);
  }
  return out;
}

/** Turns a ProseMirror DOMOutputSpec array into React, with `hole` filling the `0` slot. */
export function specToReact(spec: DOMOutputSpec, hole: ReactNode, key?: string | number): ReactNode {
  if (typeof spec === "string") return spec;
  if (!Array.isArray(spec)) return null;
  const [tag, maybeAttrs, ...rest] = spec as unknown[];
  const hasAttrs = maybeAttrs !== null && typeof maybeAttrs === "object" && !Array.isArray(maybeAttrs);
  const props = hasAttrs ? domProps(maybeAttrs as Record<string, unknown>) : {};
  const kids = hasAttrs ? rest : [maybeAttrs, ...rest].filter((x) => x !== undefined);
  const children: ReactNode[] = [];
  kids.forEach((k, i) => {
    if (k === 0) children.push(hole);
    else children.push(specToReact(k as DOMOutputSpec, hole, i));
  });
  const name = String(tag);
  if (VOID.has(name)) return createElement(name, { ...props, key });
  return createElement(name, { ...props, key }, ...children);
}

function sameMark(a: JMark, b: JMark): boolean {
  return a.type === b.type && JSON.stringify(a.attrs ?? {}) === JSON.stringify(b.attrs ?? {});
}

function markAttrs(m: JMark): Record<string, unknown> {
  const a = { ...(m.attrs ?? {}) };
  if (m.type === "link" && !(typeof a.href === "string" && urlAllowed(a.href, LINK_SCHEMES))) a.href = null;
  return a;
}

function markElement(m: JMark, kids: ReactNode[], key: number, extra?: RenderOpts["marks"]): ReactNode {
  const spec = MARK_DOM[m.type] ?? extra?.[m.type];
  if (!spec) return createElement(Fragment, { key }, ...kids);
  return specToReact(spec(markAttrs(m)), createElement(Fragment, null, ...kids), key);
}

/** ProseMirror's browser checks (prosemirror-view), so static paint adds the same textblock hack nodes. */
const nav = typeof navigator === "undefined" ? null : navigator;
const UA = nav?.userAgent ?? "";
const IE = /MSIE \d|Trident\/(?:[7-9]|\d{2,})\..*rv:(\d+)|Edge\/(\d+)/.test(UA);
const SEPARATOR_BROWSER = !!/Chrome\/(\d+)/.exec(UA) || (!IE && !!nav && /Apple Computer/.test(nav.vendor));
const GECKO = !IE && /gecko\/(\d+)/i.test(UA);

const isViewAtom = (n: JNode) => n.type !== "text" && n.type !== "hardBreak" && !!VIEWS[n.type]?.inline;
const isInlineAtom = (n: JNode) => n.type !== "text";

/** PM adds a trailing <br> to a textblock that is empty or ends in a non-text node or a newline. */
function needsTrailingBreak(content: JNode[]): boolean {
  const last = content[content.length - 1];
  if (!last || last.type !== "text") return true;
  const text = last.text ?? "";
  return text.endsWith("\n") || (GECKO && /\s$/.test(text));
}

const separator = (ctx: RenderCtx) => createElement("img", { key: ctx.key++, className: "ProseMirror-separator", alt: "" });

export interface RenderCtx {
  key: number;
  opts: RenderOpts;
}

function inlineContent(nodes: JNode[], ctx: RenderCtx): ReactNode[] {
  const root: ReactNode[] = [];
  const stack: { mark: JMark; kids: ReactNode[] }[] = [];
  const top = () => (stack.length ? stack[stack.length - 1].kids : root);
  const close = () => {
    const f = stack.pop()!;
    top().push(markElement(f.mark, f.kids, ctx.key++, ctx.opts.marks));
  };
  let atBufferPos = true;
  for (const n of nodes) {
    const marks = n.marks ?? [];
    let keep = 0;
    while (keep < stack.length && keep < marks.length && sameMark(stack[keep].mark, marks[keep])) keep += 1;
    while (stack.length > keep) close();
    for (let j = keep; j < marks.length; j += 1) stack.push({ mark: marks[j], kids: [] });
    if (atBufferPos && isInlineAtom(n)) top().push(separator(ctx));
    top().push(n.type === "text" ? (n.text ?? "") : renderNode(n, ctx));
    atBufferPos = isInlineAtom(n);
  }
  const last = nodes[nodes.length - 1];
  const trailing = needsTrailingBreak(nodes);
  if (trailing && SEPARATOR_BROWSER && last && isViewAtom(last)) top().push(separator(ctx));
  while (stack.length) close();
  if (trailing) root.push(createElement("br", { key: ctx.key++, className: "ProseMirror-trailingBreak" }));
  return root;
}

function children(n: JNode, ctx: RenderCtx): ReactNode {
  const content = n.content ?? [];
  if (TEXTBLOCKS.has(n.type)) return createElement(Fragment, null, ...inlineContent(content, ctx));
  return createElement(Fragment, null, ...content.map((c) => renderNode(c, ctx)));
}

const textOf = (n: JNode): string => (n.content ?? []).map((c) => c.text ?? "").join("");

function renderView(n: JNode, ctx: RenderCtx, extra: Record<string, unknown>): ReactNode {
  const entry = VIEWS[n.type];
  const tag = entry.outer ?? (entry.inline ? "span" : "div");
  const view = createElement(entry.View, { attrs: n.attrs ?? {}, selected: false, text: entry.text ? textOf(n) : undefined, ...extra }, children(n, ctx));
  return createElement(tag, { key: ctx.key++, className: `react-renderer node-${n.type} os-node` }, view);
}

function renderTable(n: JNode, ctx: RenderCtx): ReactNode {
  const first = n.content?.[0]?.content ?? [];
  const frame = tableFrame(first.map((c) => ({ colspan: Number(c.attrs?.colspan ?? 1), colwidth: (c.attrs?.colwidth as number[] | null) ?? null })));
  const style: Record<string, string> = {};
  if (frame.width) style.width = frame.width;
  if (frame.minWidth) style.minWidth = frame.minWidth;
  const cols = frame.cols.map((w, i) => createElement("col", { key: i, style: cssToObject(colStyle(w)) }));
  return createElement(
    "div",
    { key: ctx.key++, ...domProps(tableWrapperAttrs(n.attrs ?? {})) },
    createElement("table", { style }, createElement("colgroup", null, ...cols), createElement("tbody", null, children(n, ctx))),
  );
}

function renderTaskItem(n: JNode, ctx: RenderCtx): ReactNode {
  const a = n.attrs ?? {};
  const checked = !!a.checked;
  const label = taskItemLabel(textOf(n.content?.[0] ?? { type: "paragraph" }), checked);
  return createElement(
    "li",
    { key: ctx.key++, "data-type": "taskItem", "data-checked": String(checked), ...(a.blockId ? { "data-block-id": String(a.blockId) } : {}) },
    createElement("label", { contentEditable: "false", suppressContentEditableWarning: true }, createElement("input", { type: "checkbox", defaultChecked: checked, "aria-label": label })),
    createElement("div", null, children(n, ctx)),
  );
}

export function renderNode(n: JNode, ctx: RenderCtx): ReactNode {
  const out = renderPlain(n, ctx);
  return n.diff && isValidElement(out) ? cloneElement(out as ReactElement<Record<string, unknown>>, { "data-diff": n.diff }) : out;
}

function renderPlain(n: JNode, ctx: RenderCtx): ReactNode {
  if (!n || typeof n.type !== "string") return null;
  if (n.type === "text") return n.text ?? "";
  if (n.type === "table") return renderTable(n, ctx);
  if (n.type === "taskItem") return renderTaskItem(n, ctx);
  if (VIEWS[n.type]) return renderView(n, ctx, n.type === "include" ? { renderDoc: ctx.opts.includeDoc } : {});
  const spec = NODE_DOM[n.type];
  if (!spec) return null;
  return specToReact(spec(n.attrs ?? {}), children(n, ctx), ctx.key++);
}

export interface RenderOpts {
  includeDoc?: (doc: unknown, blockId: string | null) => ReactNode;
  /** Render-only marks (version diff insertions/deletions). */
  marks?: Record<string, (attrs: Record<string, unknown>) => DOMOutputSpec>;
}

export function renderBlocks(doc: JNode, opts: RenderOpts = {}): ReactNode {
  const ctx: RenderCtx = { key: 0, opts };
  return createElement(Fragment, null, ...(doc.content ?? []).map((c) => renderNode(c, ctx)));
}
