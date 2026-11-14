// The real editor on docs.page, locked by content it cannot show: host re-renders (theme, rail, presence, a page
// refetch) never lift the lock, typing changes nothing, and no document update leaves the provider.
import "../../editor/testing/setup";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as Y from "yjs";
import * as decoding from "lib0/decoding";
import { prosemirrorJSONToYXmlFragment } from "@tiptap/y-tiptap";
import type { Editor } from "@tiptap/core";
import { pmSchema } from "../../schema/pm";
import { FakeDocsServer } from "../../data/fake";
import { LiveProvider } from "../../data/live";
import { acquireLiveDoc, releaseAllLiveDocs } from "../../data/liveDoc";
import { cache, setDocsTransport } from "../../data/store";
import { paths } from "../../data/client";
import type { SocketFactory } from "../../data/transport";
import { setAppearance } from "../../../shell/appearance";
import { viewProps } from "../home/viewTesting";
import { installCommentRoutes } from "./comments/fakeComments";
import { installPageRoutes } from "./rail/fakePage";
import { resetRailState } from "./rail";
import { installShareRoutes } from "../../shell/share/fakeShare";
import DocsPage from "./DocsPage";

const CONTENT = {
  type: "doc",
  content: [
    { type: "paragraph", attrs: { blockId: "p1aaaaaaaa" }, content: [{ type: "text", text: "one" }] },
    { type: "paragraph", attrs: { blockId: "p2aaaaaaaa" }, content: [{ type: "text", text: "two" }] },
  ],
};
const BANNER = "This page holds content that cannot be shown. It is read-only until it is repaired.";
const names = (d: Y.Doc) => d.getXmlFragment("default").toArray().map((x) => (x as Y.XmlElement).nodeName);
const settle = async (n = 8) => {
  for (let i = 0; i < n; i++) await act(() => new Promise((r) => setTimeout(r, 0)));
};

let s: FakeDocsServer;
let pageId: string;
/** Document frames the page sent (sync step 2 or update); step 1 (probes) and awareness don't count. */
let docFrames: number;

beforeEach(() => {
  resetRailState();
  s = new FakeDocsServer();
  installPageRoutes(s);
  installCommentRoutes(s);
  installShareRoutes(s);
  s.addSpace("ENG", "Engineering", "edit");
  pageId = s.addPage("ENG", "Pump spec").id;
  const page = s.pages.get(pageId)!;
  page.content = CONTENT;
  prosemirrorJSONToYXmlFragment(pmSchema(), CONTENT, page.doc.getXmlFragment("default"));
  docFrames = 0;
  const socket: SocketFactory = (id, h) => {
    const sock = s.socket(id, h);
    return {
      send: (f) => {
        const d = decoding.createDecoder(f);
        if (decoding.readVarUint(d) === 0 && decoding.readVarUint(d) !== 0) docFrames++;
        sock.send(f);
      },
      close: () => sock.close(),
    };
  };
  setDocsTransport(Object.assign(Object.create(s), { socket }));
});
afterEach(() => {
  cleanup();
  releaseAllLiveDocs();
  setDocsTransport(null);
});

/** A newer client writes an element this build's schema doesn't know, straight into the room. */
function injectUnknown() {
  const doc = s.pages.get(pageId)!.doc;
  const el = new Y.XmlElement("futureWidget");
  el.setAttribute("blockId", "fw1aaaaaaa");
  const before = Y.encodeStateVector(doc);
  doc.getXmlFragment("default").insert(1, [el]);
  const room = (s as unknown as { rooms: Map<string, { sockets: Set<{ message(f: Uint8Array): void }> }> }).rooms.get(pageId)!;
  const frame = new Uint8Array([0, 2, ...varBytes(Y.encodeStateAsUpdate(doc, before))]);
  act(() => room.sockets.forEach((h) => h.message(frame)));
}
const varBytes = (u: Uint8Array) => {
  const len: number[] = [];
  for (let n = u.length; ; n >>>= 7) {
    if (n < 0x80) {
      len.push(n);
      break;
    }
    len.push((n & 0x7f) | 0x80);
  }
  return [...len, ...u];
};

const editor = () => (document.querySelector(".ProseMirror") as unknown as { editor: Editor }).editor;

