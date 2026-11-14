// Comment highlights on DocStatic (view-level readers) match the editor's anchors: same text, same tint classes, the
// shortest thread wins a click; the Yjs mapper turns stored anchors into per-textblock ranges.
import "../testing/setup";
import { describe, expect, it } from "vitest";
import { act, fireEvent, render } from "@testing-library/react";
import * as Y from "yjs";
import { Awareness } from "y-protocols/awareness";
import { prosemirrorJSONToYXmlFragment } from "@tiptap/y-tiptap";
import { TextSelection } from "@tiptap/pm/state";
import { DocStatic } from "../DocStatic";
import DocEditorImpl from "../impl/DocEditorImpl";
import { inlineHighlights } from "../highlights";
import { pmSchema } from "../../schema/pm";
import type { DocEditorApi, DocServices, InlineThread } from "../types";

const flush = async () => {
  for (let i = 0; i < 5; i += 1) await act(async () => new Promise((r) => setTimeout(r, 0)));
};
const user = { id: "u", name: "U", email: "u@exowatt.com", color: "#ff6363" };
const p = (blockId: string, content: unknown[]) => ({ type: "paragraph", attrs: { blockId }, content });
const t = (text: string, marks?: unknown[]) => (marks ? { type: "text", text, marks } : { type: "text", text });
const doc = {
  type: "doc",
  content: [
    p("p1aaaaaaaa", [t("hello "), t("brave", [{ type: "bold" }]), t(" new "), { type: "mention", attrs: { id: "u1", label: "Ada" } }, t(" world")]),
    { type: "panel", attrs: { blockId: "pn1aaaaaaa", kind: "info", emoji: null }, content: [p("p2aaaaaaaa", [t("inside the panel")])] },
    p("p3aaaaaaaa", [t("last line here")]),
  ],
};
const texts = (root: Element) => [...root.querySelectorAll(".os-comment")].map((e) => e.textContent).join("|");

describe("DocStatic highlights", () => {
  it("splits text across marks, merges overlaps onto one element (as ProseMirror does), clicks report the shortest", () => {
    const clicked: string[] = [];
    const hl = [
      { blockId: "p1aaaaaaaa", from: 3, to: 16, threadId: "long" },
      { blockId: "p1aaaaaaaa", from: 6, to: 11, threadId: "short" },
    ];
    const r = render(<DocStatic doc={doc} width="narrow" highlights={hl} onHighlightClick={(id) => clicked.push(id)} />);
    const para = r.container.querySelector("p")!;
    expect(para.textContent).toBe("hello brave new @Ada world");
    const short = para.querySelector('[data-thread="short"]')!;
    expect(short.textContent).toBe("brave");
    expect(short.className).toBe("os-comment os-comment");
    expect(short.closest("strong")).not.toBeNull();
    expect(texts(para)).toBe("lo |brave| new ");
    fireEvent.click(short);
    fireEvent.click(para.querySelector('[data-thread="long"]')!);
    expect(clicked).toEqual(["short", "long"]);
    r.unmount();
  });

  it("resolved threads draw only while active, with the editor's classes", () => {
    const hl = [{ blockId: "p3aaaaaaaa", from: 0, to: 4, threadId: "r", resolved: true }];
    const r = render(<DocStatic doc={doc} width="narrow" highlights={hl} />);
    expect(r.container.querySelector(".os-comment")).toBeNull();
    r.rerender(<DocStatic doc={doc} width="narrow" highlights={hl} activeThread="r" />);
    expect(r.container.querySelector(".os-comment")?.className).toBe("os-comment is-active is-resolved");
    r.unmount();
  });

  it("inlineHighlights maps stored anchors with Yjs alone, and DocStatic draws what the editor draws", async () => {
    const ydoc = new Y.Doc();
    prosemirrorJSONToYXmlFragment(pmSchema(), doc, ydoc.getXmlFragment("default"));
    let api: DocEditorApi | null = null;
    const props = { ydoc, awareness: new Awareness(ydoc), pageId: "p", readOnly: true, visible: true, synced: true, user, width: "narrow" as const, services: {} as DocServices, toolbarEl: null, onMounted: () => {}, onReady: (a: DocEditorApi) => (api = a) };
    const l = render(<DocEditorImpl {...props} />);
    await flush();
    const view = (l.container.querySelector(".ProseMirror") as unknown as { editor: { view: import("@tiptap/pm/view").EditorView } }).editor.view;
    const anchor = (from: number, to: number) => {
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, from, to)));
      return api!.addInlineCommentAnchor()!;
    };
    const p1 = 1;
    const threads: InlineThread[] = [
      { id: "a", anchor: anchor(p1 + 7, p1 + 11), resolved: false },
      { id: "b", anchor: anchor(p1 + 13, p1 + 21), resolved: false },
      { id: "c", anchor: anchor(p1 + 20, view.state.doc.content.size - 3), resolved: false },
    ];
    l.rerender(<DocEditorImpl {...props} comments={threads} />);
    await flush();
    const hl = inlineHighlights(ydoc.getXmlFragment("default"), threads);
    expect(hl).toEqual([
      { blockId: "p1aaaaaaaa", from: 7, to: 11, threadId: "a" },
      { blockId: "p1aaaaaaaa", from: 13, to: 21, threadId: "b" },
      { blockId: "p1aaaaaaaa", from: 20, to: 23, threadId: "c" },
      { blockId: "p2aaaaaaaa", from: 0, to: 16, threadId: "c" },
      { blockId: "p3aaaaaaaa", from: 0, to: 12, threadId: "c" },
    ]);
    const s = render(<DocStatic doc={doc} width="narrow" highlights={hl} />);
    const live = view.dom as HTMLElement;
    expect(texts(s.container)).toBe(texts(live));
    expect(texts(s.container)).toContain("rave");
    s.unmount();
    const peer = new Y.Doc();
    Y.applyUpdate(peer, Y.encodeStateAsUpdate(ydoc));
    ((peer.getXmlFragment("default").get(0) as Y.XmlElement).get(0) as Y.XmlText).insert(0, "oh ");
    Y.applyUpdate(ydoc, Y.encodeStateAsUpdate(peer, Y.encodeStateVector(ydoc)));
    expect(inlineHighlights(ydoc.getXmlFragment("default"), threads.slice(0, 1))).toEqual([{ blockId: "p1aaaaaaaa", from: 10, to: 14, threadId: "a" }]);
    l.unmount();
  });
});
