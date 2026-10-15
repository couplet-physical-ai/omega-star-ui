import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Reply } from "../../omega/connect";
import fixture from "./fixtures/omegastar-local.json";

// pages/tools.ts pulls in every kind's tools (an import cycle); only TAB_ARG is needed.
vi.mock("../tools", () => ({ TAB_ARG: { type: "string" } }));

/** An in-memory Omegastar over the fixture: lists by status (one page), FL gets, lifecycle actions. */
function fakeServer() {
  const faults = structuredClone(fixture.faults);
  const wos = structuredClone(fixture.work_orders);
  const posts: string[] = [];
  const reply = (body: unknown): Reply => ({ status: 200, body, contentType: "application/json", ms: 1 });
  const call = async (method: string, path: string): Promise<Reply> => {
    const [p, query = ""] = path.split("?");
    const q = new URLSearchParams(query);
    if (method === "POST") {
      posts.push(p);
      const m = /^\/api\/v1\/(faults|work-orders)\/([^/]+)\/(\w+)$/.exec(p)!;
      const row = (m[1] === "faults" ? faults : wos).find((r) => r.id === m[2])!;
      const to = { acknowledge: "acknowledged", close: "closed", start: "in_progress", complete: "complete" }[m[3]]!;
      Object.assign(row, { status: to }, to === "closed" ? { closed_at: new Date().toISOString() } : {});
      return reply(row);
    }
    if (p === "/api/v1/faults") return reply({ items: faults.filter((f) => !q.get("status") || f.status === q.get("status")), next_cursor: null });
    if (p === "/api/v1/work-orders") return reply({ items: wos, next_cursor: null });
    if (p === "/api/v1/sites") return reply({ items: fixture.sites, next_cursor: null });
    const fl = /^\/api\/v1\/functional-locations\/(.+)$/.exec(p);
    if (fl) return reply(fixture.functional_locations.find((f) => f.id === fl[1]));
    throw Object.assign(new Error(`no ${p}`), { status: 404, code: "not_found" });
  };
  return { call, posts, faults };
}

const server = vi.hoisted(() => ({ current: null as null | ((m: string, p: string, b?: unknown) => Promise<unknown>) }));
vi.mock("../../omega/connect", async (orig) => ({
  ...(await orig<typeof import("../../omega/connect")>()),
  request: (_svc: string, m: string, p: string, b?: unknown) => server.current!(m, p, b),
}));

const { actionTo, boardSentence, columns, fetchLive, filterLive, foldSimBuilds, toLiveCards, runAction, workOrderTitle, DONE_MAX } = await import("./live");
type LiveCard = import("./live").LiveCard;
const { opsTools, setOpsLiveCall } = await import("./tools");
const LiveBoard = (await import("./LiveBoard")).default;

const NOW = Date.parse("2026-10-15T18:00:00Z");
const tool = (name: string) => opsTools.find((t) => t.name === name)!;
const ctx = {} as Parameters<(typeof opsTools)[number]["run"]>[1];

let fake: ReturnType<typeof fakeServer>;
beforeEach(() => {
  fake = fakeServer();
  server.current = fake.call;
});
afterEach(() => {
  setOpsLiveCall(null);
  cleanup();
});

describe("faults and work orders → cards", () => {
  it("puts each in the column its status maps to, with site, slot and scenario", async () => {
    const cards = toLiveCards(await fetchLive(fake.call), NOW);
    const open = cards.find((c) => c.kind === "fault" && c.status === "open")!;
    expect(open.column).toBe("planned");
    const acked = cards.find((c) => c.kind === "fault" && c.status === "acknowledged")!;
    expect(acked.column).toBe("scheduled");
    expect(acked.source).toBe("ems");
    const wo = cards.find((c) => c.kind === "work_order" && c.status === "in_progress")!;
    expect(wo.column).toBe("in_progress");
    expect(wo.id).toBe(`wo:${wo.rawId}`);
    const sim = cards.find((c) => c.scenario === "dodo-sim/X04R1")!;
    expect(sim.site).toBe("SITE-SIM-MIDEAST-01");
    expect(sim.location).toMatch(/^B00-R0-C\d/);
    expect(cards.every((c) => !c.location || !/^[0-9a-f]{8}$/.test(c.location))).toBe(true);
  });

  it("shows only recently closed work in the last column, newest first", async () => {
    const snap = await fetchLive(fake.call);
    const done = toLiveCards(snap, NOW).filter((c) => c.column === "done");
    expect(done.length).toBeGreaterThan(0);
    expect(done.length).toBeLessThanOrEqual(DONE_MAX);
    expect(done.map((c) => Date.parse(c.closedAt!))).toEqual([...done.map((c) => Date.parse(c.closedAt!))].sort((a, b) => b - a));
    // A month later the same records have aged out of the board.
    expect(toLiveCards(snap, NOW + 30 * 86_400_000).filter((c) => c.column === "done")).toEqual([]);
  });

  it("filters by site, source and text", async () => {
    const cards = toLiveCards(await fetchLive(fake.call), NOW);
    expect(filterLive(cards, { source: "ems" }).every((c) => c.source === "ems")).toBe(true);
    expect(filterLive(cards, { kind: "work_order" }).every((c) => c.kind === "work_order")).toBe(true);
    expect(filterLive(cards, { site: "SITE-SIM-MIDEAST-01" }).length).toBeGreaterThan(0);
    expect(filterLive(cards, { search: "x04r1" }).every((c) => c.scenario?.includes("X04R1") || c.title.toLowerCase().includes("x04r1"))).toBe(true);
  });
});

