import { act, cleanup, render, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Tab } from "../../omega/types";
import type { ToolContext } from "../tools";
import { SHIM_TAG } from "./canvasHost";

// pages/tools.ts pulls in every kind's tools (an import cycle with this one); only TAB_ARG is needed.
vi.mock("../tools", () => ({ TAB_ARG: { type: "string" } }));
vi.mock("../../omega/store", () => ({
  store: { get: async () => undefined, set: async () => {}, delete: async () => {}, keys: async () => [] },
}));
// What the canvas page offers page tools.
const exposed = vi.hoisted(() => new Map<string, (a: unknown) => unknown>());
vi.mock("../../omega/bridge", () => ({
  exposeTabApi: (tabId: string, name: string, fn: (a: unknown) => unknown) => {
    exposed.set(`${tabId}:${name}`, fn);
    return () => exposed.get(`${tabId}:${name}`) === fn && exposed.delete(`${tabId}:${name}`);
  },
}));

const { canvasTools, normalizeOps } = await import("./tools");
const read = canvasTools.find((t) => t.name === "canvas_read")!;
const apply = canvasTools.find((t) => t.name === "canvas_apply")!;

const canvasTab = (id = "t-c"): Tab => ({ id, page: { kind: "canvas" }, title: "Canvas", parent: null, createdAt: "", lastSeen: "" }) as Tab;

function fakeCtx(result: unknown, caller?: ToolContext["caller"]): ToolContext {
  return {
    caller,
    session: vi.fn(),
    findTab: vi.fn(),
    ensureTab: vi.fn(async () => canvasTab()),
    open: vi.fn(),
    show: vi.fn(),
    page: vi.fn(),
    call: vi.fn(async () => result),
  } as unknown as ToolContext;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  exposed.clear();
});

describe("normalizeOps", () => {
  it("passes Copper-shaped ops through and expands the flat shorthand", () => {
    expect(
      normalizeOps([
        { op: "add", shape: { type: "sticky", text: "hi" } },
        { op: "add", type: "frame", id: "f1", x: 0, y: 0, title: "Plan" },
        { op: "update", id: "s1", text: "new", color: "pink" },
        { op: "update", id: "s1", patch: { text: "x" } },
        { op: "move", id: "s1", dx: 10, dy: -5 },
        { op: "connect", from: "f1", to: "s1", label: "then" },
      ]),
    ).toEqual([
      { op: "add", shape: { type: "sticky", text: "hi" } },
      { op: "add", shape: { type: "frame", x: 0, y: 0, title: "Plan", id: "f1" } },
      { op: "update", id: "s1", patch: { text: "new", color: "pink" } },
      { op: "update", id: "s1", patch: { text: "x" } },
      { op: "move", id: "s1", dx: 10, dy: -5 },
      { op: "connect", from: "f1", to: "s1", label: "then" },
    ]);
  });

  it("refuses bad ops and a clear without confirm", () => {
    expect(() => normalizeOps([])).toThrow(/non-empty/);
    expect(() => normalizeOps([{ op: "paint" }])).toThrow(/op must be one of/);
    expect(() => normalizeOps(["add"])).toThrow(/must be an object/);
    expect(() => normalizeOps([{ op: "clear" }])).toThrow(/confirm:true/);
    expect(normalizeOps([{ op: "clear", confirm: true }])).toEqual([{ op: "clear", confirm: true }]);
  });
});

describe("canvas_read / canvas_apply", () => {
  it("reads through the open canvas with Copper's read options", async () => {
    const ctx = fakeCtx({ canvas: { id: "t-c" }, shapes: [] });
    const r = await read.run({ full: true, types: ["sticky"] }, ctx);
    expect(ctx.ensureTab).toHaveBeenCalledWith("canvas", undefined);
    expect(ctx.call).toHaveBeenCalledWith("t-c", "canvas_read", { full: true, types: ["sticky"] });
    expect(r).toEqual({ tab: "t-c", canvas: { id: "t-c" }, shapes: [] });
  });

  it("applies as the caller, or as Agent", async () => {
    const ctx = fakeCtx({ applied: 1, ids: ["s1"], errors: [] }, { id: "claude-1", name: "Claude", kind: "mcp" });
    const r = await apply.run({ tab: "t-c", ops: [{ op: "add", type: "sticky", text: "hi" }] }, ctx);
    expect(ctx.ensureTab).toHaveBeenCalledWith("canvas", "t-c");
    expect(ctx.call).toHaveBeenCalledWith("t-c", "canvas_apply", { ops: [{ op: "add", shape: { type: "sticky", text: "hi" } }], as: { id: "claude-1", name: "Claude" } });
    expect(r).toEqual({ tab: "t-c", applied: 1, ids: ["s1"], errors: [] });

    const anon = fakeCtx({ applied: 0, ids: [null], errors: [{ index: 0, op: "delete", error: "no shape x" }] });
    expect(await apply.run({ ops: [{ op: "delete", id: "x" }] }, anon)).toMatchObject({ applied: 0, errors: [{ error: "no shape x" }] });
    expect((anon.call as ReturnType<typeof vi.fn>).mock.calls[0][2]).toMatchObject({ as: { id: "agent", name: "Agent" } });
  });
});

describe("CanvasPage", () => {
  it("offers canvas_read / canvas_apply once the board has initialised, calling copperCanvas", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("<!doctype html><html><head></head><body></body></html>"));
    const { default: CanvasPage } = await import("./CanvasPage");
    const props = {
      tab: canvasTab("t-9"),
      space: { id: "dodo", name: "Dodo", icon: "bot", color: "purple" as const, lifecycle: null, pinned: [], tabs: [], activeTab: null, split: null, bookmarks: [] },
      setParams: vi.fn(),
      setTitle: vi.fn(),
      open: vi.fn(),
      visible: true,
    };
    const { container } = render(createElement(CanvasPage, props));
    const iframe = await waitFor(() => {
      const f = container.querySelector("iframe");
      if (!f) throw new Error("no iframe yet");
      return f;
    });
    expect(exposed.has("t-9:canvas_apply")).toBe(false);

    const api = {
      init: vi.fn(),
      applyUpdate: vi.fn(),
      exportState: vi.fn(() => "SNAP"),
      read: vi.fn(() => ({ shapes: [{ id: "s1" }] })),
      apply: vi.fn(() => ({ applied: 1, ids: ["s2"], errors: [] })),
    };
    const win = iframe.contentWindow as Window & { copperCanvas?: unknown };
    win.copperCanvas = api;
    await act(async () => {
      window.dispatchEvent(new MessageEvent("message", { data: { [SHIM_TAG]: '{"type":"ready"}' }, source: win }));
      await new Promise((r) => setTimeout(r, 0));
    });
    await waitFor(() => expect(exposed.has("t-9:canvas_apply")).toBe(true));

    expect(exposed.get("t-9:canvas_read")!({ full: true })).toEqual({ shapes: [{ id: "s1" }] });
    expect(api.read).toHaveBeenCalledWith({ full: true });
    const req = { ops: [{ op: "add", shape: { type: "text", text: "x" } }], as: { id: "agent", name: "Agent" } };
    expect(exposed.get("t-9:canvas_apply")!(req)).toEqual({ applied: 1, ids: ["s2"], errors: [] });
    expect(api.apply).toHaveBeenCalledWith(req);

    cleanup();
    expect(exposed.size).toBe(0);
  });
});
