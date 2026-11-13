// A stand-in for docs-editor's DocEditor/DocStatic until its branch is merged here: paints ProseMirror JSON as
// static, read-only HTML (paragraphs, headings, lists, quotes, code, marks) so the shell can be built and tested.

import { createElement, Fragment, useEffect, type ReactNode } from "react";
import type { DocEditorProps, DocStaticProps } from "./editorApi";

interface PmNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: PmNode[];
  text?: string;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
}

const TAGS: Record<string, string> = {
  paragraph: "p", blockquote: "blockquote", bulletList: "ul", orderedList: "ol", listItem: "li", taskList: "ul", taskItem: "li",
  codeBlock: "pre", horizontalRule: "hr", hardBreak: "br", table: "table", tableRow: "tr", tableHeader: "th", tableCell: "td",
};
const MARKS: Record<string, string> = { bold: "strong", italic: "em", underline: "u", strike: "s", code: "code", subscript: "sub", superscript: "sup" };

function text(n: PmNode, key: number): ReactNode {
  let out: ReactNode = n.text ?? "";
  for (const m of n.marks ?? []) {
    if (m.type === "link") out = createElement("a", { href: String(m.attrs?.href ?? "#"), rel: "noreferrer", target: "_blank" }, out);
    else if (MARKS[m.type]) out = createElement(MARKS[m.type], null, out);
  }
  return createElement(Fragment, { key }, out);
}

function node(n: PmNode, key: number): ReactNode {
  if (n.type === "text") return text(n, key);
  const kids = (n.content ?? []).map(node);
  const id = typeof n.attrs?.blockId === "string" ? n.attrs.blockId : undefined;
  if (n.type === "heading") return createElement(`h${Math.min(6, Math.max(1, Number(n.attrs?.level ?? 1)))}`, { key, id: id && `h-${id}`, "data-block-id": id }, kids);
  const tag = TAGS[n.type] ?? "div";
  if (tag === "hr" || tag === "br") return createElement(tag, { key });
  return createElement(tag, { key, "data-block-id": id, id: id && `b-${id}` }, kids.length ? kids : tag === "p" ? createElement("br") : null);
}

export function DocStatic({ doc, width }: DocStaticProps) {
  const root = (doc && typeof doc === "object" ? doc : { type: "doc", content: [] }) as PmNode;
  return <div className={`dx-doc dx-doc-static w-${width}`}>{(root.content ?? []).map(node)}</div>;
}

export function DocEditor({ initial, width, onReady, onOutline }: DocEditorProps) {
  useEffect(() => {
    const root = (initial && typeof initial === "object" ? initial : { content: [] }) as PmNode;
    const outline = (root.content ?? [])
      .filter((n) => n.type === "heading")
      .map((n) => ({ id: String(n.attrs?.blockId ?? ""), level: Number(n.attrs?.level ?? 1), text: (n.content ?? []).map((t) => t.text ?? "").join("") }));
    onOutline?.(outline);
    onReady?.({
      getOutline: () => outline,
      scrollToBlock: (id) => {
        const el = document.getElementById(`h-${id}`) ?? document.getElementById(`b-${id}`);
        el?.scrollIntoView({ block: "start" });
        return !!el;
      },
      addInlineCommentAnchor: () => null,
      insertContent: () => false,
      getSelection: () => null,
      focus: () => {},
      blockIdAt: () => null,
    });
  }, [initial]); // eslint-disable-line react-hooks/exhaustive-deps
  return <DocStatic doc={initial} width={width} />;
}
