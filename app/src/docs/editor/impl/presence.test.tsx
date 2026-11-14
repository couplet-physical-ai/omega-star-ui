// Presence is untrusted: a peer's malformed cursor never breaks this editor, a peer that vanishes (or is nulled by
// the relay) leaves no caret behind, and what this client publishes stays far below the relay's 8 KiB cap.
import "../testing/setup";
import { afterEach, describe, expect, it } from "vitest";
import { act, render } from "@testing-library/react";
import * as Y from "yjs";
import { applyAwarenessUpdate, Awareness, encodeAwarenessUpdate } from "y-protocols/awareness";
import { prosemirrorJSONToYXmlFragment } from "@tiptap/y-tiptap";
import type { Editor } from "@tiptap/core";
import DocEditorImpl from "./DocEditorImpl";
import { awarenessUser, isRelPos } from "./presence";
import { inkOn, luminance } from "./carets";
import { pmSchema } from "../../schema/pm";
import type { DocServices } from "../types";

const flush = async () => {
  for (let i = 0; i < 6; i += 1) await act(async () => new Promise((r) => setTimeout(r, 0)));
};
const user = { id: "u", name: "U", email: "u@exowatt.com", color: "#ff6363" };
const start = { type: "doc", content: [{ type: "paragraph", attrs: { blockId: "p1aaaaaaaa" }, content: [{ type: "text", text: "one two" }] }] };

let cleanup: (() => void)[] = [];
afterEach(() => {
  cleanup.forEach((f) => f());
  cleanup = [];
});

async function mount() {
  const ydoc = new Y.Doc();
  prosemirrorJSONToYXmlFragment(pmSchema(), start, ydoc.getXmlFragment("default"));
  const awareness = new Awareness(ydoc);
  const services = { openLink: () => {} } as unknown as DocServices;
  const props = { ydoc, awareness, pageId: "p", readOnly: false, visible: true, synced: true, user, width: "narrow" as const, services, toolbarEl: null, onMounted: () => {} };
  const r = render(<DocEditorImpl {...props} />);
  cleanup.push(() => r.unmount());
  await flush();
  const editor = (r.container.querySelector(".ProseMirror") as unknown as { editor: Editor }).editor;
  return { ydoc, awareness, editor, root: r.container };
}

const BAD: unknown[] = [null, "x", 5, {}, { item: null }, { item: { client: "a", clock: 1 } }, { type: "t" }, { tname: 7 }, { item: { client: 1, clock: -1 } }, { assoc: "x", tname: "default" }];

