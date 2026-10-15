import { describe, expect, it } from "vitest";
import { matchIndices, score } from "./Palette";

describe("palette score", () => {
  it("matches substrings above scattered letters", () => {
    expect(score("cad", "CAD viewer")).toBeGreaterThan(score("cad", "Canvas and docs"));
  });
  it("prefers word starts", () => {
    expect(score("sheet", "Manufacturing sheet")).toBeGreaterThan(score("heet", "Manufacturing sheet") - 60);
    expect(score("inv", "Inventory")).toBeGreaterThan(score("inv", "Driven"));
  });
  it("matches letters in order only", () => {
    expect(score("mfs", "Manufacturing sheet")).toBeGreaterThan(0);
    expect(score("zq", "Manufacturing sheet")).toBe(0);
  });
  it("matches everything when empty", () => {
    expect(score("  ", "anything")).toBe(1);
  });
});

describe("palette highlight", () => {
  it("marks the substring, else the letters in order", () => {
    expect(matchIndices("cad", "CAD viewer")).toEqual([0, 1, 2]);
    expect(matchIndices("mfs", "Manufacturing sheet")).toEqual([0, 4, 14]);
    expect(matchIndices("zq", "Manufacturing sheet")).toEqual([]);
    expect(matchIndices("", "x")).toEqual([]);
  });
  it("filters 300 commands in well under a frame", () => {
    const titles = Array.from({ length: 300 }, (_, i) => `Tab ${i} manufacturing sheet traveler ${i * 7}`);
    const t0 = performance.now();
    for (const q of ["m", "ma", "man", "manu", "mfs", "trav 12"]) titles.map((t) => score(q, t)).filter(Boolean).sort();
    expect((performance.now() - t0) / 6).toBeLessThan(8);
  });
});
