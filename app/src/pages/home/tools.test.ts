import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearQueries, mirror, setDataBackend, SIGNED_OUT, type Person, type SpaceGoal } from "../../omega/data";
import { fakeData, signedInStatus, type FakeData } from "../../omega/data/fake";
import type { Session, Space, Tab } from "../../omega/types";
import type { ToolContext } from "../tools";
import { homeTools } from "./tools";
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
    spaces: [space("deployment", "Deployment", ["t-home"]), space("operations", "Operations", ["t-ops"]), space("s-1", "Side quest")],
    tabsById: { "t-home": tab("t-home"), "t-ops": tab("t-ops", "ops.board") },
    closed: [],
  } as unknown as Session;
  const no = async () => {
    throw new Error("unused");
  };
  return { session: async () => session, caller: { id: "a1", name: "claude-code", kind: "llm" }, findTab: no, ensureTab: no, open: no, show: no, page: no, call: no };
}

// Rows as the server sends them (test fakes, never shown by the app).
const T = "2026-10-16T10:00:00Z";
const goal = (id: string, space_id: string, title: string, position: number, patch: Partial<SpaceGoal> = {}): SpaceGoal => ({
  id, space_id, title, position, status: "open", owner_person_id: null, due_on: null, created_at: T, updated_at: T, ...patch,
});
const ada: Person = {
  id: "p1", name: "Ada Lovelace", email: "ada@exowatt.com", bingo_id: "b1", department: null, active: true, source: "bingo", synced_at: T, created_at: T, updated_at: T,
};

type View = { id: string; text: string; done: boolean; owner: string | null; due_on: string | null };
type Listed = { space: string; name: string; progress: { done: number; total: number }; goals: View[] };

let fake: FakeData;
function signedIn(goals: SpaceGoal[]) {
  fake = fakeData({ status: signedInStatus({ seq: 3 }), mirror: { seq: 3, entities: { space_goals: goals, people: [ada] } as never } });
  // Like the server: a write answers with the whole row (here: the one shown optimistically, plus the body).
  fake.onWrite = (method, path, body) => {
    if (method === "DELETE") return null;
    const id = method === "POST" ? (body as SpaceGoal).id : path.split("/").pop()!;
    const shown = (mirror.rows("space_goals") as unknown as SpaceGoal[]).find((g) => g.id === id);
    return { ...shown, ...(body as object) };
  };
  setDataBackend(fake);
}

beforeEach(() => {
  mirror.dispose();
  clearQueries();
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  mirror.dispose();
  setDataBackend(null);
});

