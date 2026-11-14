// docs.page put together: the action row, rail, comments, share and a link's thread, against the fake server.

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useEffect } from "react";
import { createPortal } from "react-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { unsavedLine } from "./RoomLine";
import { refusedWords } from "../../data/liveCodes";
import * as Y from "yjs";
import { cache } from "../../data/store";
import { wouldWarn } from "../../data/leave";
import { otherPopoverOpen } from "../../editor/impl/features/format/bubble/rules";
import { docsHref, docsRef } from "../../shell/nav";
import { SCHEMA_VERSION } from "../../schema/spec";
import type { DocEditorApi, DocEditorProps, DocStaticProps } from "../../shell/editorApi";
import type { Level } from "../../data/types";

// The editor as the page sees it: a stand-in honouring docs-editor's contract (Comment in its selection menu and
// ⌥⌘M call onCommentSelection, only when the prop is passed). The real editor is exercised in the Copper pass.
const ANCHOR = { start: { item: { client: 1, clock: 2 } }, end: { item: { client: 1, clock: 9 } }, quote: "boiler valve" };
const seen: { props: DocEditorProps | null; toolbar: boolean; renders: boolean[]; still: DocStaticProps | null } = { props: null, toolbar: false, renders: [], still: null };
function FakeEditor(p: DocEditorProps) {
  seen.props = p;
  seen.renders.push(!!p.readOnly);
  const pick = p.onCommentSelection;
  useEffect(() => {
    if (!pick) return;
    const key = (e: KeyboardEvent) => {
      if (!(e.altKey && (e.metaKey || e.ctrlKey) && e.code === "KeyM")) return;
      e.preventDefault();
      pick({ anchor: ANCHOR, text: ANCHOR.quote, rect: new DOMRect(), blockIds: [] });
    };
    addEventListener("keydown", key, true);
    return () => removeEventListener("keydown", key, true);
  }, [pick]);
  const bar = seen.toolbar && p.toolbarSlot ? createPortal(<div role="toolbar" aria-label="Formatting" />, p.toolbarSlot) : null;
  return <div className="os-doc-body" contentEditable={!p.readOnly}>{bar}</div>;
}
// Enough of the editor's API for the page to treat it as up (every method a no-op).
const upApi = new Proxy({}, { get: (_, k) => (k === "then" ? undefined : k === "getOutline" ? () => [] : () => null) }) as DocEditorApi;
const warm = vi.hoisted(() => ({ preload: vi.fn(), saveData: false, loadEditor: vi.fn(), mod: null as unknown }));
const editorModule = () => warm.mod;
vi.mock("../../shell/editorApi", async (orig) => {
  const real = await orig<typeof import("../../shell/editorApi")>();
  const mod = { DocEditor: FakeEditor, DocStatic: (p: DocStaticProps) => ((seen.still = p), <div className="os-doc-body" data-static="true" />) };
  warm.mod = mod;
  warm.loadEditor.mockImplementation(() => Promise.resolve(mod));
  return { ...real, loadEditor: warm.loadEditor, loadStatic: () => Promise.resolve(mod), preloadEditor: warm.preload, saveData: () => warm.saveData };
});
import { FakeDocsServer } from "../../data/fake";
import { setDocsTransport } from "../../data/store";
import { viewProps } from "../home/viewTesting";
import { installCommentRoutes, seedComment } from "./comments/fakeComments";
import { installPageRoutes } from "./rail/fakePage";
import { resetRailState } from "./rail";
import { installShareRoutes } from "../../shell/share/fakeShare";
import DocsPage from "./DocsPage";
import { MoveCopyDialog } from "./actions";
import { releaseAllLiveDocs } from "../../data/liveDoc";

let s: FakeDocsServer;
let pageId: string;

beforeEach(() => {
  resetRailState();
  s = new FakeDocsServer();
  installPageRoutes(s);
  installCommentRoutes(s);
  installShareRoutes(s);
  seen.props = null;
  seen.toolbar = false;
  seen.renders = [];
  seen.still = null;
  warm.preload.mockClear();
  warm.loadEditor.mockClear();
  warm.saveData = false;
  (window as { requestIdleCallback?: unknown }).requestIdleCallback = (f: () => void) => setTimeout(f, 0);
  (window as { cancelIdleCallback?: unknown }).cancelIdleCallback = (h: number) => clearTimeout(h);
  s.addSpace("ENG", "Engineering", "edit");
  pageId = s.addPage("ENG", "Pump spec").id;
  setDocsTransport(s);
});
afterEach(() => {
  cleanup();
  // No release-grace timer of a page's live doc outlives the file (it would fire after the test DOM is gone).
  releaseAllLiveDocs();
  setDocsTransport(null);
});

