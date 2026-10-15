import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { catalog } from "../../omega";
import type { Session, Space, Tab } from "../../omega/types";
import type { ToolContext } from "../tools";
import type { Goal, GoalsDoc } from "./home";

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

import { goalsKey, homeTools } from "./tools";
import SpaceHome from "./SpaceHome";

const tool = (name: string) => homeTools.find((t) => t.name === name)!;

const tab = (id: string, kind = "space.home"): Tab => ({ id, page: { kind }, title: "", parent: null, createdAt: "", lastSeen: "" });
const space = (id: string, name: string, tabs: string[] = []): Space => ({
  id,
  name,
  icon: "folder",
  color: "blue",
  lifecycle: null,
  pinned: [],
  tabs,
  activeTab: null,
  split: null,
  bookmarks: [],
});

function fakeCtx(): ToolContext {
  const session = {
    version: 1,
    activeSpace: "deployment",
    spaces: [space("deployment", "Deployment & Commissioning", ["t-home"]), space("operations", "Continued Ops", ["t-ops"]), space("s-1", "Side quest")],
    tabsById: { "t-home": tab("t-home"), "t-ops": tab("t-ops", "ops.board") },
    closed: [],
  } as unknown as Session;
  const no = async () => {
    throw new Error("unused");
  };
  return { session: async () => session, findTab: no, ensureTab: no, open: no, show: no, page: no, call: no };
}

type Listed = { space: string; name: string; progress: { done: number; total: number }; goals: Goal[] };
const stored = (id: string) => mem.get(goalsKey(id)) as GoalsDoc;

beforeEach(() => {
  mem.clear();
  writes.length = 0;
});
afterEach(cleanup);

describe("goals tools", () => {
  it("have strict schemas with a space argument", () => {
    for (const t of homeTools) {
      expect(t.inputSchema.additionalProperties).toBe(false);
      expect(t.inputSchema.properties.space).toBeTruthy();
      expect(t.kinds).toEqual(["space.home"]);
    }
  });

  it("lists the catalog goals for the active space when nothing is stored", async () => {
    const r = (await tool("goals_list").run({}, fakeCtx())) as Listed;
    const want = catalog.spaces.find((s) => s.id === "deployment")!.goals;
    expect(r.space).toBe("deployment");
    expect(r.goals.map((g) => g.text)).toEqual(want);
    expect(r.progress).toEqual({ done: 0, total: want.length });
    expect(writes).toEqual([]);
  });

  it("finds the space by id, name or one of its tabs", async () => {
    const ctx = fakeCtx();
    expect(((await tool("goals_list").run({ space: "continued ops" }, ctx)) as Listed).space).toBe("operations");
    expect(((await tool("goals_list").run({ tab: "t-ops" }, ctx)) as Listed).space).toBe("operations");
    expect(((await tool("goals_list").run({ space: "s-1" }, ctx)) as Listed).goals).toEqual([]);
    await expect(tool("goals_list").run({ space: "nope" }, ctx)).rejects.toThrow(/no space "nope"; spaces: deployment/);
    await expect(tool("goals_list").run({ tab: "t-x" }, ctx)).rejects.toThrow(/no tab t-x/);
  });

  it("adds, toggles, renames and removes", async () => {
    const ctx = fakeCtx();
    const a = (await tool("goals_add").run({ space: "s-1", text: " Ship it " }, ctx)) as { goal: Goal; progress: unknown };
    expect(a.goal).toMatchObject({ text: "Ship it", done: false });
    expect(writes).toEqual([{ key: goalsKey("s-1"), origin: "tool" }]);
    const d = (await tool("goals_set").run({ space: "s-1", id: a.goal.id, done: true, text: "Ship it all" }, ctx)) as {
      goal: Goal;
      progress: unknown;
    };
    expect(d.goal).toEqual({ id: a.goal.id, text: "Ship it all", done: true });
    expect(d.progress).toEqual({ done: 1, total: 1 });
    await tool("goals_set").run({ space: "s-1", id: a.goal.id, remove: true }, ctx);
    expect(stored("s-1").goals).toEqual([]);
    await expect(tool("goals_add").run({ text: "" }, ctx)).rejects.toThrow(/text is required/);
    await expect(tool("goals_set").run({ id: "seed-0" }, ctx)).rejects.toThrow(/give text, done or remove/);
    await expect(tool("goals_set").run({ id: "seed-0", text: " " }, ctx)).rejects.toThrow(/can't be empty/);
    await expect(tool("goals_set").run({ id: "zz", done: true }, ctx)).rejects.toThrow(/no goal zz/);
  });

  it("keeps the seed goals when it changes one of them", async () => {
    await tool("goals_set").run({ id: "seed-1", done: true }, fakeCtx());
    const goals = stored("deployment").goals;
    expect(goals.map((g) => g.done)).toEqual([false, true, false, false]);
  });

  it("an open Overview reloads on a tool's write and drops its pending save", async () => {
    const sp = { ...space("deployment", "Deployment & Commissioning"), lifecycle: "03" };
    render(createElement(SpaceHome, { tab: tab("t-home"), space: sp, setParams: vi.fn(), setTitle: vi.fn(), open: vi.fn(), visible: true }));
    await screen.findByText("Vehicle logistics");
    // The person adds a goal (its save waits 300 ms), then an agent adds one.
    fireEvent.change(screen.getByLabelText("Add a goal"), { target: { value: "Typed by hand" } });
    fireEvent.submit(screen.getByLabelText("Add a goal").closest("form")!);
    expect(screen.getByText("Typed by hand")).toBeTruthy();
    await act(() => tool("goals_add").run({ text: "From the agent" }, fakeCtx()));
    expect(await screen.findByText("From the agent")).toBeTruthy();
    expect(screen.queryByText("Typed by hand")).toBeNull();
    await act(() => new Promise((r) => setTimeout(r, 400)));
    expect(stored("deployment").goals.map((g) => g.text)).toContain("From the agent");
    expect(writes.filter((w) => w.origin === undefined)).toHaveLength(0);
  });
});