describe("remote presence is untrusted", () => {
  it("malformed peer cursors never break the editor; a valid one shows; a vanished peer leaves no caret", async () => {
    const { ydoc, awareness, editor, root } = await mount();
    const peer = new Awareness(new Y.Doc());
    const send = () => act(() => applyAwarenessUpdate(awareness, encodeAwarenessUpdate(peer, [peer.clientID]), "relay"));
    for (const bad of BAD) {
      peer.setLocalState({ user: { name: "Peer", color: "#00ff00" }, cursor: { anchor: bad, head: bad } });
      send();
      expect(() => editor.commands.insertContent("x")).not.toThrow();
      await flush();
      expect(root.querySelector(".os-caret")).toBeNull();
    }
    const text = (ydoc.getXmlFragment("default").get(0) as Y.XmlElement).get(0) as Y.XmlText;
    const at = Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(text, 2));
    peer.setLocalState({ user: { name: "P".repeat(9000), color: "#00ff00" }, cursor: { anchor: at, head: at } });
    send();
    await flush();
    expect(root.querySelector(".os-caret-label")?.textContent).toBe("P".repeat(60));
    peer.setLocalState(null);
    send();
    await flush();
    expect(root.querySelector(".os-caret")).toBeNull();
    expect(editor.isDestroyed).toBe(false);
  });

  it("the agent label comes only from the server-set top-level agent, never from a peer's user.agent", async () => {
    const { ydoc, awareness, root } = await mount();
    const text = (ydoc.getXmlFragment("default").get(0) as Y.XmlElement).get(0) as Y.XmlText;
    const at = Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(text, 2));
    const show = async (state: Record<string, unknown>) => {
      const peer = new Awareness(new Y.Doc());
      peer.setLocalState({ ...state, cursor: { anchor: at, head: at } });
      act(() => applyAwarenessUpdate(awareness, encodeAwarenessUpdate(peer, [peer.clientID]), "relay"));
      await flush();
      const label = root.querySelector(".os-caret-label")?.textContent;
      peer.setLocalState(null);
      act(() => applyAwarenessUpdate(awareness, encodeAwarenessUpdate(peer, [peer.clientID]), "relay"));
      await flush();
      return label;
    };
    expect(await show({ user: { name: "Mallory", color: "#00ff00", agent: { name: "Felipe Arce" } } })).toBe("Mallory");
    expect(await show({ user: { name: "Grace", color: "#00ff00" }, agent: { id: "a", name: "Dexi" } })).toBe("Dexi (agent)");
  });

  it("a name label shows while its person acts and hides when they go idle; the caret stays", { timeout: 15000 }, async () => {
    const { ydoc, awareness, root } = await mount();
    const peer = new Awareness(new Y.Doc());
    const text = (ydoc.getXmlFragment("default").get(0) as Y.XmlElement).get(0) as Y.XmlText;
    const move = async (i: number) => {
      const at = Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(text, i));
      peer.setLocalState({ user: { name: "Navy", color: "#1a237e" }, cursor: { anchor: at, head: at } });
      act(() => applyAwarenessUpdate(awareness, encodeAwarenessUpdate(peer, [peer.clientID]), "relay"));
      await flush();
      return root.querySelector<HTMLElement>(".os-caret")!;
    };
    const caret = await move(2);
    expect(caret.hasAttribute("data-active")).toBe(true);
    expect(caret.style.getPropertyValue("--caret-ink")).toBe("#ffffff");
    await act(async () => new Promise((r) => setTimeout(r, 3300)));
    expect(root.querySelector(".os-caret")?.hasAttribute("data-active")).toBe(false);
    expect((await move(4)).hasAttribute("data-active")).toBe(true);
  });

  it("label text is white or black, whichever keeps 4.5:1 on the person's colour", () => {
    const ratio = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    for (let n = 0; n < 0x1000000; n += 99991) {
      const hex = `#${n.toString(16).padStart(6, "0")}`;
      expect(ratio(luminance(hex), luminance(inkOn(hex))), hex).toBeGreaterThanOrEqual(4.5);
    }
    expect(inkOn("#ffeb3b")).toBe("#000000");
  });

  it("a relative position is accepted only in a shape Yjs resolves without throwing", () => {
    expect(BAD.filter(isRelPos)).toEqual([]);
    expect([{ item: { client: 1, clock: 2 } }, { type: { client: 1, clock: 0 }, assoc: -1 }, { tname: "default" }].every(isRelPos)).toBe(true);
  });

  it("what this client publishes stays small whatever the host passes", () => {
    const big = awarenessUser({ id: "i".repeat(5000), name: "n".repeat(9000), email: "e".repeat(9000), color: "#ff0000", avatar: `data:image/png;base64,${"A".repeat(20000)}` });
    expect(big.avatar).toBeUndefined();
    const aw = new Awareness(new Y.Doc());
    const pos = { type: { client: 2 ** 40, clock: 2 ** 40 }, tname: null, item: { client: 2 ** 40, clock: 2 ** 40 }, assoc: 0 };
    aw.setLocalState({ user: big, cursor: { anchor: pos, head: pos }, lastSelection: { default: { anchor: pos, head: pos, time: Date.now(), focused: true } } });
    expect(encodeAwarenessUpdate(aw, [aw.clientID]).length).toBeLessThan(2048);
    expect(awarenessUser({ ...user, avatar: "/api/v1/people/u/photo" }).avatar).toBe("/api/v1/people/u/photo");
    expect(awarenessUser({ ...user, avatar: "//evil.example/x.png" }).avatar).toBeUndefined();
  });
});
