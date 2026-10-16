// The page tools added for full MCP coverage refuse bad arguments before touching anything.
import { describe, expect, it } from "vitest";
import { toolByName } from "./tools";
import type { ToolContext } from "./toolTypes";

const ctx = {
  session: async () => ({ spaces: [], tabsById: {}, activeSpace: "x" }),
  findTab: async () => null,
} as unknown as ToolContext;

const run = (name: string, args: Record<string, unknown>) => toolByName(name)!.run(args, ctx);

describe("new page tools", () => {
  it("check their arguments first", async () => {
    await expect(run("tuesday_update", { id: 12 })).rejects.toThrow(/nothing to change/);
    await expect(run("tuesday_update", { id: 12, due: "soon" })).rejects.toThrow(/YYYY-MM-DD/);
    await expect(run("tuesday_update", { id: -1, status: "done" })).rejects.toThrow(/positive integer/);
    await expect(run("record_get", { type: "spaceship", id: "x" })).rejects.toThrow(/type must be one of/);
    await expect(run("record_search", { q: "a" })).rejects.toThrow(/2\+ characters/);
    await expect(run("web_navigate", { action: "sideways" })).rejects.toThrow(/action must be one of/);
    await expect(run("embed_navigate", { action: "explode" })).rejects.toThrow(/action must be one of/);
  });

  it("say what to open when there is no tab of their kind", async () => {
    await expect(run("web_info", {})).rejects.toThrow(/omega_web_open/);
    await expect(run("embed_info", {})).rejects.toThrow(/omega_open_page/);
  });

  it("act only when they change something", () => {
    for (const n of ["web_navigate", "embed_navigate", "record_open", "tuesday_update", "canvas_create", "canvas_delete", "canvas_share_link"])
      expect(toolByName(n)!.acts, n).toBe(true);
    for (const n of ["web_info", "embed_info", "record_get", "record_search", "tuesday_my_items", "canvas_list", "canvas_members"])
      expect(toolByName(n)!.acts, n).toBe(false);
  });
});
