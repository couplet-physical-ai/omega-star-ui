// Nav pages vs records, by every path a page can be opened: openNav (sidebar, breadcrumb,
// Dashboard links), tab_open (window.omega.open, ⌘K, MCP, deep links) and a page's own open().
import { describe, expect, it, vi } from "vitest";
import { apply, initialSession } from "../omega/ops";
import { catalog, type OpArgs, type Session } from "../omega";
import { navTabs, openNav, recentRecords, recordTabs } from "./nav";

const sp = (s: Session, id: string) => s.spaces.find((x) => x.id === id)!;
const kinds = (s: Session, id: string) => sp(s, id).tabs.map((t) => s.tabsById[t].page.kind);

/** A call that applies the op to `box.s`, as the shell's actions.call does. */
function caller(box: { s: Session }) {
  return vi.fn(async (op: string, args: unknown) => {
    box.s = apply(catalog, box.s, op as keyof OpArgs, args as never);
    return box.s;
  });
}

describe("nav", () => {
  it("openNav: bare, it shows the page as left; with params, exactly that view on the same tab", async () => {
    const box = { s: apply(catalog, initialSession(catalog), "space_select", { id: "operations" }) };
    const call = caller(box);
    await openNav(box.s, call, "ops.board", "operations", { kind: "fault", site: "S1", q: "pump" });
    const board = navTabs(box.s, sp(box.s, "operations")).get("ops.board")!;
    expect(board.page.params).toEqual({ kind: "fault", site: "S1", q: "pump" });
    // A Dashboard's "Open faults": the stage only, no stale site or search.
    await openNav(box.s, call, "ops.board", "operations", { stage: "open" });
    expect(box.s.tabsById[board.id].page.params).toEqual({ stage: "open" });
    expect(call).toHaveBeenLastCalledWith("tab_open", { page: { kind: "ops.board", params: { stage: "open" } }, space: "operations" });
    // The sidebar row: just shown, its view kept.
    await openNav(box.s, call, "ops.board", "operations");
    expect(call).toHaveBeenLastCalledWith("tab_select", { id: board.id });
    expect(box.s.tabsById[board.id].page.params).toEqual({ stage: "open" });
    expect(kinds(box.s, "operations")).toEqual(["space.home", "ops.board"]);
    expect(recordTabs(box.s, sp(box.s, "operations"))).toEqual([]);
  });

  it("a document of a nav page is a record, never the page's row: the Canvas row opens its own tab", async () => {
    let s = apply(catalog, initialSession(catalog), "tab_open", { page: { kind: "canvas", params: { doc: "c-1" } }, space: "dodo", title: "Plan" });
    s = apply(catalog, s, "tab_open", { page: { kind: "canvas", params: { join: "tok" } }, space: "dodo", title: "Shared board" });
    const dodo = () => sp(s, "dodo");
    expect(navTabs(s, dodo()).has("canvas")).toBe(false);
    expect(recentRecords(s, dodo()).map((t) => t.title)).toEqual(["Shared board", "Plan"]);
    const box = { s };
    await openNav(s, caller(box), "canvas", "dodo");
    s = box.s;
    const row = navTabs(s, dodo()).get("canvas")!;
    expect(row.page.params).toEqual({});
    expect(dodo().activeTab).toBe(row.id);
    expect(recentRecords(s, dodo())).toHaveLength(2);
    // Opened again from anywhere (⌘K, omega.open): that one tab.
    s = apply(catalog, s, "tab_open", { page: { kind: "canvas" }, space: "procurement" });
    expect(s.activeSpace).toBe("dodo");
    expect(kinds(s, "dodo").filter((k) => k === "canvas")).toHaveLength(3);
    expect(dodo().activeTab).toBe(row.id);
  });

  it("a record has one row: opened again from another page, ⌘K or a link, its tab is shown; an older session's copy stays out of Recent", () => {
    let s = apply(catalog, initialSession(catalog), "space_select", { id: "deployment" });
    const unit = { type: "serial", id: "u-3" };
    s = apply(catalog, s, "tab_open", { page: { kind: "os.entity", params: unit }, space: "deployment", title: "P3 #0003" });
    const first = sp(s, "deployment").activeTab!;
    s = apply(catalog, s, "tab_open", { page: { kind: "deploy.timeline" }, space: "deployment" });
    s = apply(catalog, s, "tab_open", { page: { kind: "os.entity", params: { ...unit } }, space: "deployment", parent: sp(s, "deployment").activeTab });
    expect(sp(s, "deployment").activeTab).toBe(first);
    expect(recentRecords(s, sp(s, "deployment")).map((t) => t.title)).toEqual(["P3 #0003"]);
    // A session from before this build may hold two: Recent lists one, the one in front if it's either.
    s = apply(catalog, s, "tab_open", { page: { kind: "os.entity", params: unit }, space: "deployment", title: "P3 #0003", new: true });
    const second = sp(s, "deployment").activeTab!;
    expect(second).not.toBe(first);
    expect(recentRecords(s, sp(s, "deployment")).map((t) => t.id)).toEqual([second]);
    s = apply(catalog, s, "tab_select", { id: first });
    expect(recentRecords(s, sp(s, "deployment")).map((t) => t.id)).toEqual([first]);
  });

  it("a CAD file stays a record beside the CAD viewer row; a stage on the row leaves the file alone", () => {
    let s = apply(catalog, initialSession(catalog), "tab_open", { page: { kind: "cad.viewer", params: { path: "/m/a.step" } }, space: "manufacturing" });
    const file = sp(s, "manufacturing").activeTab!;
    s = apply(catalog, s, "tab_open", { page: { kind: "cad.viewer", params: { stage: "" } }, space: "manufacturing" });
    const row = navTabs(s, sp(s, "manufacturing")).get("cad.viewer")!;
    expect(row.id).not.toBe(file);
    expect(s.tabsById[file].page.params).toEqual({ path: "/m/a.step" });
    expect(recordTabs(s, sp(s, "manufacturing")).map((t) => t.id)).toEqual([file]);
  });
});
