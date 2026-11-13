// The editor's extension list: schema nodes + marks, behaviour, and (when a Y.Doc is given) collaboration.
import type { AnyExtension, Extensions } from "@tiptap/core";
import { Dropcursor, Gapcursor, TrailingNode, Placeholder, CharacterCount } from "@tiptap/extensions";
import Collaboration from "@tiptap/extension-collaboration";
import CollaborationCaret from "@tiptap/extension-collaboration-caret";
import type * as Y from "yjs";
import type { Awareness } from "y-protocols/awareness";
import { nodeExtensions } from "./nodes";
import { markExtensions } from "./marks";
import { BlockIds } from "./blockId";
import { Behaviour } from "./behaviour";
import { Paste } from "./paste";
import { caretElement, selectionAttrs } from "./carets";
import type { DocUser } from "../types";

export interface BuildOptions {
  ydoc?: Y.Doc;
  field?: string;
  awareness?: Awareness;
  user?: DocUser;
  placeholder?: string;
  onInvalidContent?: (e: Error) => void;
  extra?: AnyExtension[];
}

export function awarenessUser(u: DocUser): Record<string, string> {
  const out: Record<string, string> = { id: u.id, name: u.name, email: u.email, color: u.color };
  if (u.avatar) out.avatar = u.avatar;
  return out;
}

function collab(o: BuildOptions): Extensions {
  if (!o.ydoc) return [];
  const out: Extensions = [
    Collaboration.configure({
      document: o.ydoc,
      field: o.field ?? "default",
      ySyncOptions: { onInvalidContent: (e: Error) => o.onInvalidContent?.(e) },
    }),
  ];
  if (o.awareness && o.user) {
    out.push(
      CollaborationCaret.configure({
        provider: { awareness: o.awareness },
        user: awarenessUser(o.user),
        render: caretElement,
        selectionRender: selectionAttrs,
      }),
    );
  }
  return out;
}

export function buildExtensions(o: BuildOptions = {}): Extensions {
  return [
    ...nodeExtensions(),
    ...markExtensions(),
    BlockIds,
    Behaviour,
    Paste,
    Dropcursor.configure({ width: 2, class: "os-dropcursor" }),
    Gapcursor,
    TrailingNode.configure({ node: "paragraph", notAfter: ["paragraph"] }),
    CharacterCount,
    Placeholder.configure({
      showOnlyWhenEditable: true,
      showOnlyCurrent: true,
      includeChildren: false,
      placeholder: ({ editor, node }) => (node.type.name === "paragraph" && editor.state.doc.childCount === 1 ? (o.placeholder ?? "Type / to insert anything, or just start writing") : ""),
    }),
    ...collab(o),
    ...(o.extra ?? []),
  ];
}
