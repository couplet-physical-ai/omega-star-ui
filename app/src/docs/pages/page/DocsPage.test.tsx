// docs.page put together: the action row, rail, comments, share and a link's thread, against the fake server.

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DocEditorProps } from "../../shell/editorApi";
import type { Level } from "../../data/types";

// The editor as the page sees it: a stand-in honouring docs-editor's contract (Comment in its selection menu and
// ⌥⌘M call onCommentSelection, only when the prop is passed). The real editor is exercised in the Copper pass.
const ANCHOR = { start: { item: { client: 1, clock: 2 } }, end: { item: { client: 1, clock: 9 } }, quote: "boiler valve" };
const seen: { props: DocEditorProps | null } = { props: null };
function FakeEditor(p: DocEditorProps) {
  seen.props = p;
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
  return <div className="os-doc-body" contentEditable={!p.readOnly} />;
}
const warm = vi.hoisted(() => ({ preload: vi.fn(), saveData: false, loadEditor: vi.fn() }));
vi.mock("../../shell/editorApi", async (orig) => {
  const real = await orig<typeof import("../../shell/editorApi")>();
  const mod = { DocEditor: FakeEditor, DocStatic: () => <div className="os-doc-body" data-static="true" /> };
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

let s: FakeDocsServer;
let pageId: string;

beforeEach(() => {
  resetRailState();
  s = new FakeDocsServer();
  installPageRoutes(s);
  installCommentRoutes(s);
  installShareRoutes(s);
  seen.props = null;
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
});