describe("goals tools", () => {
  it("have strict schemas with a space argument", () => {
    for (const t of homeTools) {
      expect(t.inputSchema.additionalProperties).toBe(false);
      expect(t.inputSchema.properties.space).toBeTruthy();
      expect(t.kinds).toEqual(["space.home"]);
    }
  });

  it("need Omegastar: signed out, they refuse rather than invent goals", async () => {
    setDataBackend((fake = fakeData({ status: { ...SIGNED_OUT } })));
    await expect(tool("goals_list").run({}, fakeCtx())).rejects.toThrow(/Not signed in to Omegastar/);
    await expect(tool("goals_add").run({ text: "x" }, fakeCtx())).rejects.toThrow(/Not signed in/);
    expect(fake.calls.filter((c) => c.method !== "GET")).toEqual([]);
  });

  it("lists the active space's goals from the mirror, in order", async () => {
    signedIn([goal("g2", "deployment", "Timeline", 2, { status: "done" }), goal("g1", "deployment", "Crane plan", 1, { owner_person_id: "p1", due_on: "2026-11-01" }), goal("x", "operations", "Other", 1)]);
    const r = (await tool("goals_list").run({}, fakeCtx())) as Listed;
    expect(r.space).toBe("deployment");
    expect(r.goals).toEqual([
      { id: "g1", text: "Crane plan", done: false, owner: "Ada Lovelace", due_on: "2026-11-01" },
      { id: "g2", text: "Timeline", done: true, owner: null, due_on: null },
    ]);
    expect(r.progress).toEqual({ done: 1, total: 2 });
    expect(fake.calls.filter((c) => c.method !== "GET")).toEqual([]);
  });

  it("finds the space by id, name or one of its tabs", async () => {
    signedIn([goal("x", "operations", "Other", 1)]);
    const ctx = fakeCtx();
    expect(((await tool("goals_list").run({ space: "operations" }, ctx)) as Listed).goals.map((g) => g.text)).toEqual(["Other"]);
    expect(((await tool("goals_list").run({ tab: "t-ops" }, ctx)) as Listed).space).toBe("operations");
    expect(((await tool("goals_list").run({ space: "s-1" }, ctx)) as Listed).goals).toEqual([]);
    await expect(tool("goals_list").run({ space: "nope" }, ctx)).rejects.toThrow(/no space "nope"; spaces: deployment/);
    await expect(tool("goals_list").run({ tab: "t-x" }, ctx)).rejects.toThrow(/no tab t-x/);
  });

  it("adds, changes and removes through Omegastar, as the calling agent", async () => {
    signedIn([goal("g1", "s-1", "First", 1)]);
    const ctx = fakeCtx();
    const a = (await tool("goals_add").run({ space: "s-1", text: " Ship it " }, ctx)) as { goal: View; progress: unknown };
    const post = fake.calls.find((c) => c.method === "POST")!;
    expect(post.path).toBe("/space-goals");
    expect(post.body).toMatchObject({ space_id: "s-1", title: "Ship it", position: 2, id: a.goal.id });
    expect(post.opts).toMatchObject({ agent: "claude-code" });
    expect(a.progress).toEqual({ done: 0, total: 2 });

    const d = (await tool("goals_set").run({ space: "s-1", id: a.goal.id, done: true, text: "Ship it all", owner: "ADA@exowatt.com", due_on: "2026-12-01" }, ctx)) as { goal: View; progress: unknown };
    expect(fake.calls.find((c) => c.method === "PATCH")).toMatchObject({
      path: `/space-goals/${a.goal.id}`,
      body: { title: "Ship it all", status: "done", owner_person_id: "p1", due_on: "2026-12-01" },
    });
    expect(d.goal).toMatchObject({ text: "Ship it all", done: true, owner: "Ada Lovelace", due_on: "2026-12-01" });
    expect(d.progress).toEqual({ done: 1, total: 2 });
    await tool("goals_set").run({ space: "s-1", id: a.goal.id, owner: "", due_on: "" }, ctx);
    expect(fake.calls.filter((c) => c.method === "PATCH").at(-1)?.body).toEqual({ owner_person_id: null, due_on: null });

    const gone = (await tool("goals_set").run({ space: "s-1", id: "g1", remove: true }, ctx)) as { removed: View; progress: unknown };
    expect(fake.calls.find((c) => c.method === "DELETE")?.path).toBe("/space-goals/g1");
    expect(gone.removed.text).toBe("First");
    expect(gone.progress).toEqual({ done: 1, total: 1 });
  });

  it("refuses nonsense before writing anything", async () => {
    signedIn([goal("g1", "deployment", "First", 1)]);
    const ctx = fakeCtx();
    await expect(tool("goals_add").run({ text: "" }, ctx)).rejects.toThrow(/text is required/);
    await expect(tool("goals_set").run({ id: "g1" }, ctx)).rejects.toThrow(/give text, done, owner, due_on or remove/);
    await expect(tool("goals_set").run({ id: "g1", text: " " }, ctx)).rejects.toThrow(/can't be empty/);
    await expect(tool("goals_set").run({ id: "g1", owner: "nobody@exowatt.com" }, ctx)).rejects.toThrow(/no person/);
    await expect(tool("goals_set").run({ id: "g1", due_on: "soon" }, ctx)).rejects.toThrow(/YYYY-MM-DD/);
    await expect(tool("goals_set").run({ id: "zz", done: true }, ctx)).rejects.toThrow(/no goal zz/);
    expect(fake.calls.filter((c) => c.method !== "GET")).toEqual([]);
  });

  it("an open Dashboard shows an agent's goal at once", async () => {
    signedIn([goal("g1", "deployment", "Vehicle logistics", 1)]);
    const sp = { ...space("deployment", "Deployment"), lifecycle: "03" };
    render(createElement(SpaceHome, { tab: tab("t-home"), space: sp, setParams: vi.fn(), setTitle: vi.fn(), open: vi.fn(), visible: true }));
    // Goals live in the Dashboard's Plan section.
    fireEvent.click(await screen.findByRole("button", { name: /^Plan/ }));
    await screen.findByText("Vehicle logistics");
    await act(() => tool("goals_add").run({ text: "From the agent" }, fakeCtx()));
    expect(await screen.findByText("From the agent")).toBeTruthy();
  });
});
