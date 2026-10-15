import { afterEach, describe, expect, it, vi } from "vitest";
import type { Tab } from "../../omega/types";
import type { ToolContext } from "../tools";
import type { RawCadInfo, RawCadNode } from "./tools";

// pages/tools.ts pulls in every kind's tools (an import cycle with this one); only TAB_ARG is needed.
vi.mock("../tools", () => ({ TAB_ARG: { type: "string" } }));

const { cadTools, describeModel, partsTree, OPEN_WAIT_MS } = await import("./tools");
const open = cadTools.find((t) => t.name === "cad_open")!;
const info = cadTools.find((t) => t.name === "cad_info")!;

const tab = (id: string, params: Record<string, string> = {}): Tab =>
  ({ id, page: { kind: "cad.viewer", params }, title: "CAD", parent: null, createdAt: "", lastSeen: "" }) as Tab;

const node = (name: string, children: RawCadNode[] = [], box: RawCadNode["box"] = null): RawCadNode => ({
  name,
  mesh: !children.length,
  triangles: children.length ? 0 : 12,
  box,
  children,
});

const READY: RawCadInfo = {
  status: "ready",
  name: "bracket.step",
  path: "/parts/bracket.step",
  format: "STEP",
  unitsAssumed: false,
  meshes: 2,
  triangles: 24,
  box: { min: [0, 0, 0], max: [100.00049, 50, 10] },
  visibleSize: [100.00049, 50, 10],
  tree: node("bracket", [node("plate", [], { min: [0, 0, 0], max: [100, 50, 5] }), node("boss", [], { min: [40, 20, 5], max: [60, 30, 10] })], {
    min: [0, 0, 0],
    max: [100, 50, 10],
  }),
};

function fakeCtx(over: Partial<ToolContext> = {}): ToolContext {
  return {
    session: vi.fn(),
    findTab: vi.fn(async () => null),
    ensureTab: vi.fn(),
    open: vi.fn(async () => tab("t-new")),
    show: vi.fn(),
    page: vi.fn(),
    call: vi.fn(async () => READY),
    ...over,
  } as unknown as ToolContext;
}

afterEach(() => vi.useRealTimers());

describe("describeModel", () => {
  it("reports file, format, units, bbox in mm, counts and the parts tree", () => {
    const r = describeModel("t-1", READY) as Record<string, any>;
    expect(r).toMatchObject({ tab: "t-1", status: "ready", file: "bracket.step", path: "/parts/bracket.step", format: "STEP", units: "mm", meshes: 2, triangles: 24, partCount: 3 });
    expect(r.bbox).toEqual({ min: [0, 0, 0], max: [100, 50, 10], size: [100, 50, 10] });
    expect(r.unitsNote).toBeUndefined();
    expect(r.visibleSize).toBeUndefined();
    expect(r.parts).toEqual({
      name: "bracket",
      min: [0, 0, 0],
      size: [100, 50, 10],
      parts: [
        { name: "plate", body: true, triangles: 12, min: [0, 0, 0], size: [100, 50, 5] },
        { name: "boss", body: true, triangles: 12, min: [40, 20, 5], size: [20, 10, 5] },
      ],
    });
  });

  it("says when units are assumed and when parts are hidden", () => {
    const r = describeModel("t-1", { ...READY, unitsAssumed: true, visibleSize: [100, 50, 5] }) as Record<string, any>;
    expect(r.unitsNote).toMatch(/assumed/);
    expect(r.visibleSize).toEqual([100, 50, 5]);
  });

  it("covers the empty, loading and error states", () => {
    expect(describeModel("t-1", { status: "empty" })).toMatchObject({ status: "empty", note: expect.stringContaining("cad_open") });
    expect(describeModel("t-1", { status: "loading", name: "big.step", stage: "Tessellating…" })).toEqual({ tab: "t-1", status: "loading", file: "big.step", stage: "Tessellating…" });
    expect(describeModel("t-1", { status: "error", name: "x.step", error: "bad file" })).toEqual({ tab: "t-1", status: "error", error: "bad file" });
  });
});

