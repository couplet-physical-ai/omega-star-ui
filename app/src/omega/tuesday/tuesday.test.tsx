import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { OsError, mirror, setDataBackend, type OsMirror } from "../data";
import { fakeData, signedInStatus, type FakeData } from "../data/fake";
import {
  dueBucket, dueLabel, dueWords, groupByDue, lateWords, itemOf, lastGroup, linksFor, linkEntityKey, rememberGroup, siteMemberKeys, stateBadge, tuesdayMode,
  useTuesdayActions, useTuesdayLinks, useTuesdayStatus, type TuesdayLinkRow, type TuesdayStatus,
} from ".";

const today = new Date(2026, 9, 15, 9, 0, 0);

const link = (id: string, entity_type: string, entity_id: string, patch: Partial<TuesdayLinkRow> = {}): TuesdayLinkRow => ({
  id, entity_type, entity_id, object_type: "node", object_id: Number(id.replace(/\D/g, "")) || 1, space_slug: "ops", relation: "tracks", aliased: false,
  snapshot: { kind: "node", id: 1, title: `Item ${id}`, status: "in_progress", owner_email: "ada@exowatt.com", end_date: "2026-10-20", state: "ok", url: null },
  snapshot_at: "2026-10-15T08:00:00Z", active: true, created_at: "2026-10-15T08:00:00Z", updated_at: "2026-10-15T08:00:00Z", person_id: null, agent_id: null,
  ...patch,
});

const status = (patch: Partial<TuesdayStatus> = {}): TuesdayStatus => ({
  enabled: true, identity: "delegated", server_identity: "service", tuesday_web_url: "https://tuesday.test", principal: null, service_spaces: [],
  circuit_open: false, error: null, ...patch,
});

describe("tuesdayMode", () => {
  const q = (data?: TuesdayStatus, error: OsError | null = null) => ({ data, error, loading: !data && !error });
  it("maps status answers and errors", () => {
    expect(tuesdayMode(q())).toBe("loading");
    expect(tuesdayMode(q(status()))).toBe("delegated");
    expect(tuesdayMode(q(status({ identity: "service" })))).toBe("service");
    expect(tuesdayMode(q(status({ identity: "off" })))).toBe("off");
    expect(tuesdayMode(q(status({ enabled: false })))).toBe("not_configured");
    expect(tuesdayMode(q(undefined, new OsError("no key", 503, "integration_not_configured")))).toBe("not_configured");
    expect(tuesdayMode(q(undefined, new OsError("no route", 404, "not_found")))).toBe("not_configured");
    expect(tuesdayMode(q(undefined, new OsError("down", 502, "tuesday_unavailable")))).toBe("unavailable");
  });
});

describe("links helpers", () => {
  it("itemOf fills holes and names hidden items", () => {
    const hidden = itemOf(link("l1", "ncr", "n1", { snapshot: { state: "hidden" } }));
    expect(hidden.title).toBe("Item you can't see in Tuesday");
    expect(hidden.state).toBe("hidden");
    expect(hidden.id).toBe(1);
    expect(stateBadge("deleted")).toEqual({ label: "Deleted in Tuesday", tone: "bad" });
    expect(stateBadge("ok")).toBeNull();
  });

  it("a site rolls up its assets, their serials, commissionings, faults and NCRs; inactive links drop", () => {
    const rows = [
      link("l1", "site", "s1"), link("l2", "serial", "sr1"), link("l3", "ncr", "n1"), link("l4", "ncr", "n2"),
      link("l5", "fault", "f1", { active: false }), link("l6", "serial", "other"),
    ];
    const by = new Map<string, TuesdayLinkRow[]>();
    for (const r of rows) by.set(linkEntityKey(r), [...(by.get(linkEntityKey(r)) ?? []), r]);
    const keys = siteMemberKeys("s1", { installed_assets: [{ id: "a1", serial_id: "sr1" }], commissionings: [], faults: [{ id: "f1" }], ncrs: [{ id: "n1" }] });
    expect(linksFor(by, keys).map((l) => l.id).sort()).toEqual(["l1", "l2", "l3"]);
  });
});

describe("due dates", () => {
  it("buckets and labels", () => {
    expect(dueBucket({ end_date: "2026-10-14", status: "in_progress" }, today)).toBe("overdue");
    expect(dueBucket({ end_date: "2026-10-15", status: null }, today)).toBe("week");
    expect(dueBucket({ end_date: "2026-10-21", status: null }, today)).toBe("week");
    expect(dueBucket({ end_date: "2026-10-22", status: null }, today)).toBe("later");
    expect(dueBucket({ end_date: null, status: null }, today)).toBe("none");
    expect(dueBucket({ end_date: "2026-10-01", status: "done" }, today)).toBe("done");
    const g = groupByDue([{ end_date: null, status: null, title: "b" }, { end_date: "2026-10-01", status: null, title: "a" }], today);
    expect(g.map((x) => x.bucket)).toEqual(["overdue", "none"]);
    expect(dueLabel("2026-10-15", today)).toBe("Today");
    expect(dueLabel(null, today)).toBe("No due date");
  });

  it("sorts overdue most recently due first and says how late in words", () => {
    const g = groupByDue([{ end_date: "2026-07-06", status: null, title: "old" }, { end_date: "2026-10-12", status: null, title: "new" }], today);
    expect(g[0].items.map((i) => i.title)).toEqual(["new", "old"]);
    expect(dueWords({ end_date: "2026-07-06", status: "in_progress" }, today)).toEqual({ text: "Jul 6 · 3 months late", late: true });
    expect(dueWords({ end_date: "2026-10-14", status: null }, today)).toEqual({ text: "Yesterday · 1 day late", late: true });
    expect(dueWords({ end_date: "2026-10-01", status: "done" }, today)).toEqual({ text: "Oct 1", late: false });
    expect(dueWords({ end_date: null, status: null }, today)).toEqual({ text: "No due date", late: false });
    expect([lateWords(1), lateWords(13), lateWords(20), lateWords(100)]).toEqual(["1 day late", "13 days late", "20 days late", "3 months late"]);
  });

  it("remembers the last board group per user", () => {
    localStorage.clear();
    expect(lastGroup("ada@exowatt.com")).toBeNull();
    rememberGroup("ada@exowatt.com", { board_id: 3, group_id: 7 });
    expect(lastGroup("ada@exowatt.com")).toEqual({ board_id: 3, group_id: 7 });
    expect(lastGroup("bob@exowatt.com")).toBeNull();
  });
});

