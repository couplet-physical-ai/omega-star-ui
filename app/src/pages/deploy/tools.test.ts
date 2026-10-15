import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Tab } from "../../omega/types";
import type { ToolContext } from "../tools";
import { seedMilestones, storeKey, type Milestone } from "./timeline";

const mem = vi.hoisted(() => new Map<string, unknown>());
const writes = vi.hoisted(() => [] as { key: string; origin?: string }[]);
vi.mock("../../omega/store", async (orig) => ({
  ...(await orig<typeof import("../../omega/store")>()),
  store: {
    get: async (k: string) => structuredClone(mem.get(k)),
    set: async (k: string, v: unknown, o: { origin?: string } = {}) => {
      writes.push({ key: k, origin: o.origin });
      mem.set(k, structuredClone(v));
      (await import("../../omega/storeEvents")).announce(k, o.origin ?? null);
    },
    sync: async () => {},
  },
}));
// pages/tools.ts pulls in every kind's tools (an import cycle with this one); only TAB_ARG is needed.
vi.mock("../tools", () => ({ TAB_ARG: { type: "string" } }));

const { timelineTools } = await import("./tools");
const { default: TimelinePage } = await import("./TimelinePage");
const tool = (name: string) => timelineTools.find((t) => t.name === name)!;

const tab = (id: string, kind = "deploy.timeline"): Tab => ({
  id,
  page: { kind },
  title: "",
  parent: null,
  createdAt: "",
  lastSeen: "",
});

function fakeCtx(tabs: Tab[]): ToolContext & { opened: Tab[] } {
  const opened: Tab[] = [];
  const findTab = async (kinds: string | string[], id?: string) => {
    const want = ([] as string[]).concat(kinds);
    if (id) {
      const t = [...tabs, ...opened].find((x) => x.id === id);
      if (!t) throw new Error(`no tab ${id}`);
      return t;
    }
    return [...tabs, ...opened].find((t) => want.includes(t.page.kind)) ?? null;
  };
  return {
    opened,
    session: async () => {
      throw new Error("unused");
    },
    findTab,
    async ensureTab(kinds, id) {
      const t = await findTab(kinds, id);
      if (t) return t;
      const n = tab(`t-new${opened.length}`, ([] as string[]).concat(kinds)[0]);
      opened.push(n);
      return n;
    },
    open: async () => {
      throw new Error("unused");
    },
    show: async () => {
      throw new Error("unused");
    },
    page: async () => undefined,
    call: async () => undefined,
  };
}

const stored = (id: string) => (mem.get(storeKey(id)) as { milestones: Milestone[] }).milestones;

beforeEach(() => {
  mem.clear();
  writes.length = 0;
});
afterEach(cleanup);

