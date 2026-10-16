import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { initialSession } from "../omega/ops";
import { catalog } from "../omega";
import { clearQueries, mirror, setDataBackend } from "../omega/data";
import { fakeData, signedInStatus } from "../omega/data/fake";
import { resetSearchIndex } from "../pages/entity/search";
import { matchIndices, Palette, score, sessionCommands, type Command } from "./Palette";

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

describe("palette records", () => {
  afterEach(() => {
    cleanup();
    mirror.dispose();
    clearQueries();
    setDataBackend(null);
  });

  it("finds mirror records at once, server records and exact codes after a pause; keeps pages", async () => {
    resetSearchIndex();
    Element.prototype.scrollIntoView ??= () => {};
    const fake = fakeData({ status: signedInStatus(), mirror: { seq: 1, entities: { sites: [{ id: "s1", code: "SITE-ALPINE", name: "Alpine", status: "operating" } as never] } } });
    fake.onQuery = (path, q) =>
      path === "/resolve" && q?.q === "P3-000001"
        ? { outcome: "exact", entity: { kind: "serial", id: "sr1", code: "P3-000001", title: "P3 power unit" } }
        : path === "/search"
          ? { items: q?.q === "P3-000001" ? [{ kind: "serial", id: "sr1", code: "P3-000001", title: "P3 power unit", score: 1 }] : [], next_cursor: null }
          : null;
    setDataBackend(fake);
    await act(() => mirror.ready());
    const session = initialSession(catalog);
    const commands: Command[] = sessionCommands(session, vi.fn() as never);
    render(createElement(Palette, { mode: "open", session, commands, onClose: vi.fn() }));
    const input = screen.getByRole("combobox");

    fireEvent.change(input, { target: { value: "alpine" } });
    expect(screen.getByRole("option", { name: /SITE-ALPINE/ })).toBeTruthy();
    expect(screen.getByText("Records")).toBeTruthy();

    fireEvent.change(input, { target: { value: "inventory" } });
    expect(screen.getAllByRole("option")[0].textContent).toMatch(/^Inventory/);

    fireEvent.change(input, { target: { value: "P3-000001" } });
    await waitFor(() => expect(screen.getByText("Exact match")).toBeTruthy());
    const first = screen.getAllByRole("option")[0];
    expect(first.textContent).toContain("P3-000001");
    expect(first.getAttribute("aria-selected")).toBe("true");
    expect(screen.getAllByRole("option").filter((o) => o.textContent?.includes("P3-000001"))).toHaveLength(1);
  });
});
