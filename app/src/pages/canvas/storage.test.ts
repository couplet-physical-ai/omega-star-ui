import { describe, expect, it } from "vitest";
import { LocalCanvasStorage, REGISTRY_KEY, UNTITLED } from "./storage";

/** An in-memory page store. */
function blobs(seed: Record<string, unknown> = {}) {
  const m = new Map(Object.entries(seed));
  return { m, get: async (k: string) => m.get(k), set: async (k: string, v: unknown) => void m.set(k, v), delete: async (k: string) => void m.delete(k) };
}

describe("canvas names (shell audit S27)", () => {
  it("names a new board 'Untitled canvas'", async () => {
    const s = new LocalCanvasStorage(blobs() as never);
    expect((await s.ensure("a", "")).name).toBe(UNTITLED);
    expect((await s.ensure("b", "Site walk")).name).toBe("Site walk");
  });

  it("reads boards older builds named 'Untitled easel' as 'Untitled canvas', keeping real names", async () => {
    const t = "2026-10-01T00:00:00Z";
    const b = blobs({ [REGISTRY_KEY]: { v: 1, easels: [{ id: "old", name: "Untitled easel", createdAt: t, updatedAt: t }, { id: "mine", name: "Lens rack", createdAt: t, updatedAt: t }] } });
    const s = new LocalCanvasStorage(b as never);
    expect((await s.list()).map((e) => e.name).sort()).toEqual(["Lens rack", UNTITLED]);
    expect((await s.ensure("old", "ignored")).name).toBe(UNTITLED);
  });
});