describe("partsTree", () => {
  it("caps the tree breadth first and counts what it left out", () => {
    const leaves = (p: string, n: number) => Array.from({ length: n }, (_, i) => node(`${p}${i}`));
    const root = node("asm", [node("a", leaves("a", 10)), node("b", leaves("b", 10))]);
    const { tree, shown, total } = partsTree(root, 8);
    expect(total).toBe(23);
    expect(shown).toBe(8);
    expect(tree.parts!.map((p) => p.name)).toEqual(["a", "b"]);
    expect(tree.parts![0].parts).toHaveLength(5);
    expect(tree.parts![0].more).toBe(5);
    expect(tree.parts![1].parts).toBeUndefined();
    expect(tree.parts![1].more).toBe(10);
  });
});

describe("cad_open", () => {
  it("opens a new viewer tab with the path in its params and waits for the model", async () => {
    const ctx = fakeCtx();
    const r = (await open.run({ path: "/parts/bracket.step", space: "manufacturing" }, ctx)) as Record<string, any>;
    expect(ctx.open).toHaveBeenCalledWith({ kind: "cad.viewer", params: { path: "/parts/bracket.step" } }, { space: "manufacturing", activate: true });
    expect(ctx.call).toHaveBeenCalledWith("t-new", "cad_load", { path: "/parts/bracket.step" });
    expect(r).toMatchObject({ tab: "t-new", path: "/parts/bracket.step", status: "ready", format: "STEP" });
  });

  it("loads into a given tab instead of opening one", async () => {
    const ctx = fakeCtx({ findTab: vi.fn(async () => tab("t-cad")) });
    await open.run({ path: "/parts/bracket.step", tab: "t-cad" }, ctx);
    expect(ctx.findTab).toHaveBeenCalledWith("cad.viewer", "t-cad");
    expect(ctx.open).not.toHaveBeenCalled();
    expect(ctx.call).toHaveBeenCalledWith("t-cad", "cad_load", { path: "/parts/bracket.step" });
  });

  it("answers 'loading' when the model takes longer than Rust waits", async () => {
    vi.useFakeTimers();
    const ctx = fakeCtx({ call: vi.fn(() => new Promise(() => {})) });
    const p = open.run({ path: "/parts/huge.step" }, ctx);
    await vi.advanceTimersByTimeAsync(OPEN_WAIT_MS + 1);
    expect(await p).toMatchObject({ tab: "t-new", status: "loading", note: expect.stringContaining("cad_info") });
  });

  it("passes on the page's error, and checks the path first", async () => {
    const ctx = fakeCtx({ call: vi.fn(async () => Promise.reject(new Error("Could not read /x.step: not found"))) });
    await expect(open.run({ path: "/x.step" }, ctx)).rejects.toThrow("Couldn't open /x.step in tab t-new: Could not read /x.step: not found");
    await expect(open.run({ path: "parts/x.step" }, fakeCtx())).rejects.toThrow(/absolute/);
    await expect(open.run({ path: "/parts/x.dwg" }, fakeCtx())).rejects.toThrow(/\.dwg isn't a format/);
    await expect(open.run({}, fakeCtx())).rejects.toThrow(/path is required/);
  });
});

describe("cad_info", () => {
  it("asks the viewer tab for its model", async () => {
    const ctx = fakeCtx({ findTab: vi.fn(async () => tab("t-cad")) });
    const r = (await info.run({}, ctx)) as Record<string, any>;
    expect(ctx.call).toHaveBeenCalledWith("t-cad", "cad_info");
    expect(r).toMatchObject({ tab: "t-cad", status: "ready", file: "bracket.step" });
  });

  it("says so when no viewer is open", async () => {
    await expect(info.run({}, fakeCtx())).rejects.toThrow(/No CAD viewer tab is open/);
  });
});
