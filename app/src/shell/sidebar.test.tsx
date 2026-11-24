// The column, as a normal app's: who we are, Search, Home, the six spaces as an accordion (the one
// you're in open on its fixed pages, Dashboard first, then Recent), Activity and My Tuesday, and the
// account row at the very bottom. No pins, bookmarks, New tab or tab wording.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apply, initialSession } from "../omega/ops";
import { catalog, type Session } from "../omega";
import type { Actions } from "./actions";
import { Sidebar } from "./Sidebar";
import { __setAccountForTest } from "./account/state";
import { SIGNED_OUT } from "./account/api";
import { mirror, setDataBackend } from "../omega/data";
import { fakeData, signedInStatus } from "../omega/data/fake";
import { RECENT_LIMIT } from "./nav";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const sidebarCss = readFileSync(resolve(__dirname, "sidebar.css"), "utf8");

vi.mock("../pages/registry", () => ({ prefetchPage: () => {} }));

function setup(session = initialSession(catalog)) {
  const actions: Actions = { call: vi.fn(async () => null), palette: vi.fn(), settings: vi.fn() };
  const onRowMenu = vi.fn();
  const view = render(<Sidebar session={session} actions={actions} onRowMenu={onRowMenu} />);
  return { session, actions, onRowMenu, nav: view.container.querySelector("nav.sidebar")! };
}

const open = (s: Session, kind: string, params: Record<string, string> = {}, extra: object = {}) =>
  apply(catalog, s, "tab_open", { page: { kind, params }, space: s.activeSpace, ...extra } as never);
const select = (s: Session, space: string) => apply(catalog, s, "space_select", { id: space });
const unit = (n: number) => ({ type: "serial", id: `u-${n}` });
const navRows = (nav: Element) => [...nav.querySelectorAll<HTMLElement>(".space.open .space-pages > .nav-row")];

