import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearQueries, mirror, OsError, setDataBackend } from "../../omega/data";
import { fakeData, signedInStatus, type FakeData } from "../../omega/data/fake";
import type { MyTuesdayItems, TuesdayStatus } from "../../omega/tuesday";
import type { PageProps } from "../types";
import MyTuesdayPage from "./MyTuesdayPage";
import { normalizeNotification } from "./Inbox";
import { initialGroup } from "./CreateItem";
import { linkableHits } from "./LinkExisting";
import { flipGroup, groupOpen } from "./words";

const status = (identity: TuesdayStatus["identity"]): TuesdayStatus => ({
  enabled: true, identity, server_identity: "service", tuesday_web_url: "https://tuesday.test", principal: null, service_spaces: [], circuit_open: false, error: null,
});
const item = (id: number, title: string, end_date: string | null, status: string | null = "in_progress") => ({
  kind: "node" as const, id, title, status, owner_email: "ada@exowatt.com", end_date, url: null, state: "ok", space_slug: "ops", board: "Field ops", links: [] as MyTuesdayItems["items"][number]["links"],
});
const mine = (): MyTuesdayItems => ({
  email: "ada@exowatt.com",
  items: [
    { ...item(1, "Late thing", "2026-10-10"), links: [{ link_id: "l1", entity_type: "site", entity_id: "s1", relation: "tracks", object_type: "node", object_id: 1, url: "" }] },
    item(2, "Soon thing", "2026-10-17"),
    item(3, "Someday", null),
    item(4, "Finished", "2026-10-01", "done"),
  ],
});

let fake: FakeData;
let answers: Record<string, unknown>;
function boot() {
  fake = fakeData({ status: signedInStatus(), mirror: { seq: 2, entities: { sites: [{ id: "s1", code: "SITE-ALPINE", name: "Alpine", status: "operating" } as never] } } });
  fake.onQuery = (path) => {
    const a = answers[path];
    if (a instanceof Error) throw a;
    return a ?? null;
  };
  fake.onWrite = (_m, _p, body) => body ?? {};
  setDataBackend(fake);
}
const props = (params?: Record<string, string>): PageProps => ({
  tab: { id: "t-9", page: { kind: "tuesday.mine", params }, title: "My Tuesday", parent: null, createdAt: "", lastSeen: "" },
  space: { id: "operations", name: "Continued Ops", icon: "wrench", color: "blue", lifecycle: "04", pinned: [], tabs: [], activeTab: null, split: null, bookmarks: [] },
  setParams: vi.fn(),
  setTitle: vi.fn(),
  open: vi.fn(),
  visible: true,
});

beforeEach(() => {
  mirror.dispose();
  clearQueries();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 9, 15, 9, 0, 0));
  answers = { "/tuesday/my-items": mine(), "/tuesday/notifications": { items: [{ id: 5, kind: "mention", title: "Bo mentioned you", preview: "<p>see lens</p>", href: "/s/ops/nodes/1", actor: { email: "bo@exowatt.com", name: "Bo" }, createdAt: "2026-10-15T08:00:00Z", readAt: null }], unread_count: 1 } };
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  mirror.dispose();
  setDataBackend(null);
});

