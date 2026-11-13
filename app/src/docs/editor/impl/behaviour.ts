// Editor-wide commands and keys that are not tied to one node: alignment, indent, block conversions.
import { Extension } from "@tiptap/core";
import type { TextAlign } from "../../schema/types";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    osBehaviour: {
      setTextAlign: (align: TextAlign | null) => ReturnType;
      indentBlock: () => ReturnType;
      outdentBlock: () => ReturnType;
    };
  }
}

const ALIGNABLE = new Set(["paragraph", "heading"]);
const MAX_INDENT = 8;

export const Behaviour = Extension.create({
  name: "osBehaviour",
  addCommands() {
    const setOnTextblocks =
      (fn: (attrs: Record<string, unknown>) => Record<string, unknown> | null) =>
      () =>
      ({ tr, state, dispatch }: { tr: import("@tiptap/pm/state").Transaction; state: import("@tiptap/pm/state").EditorState; dispatch?: unknown }) => {
        let changed = false;
        const { from, to } = state.selection;
        state.doc.nodesBetween(from, to, (node, pos) => {
          if (!ALIGNABLE.has(node.type.name)) return true;
          const next = fn(node.attrs);
          if (next) {
            changed = true;
            if (dispatch) tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...next });
          }
          return false;
        });
        return changed;
      };
    return {
      setTextAlign: (align) => setOnTextblocks((a) => (a.textAlign === align ? null : { textAlign: align }))(),
      indentBlock: setOnTextblocks((a) => (Number(a.indent) >= MAX_INDENT ? null : { indent: Number(a.indent) + 1 })),
      outdentBlock: setOnTextblocks((a) => (Number(a.indent) <= 0 ? null : { indent: Number(a.indent) - 1 })),
    };
  },
});
