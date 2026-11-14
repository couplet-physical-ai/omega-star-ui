// Inline comment anchors survive remote edits before them (Y relative positions, not offsets).
import "../testing/setup";
import { describe, expect, it } from "vitest";
import { act, render } from "@testing-library/react";
import * as Y from "yjs";
import { Awareness } from "y-protocols/awareness";
import { prosemirrorJSONToYXmlFragment, ySyncPluginKey } from "@tiptap/y-tiptap";
import { TextSelection } from "@tiptap/pm/state";
import DocEditorImpl from "./DocEditorImpl";
import { pmSchema } from "../../schema/pm";
import type { CommentSelection, DocEditorApi, DocServices, InlineThread } from "../types";

const flush = async () => {
  for (let i = 0; i < 5; i += 1) await act(async () => new Promise((r) => setTimeout(r, 0)));
};
const doc = { type: "doc", content: [{ type: "paragraph", attrs: { blockId: "p1aaaaaaaa" }, content: [{ type: "text", text: "hello brave new world" }] }] };
const user = { id: "u", name: "U", email: "u@exowatt.com", color: "#ff6363" };

describe("inline comment anchors", () => {
  it("decorates the anchored text, follows remote edits, reports clicks", async () => {
    const ydoc = new Y.Doc();
    prosemirrorJSONToYXmlFragment(pmSchema(), doc, ydoc.getXmlFragment("default"));
    let api: DocEditorApi | null = null;
    let clicked = "";
    let own = 0;
    ydoc.on("update", (_u: Uint8Array, origin: unknown) => void (origin === ySyncPluginKey && (own += 1)));
    const props = {
      ydoc, awareness: new Awareness(ydoc), pageId: "p", readOnly: true, visible: true, synced: true, user, width: "narrow" as const,
      services: {} as DocServices, toolbarEl: null, onMounted: () => {}, onReady: (a: DocEditorApi) => (api = a), onCommentClick: (id: string) => (clicked = id),
    };
    const r = render(<DocEditorImpl {...props} />);
    await flush();
    const view = (r.container.querySelector(".ProseMirror") as unknown as { editor: { view: import("@tiptap/pm/view").EditorView } }).editor.view;
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 7, 12)));
    const anchor = api!.addInlineCommentAnchor();
    expect(anchor?.quote).toBe("brave");
    const threads: InlineThread[] = [{ id: "t1", anchor: anchor!, resolved: false }];
    r.rerender(<DocEditorImpl {...props} comments={threads} activeThread="t1" />);
    await flush();
    const mark = () => r.container.querySelector('.os-comment[data-thread="t1"]');
    expect(mark()?.textContent).toBe("brave");
    expect(mark()?.classList.contains("is-active")).toBe(true);

    const peer = new Y.Doc();
    Y.applyUpdate(peer, Y.encodeStateAsUpdate(ydoc));
    const para = peer.getXmlFragment("default").get(0) as Y.XmlElement;
    (para.get(0) as Y.XmlText).insert(0, "oh ");
    await act(async () => Y.applyUpdate(ydoc, Y.encodeStateAsUpdate(peer, Y.encodeStateVector(ydoc))));
    await flush();
    expect(view.state.doc.textContent).toBe("oh hello brave new world");
    expect(mark()?.textContent).toBe("brave");

    view.someProp("handleClick", (f) => f(view, 11, new MouseEvent("click")));
    expect(clicked).toBe("t1");
    r.rerender(<DocEditorImpl {...props} comments={[{ ...threads[0], resolved: true }]} activeThread={null} />);
    await flush();
    expect(mark()).toBeNull();
    // A read-only (comment-level) reader's anchors and highlights change nothing in the shared doc.
    expect(own).toBe(0);
    r.unmount();
  });

  it("Mod-Alt-M on a read-only DOM selection sends anchor, text and blockIds to onCommentSelection", async () => {
    const ydoc = new Y.Doc();
    prosemirrorJSONToYXmlFragment(pmSchema(), doc, ydoc.getXmlFragment("default"));
    const sent: CommentSelection[] = [];
    const props = {
      ydoc, awareness: new Awareness(ydoc), pageId: "p", readOnly: true, visible: true, synced: true, user, width: "narrow" as const,
      services: {} as DocServices, toolbarEl: null, onMounted: () => {}, onCommentSelection: (s: CommentSelection) => void sent.push(s),
    };
    const r = render(<DocEditorImpl {...props} />);
    await flush();
    const text = r.container.querySelector(".ProseMirror p")!.firstChild!;
    const range = document.createRange();
    range.setStart(text, 6);
    range.setEnd(text, 11);
    document.getSelection()!.removeAllRanges();
    document.getSelection()!.addRange(range);
    const key = () => new KeyboardEvent("keydown", { key: "µ", code: "KeyM", ctrlKey: true, altKey: true, bubbles: true, cancelable: true });
    const e = key();
    window.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
    expect(sent.length).toBe(1);
    expect(sent[0].text).toBe("brave");
    expect(sent[0].anchor.quote).toBe("brave");
    expect(sent[0].blockIds).toEqual(["p1aaaaaaaa"]);
    document.getSelection()!.removeAllRanges();
    const idle = key();
    window.dispatchEvent(idle);
    expect(idle.defaultPrevented).toBe(false);
    expect(sent.length).toBe(1);
    r.unmount();
  });
});
