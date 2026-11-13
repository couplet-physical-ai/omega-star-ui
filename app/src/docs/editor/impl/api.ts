// DocEditorApi over a Tiptap editor: outline, block lookup, selection, comment anchors, insert.
import type { Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { TextSelection } from "@tiptap/pm/state";
import * as Y from "yjs";
import { absolutePositionToRelativePosition, ySyncPluginKey } from "@tiptap/y-tiptap";
import { marked } from "marked";
import DOMPurify from "dompurify";
import type { DocEditorApi, InsertOptions, OutlineItem, SelectionInfo } from "../types";

export function outlineOf(doc: PMNode): OutlineItem[] {
  const out: OutlineItem[] = [];
  doc.descendants((node) => {
    if (node.type.name === "heading") {
      if (node.attrs.blockId) out.push({ id: node.attrs.blockId as string, level: node.attrs.level as number, text: node.textContent });
      return false;
    }
    return !node.isTextblock && !node.isAtom;
  });
  return out;
}

export function findBlock(doc: PMNode, id: string): { pos: number; node: PMNode } | null {
  let hit: { pos: number; node: PMNode } | null = null;
  doc.descendants((node, pos) => {
    if (hit) return false;
    if (node.attrs.blockId === id) {
      hit = { pos, node };
      return false;
    }
    return !node.isTextblock;
  });
  return hit;
}

export function blockIdAt(doc: PMNode, pos: number): string | null {
  const $p = doc.resolve(Math.max(0, Math.min(pos, doc.content.size)));
  const after = $p.nodeAfter;
  if (after?.attrs.blockId && $p.depth === 0) return after.attrs.blockId as string;
  for (let d = $p.depth; d > 0; d -= 1) {
    const id = $p.node(d).attrs.blockId;
    if (typeof id === "string") return id;
  }
  return null;
}

export function selectionInfo(editor: Editor): SelectionInfo {
  const { state } = editor;
  const { from, to, empty } = state.selection;
  const ids = new Set<string>();
  state.doc.nodesBetween(from, Math.max(to, from + 1), (node, pos) => {
    if (typeof node.attrs.blockId === "string" && pos + node.nodeSize > from) ids.add(node.attrs.blockId);
    return !node.isTextblock;
  });
  return { text: state.doc.textBetween(from, to, "\n", " "), empty, blockIds: [...ids], from, to };
}

const FLASH_MS = 1200;

function scrollToBlock(editor: Editor, id: string, opts: { flash?: boolean } = {}): boolean {
  const hit = findBlock(editor.state.doc, id);
  if (!hit) return false;
  const el = editor.view.nodeDOM(hit.pos);
  const target = el instanceof HTMLElement ? el : null;
  target?.scrollIntoView({ block: "start", behavior: "auto" });
  if (target && opts.flash) {
    target.classList.add("os-flash");
    setTimeout(() => target.classList.remove("os-flash"), FLASH_MS);
  }
  const inside = Math.min(hit.pos + 1, editor.state.doc.content.size);
  if (editor.isEditable && hit.node.isTextblock) editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, inside)));
  return true;
}

function commentAnchor(editor: Editor): { start: unknown; end: unknown; quote: string } | null {
  const { from, to, empty } = editor.state.selection;
  const sync = ySyncPluginKey.getState(editor.state);
  if (empty || !sync?.binding) return null;
  const { binding } = sync;
  const frag = binding.type as Y.XmlFragment;
  const start = absolutePositionToRelativePosition(from, frag, binding.mapping);
  const end = absolutePositionToRelativePosition(to, frag, binding.mapping);
  return { start: Y.relativePositionToJSON(start), end: Y.relativePositionToJSON(end), quote: editor.state.doc.textBetween(from, to, " ", " ").slice(0, 500) };
}

function toInsertable(content: string | object, format: InsertOptions["format"]): string | object {
  if (typeof content !== "string") return content;
  if (format === "json") return JSON.parse(content) as object;
  if (format === "text") return { type: "text", text: content };
  const html = marked.parse(content, { async: false, gfm: true }) as string;
  return DOMPurify.sanitize(html, { USE_PROFILES: { html: true } });
}

function insertContent(editor: Editor, content: string | object, opts: InsertOptions = {}): boolean {
  let value: string | object;
  try {
    value = toInsertable(content, opts.format ?? "markdown");
  } catch {
    return false;
  }
  const chain = editor.chain();
  if (opts.at === "end") chain.focus("end");
  return chain.insertContent(value as never).run();
}

export function makeApi(editor: Editor, hooks: { openFind(): void; openShortcuts(): void }): DocEditorApi {
  return {
    getOutline: () => outlineOf(editor.state.doc),
    scrollToBlock: (id, opts) => scrollToBlock(editor, id, opts),
    addInlineCommentAnchor: () => commentAnchor(editor),
    insertContent: (c, o) => insertContent(editor, c, o),
    getSelection: () => selectionInfo(editor),
    focus: () => void editor.commands.focus(),
    blockIdAt: (pos) => blockIdAt(editor.state.doc, pos ?? editor.state.selection.from),
    openFind: hooks.openFind,
    openShortcuts: hooks.openShortcuts,
    wordCount: () => ({ words: editor.storage.characterCount?.words?.() ?? 0, characters: editor.storage.characterCount?.characters?.() ?? 0 }),
  };
}
