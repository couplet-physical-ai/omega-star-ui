import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apply, initialSession } from "../omega/ops";
import { catalog, omega } from "../omega";
import { clearQueries, mirror, setDataBackend } from "../omega/data";
import { fakeData, signedInStatus } from "../omega/data/fake";
import { resetSearchIndex } from "../pages/entity/search";
import { FakeDocsServer } from "../docs/data/fake";
import { setDocsTransport } from "../docs/data/store";
import { matchIndices, Palette, score, sessionCommands, type Command } from "./Palette";
import paletteSource from "./Palette.tsx?raw";

// The layout's Docs row: shown unless a test hides it.
const nav = vi.hoisted(() => ({ docsShown: true }));
vi.mock("./nav", async (orig) => ({ ...(await orig<typeof import("./nav")>()), docsShown: () => nav.docsShown }));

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
    expect(screen.getAllByRole("option")[0].textContent).toMatch(/^Procurement › Inventory/);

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
    render(createElement(Palette, { mode, session, commands, onClose: vi.fn(), ...extra }));
    return { session, input: screen.getByRole("combobox") as HTMLInputElement };
  };
  const headers = () => [...document.querySelectorAll(".pal-group")].map((g) => g.textContent);

  it("empty: this space's pages to go to (Space › Page), Home and the rest; every other page and app behind one row", async () => {
    const { session } = await setup("switch");
    const sp = session.spaces.find((s) => s.id === session.activeSpace)!;
    expect(headers()).toEqual(["Go to"]);
    const titles = screen.getAllByRole("option").map((o) => o.querySelector(".pal-title")!.textContent);
    expect(titles).toEqual([
      `${sp.name} › Dashboard`, `${sp.name} › Inventory`, `${sp.name} › Inbound`, `${sp.name} › Purchase orders`, `${sp.name} › My Zip`,
      "Home", "Activity", "My Tuesday", "Docs",
    ]);
    fireEvent.click(screen.getByRole("button", { name: /Every page and other apps/ }));
    expect(headers()).toEqual(["Go to", "Every space", "Other Exowatt apps ↗"]);
    expect(screen.getByRole("option", { name: /Manufacturing › Work orders/ })).toBeTruthy();
    // No hint is the long agent-facing description.
    for (const o of screen.getAllByRole("option")) expect(o.textContent!.length, o.textContent!).toBeLessThan(90);
  });

  it("⌘T and ⌘K are the same search: one placeholder, no addresses, no web search, no tab words", async () => {
    const { input } = await setup("open");
    expect(input.placeholder).toBe("Search pages and records…");
    for (const q of ["https://github.com/Exowatt-PhysicalAI", "github.com", "weather today", "tab"]) {
      fireEvent.change(input, { target: { value: q } });
      await waitFor(() => expect(screen.queryByText("Searching records…")).toBeNull());
      const words = document.querySelector(".pal")!.textContent!;
      expect(words, q).not.toMatch(/Web page|Search Google|Search the web|New tab|Open tab|\btabs?\b/i);
      expect(document.querySelectorAll('[role=option][data-kind="web"]')).toHaveLength(0);
    }
    cleanup();
    await setup("switch");
    expect((screen.getByRole("combobox") as HTMLInputElement).placeholder).toBe("Search pages and records…");
    expect(document.querySelector(".pal-foot")!.textContent).not.toMatch(/Ctrl|⌘/);
  });

  it("a space's name finds its Dashboard first; a page by its nav name", async () => {
    const { input } = await setup("open");
    fireEvent.change(input, { target: { value: "manufacturing" } });
    expect(screen.getAllByRole("option")[0].querySelector(".pal-title")!.textContent).toBe("Manufacturing › Dashboard");
    fireEvent.change(input, { target: { value: "work orders" } });
    expect(screen.getAllByRole("option")[0].querySelector(".pal-title")!.textContent).toBe("Manufacturing › Work orders");
    expect(screen.getAllByRole("option")[0].querySelector(".pal-title")!.textContent).not.toMatch(/Faults/);
  });

  it("other Exowatt apps come last, marked ↗, and open outside Omega Star", async () => {
    const opened = vi.spyOn(window, "open").mockImplementation(() => null);
    const { input } = await setup("open");
    fireEvent.change(input, { target: { value: "gate" } });
    await waitFor(() => expect(screen.queryByText("Searching records…")).toBeNull());
    expect(headers()[headers().length - 1]).toBe("Other Exowatt apps ↗");
    const opts = screen.getAllByRole("option");
    const outside = opts.map((o) => !!o.querySelector('[aria-label="Opens outside Omega Star"]'));
    expect(outside.indexOf(true)).toBeGreaterThan(-1);
    expect(outside.slice(outside.indexOf(true)).every(Boolean)).toBe(true); // nothing of ours after them
    const gate = opts.find((o) => o.querySelector(".pal-title")!.textContent === "Gate")!;
    expect(gate.querySelector('[aria-label="Opens outside Omega Star"]')).toBeTruthy();
    fireEvent.click(gate);
    expect(opened).toHaveBeenCalledWith("https://gate.apps.exowatt.com/", "_blank", "noopener,noreferrer");
    opened.mockRestore();
  });

  it("split asks which page, in one step", async () => {
    const { input } = await setup("split");
    expect(screen.getByRole("dialog", { name: "Split view" })).toBeTruthy();
    expect(input.placeholder).toBe("Split with which page?");
  });

  it("says when no page or record matches", async () => {
    const { input } = await setup("open");
    fireEvent.change(input, { target: { value: "zzqqxx" } });
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("No pages or records match “zzqqxx”."));
    expect(screen.queryAllByRole("option")).toHaveLength(0);
  });

  it("record rows lead with the name; the code is the small print", async () => {
    const { input } = await setup("open");
    fireEvent.change(input, { target: { value: "alpine" } });
    const row = await screen.findByRole("option", { name: /SITE-ALPINE/ });
    expect(row.querySelector(".pal-title")!.textContent).toBe("Alpine");
    expect(row.querySelector(".pal-hint")!.textContent).toBe("Site");
    expect(row.querySelector(".pal-code")!.textContent).toBe("SITE-ALPINE");
  });

  it("Recent lists a closed record once, and not a page that's open again", async () => {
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

  it("a record already open in this space is listed once, as its Recent row", async () => {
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

describe("palette Docs group", () => {
  let docsServer: FakeDocsServer;
  beforeEach(() => {
    docsServer = new FakeDocsServer();
    docsServer.addSpace("ENG", "Engineering");
    const specs = docsServer.addPage("ENG", "Specs");
    docsServer.addPage("ENG", "Receiver design", specs.id).icon = "☀️";
    docsServer.addPage("ENG", "Receiver test plan");
    setDocsTransport(docsServer);
    nav.docsShown = true;
  });
  afterEach(() => {
    cleanup();
    mirror.dispose();
    clearQueries();
    setDataBackend(null);
    setDocsTransport(null);
    vi.restoreAllMocks();
  });
  const setup = async () => {
    resetSearchIndex();
    Element.prototype.scrollIntoView ??= () => {};
    setDataBackend(fakeData({ status: signedInStatus() }));
    await act(() => mirror.ready());
    const session = initialSession(catalog);
    const call = vi.spyOn(omega, "call").mockResolvedValue(undefined as never);
    render(createElement(Palette, { mode: "open", session, commands: sessionCommands(session, vi.fn() as never), onClose: vi.fn() }));
    return { session, call, input: screen.getByRole("combobox") as HTMLInputElement };
  };
  const docsRows = () => {
    const head = [...document.querySelectorAll(".pal-group")].find((g) => g.textContent === "Docs");
    const out: HTMLElement[] = [];
    for (let el = head?.nextElementSibling; el && !el.classList.contains("pal-group"); el = el.nextElementSibling) if (el.getAttribute("role") === "option") out.push(el as HTMLElement);
    return out;
  };
  const quickCalls = () => docsServer.calls.filter((c) => c.startsWith("GET /quick"));

  it("lists quick hits after a pause (Space · Parent), then Search docs for the words", async () => {
    const { session, call, input } = await setup();
    fireEvent.change(input, { target: { value: "rec" } });
    fireEvent.change(input, { target: { value: "receiver" } });
    await waitFor(() => expect(docsRows()).toHaveLength(3));
    expect(quickCalls()).toEqual(["GET /quick?limit=6&q=receiver"]);
    const rows = docsRows();
    expect(rows.map((r) => r.querySelector(".pal-title")!.textContent)).toEqual(["Receiver design", "Receiver test plan", "Search docs for “receiver”"]);
    expect(rows.map((r) => r.querySelector(".pal-hint")!.textContent)).toEqual(["Engineering · Specs", "Engineering", ""]);
    expect(rows[0].querySelector(".pal-icon")!.textContent).toBe("☀️");

    fireEvent.click(rows[0]);
    const pg = [...docsServer.pages.values()].find((p) => p.meta.title === "Receiver design")!.meta.id;
    expect(call).toHaveBeenCalledWith("tab_open", { page: { kind: "docs.page", params: { ds: "ENG", pg } }, space: session.activeSpace });
  });

  it("Search docs for “q” opens the search view with the words", async () => {
    const { session, call, input } = await setup();
    fireEvent.change(input, { target: { value: "turbine" } });
    await waitFor(() => expect(docsRows()).toHaveLength(1));
    fireEvent.click(docsRows()[0]);
    expect(call).toHaveBeenCalledWith("tab_open", { page: { kind: "docs.search", params: { q: "turbine" } }, space: session.activeSpace });
  });

  it("asks nothing when the layout hides Docs, and shows no group when Docs fails", async () => {
    nav.docsShown = false;
    const { input } = await setup();
    fireEvent.change(input, { target: { value: "receiver" } });
    await new Promise((r) => setTimeout(r, 200));
    expect(quickCalls()).toHaveLength(0);
    expect(docsRows()).toHaveLength(0);
    cleanup();

    nav.docsShown = true;
    docsServer.on("GET", /^\/quick$/, () => {
      throw new Error("down");
    });
    const again = await setup();
    fireEvent.change(again.input, { target: { value: "receiver" } });
    await waitFor(() => expect(quickCalls()).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 20));
    expect([...document.querySelectorAll(".pal-group")].map((g) => g.textContent)).not.toContain("Docs");
  });

  it("imports no Docs code up front (the Apps first load stays as it is)", () => {
    expect(paletteSource).not.toMatch(/^import[^;]*from "\.\.\/docs\//m);
    // The group itself (its rows, the Docs client) is one chunk, loaded on the first typed search with Docs shown.
    expect(paletteSource).not.toMatch(/^import[^;]*from "\.\/paletteDocs"/m);
    expect(paletteSource).toMatch(/import\("\.\/paletteDocs"\)/);
  });
});