describe("timeline tools", () => {
  it("have strict schemas with a tab argument", () => {
    for (const t of timelineTools) {
      expect(t.inputSchema.additionalProperties).toBe(false);
      expect(t.inputSchema.properties.tab).toBeTruthy();
      expect(t.kinds).toEqual(["deploy.timeline"]);
      expect(JSON.parse(JSON.stringify(t.inputSchema)).properties.tab).toEqual({ type: "string" });
    }
  });

  it("lists the seed when nothing is stored, with filters", async () => {
    const ctx = fakeCtx([tab("t-1")]);
    const all = (await tool("timeline_list").run({}, ctx)) as { tab: string; count: number; milestones: Milestone[] };
    expect(all.tab).toBe("t-1");
    expect(all.count).toBe(seedMilestones().length);
    const prop = (await tool("timeline_list").run({ status: "proposed" }, ctx)) as { milestones: Milestone[] };
    expect(prop.milestones.every((m) => m.status === "proposed")).toBe(true);
    const s = (await tool("timeline_list").run({ search: "BILL" }, ctx)) as { milestones: Milestone[] };
    expect(s.milestones.map((m) => m.id)).toEqual(["seed-video"]);
    expect(writes).toEqual([]);
  });

  it("refuses to list without a timeline tab", async () => {
    await expect(tool("timeline_list").run({}, fakeCtx([]))).rejects.toThrow(/No Deployment timeline tab is open/);
  });

  it("adds, validating like the page", async () => {
    const ctx = fakeCtx([tab("t-1")]);
    const r = (await tool("timeline_add").run({ title: " Site survey ", start: "2026-11-02", end: "2026-11-06", owner: "Ana" }, ctx)) as {
      milestone: Milestone;
    };
    expect(r.milestone).toMatchObject({ title: "Site survey", start: "2026-11-02", end: "2026-11-06", status: "planned", owner: "Ana" });
    expect(stored("t-1")).toHaveLength(seedMilestones().length + 1);
    expect(writes).toEqual([{ key: storeKey("t-1"), origin: "tool" }]);
    await expect(tool("timeline_add").run({ title: "", start: "2026-11-02" }, ctx)).rejects.toThrow(/title/);
    await expect(tool("timeline_add").run({ title: "X", start: "2026-02-30" }, ctx)).rejects.toThrow(/start/);
    await expect(tool("timeline_add").run({ title: "X", start: "2026-11-02", end: "2026-11-01" }, ctx)).rejects.toThrow(/before start/);
    await expect(tool("timeline_add").run({ title: "X", start: "2026-11-02", status: "late" }, ctx)).rejects.toThrow(/status/);
  });

  it("opens a timeline in the background to write when none is open", async () => {
    const ctx = fakeCtx([]);
    const r = (await tool("timeline_add").run({ title: "A", start: "2027-01-01" }, ctx)) as { tab: string };
    expect(ctx.opened.map((t) => t.page.kind)).toEqual(["deploy.timeline"]);
    expect(r.tab).toBe(ctx.opened[0].id);
  });

  it("updates part of a milestone and clears fields", async () => {
    const ctx = fakeCtx([tab("t-1")]);
    mem.set(storeKey("t-1"), { v: 1, milestones: [{ id: "m1", title: "A", start: "2026-11-01", end: "2026-11-03", status: "planned", owner: "Bo" }] });
    const r = (await tool("timeline_update").run({ id: "m1", status: "done", end: "", owner: "" }, ctx)) as { milestone: Milestone };
    expect(r.milestone).toEqual({ id: "m1", title: "A", start: "2026-11-01", status: "done" });
    expect(stored("t-1")).toEqual([r.milestone]);
    await expect(tool("timeline_update").run({ id: "nope", title: "B" }, ctx)).rejects.toThrow(/no milestone nope/);
    await expect(tool("timeline_update").run({ id: "m1", start: "2026-12-01", end: "2026-11-01" }, ctx)).rejects.toThrow(/before start/);
  });

  it("deletes", async () => {
    const ctx = fakeCtx([tab("t-1")]);
    const r = (await tool("timeline_delete").run({ id: "seed-orb" }, ctx)) as { deleted: Milestone; count: number };
    expect(r.deleted.title).toBe("Orb capture ships");
    expect(stored("t-1").some((m) => m.id === "seed-orb")).toBe(false);
    expect(r.count).toBe(seedMilestones().length - 1);
  });

  it("an open page reloads on a tool's write and drops its own pending save", async () => {
    const t1 = tab("t-1");
    const space = { id: "deployment", name: "Deployment", icon: "truck", color: "blue", lifecycle: "03", pinned: [], tabs: [], activeTab: null, split: null, bookmarks: [] };
    render(createElement(TimelinePage, { tab: t1, space, setParams: vi.fn(), setTitle: vi.fn(), open: vi.fn(), visible: true } as never));
    await screen.findByRole("button", { name: /Orb capture ships/ });
    // The person adds a milestone: its autosave is pending (400 ms) when the tool writes.
    fireEvent.click(screen.getByRole("button", { name: /Add milestone/ }));
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Typed by hand" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getAllByText("Typed by hand").length).toBeGreaterThan(0);
    await act(() => tool("timeline_add").run({ title: "Added by a tool", start: "2026-10-09" }, fakeCtx([t1])));
    expect((await screen.findAllByText("Added by a tool")).length).toBeGreaterThan(0);
    expect(screen.queryAllByText("Typed by hand")).toHaveLength(0);
    await act(() => new Promise((r) => setTimeout(r, 600)));
    expect(stored("t-1").map((m) => m.title)).toContain("Added by a tool");
    expect(writes.filter((w) => w.origin === undefined)).toHaveLength(0);
  });
});