describe("Sidebar", () => {
  beforeEach(() => {
    mirror.dispose();
    setDataBackend(fakeData());
  });
  afterEach(() => {
    cleanup();
    __setAccountForTest(SIGNED_OUT, false);
    mirror.dispose();
    setDataBackend(null);
  });

  it("reads top to bottom: who we are, Search, Home, the six spaces, then Activity and My Tuesday, then the account", () => {
    const { actions, nav } = setup();
    expect(nav.querySelector(".side-top .side-id")?.textContent).toBe("Omega Star");
    const search = nav.querySelector<HTMLElement>(".field-button")!;
    expect(search.textContent).toMatch(/^Search/);
    fireEvent.click(search);
    expect(actions.palette).toHaveBeenCalledWith("switch");
    // Home first in the scroll area, then the spaces in lifecycle order (R&D and Simulations after a line).
    expect(nav.querySelector(".side-scroll .nav-row")?.textContent).toBe("Home");
    const spaces = [...nav.querySelectorAll<HTMLElement>(".space-row")];
    expect(spaces.map((r) => r.textContent)).toEqual(["Procurement", "Manufacturing", "Deployment", "Operations", "R&D", "Simulations"]);
    expect(nav.querySelector(".space.after-divider .space-row")?.textContent).toBe("R&D");
    // Only the space you're in is open.
    expect(spaces.map((r) => r.getAttribute("aria-expanded"))).toEqual(["true", "false", "false", "false", "false", "false"]);
    // The foot: Activity and My Tuesday, then the account row with Settings on its far right.
    const foot = nav.querySelector(".side-foot")!;
    expect([...foot.querySelectorAll(".nav-row")].map((r) => r.textContent)).toEqual(["Activity", "My Tuesday"]);
    expect(foot.lastElementChild?.className).toBe("account-row");
    const gear = screen.getByRole("button", { name: "Settings" });
    expect(foot.lastElementChild?.lastElementChild).toBe(gear);
    fireEvent.click(gear);
    expect(actions.settings).toHaveBeenCalled();
    // Signed out of Omegastar (the app gate normally prevents it): Omegastar's own sign-in.
    expect(within(foot.lastElementChild as HTMLElement).getByRole("button", { name: "Sign in with Google" })).toBeTruthy();
  });

  it("each space, open, lists its fixed pages from the catalog, Dashboard first", () => {
    const want: Record<string, string[]> = {
      procurement: ["Dashboard", "Inventory", "Inbound", "Purchase orders", "My Zip"],
      manufacturing: ["Dashboard", "Work orders", "CAD viewer"],
      deployment: ["Dashboard", "Transit", "Commission", "Sites", "Wiring & cables", "Timeline"],
      operations: ["Dashboard", "Faults & work", "EMS", "Fleet in 3D", "Site in 3D"],
      rnd: ["Dashboard", "Orb", "CAD viewer"],
      dodo: ["Dashboard", "Scenes", "Orb", "Canvas"],
    };
    for (const s of catalog.spaces) {
      const { nav } = setup(select(initialSession(catalog), s.id));
      const rows = navRows(nav);
      expect(rows.map((r) => r.textContent), s.id).toEqual(want[s.id]);
      expect(rows.length, s.id).toBeLessThanOrEqual(6);
      // A fresh space shows its Dashboard, lit as the page in front.
      expect(rows[0].getAttribute("aria-current"), s.id).toBe("page");
      cleanup();
    }
  });

  it("clicking a space opens its Dashboard; a page row reuses its tab, or opens it in this space the first time", () => {
    let s = initialSession(catalog);
    s = open(s, "inventory.sheet");
    const inv = s.spaces[0].activeTab!;
    s = apply(catalog, s, "tab_select", { id: s.spaces[0].tabs[0] });
    const { actions, nav } = setup(s);
    const call = actions.call as ReturnType<typeof vi.fn>;
    const mfg = s.spaces.find((x) => x.id === "manufacturing")!;
    fireEvent.click(within(nav as HTMLElement).getByRole("button", { name: "Manufacturing" }));
    expect(call).toHaveBeenLastCalledWith("tab_select", { id: mfg.tabs[0] });
    fireEvent.click(navRows(nav).find((r) => r.textContent === "Inventory")!);
    expect(call).toHaveBeenLastCalledWith("tab_select", { id: inv });
    fireEvent.click(navRows(nav).find((r) => r.textContent === "Inbound")!);
    expect(call).toHaveBeenLastCalledWith("tab_open", { page: { kind: "procurement.inbound" }, space: "procurement" });
    // Home and Activity open in the space you're in.
    fireEvent.click(within(nav as HTMLElement).getByRole("button", { name: "Activity" }));
    expect(call).toHaveBeenLastCalledWith("tab_open", { page: { kind: "changewatch" }, space: "procurement" });
  });

  it("Recent: hidden when nothing's open; then the space's records, newest first, at most five, each with ×", () => {
    const empty = setup();
    expect(empty.nav.querySelector(".recent")).toBeNull();
    expect(screen.queryByText("Recent")).toBeNull();
    cleanup();

    let s = initialSession(catalog);
    s = open(s, "inventory.sheet"); // a nav page: never Recent
    for (let n = 1; n <= 7; n++) s = open(s, "os.entity", unit(n), { title: `Unit ${n}` });
    s = apply(catalog, s, "tab_select", { id: s.spaces[0].tabs[0] }); // back to the Dashboard
    const { actions, nav } = setup(s);
    const recent = within(nav as HTMLElement).getByRole("group", { name: "Recent" });
    const rows = [...recent.querySelectorAll<HTMLElement>("[data-tab-id]")];
    expect(RECENT_LIMIT).toBe(5);
    expect(rows).toHaveLength(5);
    expect(rows.map((r) => s.tabsById[r.dataset.tabId!].title)).toEqual(["Unit 7", "Unit 6", "Unit 5", "Unit 4", "Unit 3"]);
    // × puts one away (closes the tab underneath); no "tab" in the words.
    fireEvent.click(within(recent).getAllByRole("button", { name: /Remove .* from Recent/ })[0]);
    expect(actions.call).toHaveBeenLastCalledWith("tab_close", { id: rows[0].dataset.tabId });
    expect(nav.textContent).not.toMatch(/\btabs?\b/i);
    // Another space's records aren't listed here.
    cleanup();
    const other = setup(select(s, "manufacturing"));
    expect(other.nav.querySelector(".recent")).toBeNull();
  });

  it("Recent never lists a page of the nav: opened again (with params, from anywhere) it is the one page; a stray copy stays hidden", () => {
    let s = select(initialSession(catalog), "deployment");
    s = open(s, "deploy.timeline");
    const timeline = s.spaces.find((x) => x.id === "deployment")!.activeTab!;
    // From Procurement, with a filter, as a page's link or omega.open would: Deployment's one Timeline.
    s = select(s, "procurement");
    s = apply(catalog, s, "tab_open", { page: { kind: "deploy.timeline", params: { site: "S1", stage: "install" } }, space: "procurement", parent: s.spaces[0].tabs[0] });
    expect(s.activeSpace).toBe("deployment");
    expect(s.spaces.find((x) => x.id === "deployment")!.activeTab).toBe(timeline);
    expect(s.spaces[0].tabs).toHaveLength(1);
    // An older session's (or an agent's tab_move's) second Timeline: not in Recent.
    s = apply(catalog, s, "tab_open", { page: { kind: "os.entity", params: unit(1) }, space: "procurement", title: "Unit 1" });
    const stray = s.spaces[0].activeTab!;
    s = structuredClone(s);
    s.tabsById[stray].page = { kind: "deploy.timeline", params: { site: "S2" } };
    s = apply(catalog, s, "tab_move", { id: stray, space: "deployment", index: 9 });
    s = select(s, "deployment");
    const { nav } = setup(s);
    expect(nav.querySelector(".recent")).toBeNull();
    expect(navRows(nav).filter((r) => r.textContent === "Timeline")).toHaveLength(1);
    // An easel (a canvas document of its own) is a record: it is listed.
    cleanup();
    s = apply(catalog, s, "tab_open", { page: { kind: "canvas", params: { doc: "c-1" } }, space: "deployment", title: "Site plan" });
    const again = setup(s);
    expect([...again.nav.querySelectorAll(".recent [data-tab-id]")].map((r) => r.textContent)).toEqual(["Site plan"]);
  });

  it("a record in front lights its row and the page it came from; Recent keys move, show and close", () => {
    let s = initialSession(catalog);
    s = open(s, "inventory.sheet");
    const inv = s.spaces[0].activeTab!;
    s = open(s, "os.entity", unit(1), { title: "Unit 1", parent: inv });
    s = open(s, "os.entity", unit(2), { title: "Unit 2", parent: s.spaces[0].activeTab });
    const front = s.spaces[0].activeTab!;
    const { actions, onRowMenu, nav } = setup(s);
    const rows = navRows(nav);
    const invRow = rows.find((r) => r.textContent === "Inventory")!;
    expect(invRow.classList.contains("via")).toBe(true);
    expect(rows.filter((r) => r.classList.contains("on"))).toHaveLength(0);
    const recent = within(nav as HTMLElement).getByRole("group", { name: "Recent" });
    const recs = [...recent.querySelectorAll<HTMLElement>("[data-tab-id]")];
    expect(recs.find((r) => r.classList.contains("on"))?.dataset.tabId).toBe(front);
    recs[0].focus();
    fireEvent.keyDown(recs[0], { key: "ArrowDown" });
    expect(document.activeElement).toBe(recs[1]);
    fireEvent.keyDown(recs[1], { key: "Enter" });
    expect(actions.call).toHaveBeenCalledWith("tab_select", { id: recs[1].dataset.tabId });
    fireEvent.keyDown(recs[1], { key: "Delete" });
    expect(actions.call).toHaveBeenCalledWith("tab_close", { id: recs[1].dataset.tabId });
    // Right-click: the row's menu (closable); a page row's menu isn't.
    fireEvent.contextMenu(recs[0]);
    expect(onRowMenu).toHaveBeenLastCalledWith(s.tabsById[recs[0].dataset.tabId!], expect.anything(), true);
    fireEvent.contextMenu(invRow);
    expect(onRowMenu).toHaveBeenLastCalledWith(s.tabsById[inv], expect.anything(), false);
  });

  it("on Home, Home is lit and the space stays open with none of its pages lit", () => {
    let s = initialSession(catalog);
    s = open(s, "exodyne.glance");
    const { nav } = setup(s);
    const home = within(nav as HTMLElement).getByRole("button", { name: "Home" });
    expect(home.getAttribute("aria-current")).toBe("page");
    expect(nav.querySelector(".space.open .space-row")?.textContent).toBe("Procurement");
    expect(navRows(nav).some((r) => r.classList.contains("on"))).toBe(false);
  });

  it("nothing of the browser is left: no pins, bookmarks, New tab, New canvas, space chips or drag", () => {
    const { nav } = setup();
    expect(nav.textContent).not.toMatch(/Pinned|Bookmarks|New tab|New canvas|Open tabs|Close all|Spaces/);
    expect(nav.querySelector(".spaces-manager, .space-chip, .pinned, .bm, .below-line, .today, [draggable='true']")).toBeNull();
    // Every row is a real button, and no button sits inside another.
    for (const b of nav.querySelectorAll("button")) expect(b.parentElement?.closest("button")).toBeNull();
    for (const sel of [".spaces-manager", ".space-chip", ".bm ", ".below-line", ".topbar", ".more-cue"]) expect(sidebarCss).not.toContain(sel);
  });

  it("signed in to Omegastar: the account row shows the person with the sync dot, one account widget, no sign-in", async () => {
    setDataBackend(fakeData({ status: signedInStatus(), mirror: { seq: 1, entities: {} } }));
    const { nav } = setup();
    const row = nav.querySelector(".side-foot .account-row")!;
    const who = await within(row as HTMLElement).findByRole("button", { name: /Account: Ada Lovelace, Up to date/ });
    expect(who.querySelector(".os-dot.live")).toBeTruthy();
    expect(row.querySelectorAll(".account-who, .os-pill, .account-signin")).toHaveLength(1);
    expect(row.textContent).not.toMatch(/Sign in|Google/);
  });
});
