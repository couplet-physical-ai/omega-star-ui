import { act, cleanup, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Tab } from "../../omega/types";
import type { ToolContext } from "../tools";
import { seedCards, storeKey, type BoardData, type OpsCard } from "./board";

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

const { opsTools } = await import("./tools");
const { default: OpsBoard } = await import("./OpsBoard");
const tool = (name: string) => opsTools.find((t) => t.name === name)!;

const tab = (id: string, kind = "ops.board"): Tab => ({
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

const board = (id: string) => mem.get(storeKey(id)) as BoardData;
const card = (id: string, status: OpsCard["status"], extra: Partial<OpsCard> = {}): OpsCard => ({
  id,
  title: id.toUpperCase(),
  site: "Site A",
  due: "",
  assignee: "",
  assigneeKind: "human",
  status,
  ...extra,
});
type Listed = { tab: string; sample: boolean; columns: { column: string; cards: (OpsCard & { overdue?: boolean })[] }[] };

beforeEach(() => {
  mem.clear();
  writes.length = 0;
});
afterEach(cleanup);

describe("ops tools", () => {
  it("have strict schemas with a tab argument", () => {
    for (const t of opsTools) {
      expect(t.inputSchema.additionalProperties).toBe(false);
      expect(t.inputSchema.properties.tab).toBeTruthy();
      expect(t.kinds).toEqual(["ops.board"]);
    }
  });

  it("lists the sample board when nothing is stored, with filters", async () => {
    const ctx = fakeCtx([tab("t-1")]);
    const r = (await tool("ops_list").run({}, ctx)) as Listed;
    expect(r.tab).toBe("t-1");
    expect(r.sample).toBe(true);
    expect(r.columns.map((c) => c.column)).toEqual(["planned", "scheduled", "in_progress", "done"]);
    expect(r.columns.flatMap((c) => c.cards)).toHaveLength(seedCards().length);
    expect(r.columns.flatMap((c) => c.cards).some((c) => c.overdue)).toBe(true);
    const done = (await tool("ops_list").run({ column: "done", assignee: "go2" }, ctx)) as Listed;
    expect(done.columns).toHaveLength(1);
    expect(done.columns[0].cards.map((c) => c.title)).toEqual(["Perimeter walk by Go2"]);
    expect(writes).toEqual([]);
    await expect(tool("ops_list").run({}, fakeCtx([]))).rejects.toThrow(/No O&M board tab is open/);
    await expect(tool("ops_list").run({ column: "doing" }, ctx)).rejects.toThrow(/column must be one of/);
  });

  it("adds a card at a position and infers robot assignees", async () => {
    const ctx = fakeCtx([tab("t-1")]);
    mem.set(storeKey("t-1"), { v: 1, sample: false, cards: [card("a", "planned"), card("b", "planned")] });
    const r = (await tool("ops_add").run({ title: " Lens wash ", assignee: "DEXI-5 (Jev)", due: "2026-10-20", hours: 2, index: 1 }, ctx)) as {
      card: OpsCard;
      column: string;
      index: number;
    };
    expect(r.card).toMatchObject({ title: "Lens wash", assigneeKind: "robot", status: "planned", due: "2026-10-20", hours: 2 });
    expect(r.index).toBe(1);
    expect(board("t-1").cards.map((c) => c.id)).toEqual(["a", r.card.id, "b"]);
    expect(writes).toEqual([{ key: storeKey("t-1"), origin: "tool" }]);
    await expect(tool("ops_add").run({ title: "X", due: "tomorrow" }, ctx)).rejects.toThrow(/due/);
    await expect(tool("ops_add").run({ title: "X", hours: -1 }, ctx)).rejects.toThrow(/hours/);
    await expect(tool("ops_add").run({ title: "  " }, ctx)).rejects.toThrow(/title/);
  });

  it("adds to a new board (the sample, like the page) when no tab is open", async () => {
    const ctx = fakeCtx([]);
    const r = (await tool("ops_add").run({ title: "First", column: "scheduled" }, ctx)) as { tab: string };
    expect(ctx.opened.map((t) => t.page.kind)).toEqual(["ops.board"]);
    expect(board(r.tab).sample).toBe(true);
    expect(board(r.tab).cards).toHaveLength(seedCards().length + 1);
  });

  it("moves a card between columns", async () => {
    const ctx = fakeCtx([tab("t-1")]);
    mem.set(storeKey("t-1"), { v: 1, sample: false, cards: [card("a", "planned"), card("b", "done"), card("c", "done")] });
    const r = (await tool("ops_move").run({ id: "a", column: "done", index: 0 }, ctx)) as { column: string; index: number };
    expect(r).toMatchObject({ column: "done", index: 0 });
    expect(board("t-1").cards.map((c) => `${c.id}:${c.status}`)).toEqual(["a:done", "b:done", "c:done"]);
    await expect(tool("ops_move").run({ id: "zz", column: "done" }, ctx)).rejects.toThrow(/no card zz/);
    await expect(tool("ops_move").run({ id: "a" }, ctx)).rejects.toThrow(/column is required/);
  });

  it("updates, clears and removes", async () => {
    const ctx = fakeCtx([tab("t-1")]);
    mem.set(storeKey("t-1"), {
      v: 1,
      sample: false,
      cards: [card("a", "planned", { due: "2026-10-01", hours: 3, recurrence: "weekly" }), card("b", "scheduled")],
    });
    const r = (await tool("ops_update").run({ id: "a", column: "scheduled", hours: null, recurrence: "", due: "", assignee: "Go2" }, ctx)) as {
      card: OpsCard;
      index: number;
    };
    expect(r.card).toEqual({ id: "a", title: "A", site: "Site A", due: "", assignee: "Go2", assigneeKind: "robot", status: "scheduled" });
    expect(r.index).toBe(1);
    await tool("ops_update").run({ id: "b", remove: true }, ctx);
    expect(board("t-1").cards.map((c) => c.id)).toEqual(["a"]);
    await expect(tool("ops_update").run({ id: "a", title: "" }, ctx)).rejects.toThrow(/title/);
  });

  it("an open board reloads on a tool's write without echoing it back", async () => {
    const t1 = tab("t-1");
    mem.set(storeKey("t-1"), { v: 1, sample: false, cards: [card("a", "planned")] });
    const space = { id: "operations", name: "Ops", icon: "activity", color: "green", lifecycle: "04", pinned: [], tabs: [], activeTab: null, split: null, bookmarks: [] };
    render(createElement(OpsBoard, { tab: t1, space, setParams: vi.fn(), setTitle: vi.fn(), open: vi.fn(), visible: true } as never));
    await screen.findByText("A");
    await act(async () => {});
    writes.length = 0;
    await act(() => tool("ops_add").run({ title: "From the agent", column: "done" }, fakeCtx([t1])));
    expect(await screen.findByText("From the agent")).toBeTruthy();
    await act(() => new Promise((r) => setTimeout(r, 600)));
    expect(writes).toEqual([{ key: storeKey("t-1"), origin: "tool" }]);
    expect(board("t-1").cards.map((c) => c.title)).toEqual(["A", "From the agent"]);
  });
});