describe("docs.page with the real editor, locked by unknown content", () => {
  it("host re-renders keep the lock; typing writes nothing and nothing leaves the provider", async () => {
    render(<DocsPage {...viewProps("docs.page", { ds: "ENG", pg: pageId })} />);
    await waitFor(() => expect(editor()?.isEditable).toBe(true), { timeout: 10_000 });
    await settle();
    injectUnknown();
    expect(await screen.findByText(BANNER)).toBeTruthy();
    await settle();
    const local = acquireLiveDoc(pageId, { connect: s.socket, readOnly: false, owner: s.me.id, noLocal: true });
    expect(names(local.doc)).toContain("futureWidget");
    (await import("node:fs")).writeFileSync("/tmp/lockdbg.txt", JSON.stringify({ n: document.querySelectorAll(".ProseMirror").length, cls: [...document.querySelectorAll(".ProseMirror")].map((e) => e.className + " ce=" + e.getAttribute("contenteditable") + " ed=" + !!(e as unknown as { editor?: unknown }).editor), editable: editor()?.isEditable, pm: editor()?.state.doc.toString() }) + "\n");
    expect(editor().isEditable).toBe(false);
    const sentBefore = docFrames;
    const serverUpdates: Uint8Array[] = [];
    s.pages.get(pageId)!.doc.on("update", (u: Uint8Array) => void serverUpdates.push(u));
    const localUpdates: unknown[] = [];
    local.doc.on("update", (_u: Uint8Array, origin: unknown) => void (origin !== local.provider && localUpdates.push(origin)));

    act(() => setAppearance({ theme: "dark" }));
    act(() => void dispatchEvent(new Event("omega:theme")));
    const toggle = () => fireEvent.click(screen.getAllByRole("button", { name: /^Comments/ })[0]);
    toggle();
    await settle();
    toggle();
    const peer = new LiveProvider(pageId, new Y.Doc(), { connect: s.socket });
    peer.awareness.setLocalStateField("user", { id: s.me.id, name: "Ada (laptop)", email: s.me.email, color: "#888" });
    peer.connect();
    await settle();
    act(() => cache.invalidate(paths.page(pageId)));
    act(() => setAppearance({ theme: "light" }));
    await settle();
    expect(editor().isEditable).toBe(false);
    expect(document.querySelector(".ProseMirror")!.getAttribute("contenteditable")).toBe("false");

    const ed = editor();
    act(() => {
      ed.view.dispatch(ed.state.tr.insertText("typed"));
      ed.commands.selectAll();
      ed.commands.deleteSelection();
      ed.commands.insertContent("pasted");
    });
    const text = document.querySelector(".ProseMirror p")!.firstChild as Text;
    act(() => void (text.data = "changed in the DOM"));
    fireEvent.keyDown(document.querySelector(".ProseMirror")!, { key: "Backspace" });
    await settle(12);

    expect(names(local.doc)).toContain("futureWidget");
    expect(names(s.pages.get(pageId)!.doc)).toContain("futureWidget");
    expect(localUpdates).toEqual([]);
    expect(docFrames - sentBefore).toBe(0);
    expect(serverUpdates).toEqual([]);
    expect(screen.getByText(BANNER)).toBeTruthy();
    peer.destroy();
    local.release();
  }, 30_000);

  it("4409 edit → comment: the real editor locks at once; typing and commands write nothing to the Y.Doc", async () => {
    render(<DocsPage {...viewProps("docs.page", { ds: "ENG", pg: pageId })} />);
    await waitFor(() => expect(editor()?.isEditable).toBe(true), { timeout: 10_000 });
    await settle();
    const local = acquireLiveDoc(pageId, { connect: s.socket, readOnly: false, owner: s.me.id, noLocal: true });
    const writes: unknown[] = [];
    local.doc.on("update", (_u: Uint8Array, origin: unknown) => void (origin !== local.provider && writes.push(origin)));
    s.pages.get(pageId)!.meta.my_level = "comment";
    act(() => s.kick(pageId, 4409));
    const ed = editor();
    act(() => void ed.view.dispatch(ed.state.tr.insertText("in the same tick")));
    await settle(12);
    expect(editor().isEditable).toBe(false);
    act(() => setAppearance({ theme: "dark" }));
    act(() => {
      editor().view.dispatch(editor().state.tr.insertText("typed"));
      editor().commands.toggleBold();
      editor().commands.insertContent("pasted");
    });
    await settle(12);
    expect(writes).toEqual([]);
    expect(editor().isEditable).toBe(false);
    local.release();
  }, 30_000);
});
