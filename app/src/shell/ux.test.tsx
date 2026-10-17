// The human-UX pass on the shell: menus (portal, keyboard, submenus, focus back), the spaces menu,
// the tab rows' keys, the undo note, the narrow drawer switch, one name per space, palette blurbs,
// tab titles in words, the live/offline pill, and shortcut glyphs per platform.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { initialSession } from "../omega/ops";
import { catalog, type Tab } from "../omega";
import type { OsStatus } from "../omega/data";
import type { Actions } from "./actions";
import { Menu, spacesMenu, tabMenu, type MenuEntry } from "./Menus";
import { rovingKeyDown } from "./rovingTabs";
import { UNDO_MS, UndoToast, dismissUndo, showUndo } from "./UndoToast";
import { NARROW_PX, useNarrow } from "./narrow";
import { spaceName } from "./spaceName";
import { blurbOf } from "./pageMeta";
import { splitTail, tabTip, tabTitleFor, webTitle } from "./tabTitle";
import { connectionState } from "./account/ConnectionPill";
import { comboText } from "./settings/KeyboardSection";
import { Icon, hasIcon } from "./Icon";
import { COPY_LINK_KEYS } from "./share/keys";
import { keys as shortcut } from "../ui/human";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  dismissUndo();
});

const actions = (): Actions => ({ call: vi.fn(async () => null), palette: vi.fn(), newEasel: vi.fn(), openWeb: vi.fn(), settings: vi.fn() });

