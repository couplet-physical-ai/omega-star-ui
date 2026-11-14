// docs.page put together: the action row, rail, comments, share and a link's thread, against the fake server.

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useEffect } from "react";
import { createPortal } from "react-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { unsavedLine } from "./RoomLine";
import * as Y from "yjs";
import { LiveProvider } from "../../data/live";
import { setAppearance } from "../../../shell/appearance";
import { SCHEMA_VERSION } from "../../schema/spec";
import type { DocEditorApi, DocEditorProps } from "../../shell/editorApi";
import type { Level } from "../../data/types";

// The editor as the page sees it: a stand-in honouring docs-editor's contract (Comment in its selection menu and
// ⌥⌘M call onCommentSelection, only when the prop is passed). The real editor is exercised in the Copper pass.
const ANCHOR = { start: { item: { client: 1, clock: 2 } }, end: { item: { client: 1, clock: 9 } }, quote: "boiler valve" };
const seen: { props: DocEditorProps | null; toolbar: boolean; renders: boolean[] } = { props: null, toolbar: false, renders: [] };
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
  const mod = { DocEditor: FakeEditor, DocStatic: () => <div className="os-doc-body" data-static="true" /> };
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
  setDocsTransport(null);
});

const show = (params: Record<string, string>) => render(<DocsPage {...viewProps("docs.page", { ds: "ENG", pg: pageId, ...params })} />);
const composers = () => screen.queryAllByRole("textbox", { name: "Comment on the selected text" });
const commentKey = () => fireEvent.keyDown(window, { key: "µ", code: "KeyM", ctrlKey: true, altKey: true });
const atLevel = (level: Level) => {
  s.pages.get(pageId)!.meta.my_level = level;
  show({});
  if (level === "view") return waitFor(() => expect(document.querySelector("[data-static='true']")).toBeTruthy());
  return waitFor(() => expect(seen.props?.synced ?? seen.props).toBeTruthy());
};

describe("docs.page", () => {
  it("shows the title with the action row, opens Share, and toggles the rail", async () => {
    show({});
    expect(((await screen.findByLabelText("Page title")) as HTMLTextAreaElement).value).toBe("Pump spec");
    fireEvent.click(screen.getByRole("button", { name: /^Share/ }));
    const dialog = await screen.findByRole("dialog", { name: /Share Pump spec/ });
    expect(dialog).toBeTruthy();
    fireEvent.click(within(dialog).getAllByRole("button", { name: /close/i })[0]);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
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

  it("Move: a move that kept the page's access says so, with Share beside Done", async () => {
    const send = s.request.bind(s);
    s.request = (async (m: Parameters<typeof send>[0], path: string, body?: unknown) => {
      const r = await send(m, path, body);
      return path.endsWith("/move") ? { ...(r as object), access_pinned: true } : r;
    }) as typeof s.request;
    s.addPage("ENG", "Guides");
    const onShare = vi.fn();
    const onDone = vi.fn();
    render(<MoveCopyDialog page={s.page(pageId)} mode="move" onClose={vi.fn()} onDone={onDone} onShare={onShare} />);
    fireEvent.click(await screen.findByRole("option", { name: /Guides/ }));
    fireEvent.click(screen.getByRole("button", { name: "Move here" }));
    expect((await screen.findByRole("status")).textContent).toContain("Access kept as it was.");
    expect(onDone).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    expect(onShare).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(onDone).toHaveBeenCalledWith(expect.objectContaining({ params: expect.objectContaining({ pg: pageId }) }));
  });

  it("the room says no (4403): read-only at once and the reason in words; a level drop counts edits it never took", async () => {
    await atLevel("edit");
    await waitFor(() => expect(seen.props!.synced).toBe(true));
    act(() => s.kick(pageId, 4403));
    expect(await screen.findByText("You no longer have access to this page.")).toBeTruthy();
    expect(seen.props!.readOnly).toBe(true);
    expect(unsavedLine(3, null, "Your access is now view.")).toBe("3 changes not saved, your access is now view.");
    expect(unsavedLine(1, 4403, "You no longer have access to this page.")).toBe("1 change not saved: you no longer have access to this page.");
    expect(unsavedLine(2, null, "Omega Star couldn't save them. Copy them, then reload the page.")).toBe("2 changes not saved: Omega Star couldn't save them. Copy them, then reload the page.");
  });

  it("content the editor cannot show: a newer schema asks to reload; otherwise it says so and locks the toolbar's room", async () => {
    await atLevel("edit");
    await waitFor(() => expect(seen.props!.onSchemaMismatch).toBeTruthy());
    act(() => seen.props!.onSchemaMismatch!(Object.assign(new Error("unknown node"), { count: 2 })));
    expect(await screen.findByText("This page holds 2 parts that cannot be shown. It is read-only until it is repaired.")).toBeTruthy();
    expect(document.querySelector(".dx-toolbar-slot.is-edit")).toBeNull();
    cleanup();
    s.pages.get(pageId)!.meta.schema_version = SCHEMA_VERSION + 1;
    await atLevel("edit");
    await waitFor(() => expect(seen.props!.onSchemaMismatch).toBeTruthy());
    act(() => seen.props!.onSchemaMismatch!(new Error("unknown node")));
    expect(await screen.findByText(/A newer version of Omega Star wrote this page/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reload" })).toBeTruthy();
  });

  it("after the room says no (4403) the editor stays read-only through theme, rail, presence and page re-renders, the reason in view", async () => {
    await atLevel("edit");
    await waitFor(() => expect(seen.props!.readOnly).toBe(false));
    act(() => s.kick(pageId, 4403));
    expect(seen.props!.readOnly).toBe(true);
    const from = seen.renders.length;
    const reason = "You no longer have access to this page.";
    act(() => setAppearance({ theme: "dark" }));
    act(() => void dispatchEvent(new Event("omega:theme")));
    const railOpen = () => !!screen.queryByRole("complementary");
    const was = railOpen();
    fireEvent.click(screen.getAllByRole("button", { name: /^Comments/ })[0]);
    await waitFor(() => expect(railOpen()).toBe(!was));
    fireEvent.click(screen.getAllByRole("button", { name: /^Comments/ })[0]);
    await waitFor(() => expect(railOpen()).toBe(was));
    const peer = new LiveProvider(pageId, new Y.Doc(), { connect: s.socket });
    peer.awareness.setLocalStateField("user", { id: s.me.id, name: "Ada (laptop)", email: s.me.email, color: "#888" });
    peer.connect();
    await act(() => new Promise((r) => setTimeout(r, 10)));
    act(() => setAppearance({ theme: "light" }));
    expect(seen.renders.length).toBeGreaterThan(from);
    expect(seen.renders.slice(from).every(Boolean)).toBe(true);
    expect(screen.getByText(reason)).toBeTruthy();
    expect(document.querySelector(".dx-toolbar-slot.is-edit")).toBeNull();
    peer.destroy();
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
