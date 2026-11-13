// Comment-level readers (read-only + onCommentSelection) get a bubble with only Comment and Copy link.
import { describe, expect, it, vi } from "vitest";
import { act, render } from "@testing-library/react";
import * as Y from "yjs";
import { Awareness } from "y-protocols/awareness";
import { prosemirrorJSONToYXmlFragment } from "@tiptap/y-tiptap";
import { TextSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import DocEditorImpl from "../../../DocEditorImpl";
import { pmSchema } from "../../../../../schema/pm";
import type { CommentSelection, DocServices } from "../../../../types";

// Copper screenshots do not paint selections, so the anchor geometry is proven here: the bubble sits on the
// rect of exactly the selected range (posToDOMRect(from, to)), centred above it.
const rects: [number, number][] = [];
vi.mock("@tiptap/core", async (orig) => {
  const real = await orig<typeof import("@tiptap/core")>();
  return {
    ...real,
    posToDOMRect: (_v: unknown, from: number, to: number) => {
      rects.push([from, to]);
      return new DOMRect(300, 400, 120, 20);
    },
  };
});

const doc = { type: "doc", content: [{ type: "paragraph", attrs: { blockId: "p1aaaaaaaa" }, content: [{ type: "text", text: "hello brave new world" }] }] };
const user = { id: "u", name: "U", email: "u@exowatt.com", color: "#ff6363" };
const wait = (ms: number) => act(async () => new Promise((r) => setTimeout(r, ms)));

async function mount(readOnly: boolean, comment: boolean) {
  const ydoc = new Y.Doc();
  prosemirrorJSONToYXmlFragment(pmSchema(), doc, ydoc.getXmlFragment("default"));
  const sent: CommentSelection[] = [];
  const services = { linkToBlock: (id: string) => `https://x/d/p#b-${id}` } as unknown as DocServices;
  const r = render(
    <DocEditorImpl ydoc={ydoc} awareness={new Awareness(ydoc)} pageId="p" readOnly={readOnly} visible synced user={user} width="narrow" services={services}
      toolbarEl={null} onMounted={() => {}} onCommentSelection={comment ? (s) => void sent.push(s) : undefined} />,
  );
  await wait(300);
  const view = (r.container.querySelector(".ProseMirror") as unknown as { editor: { view: EditorView } }).editor.view;
  act(() => view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 7, 12))));
  await wait(450);
  const bar = document.querySelector<HTMLElement>(".os-fmt-bubble");
  const labels = bar ? [...bar.querySelectorAll("button")].map((b) => b.getAttribute("aria-label")) : null;
  return { r, bar, labels, sent };
}

describe("selection bubble for read-only callers", () => {
  it("comment level: only Comment and Copy link to block; Comment sends the selection", async () => {
    const { r, bar, labels, sent } = await mount(true, true);
    expect(labels).toEqual(["Comment", "Copy link to block"]);
    act(() => bar!.querySelector<HTMLButtonElement>('button[aria-label="Comment"]')!.click());
    expect(sent.map((s) => s.text)).toEqual(["brave"]);
    r.unmount();
  });

  it("anchors on the selected range's rect, centred above it", async () => {
    rects.length = 0;
    const html = document.documentElement;
    Object.defineProperty(html, "clientWidth", { value: 1200, configurable: true });
    Object.defineProperty(html, "clientHeight", { value: 900, configurable: true });
    const { r, bar } = await mount(true, true);
    expect(rects.at(-1)).toEqual([7, 12]);
    const pop = bar!.closest<HTMLElement>(".os-pop")!;
    const w = pop.getBoundingClientRect().width;
    expect(parseFloat(pop.style.left)).toBeCloseTo(300 + 60 - w / 2, 0);
    expect(parseFloat(pop.style.top)).toBeLessThanOrEqual(400 - 8);
    r.unmount();
    delete (html as unknown as Record<string, unknown>).clientWidth;
    delete (html as unknown as Record<string, unknown>).clientHeight;
  });

  it("view level (no comment callback): no bubble", async () => {
    const { r, bar } = await mount(true, false);
    expect(bar).toBeNull();
    r.unmount();
  });
});