describe("Menu", () => {
  const items = (run = vi.fn()): MenuEntry[] => [
    { label: "Pin", icon: "pin", run },
    { label: "Rename…", icon: "pencil", run },
    { label: "Move to", icon: "move-right", items: [{ label: "Manufacturing", run }, { label: "R&D", run }] },
    "sep",
    { label: "Close", icon: "x", run },
  ];

  function Host({ entries }: { entries: MenuEntry[] }) {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button onClick={() => setOpen(true)}>Opener</button>
        {open && <Menu x={10} y={10} items={entries} label="Tab" onClose={() => setOpen(false)} />}
      </>
    );
  }

  it("draws in a portal on <body>, never inside the place it opened from", () => {
    const { container } = render(
      <div className="sidebar">
        <Menu x={0} y={0} items={items()} onClose={() => {}} />
      </div>,
    );
    const menu = screen.getByRole("menu");
    expect(container.contains(menu)).toBe(false);
    expect(menu.closest(".menu-root")?.parentElement).toBe(document.body);
  });

  it("focuses the first item; arrows, Home, End and a letter move; Escape gives focus back", () => {
    render(<Host entries={items()} />);
    const opener = screen.getByRole("button", { name: "Opener" });
    opener.focus();
    fireEvent.click(opener);
    const menu = screen.getByRole("menu", { name: "Tab" });
    const item = (name: string | RegExp) => screen.getByRole("menuitem", { name });
    expect(document.activeElement).toBe(item("Pin"));
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(document.activeElement).toBe(item("Rename…"));
    fireEvent.keyDown(menu, { key: "End" });
    expect(document.activeElement).toBe(item("Close"));
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(document.activeElement).toBe(item("Pin"));
    fireEvent.keyDown(menu, { key: "Home" });
    fireEvent.keyDown(menu, { key: "m" });
    expect(document.activeElement).toBe(item(/Move to/));
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it("opens a submenu with → and closes it with ←; its items run", () => {
    const run = vi.fn();
    render(<Host entries={items(run)} />);
    fireEvent.click(screen.getByRole("button", { name: "Opener" }));
    const move = screen.getByRole("menuitem", { name: /Move to/ });
    move.focus();
    expect(move.getAttribute("aria-haspopup")).toBe("menu");
    fireEvent.keyDown(move, { key: "ArrowRight" });
    const sub = screen.getByRole("menu", { name: "Move to" });
    expect(move.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement?.textContent).toBe("Manufacturing");
    fireEvent.keyDown(sub, { key: "ArrowLeft" });
    expect(screen.queryByRole("menu", { name: "Move to" })).toBeNull();
    expect(document.activeElement).toBe(move);
    fireEvent.keyDown(move, { key: "Enter" });
    fireEvent.click(screen.getByRole("menuitem", { name: "R&D" }));
    expect(run).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("the tab menu: pin and link icons, Close not red, Move to as one submenu", () => {
    let s = initialSession(catalog);
    const sp = s.spaces.find((x) => x.id === s.activeSpace)!;
    const tab: Tab = { id: "t1", title: "Inventory", page: { kind: "inventory.sheet" } } as Tab;
    s = { ...s, tabsById: { ...s.tabsById, t1: tab }, spaces: s.spaces.map((x) => (x.id === sp.id ? { ...x, tabs: [...x.tabs, "t1"] } : x)) };
    const m = tabMenu(s, tab, actions(), () => {}).filter((e): e is Exclude<MenuEntry, "sep" | { header: true; label: string }> => e !== "sep" && !("header" in e));
    const by = (label: string) => m.find((e) => e.label === label);
    expect(by("Pin")?.icon).toBe("pin");
    expect(by("Close")?.icon).toBe("x");
    expect(by("Close")?.danger).toBeFalsy();
    expect(by("Move to")?.items).toHaveLength(s.spaces.length - 1);
    expect(m.length).toBeLessThan(11);
  });
});

describe("spacesMenu", () => {
  it("lists every space with its colour and where you are, then Rename or recolour", () => {
    const s = initialSession(catalog);
    const a = actions();
    const edit = vi.fn();
    const m = spacesMenu(s, a, edit);
    expect(m[0]).toEqual({ label: "Spaces", header: true });
    const rows = m.slice(1, 1 + s.spaces.length) as { label: string; note?: string; dot?: string; run(): void }[];
    expect(rows.map((r) => r.label)).toEqual(s.spaces.map((x) => x.name));
    expect(rows.every((r) => r.dot)).toBe(true);
    expect(rows.find((r) => r.note === "Here")?.label).toBe(s.spaces.find((x) => x.id === s.activeSpace)!.name);
    rows[1].run();
    expect(a.call).toHaveBeenCalledWith("space_select", { id: s.spaces[1].id });
    const last = m[m.length - 1] as { label: string; run(): void };
    expect(last.label).toBe("Rename or recolour this space…");
    last.run();
    expect(edit).toHaveBeenCalledWith(s.spaces.find((x) => x.id === s.activeSpace));
  });
});

describe("rovingKeyDown", () => {
  function List({ h }: { h: Parameters<typeof rovingKeyDown>[1] }) {
    return (
      <div role="list" onKeyDown={(e: ReactKeyboardEvent<HTMLElement>) => rovingKeyDown(e, h)}>
        {["a", "b", "c"].map((id) => (
          <div key={id} data-tab-id={id} tabIndex={-1} role="listitem">
            {id}
          </div>
        ))}
      </div>
    );
  }
  it("arrows and Home/End move focus; Return shows, Delete closes, Shift+F10 opens the menu", () => {
    const h = { select: vi.fn(), close: vi.fn(), menu: vi.fn() };
    render(<List h={h} />);
    const [a, b, c] = screen.getAllByRole("listitem");
    a.focus();
    fireEvent.keyDown(a, { key: "ArrowDown" });
    expect(document.activeElement).toBe(b);
    fireEvent.keyDown(b, { key: "End" });
    expect(document.activeElement).toBe(c);
    fireEvent.keyDown(c, { key: "ArrowDown" });
    expect(document.activeElement).toBe(c);
    fireEvent.keyDown(c, { key: "Home" });
    expect(document.activeElement).toBe(a);
    fireEvent.keyDown(a, { key: "Enter" });
    expect(h.select).toHaveBeenCalledWith("a");
    fireEvent.keyDown(a, { key: "Delete" });
    expect(h.close).toHaveBeenCalledWith("a");
    fireEvent.keyDown(a, { key: "F10", shiftKey: true });
    expect(h.menu).toHaveBeenCalledWith("a", expect.objectContaining({ clientX: expect.any(Number) }));
  });
});

describe("UndoToast", () => {
  it("shows the note with Undo, runs it once, and goes away on its own", () => {
    vi.useFakeTimers();
    render(<UndoToast />);
    const undo = vi.fn();
    act(() => showUndo("Closed 4 tabs", undo));
    expect(screen.getByRole("status").textContent).toMatch(/Closed 4 tabs/);
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(undo).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("status")).toBeNull();
    act(() => showUndo("Closed 2 tabs", undo));
    act(() => void vi.advanceTimersByTime(UNDO_MS + 10));
    expect(screen.queryByRole("status")).toBeNull();
    expect(undo).toHaveBeenCalledTimes(1);
  });
});

describe("useNarrow", () => {
  it(`is true below ${NARROW_PX} px and follows the window`, () => {
    const listeners = new Set<() => void>();
    let matches = false;
    const original = window.matchMedia;
    window.matchMedia = ((q: string) => ({
      get matches() {
        return matches;
      },
      media: q,
      addEventListener: (_: string, f: () => void) => listeners.add(f),
      removeEventListener: (_: string, f: () => void) => listeners.delete(f),
    })) as unknown as typeof window.matchMedia;
    try {
      function Probe() {
        return <span>{useNarrow() ? "narrow" : "wide"}</span>;
      }
      render(<Probe />);
      expect(screen.getByText("wide")).toBeTruthy();
      act(() => {
        matches = true;
        listeners.forEach((f) => f());
      });
      expect(screen.getByText("narrow")).toBeTruthy();
    } finally {
      window.matchMedia = original;
    }
  });
});

describe("words", () => {
  it("one name per space: a word, not a verb; a renamed space keeps its name", () => {
    // The catalog's names (spaces.json), as every page shows them.
    for (const [id, name] of [["procurement", "Procurement"], ["manufacturing", "Manufacturing"], ["deployment", "Deployment"], ["operations", "Operations"], ["rnd", "R&D"], ["dodo", "Simulations"]])
      expect(spaceName({ id, name })).toEqual({ full: name, short: name });
    // Sessions saved before the rename still read as the new short names.
    expect(spaceName({ id: "procurement", name: "Procurement & Inventory" })).toEqual({ full: "Procurement & Inventory", short: "Procurement" });
    expect(spaceName({ id: "operations", name: "Continued Ops" }).short).toBe("Operations");
    expect(spaceName({ id: "dodo", name: "Simulations" }).short).toBe("Simulations");
    expect(spaceName({ id: "operations", name: "Field crew" }).short).toBe("Field crew");
    expect(spaceName({ id: "custom", name: "Mine" }).short).toBe("Mine");
  });

  it("palette hints are short blurbs, never the agent-facing description", () => {
    expect(blurbOf({ title: "X", description: "A very long description for agents that goes on and on and on past the edge", blurb: "Short words" })).toBe("Short words");
    expect(blurbOf({ title: "ExoLoop", description: "ExoLoop." })).toBe("");
    expect(blurbOf({ title: "X", description: "A very long description for agents that goes on and on and on past the edge" })).toBe("");
    for (const p of [...catalog.pages, ...catalog.apps]) {
      const b = blurbOf(p as never);
      expect(b.split(/\s+/).length, p.title).toBeLessThanOrEqual(8);
      expect(b, p.title).not.toMatch(/→|InvenTree|NetSuite|Omegastar/);
    }
  });

  it("tab titles: a site by its path, the unit tail never cut, the code in the tooltip", () => {
    expect(webTitle("https://github.com/Exowatt-ExoDyne/omega-star/pulls")).toBe("Exowatt-ExoDyne/omega-star · GitHub");
    expect(webTitle("https://example.com/pricing")).toBe("pricing · example.com");
    expect(webTitle("https://example.com/d/1a2b3c")).toBe("example.com");
    expect(splitTail("Frame + brackets kit for P3 #0088")).toEqual({ lead: "Frame + brackets kit", tail: " for P3 #0088" });
    expect(splitTail("Inventory")).toEqual({ lead: "Inventory", tail: "" });
    const record = tabTitleFor({ title: "Record", page: { kind: "os.entity", params: { type: "lot" } } } as unknown as Tab);
    expect(record.title).not.toBe("Record");
    expect(record.title).toMatch(/…$/);
    expect(tabTitleFor({ title: "", page: { kind: "os.entity", params: {} } } as unknown as Tab).title).toBe("Find a record");
    expect(tabTitleFor({ title: "github.com", page: { kind: "web", params: { url: "https://github.com/Exowatt-ExoDyne/omega-star" } } } as unknown as Tab).title).toBe("Exowatt-ExoDyne/omega-star · GitHub");
    expect(tabTip({ title: "Frame kit · P3 #0088", lead: "Frame kit", tail: " · P3 #0088", code: "X04R1-E280" }, { from: "P3 #0088", space: "Manufacturing" })).toBe(
      "Frame kit · P3 #0088\nX04R1-E280\nOpened from P3 #0088\nManufacturing",
    );
  });

  it("menu icons: download, edit and trash draw their own glyphs, not the fallback circle", () => {
    const { container } = render(
      <>
        <Icon name="download" />
        <Icon name="edit" />
        <Icon name="trash" />
        <Icon name="no-such-icon" />
      </>,
    );
    const cls = [...container.querySelectorAll("svg")].map((s) => s.getAttribute("class") ?? "");
    expect(cls[0]).toMatch(/lucide-download/);
    expect(cls[1]).toMatch(/lucide-pencil/);
    expect(cls[2]).toMatch(/lucide-trash/);
    expect(cls[3]).toMatch(/lucide-circle/);
  });

  it("the copy-link key is written the kit's way", () => {
    expect(COPY_LINK_KEYS).toBe(shortcut("mod+shift+c"));
    expect(COPY_LINK_KEYS).not.toMatch(/Ctrl⇧/);
  });

  it("shortcuts follow the platform", () => {
    expect(comboText("mod+t", true)).toBe("⌘T");
    expect(comboText("mod+t", false)).toBe("Ctrl+T");
    expect(comboText("mod+1|mod+9", true)).toBe("⌘1 … ⌘9");
  });
});

describe("the live/offline pill", () => {
  const base: OsStatus = { serverUrl: "https://omegastar.exowatt.com", signedIn: true, account: null, via: "oauth", online: true, syncing: false, seq: 1, lastSyncAt: null, counts: {}, error: null };
  const now = Date.parse("2026-10-16T12:00:00Z");
  it("says nothing while the data is live or nobody is signed in", () => {
    expect(connectionState(base, now)).toBeNull();
    expect(connectionState({ ...base, syncing: true }, now)).toBeNull();
    expect(connectionState({ ...base, signedIn: false, online: false }, now)).toBeNull();
  });
  it("offline, reconnecting or a failed update in words; the host and error only in the tooltip", () => {
    const off = connectionState({ ...base, online: false, lastSyncAt: "2026-10-16T11:57:00Z", error: "fetch failed" }, now)!;
    expect(off.text).toBe("Offline · updated 3 min ago");
    expect(off.tone).toBe("warn");
    expect(off.tip).toMatch(/omegastar\.exowatt\.com/);
    expect(off.text).not.toMatch(/omegastar|fetch/);
    expect(connectionState({ ...base, online: false, syncing: true }, now)!.text).toBe("Reconnecting…");
    expect(connectionState({ ...base, error: "502" }, now)!.text).toBe("Couldn't update · nothing saved yet");
  });
});

describe("catalog icons", () => {
  it("every page, app, space and bookmark icon the catalog names is drawn (no empty-circle fallback)", () => {
    const named = [
      ...catalog.pages.map((p) => p.icon),
      ...catalog.apps.map((a) => a.icon),
      ...catalog.spaces.flatMap((s) => [s.icon, ...(s.bookmarks ?? []).map((b) => b.icon)]),
    ].filter((n): n is string => !!n);
    expect(named.filter((n) => !hasIcon(n))).toEqual([]);
  });
});
