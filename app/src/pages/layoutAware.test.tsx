// T-12b: converted pages follow a layout built by hand (ops applied directly): tabs and columns reorder,
// hide and rename; a hidden tab the URL asks for falls back to the first one shown.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import type { Layout, LayoutNode } from "../platform/layout/types";

const over = vi.hoisted(() => ({ layout: null as Layout | null }));
/** Sets the hand-built layout and has the layout store resolve again (it caches its snapshot). */
const use = (l: Layout | null) => ((over.layout = l), layoutStore.recompute());
vi.mock("../platform/layout/base", async (orig) => {
  const real = await orig<typeof import("../platform/layout/base")>();
  return { ...real, builtinBase: () => over.layout ?? real.builtinBase() };
});

import { builtinBase } from "../platform/layout/base";
import { layoutStore } from "../platform/layout/store";
import { clearQueries, mirror, OsError, setDataBackend } from "../omega/data";
import { fakeData, signedInStatus } from "../omega/data/fake";
import OpsBoard from "./ops/OpsBoard";
import InventoryPage from "./sheets/InventoryPage";
import { inventoryMirror } from "./sheets/live/fixtures";
import { ada, fault, ncr, site } from "./ops/testRows";
import type { PageProps } from "./types";

/** The base with the children at `page/section` replaced: the ops a person's layout would apply. */
function withChildren(page: string, section: string, children: LayoutNode[]): Layout {
  const base = builtinBase();
  const p = base.pages[page];
  const sections = p.sections.map((s) => (s.id === section ? { ...s, children } : s));
  return { ...base, pages: { ...base.pages, [page]: { ...p, sections } } };
}

function props(kind: string, params: Record<string, string> = {}): PageProps {
  return {
    tab: { id: "t-1", page: { kind, params }, title: kind, parent: null, createdAt: "", lastSeen: "" },
    space: { id: "operations", name: "Operations", icon: "activity", color: "green", pinned: [], tabs: [], activeTab: null, split: null, bookmarks: [] },
    setParams: vi.fn(),
    setTitle: vi.fn(),
    open: vi.fn(),
    visible: true,
  } as unknown as PageProps;
}

const tabNames = (group: string) => [...within(screen.getByRole("group", { name: group })).getAllByRole("button")].map((b) => b.textContent?.replace(/\d+$/, ""));
const headers = async () => (await screen.findAllByRole("columnheader")).map((h) => h.textContent);

beforeEach(() => {
  use(null);
  mirror.dispose();
  clearQueries();
});
afterEach(() => {
  cleanup();
  mirror.dispose();
  setDataBackend(null);
  use(null);
});

describe("ops.board tabs (useTabs)", () => {
  beforeEach(() => {
    const entities = { sites: [site("s1", "SITE-A")], faults: [fault("f1", { title: "Cracked lens" })], ncrs: [ncr("n1", { title: "Bad lot" })], tuesday_links: [], people: [ada] };
    const fake = fakeData({ status: signedInStatus({ account: { email: ada.email, name: ada.name, personId: ada.id } }), mirror: { seq: 1, entities } });
    fake.onQuery = (path) => {
      if (path === "/tuesday/status") return { enabled: true, identity: "service", tuesday_web_url: "https://tuesday.test" };
      throw new OsError("no route", 404);
    };
    setDataBackend(fake);
  });

  it("the base layout keeps the code's tabs", async () => {
    render(<OpsBoard {...props("ops.board")} />);
    await screen.findByText("Cracked lens");
    expect(tabNames("Kind")).toEqual(["Faults", "NCRs", "Tasks"]);
  });

  it("reorders, hides and renames tabs; a hidden tab in the URL shows the first visible one", async () => {
    use(withChildren("ops.board", "board", [
      { id: "ncr", kind: "tab", title: "Quality" },
      { id: "fault", kind: "tab", hidden: true },
      { id: "tuesday", kind: "tab" },
    ]));
    render(<OpsBoard {...props("ops.board", { kind: "fault" })} />);
    await screen.findByText("Bad lot");
    expect(tabNames("Kind")).toEqual(["Quality", "Tasks"]);
    expect(screen.queryByText("Cracked lens")).toBeNull();
    expect(screen.getByRole("button", { name: /^Quality/ }).getAttribute("aria-pressed")).toBe("true");
  });
});

describe("inventory.sheet columns (useColumns)", () => {
  beforeEach(() => setDataBackend(fakeData({ status: signedInStatus(), mirror: inventoryMirror() })));

  it("the base layout keeps the code's columns", async () => {
    render(<InventoryPage {...props("inventory.sheet")} />);
    expect(await headers()).toEqual(["Part", "On hand", "Where", "Status", "Updated"]);
  });

  it("reorders, hides and renames columns; columns the layout doesn't name follow", async () => {
    use(withChildren("inventory.sheet", "stock", [
      { id: "qty", kind: "column", title: "Qty" },
      { id: "part", kind: "column" },
      { id: "where", kind: "column", hidden: true },
    ]));
    render(<InventoryPage {...props("inventory.sheet")} />);
    expect(await headers()).toEqual(["Qty", "Part", "Status", "Updated"]);
  });

  it("hiding the filters section drops the stage strip, the stock stays", async () => {
    const base = builtinBase();
    const page = base.pages["inventory.sheet"];
    use({ ...base, pages: { ...base.pages, "inventory.sheet": { ...page, sections: page.sections.map((s) => (s.id === "filters" ? { ...s, hidden: true } : s)) } } });
    render(<InventoryPage {...props("inventory.sheet")} />);
    expect(await headers()).toHaveLength(5);
    expect(screen.queryByRole("group", { name: "Stock status" })).toBeNull();
  });
});
