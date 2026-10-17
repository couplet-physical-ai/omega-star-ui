import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apply, initialSession } from "../omega/ops";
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
    // Each typed word, at a word start: never the stray "k" of "brackets".
    expect(matchIndices("frame kit", "Frame + brackets kit")).toEqual([0, 1, 2, 3, 4, 17, 18, 19]);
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

describe("palette sections and words", () => {
  afterEach(() => {
    cleanup();
    mirror.dispose();
    clearQueries();
    setDataBackend(null);
  });
  const setup = async (mode: "open" | "switch" | "split", extra: Partial<Parameters<typeof Palette>[0]> = {}) => {
    resetSearchIndex();
    Element.prototype.scrollIntoView ??= () => {};
    setDataBackend(fakeData({ status: signedInStatus(), mirror: { seq: 1, entities: { sites: [{ id: "s1", code: "SITE-ALPINE", name: "Alpine", status: "operating" } as never] } } }));
    await act(() => mirror.ready());
    const session = initialSession(catalog);
    const commands: Command[] = sessionCommands(session, vi.fn() as never);
    render(createElement(Palette, { mode, session, commands, onClose: vi.fn(), openWeb: vi.fn(), ...extra }));
    return { session, input: screen.getByRole("combobox") as HTMLInputElement };
  };
  const headers = () => [...document.querySelectorAll(".pal-group")].map((g) => g.textContent);

  it("⌘T empty: this space's pages first, everything else behind one row, short blurbs as hints", async () => {
    const { session } = await setup("open");
    const sp = session.spaces.find((s) => s.id === session.activeSpace)!;
    expect(headers()).toContain(`In ${sp.name}`);
    expect(headers()).not.toContain("Everything else");
    fireEvent.click(screen.getByRole("button", { name: /All pages and apps/ }));
    expect(headers()).toContain("Everything else");
    // No hint is the long agent-facing description.
    for (const o of screen.getAllByRole("option")) expect(o.textContent!.length, o.textContent!).toBeLessThan(90);
  });

  it("⌘K empty: tabs here, spaces, other spaces' tabs, commands; one Jump placeholder", async () => {
    const { input } = await setup("switch");
    expect(input.placeholder).toBe("Jump to…");
    const h = headers();
    expect(h.indexOf("Spaces")).toBeGreaterThan(-1);
    expect(h).not.toContain("Pages");
    expect(document.querySelector(".pal-foot")!.textContent).not.toMatch(/Ctrl|⌘/);
  });

  it("split asks which tab, in one step", async () => {
    const { input } = await setup("split");
    expect(screen.getByRole("dialog", { name: "Split view" })).toBeTruthy();
    expect(input.placeholder).toBe("Split with which tab?");
  });

  it("says when no page or record matches, and keeps the web search last", async () => {
    const { input } = await setup("open");
    fireEvent.change(input, { target: { value: "zzqqxx" } });
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("No pages or records match “zzqqxx”."));
    const opts = screen.getAllByRole("option");
    expect(opts[opts.length - 1].textContent).toMatch(/Search Google/);
  });

  it("record rows lead with the name; the code is the small print", async () => {
    const { input } = await setup("open");
    fireEvent.change(input, { target: { value: "alpine" } });
    const row = await screen.findByRole("option", { name: /SITE-ALPINE/ });
    expect(row.querySelector(".pal-title")!.textContent).toBe("Alpine");
    expect(row.querySelector(".pal-hint")!.textContent).toBe("Site");
    expect(row.querySelector(".pal-code")!.textContent).toBe("SITE-ALPINE");
  });

  it("⌘T Recent lists a closed page once, and not when it's open again", async () => {
    const s0 = initialSession(catalog);
    const sp = s0.spaces.find((x) => x.id === s0.activeSpace)!;
    const openTab = s0.tabsById[sp.pinned[0] ?? sp.tabs[0]];
    const lot = (id: string) => ({ tab: { id, title: "Frame + brackets kit for P3 #0088", page: { kind: "os.entity", params: { type: "lot", id: "L1" } } }, space: sp.id, pinned: false, index: 0 });
    const closed = [lot("a"), lot("b"), lot("c"), { tab: { ...openTab, id: "z" }, space: sp.id, pinned: false, index: 0 }];
    const session = { ...s0, closed } as never;
    resetSearchIndex();
    setDataBackend(fakeData({ status: signedInStatus() }));
    await act(() => mirror.ready());
    render(createElement(Palette, { mode: "open", session, commands: sessionCommands(session, vi.fn() as never), onClose: vi.fn(), reopen: vi.fn() }));
    const again = screen.getAllByRole("option").filter((o) => o.textContent?.includes("Closed · open again"));
    expect(again).toHaveLength(1);
    expect(again[0].textContent).toMatch(/Frame \+ brackets kit/);
  });

  it("a record already open in this space is listed once, as its tab", async () => {
    resetSearchIndex();
    setDataBackend(fakeData({ status: signedInStatus(), mirror: { seq: 1, entities: { sites: [{ id: "s1", code: "SITE-ALPINE", name: "Alpine", status: "operating" } as never] } } }));
    await act(() => mirror.ready());
    const s0 = initialSession(catalog);
    const session = apply(catalog, s0, "tab_open", { page: { kind: "os.entity", params: { type: "site", id: "s1" } }, space: s0.activeSpace, title: "Alpine" } as never);
    render(createElement(Palette, { mode: "open", session, commands: sessionCommands(session, vi.fn() as never), onClose: vi.fn() }));
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "alpine" } });
    await waitFor(() => expect(screen.getAllByRole("option").some((o) => o.textContent?.startsWith("Alpine"))).toBe(true));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getAllByRole("option").filter((o) => o.textContent?.startsWith("Alpine"))).toHaveLength(1);
  });
});
