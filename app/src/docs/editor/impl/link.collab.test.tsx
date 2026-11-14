// A peer writes a refused link straight into Yjs (an old or hostile client). Every other client renders it as
// text and none of them writes a "fix" back (no write storm, nothing in anyone's undo). Only a local edit of that
// link's own text drops the mark, once, from that client.
import "../testing/setup";
import { describe, expect, it } from "vitest";
import { act, render } from "@testing-library/react";
import * as Y from "yjs";
import { Awareness } from "y-protocols/awareness";
import { prosemirrorJSONToYXmlFragment } from "@tiptap/y-tiptap";
import DocEditorImpl from "./DocEditorImpl";
import { DocStatic } from "../DocStatic";
import { pmSchema } from "../../schema/pm";
import { yFragmentToJSON } from "../../schema/yjson";
import type { DocServices } from "../types";

const NET = "net";
const flush = async () => {
  for (let i = 0; i < 6; i += 1) await act(async () => new Promise((r) => setTimeout(r, 0)));
};
const user = { id: "u", name: "U", email: "u@exowatt.com", color: "#ff6363" };
const start = {
  type: "doc",
  content: [
    { type: "paragraph", attrs: { blockId: "p1aaaaaaaa" }, content: [{ type: "text", text: "hello" }] },
    { type: "paragraph", attrs: { blockId: "p2aaaaaaaa" }, content: [{ type: "text", text: "second" }] },
  ],
};
type Ed = { getJSON(): unknown; view: import("@tiptap/pm/view").EditorView };
const edOf = (c: HTMLElement) => (c.querySelector(".ProseMirror") as unknown as { editor: Ed }).editor;
const hasRefused = (json: unknown) => JSON.stringify(json).includes('"href":"javascript:alert(1)"');

/** Three docs wired as a mesh; each counts the updates it produced itself. */
function mesh(n: number) {
  const docs = Array.from({ length: n }, () => new Y.Doc());
  prosemirrorJSONToYXmlFragment(pmSchema(), start, docs[0].getXmlFragment("default"));
  docs.slice(1).forEach((d) => Y.applyUpdate(d, Y.encodeStateAsUpdate(docs[0]), NET));
  const own = docs.map(() => 0);
  docs.forEach((d, i) =>
    d.on("update", (u: Uint8Array, origin: unknown) => {
      if (origin === NET) return;
      own[i] += 1;
      docs.forEach((o, j) => j !== i && Y.applyUpdate(o, u, NET));
    }),
  );
  return { docs, own };
}

describe("refused links from a peer", () => {
  it("render as text on every client, and no client rewrites them", async () => {
    const { docs, own } = mesh(3);
    const editors = docs.slice(1).map((ydoc) =>
      render(
        <DocEditorImpl ydoc={ydoc} awareness={new Awareness(ydoc)} pageId="p" readOnly={false} visible synced user={user} width="narrow" services={{ openLink: () => {} } as unknown as DocServices} toolbarEl={null} onMounted={() => {}} />,
      ),
    );
    await flush();
    const before = [...own];
    act(() => {
      const text = (docs[0].getXmlFragment("default").get(0) as Y.XmlElement).get(0) as Y.XmlText;
      text.insert(5, " evil", { link: { href: "javascript:alert(1)" } });
    });
    await flush();
    expect(own[0] - before[0]).toBe(1);
    expect(own.slice(1)).toEqual(before.slice(1));
    // Not rewritten: the mark is still in both editors' state and in every Y.Doc.
    for (const e of editors) expect(hasRefused(edOf(e.container).getJSON())).toBe(true);
    for (const d of docs) expect(hasRefused(yFragmentToJSON(d.getXmlFragment("default")))).toBe(true);
    // A local edit elsewhere writes only itself (no deferred "fix" riding along).
    const b = edOf(editors[0].container);
    act(() => void b.view.dispatch(b.view.state.tr.insertText("!", b.view.state.doc.content.size - 1)));
    await flush();
    expect(own[1] - before[1]).toBe(1);
    expect(own[2]).toBe(before[2]);
    for (const d of docs) expect(hasRefused(yFragmentToJSON(d.getXmlFragment("default")))).toBe(true);
    for (const e of editors) {
      const body = e.container.querySelector(".ProseMirror")!;
      expect(body.querySelector("p")!.textContent).toBe("hello evil");
      expect(body.querySelector("a")).toBeNull();
    }
    const json = yFragmentToJSON(docs[1].getXmlFragment("default"));
    const s = render(<DocStatic doc={json} width="narrow" />);
    expect(s.container.querySelector(".os-doc-body p")!.textContent).toBe("hello evil");
    expect(s.container.querySelector("a")).toBeNull();
    s.unmount();
    editors.forEach((e) => e.unmount());
  });
});
