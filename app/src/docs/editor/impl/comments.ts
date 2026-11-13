// Inline comment anchors: Y.RelativePosition pairs (from addInlineCommentAnchor) drawn as inline decorations.
// Local edits map the decorations; remote updates and new thread lists re-resolve them from the Y positions.
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import * as Y from "yjs";
import { absolutePositionToRelativePosition, relativePositionToAbsolutePosition, ySyncPluginKey } from "@tiptap/y-tiptap";
import type { EditorView } from "@tiptap/pm/view";
import type { CommentSelection, InlineThread } from "../types";

export interface Threads {
  list: InlineThread[];
  active: string | null;
}

const key = new PluginKey<DecorationSet>("osComments");
const META = "osCommentThreads";

function resolve(state: EditorState, anchor: unknown): number | null {
  const sync = ySyncPluginKey.getState(state);
  const binding = sync?.binding;
  if (!binding || !anchor) return null;
  try {
    const rel = Y.createRelativePositionFromJSON(anchor);
    return relativePositionToAbsolutePosition(binding.doc, binding.type as Y.XmlFragment, rel, binding.mapping);
  } catch {
    return null;
  }
}

function build(state: EditorState, t: Threads): DecorationSet {
  const decos: Decoration[] = [];
  for (const th of t.list) {
    const active = th.id === t.active;
    if (th.resolved && !active) continue;
    const from = resolve(state, th.anchor.start);
    const to = resolve(state, th.anchor.end);
    if (from === null || to === null || to <= from || to > state.doc.content.size) continue;
    const cls = `os-comment${active ? " is-active" : ""}${th.resolved ? " is-resolved" : ""}`;
    decos.push(Decoration.inline(from, to, { class: cls, "data-thread": th.id }, { thread: th.id, active }));
  }
  return DecorationSet.create(state.doc, decos);
}

/** Transactions y-sync made from Y changes (remote edits, Y undo, the first render) rebuild the whole doc. */
const isRemote = (tr: Transaction) => tr.docChanged && !!tr.getMeta(ySyncPluginKey);

/** The thread under a document position: the shortest anchor wins (nested comments). */
export function threadAt(state: EditorState, pos: number): string | null {
  const found = key.getState(state)?.find(pos, pos) ?? [];
  let best: Decoration | null = null;
  for (const d of found) if (!best || d.to - d.from < best.to - best.from) best = d;
  return (best?.spec as { thread?: string } | undefined)?.thread ?? null;
}

declare module "@tiptap/core" {
  interface Storage {
    osComments: Threads;
  }
}

export interface CommentOptions {
  onClick: (threadId: string) => void;
}

export const CommentAnchors = Extension.create<CommentOptions, Threads>({
  name: "osComments",
  addOptions: () => ({ onClick: () => {} }),
  addStorage: () => ({ list: [], active: null }),
  addProseMirrorPlugins() {
    const storage = this.storage;
    const options = this.options;
    return [
      new Plugin<DecorationSet>({
        key,
        state: {
          init: () => DecorationSet.empty,
          apply(tr, set, _old, next) {
            if (tr.getMeta(META) || (isRemote(tr) && storage.list.length)) return build(next, storage);
            return tr.docChanged ? set.map(tr.mapping, tr.doc) : set;
          },
        },
        props: {
          decorations: (state) => key.getState(state),
          handleClick(view, pos) {
            const id = threadAt(view.state, pos);
            if (id) options.onClick(id);
            return false;
          },
        },
      }),
    ];
  },
});

/** Push a new thread list / active thread into the editor (one transaction, not added to history). */
export function setThreads(view: { state: EditorState; dispatch(tr: Transaction): void }, storage: Threads, list: InlineThread[], active: string | null): void {
  storage.list = list;
  storage.active = active;
  view.dispatch(view.state.tr.setMeta(META, true).setMeta("addToHistory", false));
}

/** The selected range: the DOM selection when it lies in the editor (read-only callers), else the PM one. */
function selectedRange(view: EditorView): { from: number; to: number; rect: DOMRect | null } | null {
  const dom = view.dom.ownerDocument.getSelection();
  if (dom && dom.rangeCount && !dom.isCollapsed && view.dom.contains(dom.anchorNode) && view.dom.contains(dom.focusNode)) {
    const r = dom.getRangeAt(0);
    try {
      const a = view.posAtDOM(r.startContainer, r.startOffset);
      const b = view.posAtDOM(r.endContainer, r.endOffset);
      if (b > a) return { from: a, to: b, rect: typeof r.getBoundingClientRect === "function" ? r.getBoundingClientRect() : null };
    } catch {
      /* fall back to the editor selection */
    }
  }
  const { from, to, empty } = view.state.selection;
  return empty ? null : { from, to, rect: null };
}

function coordsRect(view: EditorView, from: number, to: number): DOMRect {
  try {
    const a = view.coordsAtPos(from);
    const b = view.coordsAtPos(to);
    return new DOMRect(Math.min(a.left, b.left), a.top, Math.max(1, Math.abs(b.right - a.left)), Math.max(1, b.bottom - a.top));
  } catch {
    return new DOMRect();
  }
}

function blockIdsBetween(view: EditorView, from: number, to: number): string[] {
  const ids: string[] = [];
  view.state.doc.nodesBetween(from, to, (node) => {
    if (typeof node.attrs.blockId === "string") ids.push(node.attrs.blockId);
    return !node.isTextblock;
  });
  return ids;
}

/** Anchor + quote + rect for the current selection, or null (nothing selected, or no Yjs binding). */
export function commentSelection(view: EditorView): CommentSelection | null {
  const range = selectedRange(view);
  const binding = ySyncPluginKey.getState(view.state)?.binding;
  if (!range || !binding) return null;
  const frag = binding.type as Y.XmlFragment;
  const start = Y.relativePositionToJSON(absolutePositionToRelativePosition(range.from, frag, binding.mapping));
  const end = Y.relativePositionToJSON(absolutePositionToRelativePosition(range.to, frag, binding.mapping));
  const text = view.state.doc.textBetween(range.from, range.to, " ", " ");
  const rect = range.rect ?? coordsRect(view, range.from, range.to);
  return { anchor: { start, end, quote: text.slice(0, 500) }, text, rect, blockIds: blockIdsBetween(view, range.from, range.to) };
}

const isCommentKey = (e: KeyboardEvent) => (e.metaKey || e.ctrlKey) && e.altKey && !e.shiftKey && e.code === "KeyM";

/** Mod-Alt-M on a selection inside `view` calls `send` (a window listener: read-only editors are not focusable). */
export function listenCommentKey(view: EditorView, send: () => boolean): () => void {
  const onKey = (e: KeyboardEvent) => {
    if (!isCommentKey(e) || e.defaultPrevented) return;
    const sel = view.dom.ownerDocument.getSelection();
    if (!sel?.anchorNode || !view.dom.contains(sel.anchorNode)) return;
    if (!send()) return;
    e.preventDefault();
    e.stopPropagation();
  };
  window.addEventListener("keydown", onKey, true);
  return () => window.removeEventListener("keydown", onKey, true);
}
