// Locked nodes in Customize (CONTRACT §2, client side): what an admin's locked overlay hid is left out of my own
// Customize (no dimmed row, no Show), while what I hid myself stays listed; editing the org layout lists both.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Layout, OverlayOps } from "../layout/types";

// The server's resolver marks what a locked overlay hid; until it lands here, `org`'s hides stand in for that.
vi.mock("../layout/resolve", async (orig) => {
  const real = await orig<typeof import("../layout/resolve")>();
  const { findNode } = await import("./tree");
  const resolve = (base: Layout, overlays: readonly OverlayOps[]) => {
    const out = real.resolve(base, overlays);
    const locks = overlays.filter((o) => o.overlay === "org").flatMap((o) => o.ops);
    for (const op of locks) if (op.op === "hide") Object.assign(findNode(out.layout, op.target) ?? {}, { locked: true });
    return out;
  };
  return { ...real, resolve };
});
vi.mock("../../pages/registry", () => ({ prefetchPage: () => {} }));

import { catalog } from "../../omega";
import { mirror, setDataBackend } from "../../omega/data";
import { fakeData } from "../../omega/data/fake";
import { initialSession } from "../../omega/ops";
import type { Actions } from "../../shell/actions";
import { Sidebar } from "../../shell/Sidebar";
import { arrange, currentLayout } from "../layout/hooks";
import { layoutStore } from "../layout/store";
import { addablePages } from "./sidebar";
import { startCustomize, stopCustomize } from "./state";

const actions: Actions = { call: vi.fn(async () => null), palette: vi.fn(), settings: vi.fn() };
const rowTexts = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)].map((r) => r.closest(".cz-side")?.textContent ?? r.textContent);
const spaceRows = () => rowTexts(".space-row");
const pageRows = () => rowTexts(".space.open .space-pages .nav-row");

let undo: (() => void)[] = [];
beforeEach(() => {
  mirror.dispose();
  setDataBackend(fakeData());
  const procurement = catalog.spaces.find((s) => s.id === "procurement")!.nav.map((e) => e.kind);
  undo = [
    layoutStore.applyLocalOps("org", [{ op: "hide", target: "space:rnd" }, { op: "hide", target: `space:procurement/nav:${procurement[1]}` }]),
    layoutStore.applyLocalOps("me", [{ op: "hide", target: "space:dodo" }, { op: "hide", target: `space:procurement/nav:${procurement[2]}` }]),
  ];
});
afterEach(() => {
  cleanup();
  act(() => stopCustomize());
  undo.forEach((u) => u());
  mirror.dispose();
  setDataBackend(null);
});

describe("locked nodes while customizing", () => {
  it("my own Customize leaves out what an admin locked, and still lists (dimmed) what I hid myself", () => {
    const [, locked, mine] = catalog.spaces.find((s) => s.id === "procurement")!.nav.map((e) => catalog.pages.find((p) => p.kind === e.kind)!.title);
    act(() => startCustomize({ kind: "me" }));
    render(<Sidebar session={initialSession(catalog)} actions={actions} />);
    expect(spaceRows()).not.toContainEqual(expect.stringContaining("R&D"));
    expect(spaceRows()).toContainEqual(expect.stringMatching(/Simulations.*Hidden/));
    expect(pageRows()).not.toContainEqual(expect.stringContaining(locked));
    expect(pageRows()).toContainEqual(expect.stringMatching(new RegExp(`${mine}.*Hidden`)));
  });

  it("editing the org layout lists the locked ones too, so an admin can show them again", () => {
    act(() => startCustomize({ kind: "org" }));
    render(<Sidebar session={initialSession(catalog)} actions={actions} />);
    expect(spaceRows()).toContainEqual(expect.stringMatching(/R&D.*Hidden/));
  });

  it("+ Add page doesn't bring back a page an admin locked away in every place it's listed, in any parent", () => {
    const offered = () => addablePages(currentLayout(), "global").map((o) => o.page);
    act(() => startCustomize({ kind: "me" }));
    // inventory.sheet: its one row is locked. procurement.inbound: I hid it myself. orb.studio: still open in dodo.
    expect(offered()).not.toContain("inventory.sheet");
    expect(offered()).toEqual(expect.arrayContaining(["procurement.inbound", "orb.studio"]));
    // Locking its dodo row too: R&D (locked space) and dodo (locked row) both keep it away.
    undo.push(layoutStore.applyLocalOps("org", [{ op: "hide", target: "space:dodo/nav:orb.studio" }]));
    expect(offered()).not.toContain("orb.studio");
    act(() => startCustomize({ kind: "org" }));
    expect(offered()).toEqual(expect.arrayContaining(["inventory.sheet", "orb.studio"]));
  });

  it("a page's tabs and columns: a locked hidden one isn't kept for Customize, a plain hidden one is", () => {
    const tabs = [{ id: "a" }, { id: "b" }, { id: "c" }];
    act(() => startCustomize({ kind: "me" }));
    const out = arrange(tabs, [{ id: "a" }, { id: "b", hidden: true, locked: true }, { id: "c", hidden: true }], true);
    expect(out).toEqual([{ id: "a" }, { id: "c", hidden: true }]);
  });
});
