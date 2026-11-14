// Comments against the in-memory Docs server: posting (optimistic, then confirmed, or rolled back with the hint),
// replies, @mentions that the schema accepts, resolve, reactions, inline threads, view-only, and live refresh.

import { useState } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConnectError } from "../../../../omega/connect";
import { FakeDocsServer } from "../../../data/fake";
import { setDocsTransport } from "../../../data/store";
import type { Anchor, Level, PersonRef } from "../../../data/types";
import { pmSchema } from "../../../schema/pm";
import type { DocEditorApi, InlineThread, SelectionInfo } from "../../../shell/editorApi";
import { CommentsPanel, startInlineComment, useCommentCount, useInlineThreads } from ".";
import { bodyToDraft, mentionQuery, textToBody } from "./body";
import { installCommentRoutes, seedComment } from "./fakeComments";
import { resetCommentsUi, setOrphans } from "./store";

const GRACE: PersonRef = { id: "0190a000-0000-7000-8000-0000000000b2", email: "grace@exowatt.com", name: "Grace Hopper", avatar_url: null };
const SEL: SelectionInfo = { text: "the boiler valve", empty: false, blockIds: ["bAAAAAAAAA"], from: 4, to: 20 };

let s: FakeDocsServer;
let pageId: string;
let seen: { active: (string | null)[]; threads: InlineThread[]; count: number };

function setup(level: Level = "comment") {
  s = new FakeDocsServer();
  installCommentRoutes(s);
  s.addSpace("ENG", "Engineering", level);
  pageId = s.addPage("ENG", "Boiler runbook").id;
  setDocsTransport(s);
}

function fakeApi(): DocEditorApi {
  return {
    addInlineCommentAnchor: vi.fn(() => ({ start: { item: { client: 1, clock: 4 } }, end: { item: { client: 1, clock: 20 } }, quote: "the boiler valve" })),
    getSelection: () => SEL,
    focus: vi.fn(),
  } as unknown as DocEditorApi;
}

function Harness({ api = null, selection = null, active: start = null }: { api?: DocEditorApi | null; selection?: SelectionInfo | null; active?: string | null }) {
  const [active, setActive] = useState<string | null>(start);
  const page = s.page(pageId);
  seen.threads = useInlineThreads(pageId);
  seen.count = useCommentCount(pageId);
  const onActive = (id: string | null) => {
    seen.active.push(id);
    setActive(id);
  };
  return <CommentsPanel page={page} api={api} selection={selection} activeThread={active} onActiveThread={onActive} />;
}

const box = (name: string | RegExp) => screen.getByRole("textbox", { name }) as HTMLTextAreaElement;
const type = (el: HTMLTextAreaElement, value: string) => fireEvent.change(el, { target: { value, selectionStart: value.length, selectionEnd: value.length } });
const send = (el: HTMLTextAreaElement) => fireEvent.keyDown(el, { key: "Enter", ctrlKey: true });
const thread = (id: string) => document.querySelector<HTMLElement>(`[data-thread="${id}"]`);
const validate = (body: unknown) => pmSchema().nodeFromJSON(body as Record<string, unknown>).check();

beforeEach(() => {
  resetCommentsUi();
  seen = { active: [], threads: [], count: -1 };
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  cleanup();
  setDocsTransport(null);
});

describe("comment bodies", () => {
  it("one paragraph per line, picked mentions and bare links, all valid in the docs schema", () => {
    const body = textToBody("Thanks @Grace Hopper!\n\nSee https://exowatt.com/x. Ping @Nobody", [{ id: "person:grace@exowatt.com", email: "grace@exowatt.com", label: "Grace Hopper" }]);
    expect(body.content?.map((p) => p.type)).toEqual(["paragraph", "paragraph", "paragraph"]);
    expect(body.content?.[0].content).toEqual([
      { type: "text", text: "Thanks " },
      { type: "mention", attrs: { id: "person:grace@exowatt.com", email: "grace@exowatt.com", label: "Grace Hopper" } },
      { type: "text", text: "!" },
    ]);
    expect(body.content?.[1].content).toBeUndefined();
    expect(body.content?.[2].content?.[1]).toEqual({ type: "text", text: "https://exowatt.com/x", marks: [{ type: "link", attrs: { href: "https://exowatt.com/x" } }] });
    expect(() => validate(body)).not.toThrow();
    expect(bodyToDraft(body).text).toBe("Thanks @Grace Hopper!\n\nSee https://exowatt.com/x. Ping @Nobody");
    expect(mentionQuery("hi @gra", 7)).toEqual({ start: 3, q: "gra" });
    expect(mentionQuery("mail a@b", 8)).toBeNull();
  });
});

