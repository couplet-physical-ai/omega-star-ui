import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Tab } from "../../omega/types";
import type { ToolContext } from "../tools";

const fx = (n: string) => readFileSync(resolve(__dirname, "fixtures", n), "utf8");

const omega = vi.hoisted(() => ({ isDesktop: true, tool: vi.fn() }));
vi.mock("../../omega", () => ({ omega }));
// pages/tools.ts pulls in every kind's tools (an import cycle with this one); only TAB_ARG is needed.
vi.mock("../tools", () => ({ TAB_ARG: { type: "string" } }));

const { orbTools, ORB_MISSING, ORB_NEEDS_DESKTOP } = await import("./tools");
const plan = orbTools.find((t) => t.name === "orb_plan")!;
const apply = orbTools.find((t) => t.name === "orb_apply")!;

const orbTab = (params: Record<string, string>): Tab =>
  ({ id: "t-orb", page: { kind: "orb.studio", params }, title: "Orb", parent: null, createdAt: "", lastSeen: "" }) as Tab;

function fakeCtx(tab: Tab | null): ToolContext {
  return {
    session: vi.fn(),
    findTab: vi.fn(async () => tab),
    ensureTab: vi.fn(),
    open: vi.fn(),
    show: vi.fn(),
    page: vi.fn(),
    call: vi.fn(),
  } as unknown as ToolContext;
}

beforeEach(() => {
  omega.isDesktop = true;
  omega.tool.mockReset();
});

describe("orb_plan", () => {
  it("runs `orb plan .` in the tab's project folder with its seam and parses the plan", async () => {
    omega.tool.mockResolvedValue({ code: 0, stdout: fx("plan-changes.txt"), stderr: "" });
    const r = (await plan.run({}, fakeCtx(orbTab({ dir: "/w/go2-office", files: "office.orb", seam: "mujoco" })))) as Record<string, any>;
    expect(omega.tool).toHaveBeenCalledWith("orb", ["plan", ".", "--seam", "mujoco"], "/w/go2-office");
    expect(r).toMatchObject({ tab: "t-orb", dir: "/w/go2-office", seam: "mujoco", ok: true, exit: 0, counts: { add: 0, change: 3, destroy: 1 } });
    expect(r.changes[0]).toEqual({ op: "~", address: "part.go2_hip", details: [{ key: "inertial" }] });
    expect(r.seams.map((s: { name: string }) => s.name)).toEqual(["mujoco", "isaac"]);
    expect(r.stderr).toBeUndefined();
  });

  it("takes a .orb file's folder from path, and reports errors with their location and stderr", async () => {
    omega.tool.mockResolvedValue({ code: 1, stdout: "", stderr: "error: parts.orb:86:26: unit mismatch: cannot + mass and length\n" });
    const ctx = fakeCtx(null);
    const r = (await plan.run({ path: "/w/proj/parts.orb" }, ctx)) as Record<string, any>;
    expect(ctx.findTab).not.toHaveBeenCalled();
    expect(omega.tool).toHaveBeenCalledWith("orb", ["plan", "."], "/w/proj");
    expect(r.ok).toBe(false);
    expect(r.errors).toEqual([{ message: "unit mismatch: cannot + mass and length", file: "parts.orb", line: 86, col: 26 }]);
    expect(r.stderr).toContain("unit mismatch");
  });

  it("says what the page says when orb isn't installed, or outside the desktop app", async () => {
    omega.tool.mockResolvedValue({ code: 127, stdout: "", stderr: "sh: orb: command not found" });
    await expect(plan.run({ path: "/w/proj" }, fakeCtx(null))).rejects.toThrow(ORB_MISSING);
    omega.tool.mockRejectedValue(new Error("tool not allowed: orb"));
    await expect(plan.run({ path: "/w/proj" }, fakeCtx(null))).rejects.toThrow(ORB_MISSING);
    omega.isDesktop = false;
    await expect(plan.run({ path: "/w/proj" }, fakeCtx(null))).rejects.toThrow(ORB_NEEDS_DESKTOP);
  });

  it("needs a project: a path, or an Orb tab with a folder open", async () => {
    await expect(plan.run({}, fakeCtx(null))).rejects.toThrow(/No Orb tab is open/);
    await expect(plan.run({}, fakeCtx(orbTab({})))).rejects.toThrow(/has no project folder/);
    await expect(plan.run({ path: "rel/dir" }, fakeCtx(null))).rejects.toThrow(/absolute/);
    await expect(plan.run({ path: "/w", seam: "nope" }, fakeCtx(null))).rejects.toThrow(/seam must be one of/);
    expect(omega.tool).not.toHaveBeenCalled();
  });
});

describe("orb_apply", () => {
  it("runs `orb apply . --json` and summarises the events", async () => {
    omega.tool.mockResolvedValue({ code: 0, stdout: fx("apply-changes.jsonl"), stderr: "" });
    const r = (await apply.run({ path: "/w/go2-office/" }, fakeCtx(null))) as Record<string, any>;
    expect(omega.tool).toHaveBeenCalledWith("orb", ["apply", ".", "--json"], "/w/go2-office");
    expect(r.ok).toBe(true);
    expect(r.plan.counts).toEqual({ add: 0, change: 3, destroy: 1 });
    expect(r.outputs[0]).toMatchObject({ seam: "mujoco", main: "build/mujoco/scene.xml" });
    expect(r.files).toContain("build/mujoco/scene.xml");
    expect(r.error).toBeUndefined();
  });

  it("returns the compile error with its location", async () => {
    omega.tool.mockResolvedValue({ code: 1, stdout: fx("apply-error.jsonl"), stderr: "" });
    const r = (await apply.run({ path: "/w/p" }, fakeCtx(null))) as Record<string, any>;
    expect(r.ok).toBe(false);
    expect(r.error).toEqual({ stage: "compile", message: "unit mismatch: cannot + mass and length", file: "parts.orb", line: 86, col: 26 });
  });

  it("falls back to stderr when orb printed no events", async () => {
    omega.tool.mockResolvedValue({ code: 2, stdout: "", stderr: "orb: unknown flag --json\n" });
    const r = (await apply.run({ path: "/w/p" }, fakeCtx(null))) as Record<string, any>;
    expect(r).toMatchObject({ ok: false, exit: 2, error: { stage: "apply", message: "orb: unknown flag --json" }, stderr: "orb: unknown flag --json" });
  });

  it("is marked as acting; plan isn't", () => {
    expect(apply.acts).toBe(true);
    expect(plan.acts).toBe(false);
  });
});