const show = (params: Record<string, string>) => render(<DocsPage {...viewProps("docs.page", { ds: "ENG", pg: pageId, ...params })} />);
const composers = () => screen.queryAllByRole("textbox", { name: "Comment on the selected text" });
const commentKey = () => fireEvent.keyDown(window, { key: "µ", code: "KeyM", ctrlKey: true, altKey: true });
const atLevel = async (level: Level) => {
  s.pages.get(pageId)!.meta.my_level = level;
  show({});
  if (level === "view") return waitFor(() => expect(document.querySelector("[data-static='true']")).toBeTruthy());
  await waitFor(() => expect(seen.props?.synced ?? seen.props).toBeTruthy());
  // The render that showed it may not have run its effects yet (the stand-in's key listener): let them run.
  await act(async () => {});
};

describe("docs.page", () => {
  it("the editor waits for the person (GET /docs/me): its per-person state never binds to an unknown one", async () => {
    cache.clear();
    let answer!: () => void;
    const later = new Promise<void>((r) => (answer = r));
    const send = s.request.bind(s);
    s.request = (async (m: Parameters<typeof send>[0], path: string, body?: unknown) => (path === "/me" && (await later), send(m, path, body))) as typeof s.request;
    show({});
    // Meanwhile the live doc is drawn read-only (the viewers' renderer); the editor isn't mounted.
    await waitFor(() => expect(seen.still).toBeTruthy());
    // Long enough for the editor's code (a resolved module here) to be in and mounted, were it allowed to.
    await act(() => new Promise((r) => setTimeout(r, 300)));
    expect(seen.props).toBeNull();
    answer();
    await waitFor(() => expect(seen.props).toBeTruthy());
    expect(seen.props!.user.id).toBe(s.me.id);
    expect(seen.props!.user.id).not.toBe("anonymous");
  });

  it("shows the title with the action row, opens Share, and toggles the rail", async () => {
    show({});
    expect(((await screen.findByLabelText("Page title")) as HTMLTextAreaElement).value).toBe("Pump spec");
    // Every host popover over the editor says so (data-os-popover): the editor's selection menu stays away meanwhile.
    expect(otherPopoverOpen()).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: /^Share/ }));
    const dialog = await screen.findByRole("dialog", { name: /Share Pump spec/ });
    expect(dialog).toBeTruthy();
    expect(otherPopoverOpen()).toBe(true);
    fireEvent.click(within(dialog).getAllByRole("button", { name: /close/i })[0]);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(otherPopoverOpen()).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    expect(otherPopoverOpen()).toBe(true);
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(otherPopoverOpen()).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: /^(Add|Change) icon$/ }));
    expect(otherPopoverOpen()).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /^(Add|Change) icon$/ }));
    await waitFor(() => expect(otherPopoverOpen()).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: /^Comments/ }));
    expect(await screen.findByRole("complementary")).toBeTruthy();
  });

  it("a link naming a comment thread opens the rail on Comments with that thread", async () => {
    const c = seedComment(s, pageId, { text: "Is 40 bar right?" });
    show({ t: c.thread_id ?? c.id });
    expect(await screen.findByText("Is 40 bar right?")).toBeTruthy();
    await act(async () => {});
    expect(screen.getByRole("complementary")).toBeTruthy();
  });

  it("one ⌥⌘M opens exactly one composer (the editor owns the key; the page adds no handler)", async () => {
    await atLevel("edit");
    commentKey();
    await waitFor(() => expect(composers()).toHaveLength(1));
    expect(screen.getByRole("complementary")).toBeTruthy();
  });

  it("view level: the editor's code is never loaded, and the key opens nothing", async () => {
    await atLevel("view");
    expect(warm.loadEditor).not.toHaveBeenCalled();
    expect(seen.props).toBeNull();
    commentKey();
    await act(async () => {});
    expect(composers()).toHaveLength(0);
  });

  it("read-only comment level: the selection menu's Comment creates an inline thread", async () => {
    await atLevel("comment");
    expect(seen.props!.readOnly).toBe(true);
    act(() => seen.props!.onCommentSelection!({ anchor: ANCHOR, text: ANCHOR.quote, rect: new DOMRect(), blockIds: [] }));
    const box = await waitFor(() => composers()[0] as HTMLTextAreaElement);
    fireEvent.change(box, { target: { value: "Which valve?", selectionStart: 12, selectionEnd: 12 } });
    fireEvent.keyDown(box, { key: "Enter", ctrlKey: true });
    await waitFor(() => expect(s.comments).toHaveLength(1));
    expect(s.comments[0]).toMatchObject({ kind: "inline", anchor: { quote: "boiler valve" } });
  });

  it("the editor's anchor report marks threads whose text was removed; the next open of the page starts clean", async () => {
    const c = seedComment(s, pageId, { text: "Which valve?", kind: "inline", anchor: { ...ANCHOR, blockId: "b1", offset: 4 } });
    s.pages.get(pageId)!.meta.my_level = "edit";
    show({ t: c.thread_id });
    await waitFor(() => expect(seen.props?.comments?.map((t) => t.id)).toEqual([c.thread_id]));
    expect(seen.props!.comments![0].anchor).toMatchObject({ blockId: "b1", offset: 4 });
    expect(await screen.findByText("Which valve?")).toBeTruthy();
    expect(screen.queryByText("The text this was about was removed")).toBeNull();
    act(() => seen.props!.onAnchorsResolved!({ placed: [], orphaned: [c.thread_id] }));
    expect(await screen.findByText("The text this was about was removed")).toBeTruthy();
    act(() => seen.props!.onAnchorsResolved!({ placed: [c.thread_id], orphaned: [] }));
    await waitFor(() => expect(screen.queryByText("The text this was about was removed")).toBeNull());
    act(() => seen.props!.onAnchorsResolved!({ placed: [], orphaned: [c.thread_id] }));
    await screen.findByText("The text this was about was removed");
    cleanup();
    show({ t: c.thread_id });
    expect(await screen.findByText("Which valve?")).toBeTruthy();
    expect(screen.queryByText("The text this was about was removed")).toBeNull();
  });

  it("viewers' static body gets the thread ids and reports back the same way", async () => {
    const c = seedComment(s, pageId, { text: "Old note", kind: "inline", anchor: ANCHOR });
    await atLevel("view");
    await waitFor(() => expect(seen.still?.threads).toEqual([c.thread_id]));
    show({ t: c.thread_id });
    act(() => seen.still!.onAnchorsResolved!({ placed: [], orphaned: [c.thread_id] }));
    expect((await screen.findAllByText("The text this was about was removed")).length).toBeGreaterThan(0);
  });

  it("a selection anchor keeps blockId and offset and leaves out the editor's nulls", async () => {
    await atLevel("comment");
    act(() => seen.props!.onCommentSelection!({ anchor: { ...ANCHOR, blockId: null, offset: 7 }, text: ANCHOR.quote, rect: new DOMRect(), blockIds: [] } as never));
    const box = await waitFor(() => composers()[0] as HTMLTextAreaElement);
    fireEvent.change(box, { target: { value: "Which one?", selectionStart: 10, selectionEnd: 10 } });
    fireEvent.keyDown(box, { key: "Enter", ctrlKey: true });
    await waitFor(() => expect(s.comments).toHaveLength(1));
    expect(s.comments[0].anchor).toEqual({ ...ANCHOR, offset: 7 });
  });

  it("uploads not in the page yet: closing the tab asks first, until they land", async () => {
    await atLevel("edit");
    expect(wouldWarn()).toBe(false);
    act(() => seen.props!.onUploadsPending!(2));
    expect(wouldWarn()).toBe(true);
    act(() => seen.props!.onUploadsPending!(0));
    expect(wouldWarn()).toBe(false);
  });

  it("warms the editor's code at idle only for people who can edit, never on Save-Data", async () => {
    await atLevel("view");
    await act(() => new Promise((r) => setTimeout(r, 5)));
    expect(warm.preload).not.toHaveBeenCalled();
    cleanup();
    warm.saveData = true;
    await atLevel("edit");
    await act(() => new Promise((r) => setTimeout(r, 5)));
    expect(warm.preload).not.toHaveBeenCalled();
    cleanup();
    warm.saveData = false;
    await atLevel("edit");
    await act(() => new Promise((r) => setTimeout(r, 5)));
    expect(warm.preload).toHaveBeenCalledOnce();
  });

  it("the toolbar's room: none below edit; at edit held from the first paint, whatever the editor's timing", async () => {
    const slot = () => document.querySelector<HTMLElement>(".dx-toolbar-slot");
    await atLevel("view");
    expect(slot()).toBeNull();
    cleanup();
    await atLevel("comment");
    expect(slot()).toBeNull();
    expect(seen.props!.toolbarSlot ?? null).toBeNull();
    cleanup();
    // The editor's code arrives late: the room is there before it and stays through ready and the toolbar.
    let release = () => {};
    warm.loadEditor.mockImplementationOnce(() => new Promise((r) => (release = () => r(editorModule()))));
    s.pages.get(pageId)!.meta.my_level = "edit";
    show({});
    await waitFor(() => expect(slot()?.classList.contains("is-edit")).toBe(true));
    act(() => release());
    await waitFor(() => expect(seen.props!.toolbarSlot).toBe(slot()));
    act(() => seen.props!.onReady!(upApi));
    expect(slot()!.classList.contains("is-edit")).toBe(true);
    cleanup();
    seen.toolbar = true;
    await atLevel("edit");
    await waitFor(() => expect(within(slot()!).getByRole("toolbar")).toBeTruthy());
    act(() => seen.props!.onReady!(upApi));
    expect(slot()!.classList.contains("is-edit")).toBe(true);
  });

  it("the editor's code failing to load takes the toolbar's room with one line, the page stays readable", async () => {
    warm.loadEditor.mockImplementationOnce(() => Promise.reject(new Error("chunk failed")));
    s.pages.get(pageId)!.meta.my_level = "edit";
    show({});
    expect(await screen.findByText("Editing didn't load. The page is shown read-only.")).toBeTruthy();
    expect(document.querySelectorAll(".dx-toolbar-slot.is-edit")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Reload" })).toBeTruthy();
  });

  it("Move: an older server without the dry run refuses on the try (403 docs_move_widens): the dialog says only an admin can", async () => {
    const restricted = s.addPage("ENG", "Payroll", null, { restricted: true });
    const kid = s.addPage("ENG", "Rates", restricted.id);
    const send = s.request.bind(s);
    s.request = (async (m: Parameters<typeof send>[0], path: string, body?: unknown) => ((body as { dry_run?: boolean } | undefined)?.dry_run ? {} : send(m, path, body))) as typeof s.request;
    const onDone = vi.fn();
    render(<MoveCopyDialog page={s.page(kid.id)} mode="move" onClose={vi.fn()} onDone={onDone} />);
    fireEvent.click(await screen.findByRole("option", { name: /Top level of Engineering/ }));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Move here" })));
    expect((await screen.findByRole("status")).textContent).toMatch(/^Moving it there would let more people see it, so only an admin of the page can move it there\./);
    expect(screen.queryByRole("button", { name: /^Move (here|anyway)$/ })).toBeNull();
    expect(onDone).not.toHaveBeenCalled();
    expect(s.pages.get(kid.id)!.meta.parent_id).toBe(restricted.id);
  });

  it("the unsaved-changes line says why in one sentence", async () => {
    expect(unsavedLine(3, null, "Your access is now view.")).toBe("3 changes not saved, your access is now view.");
    expect(unsavedLine(1, 4403, "You no longer have access to this page.")).toBe("1 change not saved: you no longer have access to this page.");
    expect(unsavedLine(2, null, "Omega Star couldn't save them. Copy them, then reload the page.")).toBe("2 changes not saved: Omega Star couldn't save them. Copy them, then reload the page.");
    expect(unsavedLine(1, null, refusedWords("room_too_deep"))).toBe("1 change not saved: Omega Star couldn't store them because they nest content deeper than a page allows. Copy them, then reload the page.");
    expect(refusedWords("__proto__")).toBe(refusedWords("room_update_unsupported"));
    expect(refusedWords("invalid message")).toMatch(/didn't reach the server intact\. Copy them/);
  });

  it("content the editor cannot show: a newer schema asks to reload; otherwise it says so and locks the toolbar's room", async () => {
    await atLevel("edit");
    await waitFor(() => expect(seen.props!.onSchemaMismatch).toBeTruthy());
    act(() => seen.props!.onSchemaMismatch!(new Error("unknown node"), { nodes: ["futureWidget"], marks: ["glow"], count: 2 }));
    expect(await screen.findByText("This page holds 2 parts that cannot be shown. It is read-only until it is repaired.")).toBeTruthy();
    expect(document.querySelector(".dx-toolbar-slot.is-edit")).toBeNull();
    // The unknown content went (a peer removed it): the editor is live again, the line goes, the room comes back.
    act(() => seen.props!.onSchemaRecovered!());
    await waitFor(() => expect(screen.queryByText(/cannot be shown/)).toBeNull());
    expect(document.querySelector(".dx-toolbar-slot.is-edit")).toBeTruthy();
    cleanup();
    s.pages.get(pageId)!.meta.schema_version = SCHEMA_VERSION + 1;
    await atLevel("edit");
    await waitFor(() => expect(seen.props!.onSchemaMismatch).toBeTruthy());
    act(() => seen.props!.onSchemaMismatch!(new Error("unknown node"), { nodes: ["futureWidget"], marks: [], count: 1 }));
    expect(await screen.findByText(/A newer version of Omega Star wrote this page/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reload" })).toBeTruthy();
  });

  it("4403 takes the page away: body and editor go, the reason with a lock is the whole body, unsaved text stays behind Copy", async () => {
    await atLevel("edit");
    await waitFor(() => expect(seen.props!.readOnly).toBe(false));
    const ydoc = seen.props!.ydoc;
    s.dropWrites = 1;
    act(() => {
      const p = new Y.XmlElement("paragraph");
      p.insert(0, [new Y.XmlText("my last words")]);
      ydoc.getXmlFragment("default").push([p]);
    });
    act(() => s.kick(pageId, 4403));
    expect(await screen.findByText(/^\d+ changes? not saved: you no longer have access to this page\.$/)).toBeTruthy();
    expect(document.querySelector(".os-doc-body")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Share/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Copy my unsent text" })).toBeTruthy();
    expect(await screen.findByRole("heading", { name: "Pump spec" })).toBeTruthy();
    await waitFor(() => expect(ydoc.isDestroyed).toBe(true));
    expect(cache.peek(`/pages/${pageId}`)).toBeUndefined();
    // What they can do next, and their unsaved text is only in this tab: closing it asks first.
    expect(wouldWarn()).toBe(true);
    expect(screen.getByRole("link", { name: "Go to Engineering" }).getAttribute("href")).toBe(docsHref(docsRef.space("ENG")));
    fireEvent.click(screen.getByRole("button", { name: "Request access" }));
    expect(await screen.findByRole("button", { name: "Send request" })).toBeTruthy();
    cleanup();
    expect(wouldWarn()).toBe(false);
  });

  it("4404 for a page the tree no longer lists: no title either, only the reason", async () => {
    await atLevel("edit");
    await waitFor(() => expect(seen.props!.readOnly).toBe(false));
    s.pages.delete(pageId);
    act(() => s.kick(pageId, 4404));
    expect(await screen.findByText("This page was moved to the trash or deleted.")).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Pump spec" })).toBeNull());
    expect(document.querySelector(".os-doc-body")).toBeNull();
    expect(screen.queryByRole("button", { name: "Request access" })).toBeNull();
    expect(await screen.findByRole("link", { name: "Go to Engineering" })).toBeTruthy();
    expect(wouldWarn()).toBe(false);
  });

  it("4409 edit → comment: read-only in the same tick as the close, before the level is read again; then the meta says why", async () => {
    await atLevel("edit");
    await waitFor(() => expect(seen.props!.readOnly).toBe(false));
    s.pages.get(pageId)!.meta.my_level = "comment";
    act(() => s.kick(pageId, 4409));
    expect(seen.props!.readOnly).toBe(true);
    expect(await screen.findByText("You can comment")).toBeTruthy();
    expect(seen.renders.slice(seen.renders.lastIndexOf(false) + 1).every(Boolean)).toBe(true);
    expect(seen.props!.readOnly).toBe(true);
  });

  it("Saved shows only once the room confirmed the change", async () => {
    await atLevel("edit");
    await waitFor(() => expect(seen.props!.readOnly).toBe(false));
    expect(screen.queryByText("Saved")).toBeNull();
    act(() => {
      const p = new Y.XmlElement("paragraph");
      p.insert(0, [new Y.XmlText("typed")]);
      seen.props!.ydoc.getXmlFragment("default").push([p]);
    });
    expect(screen.getByText("Saving")).toBeTruthy();
    expect(await screen.findByText("Saved", {}, { timeout: 3000 })).toBeTruthy();
  });
});