describe("CommentsPanel", () => {
  beforeEach(() => setup());

  it("a server without the comments route (404) says so in one quiet line: no composer, no 'isn't available to you'", async () => {
    s.on("GET", /^\/pages\/[0-9a-f-]{36}\/comments$/, () => {
      throw new ConnectError({ status: 404, code: "not_found", message: "no route for /api/v1/docs/pages/x/comments" });
    });
    render(<Harness />);
    expect(await screen.findByText("Comments aren't available here yet.")).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: "Comment on this page" })).toBeNull();
    expect(screen.queryByText(/isn't available to you/)).toBeNull();
  });

  it("posts a page comment: shown at once, then confirmed by the server", async () => {
    render(<Harness />);
    await screen.findByText("No comments yet");
    s.latency = 40;
    const el = box("Comment on this page");
    type(el, "Ship it on Friday");
    send(el);
    expect(screen.getByText("Ship it on Friday")).toBeTruthy();
    expect(screen.getByText("Sending…")).toBeTruthy();
    expect(el.value).toBe("");
    await waitFor(() => expect(screen.queryByText("Sending…")).toBeNull());
    expect(s.comments).toHaveLength(1);
    expect(s.comments[0]).toMatchObject({ kind: "page", body_text: "Ship it on Friday", parent_id: null });
    expect(() => validate(s.comments[0].body)).not.toThrow();
    expect(within(screen.getByRole("region", { name: "On this page" })).getByText("Ship it on Friday")).toBeTruthy();
    expect(seen.count).toBe(1);
  });

  it("replies to a thread, under its first comment", async () => {
    const root = seedComment(s, pageId, { text: "Who owns the valve?", author: GRACE });
    render(<Harness />);
    await screen.findByText("Who owns the valve?");
    const reply = box("Reply to Grace Hopper");
    fireEvent.focus(reply);
    type(reply, "Ops does");
    fireEvent.click(screen.getByRole("button", { name: "Reply" }));
    await waitFor(() => expect(s.comments.find((c) => c.parent_id === root.id)?.body_text).toBe("Ops does"));
    const t = thread(root.id)!;
    expect(within(t).getByText("Ops does")).toBeTruthy();
    expect(seen.count).toBe(1);
  });

  it("@mention autocomplete: arrows and Enter pick a person; the body carries a mention node the schema accepts", async () => {
    render(<Harness />);
    await screen.findByText("No comments yet");
    const el = box("Comment on this page");
    fireEvent.focus(el);
    type(el, "Thanks @a");
    await screen.findByRole("option", { name: /Grace Hopper/ });
    expect(screen.getAllByRole("option").map((o) => o.querySelector(".cm-mention-name")?.textContent)).toEqual(["Ada Lovelace", "Grace Hopper"]);
    fireEvent.keyDown(el, { key: "ArrowDown" });
    expect(screen.getByRole("option", { name: /Grace Hopper/ }).getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(el, { key: "Enter" });
    expect(el.value).toBe("Thanks @Grace Hopper ");
    expect(screen.queryByRole("listbox")).toBeNull();
    type(el, "Thanks @Grace Hopper for the fix");
    send(el);
    await waitFor(() => expect(s.comments).toHaveLength(1));
    const body = s.comments[0].body as { content: { content: unknown[] }[] };
    expect(body.content[0].content).toContainEqual({ type: "mention", attrs: { id: "person:grace@exowatt.com", email: "grace@exowatt.com", label: "Grace Hopper" } });
    expect(() => validate(body)).not.toThrow();
    const mention = await screen.findByText("@Grace Hopper");
    expect(mention.className).toBe("cm-mention");
  });

  it("resolving hides a thread unless Resolved is on; Reopen brings it back", async () => {
    const t = seedComment(s, pageId, { text: "Typo in step 3", author: GRACE });
    render(<Harness />);
    await screen.findByText("Typo in step 3");
    fireEvent.click(within(thread(t.id)!).getByRole("button", { name: "Resolve" }));
    await waitFor(() => expect(screen.queryByText("Typo in step 3")).toBeNull());
    expect(s.comments[0].resolved?.by.id).toBe(s.me.id);
    expect(seen.count).toBe(0);
    const toggle = screen.getByRole("button", { name: /Resolved/ });
    fireEvent.click(toggle);
    const group = screen.getByRole("region", { name: "Resolved" });
    expect(within(group).getByText("Typo in step 3")).toBeTruthy();
    expect(within(group).getByText("by Ada Lovelace")).toBeTruthy();
    fireEvent.click(within(group).getByRole("button", { name: "Reopen" }));
    await waitFor(() => expect(within(screen.getByRole("region", { name: "On this page" })).getByText("Typo in step 3")).toBeTruthy());
    expect(s.comments[0].resolved).toBeNull();
  });

  it("reactions toggle (yours pressed) and the picker adds one", async () => {
    const t = seedComment(s, pageId, { text: "Valve swapped", author: GRACE, reactions: [{ emoji: "👍", count: 2, mine: false }] });
    render(<Harness />);
    await screen.findByText("Valve swapped");
    const thumbs = screen.getByRole("button", { name: "👍 2" });
    expect(thumbs.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(thumbs);
    expect(screen.getByRole("button", { name: "👍 3, including you" }).getAttribute("aria-pressed")).toBe("true");
    await waitFor(() => expect(s.comments[0].reactions).toEqual([{ emoji: "👍", count: 3, mine: true }]));
    fireEvent.click(screen.getByRole("button", { name: "👍 3, including you" }));
    await waitFor(() => expect(s.comments[0].reactions).toEqual([{ emoji: "👍", count: 2, mine: false }]));
    fireEvent.click(within(thread(t.id)!).getByRole("button", { name: "Add a reaction" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "React with 🎉" }));
    expect(screen.getByRole("button", { name: "🎉 1, including you" })).toBeTruthy();
    await waitFor(() => expect(s.comments[0].reactions.map((r) => r.emoji)).toEqual(["👍", "🎉"]));
  });

  it("starts an inline thread from the selection: anchored through the editor, highlighted, then posted with it", async () => {
    const api = fakeApi();
    render(<Harness api={api} selection={SEL} />);
    await screen.findByText("No comments yet");
    // What the page does when the editor's selection menu says Comment.
    act(() => void startInlineComment(api, pageId));
    expect(api.addInlineCommentAnchor).toHaveBeenCalledOnce();
    const el = box("Comment on the selected text");
    expect(document.activeElement).toBe(el);
    const draftId = seen.active.at(-1)!;
    expect(seen.threads).toEqual([{ id: draftId, anchor: expect.objectContaining({ quote: "the boiler valve" }), resolved: false }]);
    type(el, "Is this the right valve?");
    send(el);
    expect(within(screen.getByRole("region", { name: "In the text" })).getByText("the boiler valve")).toBeTruthy();
    await waitFor(() => expect(s.comments).toHaveLength(1));
    expect(s.comments[0]).toMatchObject({ id: draftId, kind: "inline", anchor: { quote: "the boiler valve", start: { item: { client: 1, clock: 4 } } } });
    await waitFor(() => expect(screen.queryByText("Sending…")).toBeNull());
    expect(seen.threads.map((t) => t.id)).toEqual([draftId]);
    expect(screen.queryByRole("textbox", { name: "Comment on the selected text" })).toBeNull();
  });

  it("Escape on a new inline thread drops it and puts focus back in the text it was about", async () => {
    const api = fakeApi();
    render(<Harness api={api} selection={SEL} />);
    await screen.findByText("No comments yet");
    act(() => void startInlineComment(api, pageId));
    const el = box("Comment on the selected text");
    fireEvent.keyDown(el, { key: "Escape" });
    expect(screen.queryByRole("textbox", { name: "Comment on the selected text" })).toBeNull();
    expect(seen.threads).toEqual([]);
    expect(api.focus).toHaveBeenCalledOnce();
  });

  it("inline threads the editor's resolver can't place stay readable, and still go to the editor (text may come back)", async () => {
    const c = seedComment(s, pageId, { text: "Old note", kind: "inline", anchor: { start: {}, end: {}, quote: "gone words" }, author: GRACE });
    render(<Harness />);
    await screen.findByText("Old note");
    expect(screen.getByText("gone words")).toBeTruthy();
    act(() => setOrphans(pageId, [c.thread_id]));
    expect(screen.getByText("The text this was about was removed")).toBeTruthy();
    expect(screen.queryByText("gone words")).toBeNull();
    expect(seen.threads.map((t) => t.id)).toEqual([c.thread_id]);
    act(() => setOrphans(pageId, []));
    expect(screen.getByText("gone words")).toBeTruthy();
  });

  it("a new thread keeps the editor's whole anchor (blockId and offset too), the quote capped at 2000", async () => {
    const api = { ...fakeApi(), addInlineCommentAnchor: vi.fn(() => ({ start: { a: 1 }, end: { b: 2 }, quote: "q".repeat(2500), blockId: "b-123", offset: 7 })) } as unknown as DocEditorApi;
    render(<Harness api={api} selection={SEL} />);
    await screen.findByText("No comments yet");
    act(() => void startInlineComment(api, pageId));
    const anchor = seen.threads[0].anchor as Anchor;
    expect(anchor).toMatchObject({ start: { a: 1 }, end: { b: 2 }, blockId: "b-123", offset: 7 });
    expect(anchor.quote).toHaveLength(2000);
  });

  it("an SSE comment event refreshes the list", async () => {
    render(<Harness />);
    await screen.findByText("No comments yet");
    const c = seedComment(s, pageId, { text: "Posted from the desktop app", author: GRACE });
    act(() => s.emit("comment", { page_id: pageId, comment_id: c.id, thread_id: c.id, op: "created" }));
    expect(await screen.findByText("Posted from the desktop app")).toBeTruthy();
  });

  it("a refused post rolls back and shows the server's hint, keeping what was typed", async () => {
    render(<Harness />);
    await screen.findByText("No comments yet");
    s.latency = 20;
    s.failNext = { match: /^POST \/pages\/.*\/comments$/, error: new ConnectError({ status: 403, code: "docs_level_required", message: "Commenting needs comment access", hint: "Ask a space admin for comment access." }) };
    const el = box("Comment on this page");
    type(el, "Can we skip step 4?");
    send(el);
    expect(screen.getByText("Can we skip step 4?")).toBeTruthy();
    expect((await screen.findByRole("alert")).textContent).toBe("Ask a space admin for comment access.");
    expect(screen.queryByText("Sending…")).toBeNull();
    expect(screen.getByText("No comments yet")).toBeTruthy();
    expect(el.value).toBe("Can we skip step 4?");
    expect(s.comments).toHaveLength(0);
  });

  it("edits and deletes your own comment", async () => {
    const t = seedComment(s, pageId, { text: "Valve is 3/4 inch" });
    render(<Harness />);
    await screen.findByText("Valve is 3/4 inch");
    fireEvent.click(within(thread(t.id)!).getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Edit" }));
    const el = box("Edit comment");
    expect(el.value).toBe("Valve is 3/4 inch");
    type(el, "Valve is 1 inch");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Valve is 1 inch");
    expect(screen.getByText("edited")).toBeTruthy();
    expect(s.comments[0].body_text).toBe("Valve is 1 inch");
    fireEvent.click(within(thread(t.id)!).getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(screen.queryByText("Valve is 1 inch")).toBeNull());
    expect(s.comments[0].deleted).toBe(true);
  });

  it("follows the active thread: a click reports it; one set from outside (thread or comment id) scrolls into view and takes focus", async () => {
    const a = seedComment(s, pageId, { text: "First", author: GRACE });
    const b = seedComment(s, pageId, { text: "Second", author: GRACE, resolved: { at: new Date().toISOString(), by: GRACE } });
    const view = render(<Harness />);
    await screen.findByText("First");
    fireEvent.click(screen.getByText("First"));
    expect(seen.active.at(-1)).toBe(a.id);
    view.unmount();
    const reply = seedComment(s, pageId, { text: "Agreed", parent_id: b.id });
    render(<Harness active={reply.id} />);
    await waitFor(() => expect(document.activeElement).toBe(thread(b.id)));
    expect(screen.getByRole("region", { name: "Resolved" })).toBeTruthy();
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
  });
});

describe("view access", () => {
  beforeEach(() => setup("view"));

  it("reads only: no comment box, a way to ask, reactions shown but not pressable", async () => {
    seedComment(s, pageId, { text: "Read me", author: GRACE, reactions: [{ emoji: "👀", count: 1, mine: false }] });
    render(<Harness />);
    await screen.findByText("Read me");
    expect(screen.getByText("You can view this page. Ask for comment access to join in.")).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button", { name: /👀/ })).toBeNull();
    expect(screen.getByRole("img", { name: "👀 1" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Resolve" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Ask for comment access" }));
    await screen.findByText(/Asked\./);
    expect(s.calls).toContain(`POST /pages/${pageId}/access-requests`);
  });
});

