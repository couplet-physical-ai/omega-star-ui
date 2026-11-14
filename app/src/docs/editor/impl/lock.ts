// The write lock: a view-level reader (readOnly) or a page holding content this schema cannot build (schemaError).
// Enforced below React: no local transaction may change the doc, and the Yjs undo stack is emptied (undo/redo write
// Yjs directly, outside ProseMirror). Only y-sync's own Yjs → ProseMirror transactions pass.
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey, type Transaction } from "@tiptap/pm/state";
import { ySyncPluginKey, yUndoPluginKey } from "@tiptap/y-tiptap";
import type { EditorState } from "@tiptap/pm/state";

/** The one rule every path uses (useEditor options, setEditable, the plugin below). */
export const isLocked = (readOnly: boolean, schemaError: unknown): boolean => readOnly || !!schemaError;

const fromYSync = (tr: Transaction) => !!(tr.getMeta(ySyncPluginKey) as { isChangeOrigin?: boolean } | undefined)?.isChangeOrigin;

export const lockKey = new PluginKey("osWriteLock");

export function lockExtension(locked: () => boolean) {
  return Extension.create({
    name: "osWriteLock",
    priority: 10_000,
    addProseMirrorPlugins: () => [
      new Plugin({ key: lockKey, filterTransaction: (tr) => !tr.docChanged || !locked() || fromYSync(tr) }),
    ],
  });
}

/** Called the moment the lock engages: nothing local may be undone into the shared doc. */
export function clearUndo(state: EditorState | undefined): void {
  const um = state ? (yUndoPluginKey.getState(state) as { undoManager?: { clear(): void } } | undefined)?.undoManager : undefined;
  um?.clear();
}
