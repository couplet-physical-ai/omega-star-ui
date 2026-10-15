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
  it("groups my open items by due date, with record chips; delegated edits status and reads the inbox", async () => {
    answers["/tuesday/status"] = status("delegated");
    boot();
    const p = props();
    render(<MyTuesdayPage {...p} />);
    const overdue = await screen.findByRole("region", { name: "Overdue" });
    within(overdue).getByText("Late thing");
    within(screen.getByRole("region", { name: "This week" })).getByText("Soon thing");
    within(screen.getByRole("region", { name: "No date" })).getByText("Someday");
    expect(screen.queryByText("Finished")).toBeNull();

    fireEvent.click(within(overdue).getByRole("button", { name: /SITE-ALPINE/ }));
    await waitFor(() => expect(p.open).toHaveBeenCalledWith({ kind: "os.entity", params: { type: "site", id: "s1" } }));

    fireEvent.change(within(overdue).getByRole("combobox", { name: "Status" }), { target: { value: "done" } });
    await waitFor(() => expect(fake.calls.find((c) => c.path === "/tuesday/items/node/1")).toMatchObject({ method: "PATCH", body: { status: "done" } }));

    const inbox = screen.getByRole("region", { name: "Inbox" });
    await within(inbox).findByText("Bo mentioned you");
    fireEvent.click(within(inbox).getByRole("button", { name: "Mark read" }));
    await waitFor(() => expect(fake.calls.some((c) => c.path === "/tuesday/notifications/5/read")).toBe(true));

    fireEvent.click(screen.getByRole("radio", { name: "All" }));
    expect(p.setParams).toHaveBeenCalledWith({ show: "all" });
  });

  it("service mode lists items read-only and explains the inbox", async () => {
    answers["/tuesday/status"] = status("service");
    boot();
    render(<MyTuesdayPage {...props({ show: "all" })} />);
    await screen.findByText("Finished");
    expect(screen.queryByRole("combobox", { name: "Status" })).toBeNull();
    screen.getByText(/inbox shows here when Omegastar acts as you/);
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