describe("the board's columns and words", () => {
  const card = (over: Partial<LiveCard>): LiveCard => ({
    unit: null,
    id: "x",
    kind: "work_order",
    rawId: "x",
    title: "t",
    ref: null,
    sim: true,
    column: "in_progress",
    status: "in_progress",
    site: null,
    siteName: null,
    location: null,
    source: "production",
    severity: null,
    code: null,
    scenario: null,
    openedAt: new Date(NOW).toISOString(),
    closedAt: null,
    actions: [],
    ...over,
  });

  it("titles work orders as builds and spots simulated ones", () => {
    expect(workOrderTitle({ wo_number: "WO-P3-SIM-0006", notes: "Simulated build (is-manufacturing)" })).toBe("Build P3-SIM-0006");
    expect(workOrderTitle({ wo_number: "WO-000002-N", notes: "Build P3-000001 for SITE-MARFA" })).toBe("Build P3-000001 for SITE-MARFA");
  });

  it("puts faults that need someone together, and folds many simulated builds", () => {
    const cs = [
      card({ id: "f1", kind: "fault", column: "planned", sim: false }),
      card({ id: "f2", kind: "fault", column: "scheduled" }),
      ...[1, 2, 3, 4].map((i) => card({ id: `w${i}` })),
      card({ id: "real", sim: false }),
    ];
    const c = columns(cs);
    expect(c.attention.map((x) => x.id)).toEqual(["f1", "f2"]);
    const f = foldSimBuilds(c.inProgress);
    expect(f.cards.map((x) => x.id)).toEqual(["real"]);
    expect(f.folds[0]).toMatchObject({ label: "4 simulated builds" });
    expect(foldSimBuilds(c.inProgress.slice(0, 3)).folds).toEqual([]);
    expect(boardSentence(cs)).toBe("2 faults need attention · 5 builds in progress · 0 done in the last 24 h");
    expect(boardSentence([])).toBe("no open faults · 0 builds in progress · 0 done in the last 24 h");
  });
});

describe("moves are Omegastar's lifecycle actions", () => {
  it("maps a column to the action, and refuses moves the lifecycle doesn't have", async () => {
    const cards = toLiveCards(await fetchLive(fake.call), NOW);
    const open = cards.find((c) => c.kind === "fault" && c.status === "open")!;
    expect(actionTo(open, "scheduled").verb).toBe("acknowledge");
    expect(actionTo(open, "done").verb).toBe("close");
    expect(() => actionTo(open, "in_progress")).toThrow(/can't move this fault from Open to In progress: acknowledge/);
    const wo = cards.find((c) => c.kind === "work_order" && c.status === "in_progress")!;
    expect(() => actionTo(wo, "planned")).toThrow(/complete/);
    await runAction(fake.call, open, actionTo(open, "scheduled"));
    expect(fake.posts).toEqual([`/api/v1/faults/${open.rawId}/acknowledge`]);
  });
});

describe("ops tools, live", () => {
  it("ops_list reads Omegastar; ops_move acknowledges; ops_add and ops_update refuse", async () => {
    setOpsLiveCall(fake.call);
    const list = (await tool("ops_list").run({}, ctx)) as { source: string; columns: { column: string; cards: { id: string; status: string }[] }[] };
    expect(list.source).toBe("omegastar");
    const open = list.columns.find((c) => c.column === "planned")!.cards.find((c) => c.id.startsWith("fault:"))!;
    const moved = (await tool("ops_move").run({ id: open.id, column: "scheduled" }, ctx)) as { did: string };
    expect(moved.did).toBe("acknowledge");
    expect(fake.posts).toEqual([`/api/v1/faults/${open.id.slice(6)}/acknowledge`]);
    await expect(tool("ops_move").run({ id: open.id, column: "in_progress" }, ctx)).rejects.toThrow(/can't move/);
    await expect(tool("ops_add").run({ title: "x" }, ctx)).rejects.toThrow(/live/);
    await expect(tool("ops_update").run({ id: open.id, title: "x" }, ctx)).rejects.toThrow(/live/);
  });
});

describe("LiveBoard", () => {
  it("renders Omegastar's cards with the Live pill, and a click acknowledges", async () => {
    const props = {
      tab: { id: "t-1", page: { kind: "ops.board" }, title: "", parent: null, createdAt: "", lastSeen: "" },
      space: { id: "operations", name: "Continued Ops", icon: "activity", color: "green", lifecycle: "04", pinned: [], tabs: [], activeTab: null, split: null },
      setParams: vi.fn(),
      setTitle: vi.fn(),
      open: vi.fn(),
      visible: true,
      settings: { omegastar: { url: "http://127.0.0.1:8080" } },
    } as unknown as Parameters<typeof LiveBoard>[0];
    render(<LiveBoard {...props} />);
    expect(await screen.findByText("Live · Omegastar 127.0.0.1:8080")).toBeTruthy();
    const col = await screen.findByRole("region", { name: "Needs attention column" });
    await waitFor(() => expect(within(col).getAllByRole("article").length).toBe(2));
    expect(screen.getByText(/^2 faults need attention \(2 major or critical\) · 1 build in progress · \d+ done in the last 24 h$/)).toBeTruthy();
    expect(within(col).getAllByRole("button", { name: /^Acknowledge / })).toHaveLength(1);
    fireEvent.click(within(col).getByRole("button", { name: /^Acknowledge / }));
    await waitFor(() => expect(fake.posts[0]).toMatch(/\/acknowledge$/));
    await waitFor(() =>
      expect(within(screen.getByRole("region", { name: "Needs attention column" })).queryAllByRole("button", { name: /^Acknowledge / })).toHaveLength(0),
    );
    const done = screen.getByRole("region", { name: "Done column" });
    expect(within(done).queryAllByRole("article")).toHaveLength(0);
    fireEvent.click(within(done).getByRole("button", { expanded: false }));
    expect(within(done).getAllByRole("listitem").length).toBeGreaterThan(0);
  });
});
