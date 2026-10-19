import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearQueries, mirror, OsError, setDataBackend } from "../../omega/data";
import { fakeData, signedInStatus, type FakeData } from "../../omega/data/fake";
import type { MyTuesdayItems, TuesdayStatus } from "../../omega/tuesday";
import type { PageProps } from "../types";
import MyTuesdayPage, { rowFact } from "./MyTuesdayPage";
import { normalizeNotification } from "./Inbox";
import { initialGroup } from "./CreateItem";
import { linkableHits } from "./LinkExisting";
import { flipGroup } from "./words";
import { bucketOf, byBoard, byBucket, lateBadge, stageCounts } from "./buckets";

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

const row = (title: RegExp) => screen.getByRole("button", { name: new RegExp(`^${title.source}`) }).closest("li") as HTMLElement;
const groupNames = () => screen.getAllByRole("heading", { level: 3 }).map((h) => h.querySelector(".f-group-label")?.textContent);
const groupHead = (name: string) => screen.getAllByRole("button").find((b) => b.classList.contains("f-group-head") && b.querySelector(".f-group-label")?.textContent === name) as HTMLElement;

describe("tuesday.mine", () => {
  it("one header with the overdue count; the due dates as a strip; Overdue and Today open, the rest folded", async () => {
    answers["/tuesday/status"] = status("service");
    const m = mine();
    m.items.push(item(5, "Today thing", "2026-10-15"));
    answers["/tuesday/my-items"] = m;
    boot();
    const p = props();
    render(<MyTuesdayPage {...p} />);
    await screen.findByText("Late thing");
    screen.getByRole("heading", { level: 1, name: "My Tuesday" });
    expect(within(screen.getByRole("banner")).getByText("overdue").closest(".f-badge")?.textContent).toBe("1overdue");
    const strip = screen.getByRole("group", { name: "Items by due date" });
    expect([...strip.querySelectorAll(".f-stage")].map((b) => b.getAttribute("aria-label"))).toEqual([
      "Overdue, 1 item", "Today, 1 item", "This week, 1 item", "Later, 0 items", "No date, 1 item",
    ]);
    expect(groupNames()).toEqual(["Overdue", "Today", "This week", "No due date"]);
    // Late and today's open; This week and No due date folded (the param remembers a flip).
    screen.getByText("Today thing");
    expect(screen.queryByText("Soon thing")).toBeNull();
    expect(screen.queryByText("Someday")).toBeNull();
    fireEvent.click(groupHead("This week"));
    expect(p.setParams).toHaveBeenCalledWith({ groups: "week" });
    // Done items stay out unless asked for.
    expect(screen.queryByText("Finished")).toBeNull();
    // Gone: the lede, the read-only sentence (now the tip), the inbox-unavailable line, the Open/All toggle.
    expect(screen.queryByText(/Your tasks from the Tuesday planner/)).toBeNull();
    expect(screen.queryByText(/Read-only here/)).toBeNull();
    expect(screen.queryByText(/inbox isn't available/)).toBeNull();
    expect(screen.queryByRole("button", { name: "All" })).toBeNull();
    fireEvent.pointerEnter(screen.getByRole("button", { name: "About this page" }), { pointerType: "mouse" });
    expect((await screen.findByRole("tooltip")).textContent).toBe("Your Tuesday items, by due date. Read-only here: edit them in Tuesday.");
    expect(fake.calls.some((c) => c.path === "/tuesday/notifications")).toBe(false);
  });

  it("a row is one line: title, late badge, board; it opens the item in Tuesday, outside Omega Star", async () => {
    answers["/tuesday/status"] = status("service");
    boot();
    const win = vi.spyOn(window, "open").mockReturnValue(null);
    const p = props({ groups: "week" });
    render(<MyTuesdayPage {...p} />);
    await screen.findByText("Late thing");
    const late = row(/Late thing/);
    within(late).getByText("5 d late");
    within(late).getByText("Field ops");
    expect(late.querySelector(".f-row")?.getAttribute("title")).toContain("Opens in Tuesday");
    const soon = row(/Soon thing/);
    within(soon).getByText("In progress");
    within(soon).getByText("Oct 17");
    fireEvent.click(screen.getByRole("button", { name: /^Late thing/ }));
    expect(win).toHaveBeenCalledWith("https://tuesday.test/s/ops/nodes/1", "_blank", "noopener,noreferrer");
    expect(p.open).not.toHaveBeenCalled();
    // The linked record opens from the row's ⋯ menu.
    fireEvent.click(within(late).getByRole("button", { name: "More for “Late thing”" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Open site Alpine" }));
    await waitFor(() => expect(p.open).toHaveBeenCalledWith({ kind: "os.entity", params: { type: "site", id: "s1" } }));
    fireEvent.click(screen.getByRole("button", { name: /^Open Tuesday/ }));
    expect(win).toHaveBeenLastCalledWith("https://tuesday.test", "_blank", "noopener,noreferrer");
  });

  it("picking a stage filters to it and groups by board", async () => {
    answers["/tuesday/status"] = status("service");
    const m = mine();
    m.items.push({ ...item(6, "Other board late", "2026-10-01"), board: "[I] Internal Tools" });
    answers["/tuesday/my-items"] = m;
    boot();
    const p = props();
    render(<MyTuesdayPage {...p} />);
    await screen.findByText("Late thing");
    fireEvent.click(screen.getByRole("button", { name: /^Overdue, 2 items/ }));
    expect(p.setParams).toHaveBeenCalledWith({ stage: "overdue", groups: "" });
    cleanup();
    render(<MyTuesdayPage {...props({ stage: "overdue" })} />);
    await screen.findByText("Late thing");
    expect(groupNames()).toEqual(["Field ops", "Internal Tools"]);
    screen.getByText("Other board late");
    expect(screen.queryByText("Soon thing")).toBeNull();
    // In board groups the date is the fact.
    within(row(/Late thing/)).getByText("Oct 10");
    cleanup();
    // "No date" picked: rows don't each repeat "No due date" (the stage says it), and in progress isn't a warning.
    render(<MyTuesdayPage {...props({ stage: "none" })} />);
    await screen.findByText("Someday");
    const some = row(/Someday/);
    expect(within(some).queryByText("No due date")).toBeNull();
    expect(within(some).getByText("In progress").closest(".f-badge")?.getAttribute("data-tone")).toBe("info");
  });

  it("a row's fact never repeats its group or the picked stage", () => {
    const today = new Date(2026, 9, 15);
    const it = (end_date: string | null) => ({ end_date, status: "in_progress" });
    expect(rowFact(it("2026-10-10"), "overdue", 5, "Field ops", { byBoard: false, today })).toBe("Field ops");
    expect(rowFact(it("2026-10-10"), "overdue", 5, "Field ops", { byBoard: true, today })).toBe("Oct 10");
    expect(rowFact(it("2026-10-15"), "today", 0, "Field ops", { byBoard: false, today })).toBe("Field ops");
    expect(rowFact(it("2026-10-15"), "today", 0, "Field ops", { byBoard: true, today })).toBe("");
    expect(rowFact(it(null), "none", 0, "Field ops", { byBoard: true, today })).toBe("");
    expect(rowFact(it("2026-10-17"), "week", 0, "Field ops", { byBoard: false, today })).toBe("Oct 17");
  });

  it("delegated: status from the row's status menu, due date from its ⋯ menu; Saved with Undo; the inbox is a folded section at the foot", async () => {
    answers["/tuesday/status"] = status("delegated");
    boot();
    const p = props();
    render(<MyTuesdayPage {...p} />);
    await screen.findByText("Late thing");
    const late = row(/Late thing/);
    fireEvent.click(within(late).getByRole("button", { name: "Status: In progress" }));
    expect(fake.calls.some((c) => c.method === "PATCH")).toBe(false);
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Done" }));
    await waitFor(() => expect(fake.calls.find((c) => c.path === "/tuesday/items/node/1")).toMatchObject({ method: "PATCH", body: { status: "done" } }));
    await screen.findByText(/“Late thing”: Saved · Status: Done/);
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(fake.calls.filter((c) => c.path === "/tuesday/items/node/1").at(-1)).toMatchObject({ body: { status: "in_progress" } }));
    // Due date: the menu opens a picker in the row; nothing is written until Save, Escape cancels.
    fireEvent.click(within(row(/Late thing/)).getByRole("button", { name: /More for “Late thing”/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Change due date…" }));
    const input = within(row(/Late thing/)).getByLabelText("Due date");
    fireEvent.change(input, { target: { value: "2026-10-30" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(within(row(/Late thing/)).queryByLabelText("Due date")).toBeNull();
    expect(fake.calls.some((c) => c.method === "PATCH" && (c.body as { end_date?: string })?.end_date)).toBe(false);
    fireEvent.click(within(row(/Late thing/)).getByRole("button", { name: /More for “Late thing”/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Change due date…" }));
    fireEvent.change(within(row(/Late thing/)).getByLabelText("Due date"), { target: { value: "2026-10-30" } });
    fireEvent.click(within(row(/Late thing/)).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(fake.calls.find((c) => (c.body as { end_date?: string })?.end_date)).toMatchObject({ method: "PATCH", path: "/tuesday/items/node/1", body: { end_date: "2026-10-30" } }));
    // Inbox: last, folded, its unread count on the header.
    const inbox = screen.getByRole("region", { name: /Inbox/ });
    await within(inbox).findByText("unread");
    expect(screen.getByRole("region", { name: "Items by due date" }).compareDocumentPosition(inbox) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(inbox).queryByText("Bo mentioned you")).toBeNull();
    fireEvent.click(within(inbox).getByRole("button", { name: /Inbox/ }));
    await within(inbox).findByText("Bo mentioned you");
    fireEvent.click(within(inbox).getByRole("button", { name: "Mark read" }));
    await waitFor(() => expect(fake.calls.some((c) => c.path === "/tuesday/notifications/5/read")).toBe(true));
    fireEvent.pointerEnter(screen.getByRole("button", { name: "About this page" }), { pointerType: "mouse" });
    expect((await screen.findByRole("tooltip")).textContent).toMatch(/Change a status or due date from a row/);
  });

  it("a failed write shows its error under the item, with Try again, and the status snaps back", async () => {
    answers["/tuesday/status"] = status("delegated");
    boot();
    fake.onWrite = (m) => {
      if (m === "PATCH") throw new OsError("upstream refused", 502);
      return {};
    };
    render(<MyTuesdayPage {...props()} />);
    await screen.findByText("Late thing");
    fireEvent.click(within(row(/Late thing/)).getByRole("button", { name: "Status: In progress" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Blocked" }));
    const alert = await within(row(/Late thing/)).findByRole("alert");
    expect(alert.textContent).toMatch(/Couldn't save the change/);
    within(alert).getByRole("button", { name: "Try again" });
    within(row(/Late thing/)).getByRole("button", { name: "Status: In progress" });
  });

  it("search and the Filter menu (board, done items) narrow the list, kept in the URL; no matches offers Clear filters", async () => {
    answers["/tuesday/status"] = status("service");
    const m = mine();
    m.items[1] = { ...m.items[1], board: "[I] Internal Tools" };
    answers["/tuesday/my-items"] = m;
    boot();
    const p = props({ board: "Internal Tools" });
    render(<MyTuesdayPage {...p} />);
    await screen.findByText("Soon thing");
    expect(screen.queryByText("Late thing")).toBeNull();
    expect(screen.queryByText(/\[I\]/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Filter, 1 on" }));
    screen.getByRole("menuitemradio", { name: /Field ops/ });
    fireEvent.click(screen.getByRole("menuitemradio", { name: "All boards" }));
    expect(p.setParams).toHaveBeenCalledWith({ board: "" });
    fireEvent.click(screen.getByRole("button", { name: "Filter, 1 on" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Show done items" }));
    expect(p.setParams).toHaveBeenCalledWith({ done: "1", show: "" });
    fireEvent.change(screen.getByRole("searchbox", { name: "Search items" }), { target: { value: "zzz" } });
    await waitFor(() => expect(p.setParams).toHaveBeenCalledWith({ q: "zzz" }));
    cleanup();
    const p2 = props({ q: "zzz" });
    render(<MyTuesdayPage {...p2} />);
    fireEvent.click(await screen.findByRole("button", { name: "Clear filters" }));
    expect(p2.setParams).toHaveBeenCalledWith({ board: "", q: "" });
  });

  it("done items (also the old show=all link) come as a folded Done group and a Done stage", async () => {
    answers["/tuesday/status"] = status("service");
    boot();
    render(<MyTuesdayPage {...props({ show: "all", groups: "done,none" })} />);
    await screen.findByText("Finished");
    expect(groupNames()).toContain("Done");
    screen.getByText("Someday");
    expect([...screen.getByRole("group", { name: "Items by due date" }).querySelectorAll(".f-stage")].at(-1)?.getAttribute("aria-label")).toBe("Done, 1 item");
    expect(screen.queryByRole("button", { name: /^Status:/ })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: /due date/ })).toBeNull();
  });

  it("no Tuesday: one quiet line", async () => {
    answers["/tuesday/status"] = new OsError("Not configured", 503, "integration_not_configured");
    boot();
    render(<MyTuesdayPage {...props()} />);
    await screen.findByText(/My Tuesday isn't available/);
    expect(fake.calls.some((c) => c.path === "/tuesday/my-items")).toBe(false);
  });
});

describe("tuesday helpers", () => {
  it("groups flip through the groups param", () => {
    expect(flipGroup("", "none")).toBe("none");
    expect(flipGroup("none,done", "none")).toBe("done");
  });
  it("due buckets: overdue, today, this week (6 days), later, no date, done", () => {
    const today = new Date(2026, 9, 15);
    const b = (end_date: string | null, status = "in_progress") => bucketOf({ end_date, status }, today);
    expect([b("2026-10-14"), b("2026-10-15"), b("2026-10-16"), b("2026-10-21"), b("2026-10-22"), b(null), b("2026-10-01", "done")]).toEqual(["overdue", "today", "week", "week", "later", "none", "done"]);
    expect([lateBadge(5), lateBadge(120)]).toEqual(["5 d late", "4 mo late"]);
    const its = [item(1, "A", "2026-10-10"), item(2, "B", "2026-10-15"), item(3, "C", "2026-11-30"), item(4, "D", null), { ...item(5, "E", "2026-10-12"), board: "[I] Other" }];
    expect(stageCounts(its, today, false).map((s) => `${s.key}:${s.count}`)).toEqual(["overdue:2", "today:1", "week:0", "later:1", "none:1"]);
    // Overdue: most recently due first; Overdue and Today open by default; a flip closes one.
    const g = byBucket(its, today, "today");
    expect(g.map((x) => [x.key, x.open, x.items.map((i) => i.title).join("")])).toEqual([["overdue", true, "EA"], ["today", false, "B"], ["later", false, "C"], ["none", false, "D"]]);
    // By board: biggest first; few boards → all open.
    expect(byBoard(its, today, "later").map((x) => [x.label, x.items.length, x.open, x.late])).toEqual([["Field ops", 4, true, 1], ["Other", 1, true, 1]]);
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