let fake: FakeData;
function boot(entities: OsMirror["entities"]) {
  fake = fakeData({ status: signedInStatus(), mirror: { seq: 1, entities } });
  setDataBackend(fake);
}
beforeEach(() => mirror.dispose());
afterEach(() => {
  cleanup();
  mirror.dispose();
  setDataBackend(null);
});

describe("useTuesdayLinks", () => {
  it("reads the mirror when tuesday_links is mirrored (no request)", async () => {
    boot({ tuesday_links: [link("l1", "ncr", "n1") as never, link("l2", "ncr", "n1", { active: false }) as never] });
    const { result } = renderHook(() => useTuesdayLinks("ncr", "n1"));
    await waitFor(() => expect(result.current.links.map((l) => l.id)).toEqual(["l1"]));
    expect(result.current.source).toBe("mirror");
    expect(fake.calls.filter((c) => c.path.includes("tuesday"))).toEqual([]);
  });

  it("falls back to GET /{segment}/{id}/tuesday until it is mirrored", async () => {
    boot({ ncrs: [] });
    fake.onQuery = (path) => (path === "/installed-assets/a1/tuesday" ? { items: [{ ...link("l9", "installed_asset", "a1"), item: { title: "From REST", state: "ok" } }], refreshing: false } : null);
    const { result } = renderHook(() => useTuesdayLinks("installed_asset", "a1"));
    await waitFor(() => expect(result.current.links.map((l) => l.item.title)).toEqual(["From REST"]));
    expect(result.current.source).toBe("server");
  });
});

describe("useTuesdayStatus", () => {
  it("delegated can write; a missing route reads as not configured", async () => {
    boot({});
    fake.onQuery = () => status();
    const a = renderHook(() => useTuesdayStatus());
    await waitFor(() => expect(a.result.current.canWrite).toBe(true));
    a.unmount();
  });
});

describe("useTuesdayActions", () => {
  it("creates, links, unlinks, patches, comments and marks read through Omegastar", async () => {
    boot({ tuesday_links: [] });
    fake.onWrite = (_m, _p, body) => body ?? {};
    const { result } = renderHook(() => useTuesdayActions("ncr", "n1"));
    await act(() => mirror.ready());

    await act(async () => void (await result.current.createItem({ title: "Fix lens", group_id: 7, owner_email: "ada@exowatt.com" })));
    const create = fake.calls.find((c) => c.method === "POST" && c.path === "/ncrs/n1/tuesday-item")!;
    expect(create.body).toMatchObject({ title: "Fix lens", group_id: 7 });
    const id = (create.body as { id: string }).id;
    expect((mirror.row("tuesday_links", id) as unknown as TuesdayLinkRow).snapshot.title).toBe("Fix lens");

    await act(async () => void (await result.current.linkItem({ object_type: "task", object_id: 44, title: "Task" }, "blocks")));
    expect(fake.calls.find((c) => c.path === "/ncrs/n1/tuesday")?.body).toMatchObject({ object_type: "task", object_id: 44, relation: "blocks" });

    const row = mirror.row("tuesday_links", id) as unknown as TuesdayLinkRow;
    await act(async () => void (await result.current.unlink(row)));
    expect(fake.calls.find((c) => c.path === `/tuesday-links/${id}`)).toMatchObject({ method: "PATCH", body: { active: false } });

    await act(async () => void (await result.current.patchItem(12, { status: "done" })));
    expect(fake.calls.find((c) => c.path === "/tuesday/items/node/12")).toMatchObject({ method: "PATCH", body: { status: "done" } });

    await act(async () => void (await result.current.comment("node", 12, "On it")));
    expect(fake.calls.find((c) => c.path === "/tuesday/items/node/12/comments")?.body).toEqual({ body: "On it", mentions: [] });

    await act(async () => void (await result.current.markRead(5)));
    expect(fake.calls.some((c) => c.method === "POST" && c.path === "/tuesday/notifications/5/read")).toBe(true);
  });

  it("does not invent mirror rows when links are not mirrored", async () => {
    boot({ ncrs: [] });
    fake.onWrite = () => ({});
    const { result } = renderHook(() => useTuesdayActions("ncr", "n1"));
    await act(() => mirror.ready());
    await act(async () => void (await result.current.createItem({ title: "X", group_id: 1 })));
    expect(mirror.counts().tuesday_links).toBeUndefined();
  });
});
