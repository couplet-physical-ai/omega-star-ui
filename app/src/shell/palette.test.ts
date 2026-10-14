import { describe, expect, it } from "vitest";
import { score } from "./Palette";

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