describe("tuesday.mine", () => {
  it("groups open tasks by due date with record chips; a status change says Saved with Undo; the inbox is a strip on top", async () => {
    answers["/tuesday/status"] = status("delegated");
    boot();
    const p = props();
    render(<MyTuesdayPage {...p} />);
    const overdue = await screen.findByRole("region", { name: "Overdue" });
    screen.getByRole("heading", { level: 1, name: "My Tuesday tasks" });
    within(overdue).getByText("Late thing");
    within(overdue).getByText("Oct 10 · 5 days late");
    within(screen.getByRole("region", { name: "This week" })).getByText("Soon thing");
    // "No due date" starts folded; opening it shows the task.
    const none = screen.getByRole("region", { name: "No due date" });
    expect(within(none).queryByText("Someday")).toBeNull();
    fireEvent.click(within(none).getByRole("button", { name: "No due date" }));
    expect(p.setParams).toHaveBeenCalledWith({ groups: "none" });
    expect(screen.queryByText("Finished")).toBeNull();
    expect(screen.getByText(/1/, { selector: ".tu-count.is-overdue strong" })).toBeTruthy();

    fireEvent.click(within(overdue).getByRole("button", { name: /SITE-ALPINE|Alpine/ }));
    await waitFor(() => expect(p.open).toHaveBeenCalledWith({ kind: "os.entity", params: { type: "site", id: "s1" } }));

    // Status: a menu that commits on choose (never on focus), then "Saved · Undo".
    fireEvent.click(within(overdue).getByRole("button", { name: "Status: In progress" }));
    expect(fake.calls.some((c) => c.method === "PATCH")).toBe(false);
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Done" }));
    await waitFor(() => expect(fake.calls.find((c) => c.path === "/tuesday/items/node/1")).toMatchObject({ method: "PATCH", body: { status: "done" } }));
    await screen.findByText(/“Late thing”: Saved · Status: Done/);
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(fake.calls.filter((c) => c.path === "/tuesday/items/node/1").at(-1)).toMatchObject({ body: { status: "in_progress" } }));

    const inbox = screen.getByRole("region", { name: "Inbox" });
    await within(inbox).findByText("Bo mentioned you");
    within(inbox).getByText("1 unread");
    fireEvent.click(within(inbox).getByRole("button", { name: "Mark read" }));
    await waitFor(() => expect(fake.calls.some((c) => c.path === "/tuesday/notifications/5/read")).toBe(true));
    // The inbox comes before the tasks.
    expect(inbox.compareDocumentPosition(overdue) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "All" }));
    expect(p.setParams).toHaveBeenCalledWith({ show: "all" });
  });

  it("a failed write shows its error beside the task, with Try again", async () => {
    answers["/tuesday/status"] = status("delegated");
    boot();
    fake.onWrite = (m) => {
      if (m === "PATCH") throw new OsError("upstream refused", 502);
      return {};
    };
    render(<MyTuesdayPage {...props()} />);
    const overdue = await screen.findByRole("region", { name: "Overdue" });
    fireEvent.click(within(overdue).getByRole("button", { name: "Status: In progress" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Blocked" }));
    const alert = await within(overdue).findByRole("alert");
    expect(alert.textContent).toMatch(/Couldn't save the change/);
    within(alert).getByRole("button", { name: "Try again" });
    // The status snaps back and says so, rather than silently.
    within(overdue).getByRole("button", { name: "Status: In progress" });
  });

  it("due date: a button opens a picker; nothing is written until Save, Escape cancels", async () => {
    answers["/tuesday/status"] = status("delegated");
    boot();
    render(<MyTuesdayPage {...props()} />);
    const week = await screen.findByRole("region", { name: "This week" });
    fireEvent.click(within(week).getByRole("button", { name: /^Due date: .*Change$/ }));
    const input = within(week).getByLabelText("Due date");
    fireEvent.change(input, { target: { value: "2026-10-30" } });
    expect(fake.calls.some((c) => c.method === "PATCH")).toBe(false);
    fireEvent.keyDown(input, { key: "Escape" });
    expect(within(week).queryByLabelText("Due date")).toBeNull();
    fireEvent.click(within(week).getByRole("button", { name: /^Due date: .*Change$/ }));
    fireEvent.change(within(week).getByLabelText("Due date"), { target: { value: "2026-10-30" } });
    fireEvent.click(within(week).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(fake.calls.find((c) => c.path === "/tuesday/items/node/2")).toMatchObject({ method: "PATCH", body: { end_date: "2026-10-30" } }));
  });

  it("board chips and search narrow the list (kept in the URL); no matches offers Clear filters", async () => {
    answers["/tuesday/status"] = status("service");
    const m = mine();
    m.items[1] = { ...m.items[1], board: "[I] Internal Tools" };
    answers["/tuesday/my-items"] = m;
    boot();
    const p = props({ board: "Internal Tools" });
    render(<MyTuesdayPage {...p} />);
    await screen.findByText("Soon thing");
    expect(screen.queryByText("Late thing")).toBeNull();
    const boards = screen.getByRole("group", { name: "Board" });
    within(boards).getByRole("button", { name: /Field ops/ });
    expect(screen.queryByText(/\[I\]/)).toBeNull();
    fireEvent.click(within(boards).getByRole("button", { name: /All boards/ }));
    expect(p.setParams).toHaveBeenCalledWith({ board: "" });
    fireEvent.change(screen.getByRole("searchbox", { name: "Search tasks" }), { target: { value: "zzz" } });
    await waitFor(() => expect(p.setParams).toHaveBeenCalledWith({ q: "zzz" }));
    cleanup();
    const p2 = props({ q: "zzz" });
    render(<MyTuesdayPage {...p2} />);
    fireEvent.click(await screen.findByRole("button", { name: "Clear filters" }));
    expect(p2.setParams).toHaveBeenCalledWith({ board: "", q: "" });
  });

  it("service mode: read-only, says why, and the inbox is one line pointing at Tuesday", async () => {
    answers["/tuesday/status"] = status("service");
    boot();
    const p = props({ show: "all", groups: "done,none" });
    render(<MyTuesdayPage {...p} />);
    const done = await screen.findByRole("region", { name: "Done" });
    within(done).getByText("Finished");
    within(screen.getByRole("region", { name: "No due date" })).getByText("Someday");
    expect(screen.queryByRole("button", { name: /^Status:/ })).toBeNull();
    screen.getByText(/Read-only here: to change status or dates, open the task in Tuesday/);
    screen.getByText("Your Tuesday inbox isn't available here yet.");
    // Overdue stays red when read-only (it used to turn grey).
    const late = screen.getByText("Oct 10 · 5 days late");
    expect(late.className).toContain("late");
    expect(fake.calls.some((c) => c.path === "/tuesday/notifications")).toBe(false);
  });

  it("no Tuesday: one quiet card", async () => {
    answers["/tuesday/status"] = new OsError("Not configured", 503, "integration_not_configured");
    boot();
    render(<MyTuesdayPage {...props()} />);
    await screen.findByRole("heading", { name: "My Tuesday isn't available" });
    expect(fake.calls.some((c) => c.path === "/tuesday/my-items")).toBe(false);
  });
});

describe("tuesday helpers", () => {
  it("due groups fold by default and flip through the groups param", () => {
    expect([groupOpen("", "overdue"), groupOpen("", "none"), groupOpen("none", "none"), groupOpen("overdue", "overdue")]).toEqual([true, false, true, false]);
    expect(flipGroup("", "none")).toBe("none");
    expect(flipGroup("none,done", "none")).toBe("done");
  });
  it("normalizes camelCase notifications", () => {
    expect(normalizeNotification({ id: 1, kind: "x", title: "t", href: "/a", createdAt: "c", readAt: null, actor: { email: "e", displayName: "D" } })).toMatchObject({ created_at: "c", read_at: null, actor: { email: "e", name: "D" } });
  });
  it("preselects the last group if still writable, else the default", () => {
    const boards = { items: [{ id: 1, title: "A", groups: [{ id: 10, title: "g" }, { id: 11, title: "h" }] }], default_group_id: 11 };
    expect(initialGroup(boards, { board_id: 1, group_id: 10 })).toEqual({ board_id: 1, group_id: 10 });
    expect(initialGroup(boards, { board_id: 9, group_id: 99 })).toEqual({ board_id: 1, group_id: 11 });
    expect(initialGroup(undefined, null)).toBeNull();
  });
  it("only items, subitems and tasks can be linked", () => {
    const hits = linkableHits({ q: "x", groups: [{ kind: "item", items: [{ id: 1, kind: "item", title: "I" }] }, { kind: "board", items: [{ id: 2, kind: "board", title: "B" }] }] } as never);
    expect(hits.map((h) => h.title)).toEqual(["I"]);
  });
});
