// The real editor on docs.page with someone else in the room: their caret and name label show, and still do after the
// host remounts the editor on the same live doc and awareness (leave the page and come back within the grace), and
// with two views of one page when one closes.
import "../../editor/testing/setup";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as Y from "yjs";
import { prosemirrorJSONToYXmlFragment } from "@tiptap/y-tiptap";
import { pmSchema } from "../../schema/pm";
import { FakeDocsServer } from "../../data/fake";
import { LiveProvider } from "../../data/live";
import { acquireLiveDoc, releaseAllLiveDocs } from "../../data/liveDoc";
import { setDocsTransport } from "../../data/store";
import { setDocsOwner } from "../../../shell/docsHost";
import { viewProps } from "../home/viewTesting";
import { installCommentRoutes } from "./comments/fakeComments";
import { installPageRoutes } from "./rail/fakePage";
import { resetRailState } from "./rail";
import { installShareRoutes } from "../../shell/share/fakeShare";
import DocsPage from "./DocsPage";

const CONTENT = { type: "doc", content: [{ type: "paragraph", attrs: { blockId: "p1aaaaaaaa" }, content: [{ type: "text", text: "pump curve notes" }] }] };
const settle = async (n = 8) => {
  for (let i = 0; i < n; i++) await act(() => new Promise((r) => setTimeout(r, 0)));
};

let s: FakeDocsServer;
let pageId: string;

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
  setDocsOwner(() => s.me.id);
  setDocsTransport(s);
});
afterEach(() => {
  cleanup();
  releaseAllLiveDocs();
  setDocsOwner(() => null);
  setDocsTransport(null);
});

/** Another device of the person (the room takes presence only under the socket's own person) with a caret. */
async function peerAt() {
  const peer = new LiveProvider(pageId, new Y.Doc(), { connect: s.socket });
  peer.awareness.setLocalStateField("user", { id: s.me.id, name: "Ada (laptop)", email: s.me.email, color: "#1a237e" });
  peer.connect();
  await settle();
  const text = (peer.doc.getXmlFragment("default").get(0) as Y.XmlElement).get(0) as Y.XmlText;
  const move = async (i: number) => {
    const at = Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(text, i));
    act(() => peer.awareness.setLocalStateField("cursor", { anchor: at, head: at }));
    await settle();
  };
  return { peer, move };
}

const caret = () => document.querySelector<HTMLElement>(".os-doc-host .os-caret");
const label = () => document.querySelector<HTMLElement>(".os-doc-host .os-caret-label");
const editable = () => document.querySelector('.os-doc-host [contenteditable="true"]');

describe("docs.page: others' carets and name labels across a host remount", () => {
  it("shows the peer's caret and label; after leaving the page and coming back on the same awareness, both still show", async () => {
    const view = render(<DocsPage {...viewProps("docs.page", { ds: "ENG", pg: pageId })} />);
    await waitFor(() => expect(editable()).toBeTruthy(), { timeout: 10_000 });
    const { peer, move } = await peerAt();
    await move(4);
    await waitFor(() => expect(caret()?.hasAttribute("data-active")).toBe(true));
    expect(label()?.textContent).toContain("Ada (laptop)");
    const before = acquireLiveDoc(pageId, { connect: s.socket, readOnly: false, owner: s.me.id });
    const awareness = before.provider.awareness;
    before.release();

    // The host lets the page go and opens it again within the release grace: same live doc, a new editor.
    view.unmount();
    await settle();
    expect(document.querySelector(".os-caret")).toBeNull();
    render(<DocsPage {...viewProps("docs.page", { ds: "ENG", pg: pageId })} />);
    await waitFor(() => expect(editable()).toBeTruthy(), { timeout: 10_000 });
    const after = acquireLiveDoc(pageId, { connect: s.socket, readOnly: false, owner: s.me.id });
    expect(after.provider.awareness).toBe(awareness);
    after.release();
    await waitFor(() => expect(caret()).toBeTruthy());
    await move(9);
    await waitFor(() => expect(caret()?.hasAttribute("data-active")).toBe(true));
    expect(label()?.textContent).toContain("Ada (laptop)");
    peer.destroy();
  });

  it("two views of the page (two tabs) on one awareness: closing one, the other still shows the peer's label", async () => {
    const one = render(<DocsPage {...viewProps("docs.page", { ds: "ENG", pg: pageId })} />);
    const two = render(<DocsPage {...viewProps("docs.page", { ds: "ENG", pg: pageId })} />);
    await waitFor(() => expect(document.querySelectorAll('.os-doc-host [contenteditable="true"]')).toHaveLength(2), { timeout: 10_000 });
    const { peer, move } = await peerAt();
    await move(3);
    await waitFor(() => expect(two.container.querySelector(".os-caret")?.hasAttribute("data-active")).toBe(true));
    one.unmount();
    await settle();
    await act(async () => new Promise((r) => setTimeout(r, 3300)));
    expect(two.container.querySelector(".os-caret")?.hasAttribute("data-active")).toBe(false);
    await move(8);
    await waitFor(() => expect(two.container.querySelector(".os-caret")?.hasAttribute("data-active")).toBe(true));
    expect(two.container.querySelector(".os-caret-label")?.textContent).toContain("Ada (laptop)");
    peer.destroy();
  }, 20_000);
});
