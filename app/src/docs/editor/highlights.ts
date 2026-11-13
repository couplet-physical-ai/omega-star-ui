// Inline comment anchors (Y relative positions) → DocStatic highlights, with Yjs alone: a reader of a live Y.Doc
// maps its threads without the editor chunk. Positions count each character and each inline node as 1.
import * as Y from "yjs";
import { TEXTBLOCKS } from "./textblocks";
import type { DocHighlight, InlineThread } from "./types";

interface At {
  el: Y.XmlElement;
  offset: number;
}

const sizeOf = (c: unknown) => (c instanceof Y.XmlText ? c.length : 1);
const isTextblock = (t: unknown): t is Y.XmlElement => t instanceof Y.XmlElement && TEXTBLOCKS.has(t.nodeName);

function offsetBefore(el: Y.XmlElement, stop: (c: unknown, i: number) => boolean): number {
  let n = 0;
  el.toArray().some((c, i) => stop(c, i) || ((n += sizeOf(c)), false));
  return n;
}

function textblockAt(abs: Y.AbsolutePosition): At | null {
  const t = abs.type;
  if (t instanceof Y.XmlText && isTextblock(t.parent)) return { el: t.parent, offset: offsetBefore(t.parent, (c) => c === t) + abs.index };
  if (isTextblock(t)) return { el: t, offset: offsetBefore(t, (_c, i) => i >= abs.index) };
  return null;
}

function resolve(doc: Y.Doc, json: unknown): At | null {
  try {
    const abs = Y.createAbsolutePositionFromRelativePosition(Y.createRelativePositionFromJSON(json), doc);
    return abs ? textblockAt(abs) : null;
  } catch {
    return null;
  }
}

function textblocks(frag: Y.XmlFragment | Y.XmlElement, out: Y.XmlElement[] = []): Y.XmlElement[] {
  for (const c of frag.toArray()) {
    if (isTextblock(c)) out.push(c);
    else if (c instanceof Y.XmlElement) textblocks(c, out);
  }
  return out;
}

const blockLength = (el: Y.XmlElement) => offsetBefore(el, () => false);

/** The textblocks an anchor covers, in document order, with its range inside each. */
function spans(a: At, b: At, order: () => Y.XmlElement[]): [Y.XmlElement, number, number][] {
  if (a.el === b.el) return [[a.el, a.offset, b.offset]];
  const list = order();
  const i = list.indexOf(a.el);
  const j = list.indexOf(b.el);
  if (i < 0 || j <= i) return [];
  return [[a.el, a.offset, blockLength(a.el)], ...list.slice(i + 1, j).map((el): [Y.XmlElement, number, number] => [el, 0, blockLength(el)]), [b.el, 0, b.offset]];
}

/** Highlights for DocStatic's `highlights` prop: one entry per covered textblock; anchors whose text is gone,
 * or that end outside a textblock, are left out (as the editor leaves them undrawn). */
export function inlineHighlights(fragment: Y.XmlFragment, threads: readonly InlineThread[]): DocHighlight[] {
  const doc = fragment.doc;
  if (!doc) return [];
  let cached: Y.XmlElement[] | null = null;
  const order = () => (cached ??= textblocks(fragment));
  const out: DocHighlight[] = [];
  for (const th of threads) {
    const a = resolve(doc, th.anchor.start);
    const b = resolve(doc, th.anchor.end);
    if (!a || !b) continue;
    for (const [el, from, to] of spans(a, b, order)) {
      const blockId = el.getAttribute("blockId");
      if (typeof blockId === "string" && to > from) out.push({ blockId, from, to, threadId: th.id, ...(th.resolved ? { resolved: true } : {}) });
    }
  }
  return out;
}
