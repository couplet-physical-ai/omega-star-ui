// Notifications in the Docs column: the bell's count follows the event stream, the list reads as sentences in
// Today / Earlier, keys move and close it, and opening one marks it read and opens its page on the thread.

import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setDocsTransport } from "../../data/store";
import type { DocNotification } from "../../data/types";
import { docsServer, docsSession, GRACE, mountColumn, opened } from "../sidebar/testing";
import { notify, pageRefOf } from "./fakeNotifications";
import { notificationRef, sentenceText } from "./sentence";

vi.mock("../sidebar/tree/PageTree", () => ({ PageTree: () => null }));

const THREAD = "0190a000-0000-7000-8000-0000000000c1";
const flush = () => act(async () => new Promise((r) => setTimeout(r, 0)));

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  setDocsTransport(null);
});

describe("the bell", () => {
  it("counts unread live, opens the list, and opening one marks it read and opens its page on the thread", async () => {
    const s = docsServer();
    const spec = s.addPage("ENG", "Pump spec");
    const session = docsSession("docs.space", { ds: "ENG" });
    const { actions } = mountColumn(session);
    const bell = await screen.findByRole("button", { name: "Notifications" });
    await flush();
    await act(async () => {
      notify(s, { kind: "mention", page: pageRefOf(s, spec.id), thread_id: THREAD, actor: GRACE, excerpt: "@Ada can you check the flow rate?" });
    });
    await screen.findByRole("button", { name: "Notifications, 1 unread" });
    expect(bell.querySelector(".docs-count")?.textContent).toBe("1");

    fireEvent.click(bell);
    const panel = screen.getByRole("dialog", { name: "Notifications" });
    const item = await within(panel).findByRole("link", { name: /Grace Hopper mentioned you in Pump spec/ });
    expect(within(panel).getByRole("heading", { name: "Today" })).toBeTruthy();
    expect(item.textContent).toContain("@Ada can you check the flow rate?");
    expect(item.classList.contains("unread")).toBe(true);
    await waitFor(() => expect(document.activeElement).toBe(item));

    fireEvent.click(item);
    expect(actions.call).toHaveBeenLastCalledWith(...opened(session, "docs.page", { ds: "ENG", pg: spec.id, t: THREAD }));
    expect(screen.queryByRole("dialog", { name: "Notifications" })).toBeNull();
    await waitFor(() => expect(s.notifications[0].read_at).not.toBeNull());
    await screen.findByRole("button", { name: "Notifications" });
  });

  it("arrows move between items, Escape closes; Mark all read clears the count; empty says so", async () => {
    const s = docsServer();
    const spec = s.addPage("ENG", "Pump spec");
    const day = 86_400_000;
    notify(s, { kind: "reply", page: pageRefOf(s, spec.id), thread_id: THREAD, actor: GRACE, created_at: new Date(Date.now() - 3 * day).toISOString() });
    notify(s, { kind: "share", page: pageRefOf(s, spec.id), actor: GRACE });
    mountColumn(docsSession("docs.home"));
    const bell = await screen.findByRole("button", { name: "Notifications, 2 unread" });
    fireEvent.click(bell);
    const panel = screen.getByRole("dialog", { name: "Notifications" });
    const [first, second] = await within(panel).findAllByRole("link");
    expect([...panel.querySelectorAll("h3")].map((h) => h.textContent)).toEqual(["Today", "Earlier"]);
    expect(first.getAttribute("aria-label")).toBe("Unread: Grace Hopper shared Pump spec with you");
    expect(second.querySelector(".docs-note-line")?.textContent).toBe("Grace Hopper replied to your comment on Pump spec");
    await waitFor(() => expect(document.activeElement).toBe(first));
    fireEvent.keyDown(first, { key: "ArrowDown" });
    expect(document.activeElement).toBe(second);
    fireEvent.keyDown(second, { key: "ArrowDown" });
    expect(document.activeElement).toBe(first);

    await act(async () => fireEvent.click(within(panel).getByRole("button", { name: "Mark all read" })));
    await screen.findByRole("button", { name: "Notifications" });
    expect(s.notifications.every((n) => n.read_at)).toBe(true);
    expect(within(panel).queryByRole("link", { name: /^Unread/ })).toBeNull();

    fireEvent.keyDown(first, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Notifications" })).toBeNull();
    expect(document.activeElement).toBe(bell);

    s.notifications = [];
    await act(async () => s.emit("notification", { unread_count: 0 }));
    fireEvent.click(bell);
    expect(await screen.findByText("You're all caught up")).toBeTruthy();
  });
});

describe("sentences", () => {
  const base: DocNotification = {
    id: "n1", kind: "mention", page: { id: "p1", title: "Pump spec", icon: null, space_key: "ENG" }, space: null, comment_id: null, thread_id: null,
    actor: GRACE, agent: null, excerpt: null, data: {}, created_at: new Date().toISOString(), read_at: null,
  };
  const say = (n: Partial<DocNotification>) => sentenceText({ ...base, ...n });

  it("reads like a person wrote it", () => {
    expect(say({ kind: "comment" })).toBe("Grace Hopper commented on Pump spec");
    expect(say({ kind: "watch_update" })).toBe("Pump spec changed");
    expect(say({ kind: "access_request", data: { level: "edit", request_id: "r1" } })).toBe("Grace Hopper asked for edit access to Pump spec");
    expect(say({ kind: "access_granted", actor: null, data: { level: "comment" } })).toBe("You now have comment access to Pump spec");
    expect(say({ kind: "share", page: null, space: { id: "s1", key: "ENG", name: "Engineering", icon: null } })).toBe("Grace Hopper shared Engineering with you");
    expect(say({ page: { ...base.page!, title: "  " }, actor: null, agent: { id: "a1", name: "Docs assistant" } })).toBe("Docs assistant mentioned you in Untitled");
  });

  it("leads to the page (on its thread), else the space", () => {
    expect(notificationRef({ ...base, thread_id: THREAD })).toEqual({ kind: "docs.page", params: { ds: "ENG", pg: "p1", t: THREAD } });
    expect(notificationRef({ ...base, kind: "watch_update" })).toEqual({ kind: "docs.page", params: { ds: "ENG", pg: "p1" } });
    expect(notificationRef({ ...base, page: null, space: { id: "s1", key: "OPS", name: "Field operations", icon: null } })).toEqual({ kind: "docs.space", params: { ds: "OPS" } });
  });
});
