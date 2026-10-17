// The column: pinned pages as full-width rows, Bookmarks (the space's pages, then live sites), the
// hairline with Copper's New Tab / New Easel rows under it, today's tabs, the Spaces Manager (every
// space as a row) above the account row, and a two-finger swipe (horizontal wheel) moving one space
// per gesture.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apply, initialSession } from "../omega/ops";
import { catalog } from "../omega";
import type { Actions } from "./actions";
import { Sidebar } from "./Sidebar";
import { UndoToast } from "./UndoToast";
import { __setAccountForTest } from "./account/state";
import { SIGNED_OUT } from "./account/api";
import { mirror, setDataBackend } from "../omega/data";
import { fakeData, signedInStatus } from "../omega/data/fake";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const sidebarCss = readFileSync(resolve(__dirname, "sidebar.css"), "utf8");

vi.mock("../pages/registry", () => ({ prefetchPage: () => {} }));

function setup(session = initialSession(catalog)) {
  const actions: Actions = { call: vi.fn(async () => null), palette: vi.fn(), newEasel: vi.fn(), openWeb: vi.fn(), settings: vi.fn() };
  const onBookmarkMenu = vi.fn();
  const view = render(<Sidebar session={session} actions={actions} onContextMenu={() => {}} onSpaceMenu={() => {}} onBookmarkMenu={onBookmarkMenu} />);
  return { session, actions, onBookmarkMenu, nav: view.container.querySelector("nav.sidebar")! };
}

/** One gesture: `n` wheel events 16 ms apart (fake timeStamps), as a trackpad sends with momentum. */
function swipe(nav: Element, dx: number, n: number, start: number) {
  for (let i = 0; i < n; i++) {
    const e = new WheelEvent("wheel", { deltaX: dx, deltaY: 0, bubbles: true });
    Object.defineProperty(e, "timeStamp", { value: start + i * 16 });
    fireEvent(nav, e);
  }
}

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

  it("Spaces is one row of chips: every space's icon; the one you're in named at the top; keys and the menu work", () => {
    const { session, actions, nav } = setup();
    const sm = nav.querySelector(".side-foot .spaces-manager")!;
    expect(sm.getAttribute("role")).toBe("tablist");
    expect(sm.getAttribute("aria-label")).toBe("Spaces");
    const chips = [...sm.querySelectorAll<HTMLElement>(".space-chip")];
    // Each chip is named for screen readers and tooltips by the space's full name.
    expect(chips.map((r) => r.getAttribute("aria-label"))).toEqual(session.spaces.map((s) => s.name));
    expect(chips.map((r) => r.getAttribute("aria-selected"))).toEqual(session.spaces.map((_, i) => String(i === 0)));
    // Every chip is an icon (equal widths, nothing truncated); the space's name is at the top of the column.
    expect(chips.filter((c) => c.querySelector(".tt")).length).toBe(0);
    expect(chips.every((c) => c.querySelector("svg"))).toBe(true);
    const top = nav.querySelector(".side-top .side-space")!;
    expect(top.getAttribute("aria-haspopup")).toBe("menu");
    expect(top.textContent).toBe("Procurement");
    expect(nav.textContent).not.toMatch(/\b0\d\b/); // no "01", "02"… anywhere in the column
    fireEvent.click(chips[2]);
    expect(actions.call).toHaveBeenLastCalledWith("space_select", { id: session.spaces[2].id });
    // ← → move along the row and switch.
    fireEvent.keyDown(chips[0], { key: "ArrowRight" });
    expect(actions.call).toHaveBeenLastCalledWith("space_select", { id: session.spaces[1].id });
    // Spaces come from the catalog: no New space.
    expect(within(sm as HTMLElement).queryByText("New space")).toBeNull();
    expect(sm.querySelectorAll(".space-chip")).toHaveLength(session.spaces.length);
    // One row, never a tall list of rows.
    const at = sidebarCss.indexOf(".spaces-manager {");
    expect(sidebarCss.slice(at, sidebarCss.indexOf("}", at))).toMatch(/flex-direction: row/);
  });

  it("the account row is at the very bottom, under the Spaces Manager, with Settings on its far right", () => {
    const { actions, nav } = setup();
    const foot = nav.querySelector(".side-foot")!;
    expect([...foot.children].map((c) => c.className)).toEqual(["spaces-manager", "account-row"]);
    const row = foot.querySelector(".account-row")!;
    const gear = screen.getByRole("button", { name: "Settings" });
    expect(row.lastElementChild).toBe(gear);
    fireEvent.click(gear);
    expect(actions.settings).toHaveBeenCalled();
    // Signed out of Omegastar (the app gate normally prevents it): Omegastar's own sign-in.
    expect(within(row as HTMLElement).getByRole("button", { name: "Sign in with Google" })).toBeTruthy();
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

  it("sections run pinned → bookmarks (embeds, then sites) → the line with New tab / New canvas → open tabs", () => {
    const { session, actions, nav } = setup();
    const sp = session.spaces[0];
    const body = nav.querySelector(".side-body")!;
    expect([...body.children].map((c) => c.className)).toEqual(["field-button", "side-scroll"]);
    // The list sits centred in a scroller (auto margins), growing outward as it gets longer.
    const list = body.querySelector(".side-scroll > .side-list")!;
    expect([...list.children].map((c) => c.className)).toEqual(["pinned", "bookmarks", "below-line", "today"]);
    expect(sidebarCss).toMatch(/\.side-list \{ margin-block: auto;/);
    // Pinned: just Overview (Slack, Gmail and Calendar are no longer pinned in every space).
    const pins = nav.querySelectorAll(".pinned .tab.pin");
    expect(pins).toHaveLength(sp.pinned.length);
    expect([...pins].map((r) => r.textContent)).toEqual(["Overview"]);
    // Bookmarks: the space's own pages first, then at least five live sites.
    const bms = [...nav.querySelectorAll(".bookmarks .tab.bm")];
    expect(bms).toHaveLength(sp.bookmarks.length);
    expect(bms.map((b) => b.textContent)).toEqual(sp.bookmarks.map((b) => b.title));
    const kinds = bms.map((b) => (b.classList.contains("site") ? "site" : "embed"));
    const firstSite = kinds.indexOf("site");
    expect(firstSite).toBeGreaterThan(0);
    expect(kinds.slice(firstSite).every((k) => k === "site")).toBe(true);
    expect(kinds.filter((k) => k === "site").length).toBeGreaterThanOrEqual(5);
    expect(nav.querySelector(".bookmarks .side-label")!.textContent).toBe("Bookmarks");
    // Under the hairline: New tab opens the field, New canvas makes a canvas (one word for it everywhere).
    const below = nav.querySelector(".below-line")!;
    expect([...below.querySelectorAll(".tab.quiet .tt")].map((t) => t.textContent)).toEqual(["New tab", "New canvas"]);
    fireEvent.click(screen.getByRole("button", { name: /New tab/ }));
    expect(actions.palette).toHaveBeenCalledWith("open");
    fireEvent.click(screen.getByRole("button", { name: /New canvas/ }));
    expect(actions.newEasel).toHaveBeenCalled();
    expect(nav.textContent).not.toMatch(/easel/i);
    // No open tabs: no "Open tabs" heading either.
    expect(nav.querySelector(".today")!.querySelectorAll(".tab")).toHaveLength(0);
    expect(nav.querySelector(".today-label")).toBeNull();
  });

  it("a bookmark row opens its one tab, lights up when that tab is in front, and has a menu", () => {
    const s0 = initialSession(catalog);
    const sp0 = s0.spaces[0];
    const bm = sp0.bookmarks[0];
    const s1 = apply(catalog, s0, "bookmark_open", { id: bm.id, space: sp0.id });
    const { session, actions, onBookmarkMenu, nav } = setup(s1);
    const sp = session.spaces[0];
    const row = nav.querySelector(`.bookmarks .tab.bm[data-bookmark="${bm.id}"]`)!;
    expect(row.classList.contains("on")).toBe(true);
    expect(row.getAttribute("aria-current")).toBe("page");
    // The tab it opened sits in today's tabs, once.
    const todayRows = [...nav.querySelectorAll(".today .tab")];
    expect(todayRows).toHaveLength(1);
    expect(todayRows[0].textContent).toContain(bm.title);
    expect(session.tabsById[sp.tabs[0]].bookmark).toBe(bm.id);
    fireEvent.click(row);
    expect(actions.call).toHaveBeenLastCalledWith("bookmark_open", { id: bm.id, space: sp.id });
    fireEvent.contextMenu(row);
    expect(onBookmarkMenu).toHaveBeenCalledWith(bm, sp.id, expect.anything());
    // A site row shows its address in the tooltip; a web tab's favicon replaces the icon once known.
    const site = sp.bookmarks.find((b) => b.page.kind === "web")!;
    expect(nav.querySelector(`[data-bookmark="${site.id}"]`)!.getAttribute("title")).toContain(site.page.params!.url);
    const s2a = apply(catalog, s1, "tab_open", { page: { kind: "web", params: { url: "https://example.com/" } }, space: sp.id, pinned: true, activate: false });
    const pinnedSite = s2a.spaces[0].pinned[s2a.spaces[0].pinned.length - 1];
    const s2 = apply(catalog, s2a, "tab_update", { id: pinnedSite, params: { favicon: "https://example.com/favicon.ico" } });
    cleanup();
    const again = setup(s2);
    const pinRows = [...again.nav.querySelectorAll(".pinned .tab.pin")];
    expect(pinRows[pinRows.length - 1].querySelector("img.favicon")?.getAttribute("src")).toBe("https://example.com/favicon.ico");
  });

  it("a second swipe during the first one's momentum switches again (no waiting for it to die down)", () => {
    const { session, actions, nav } = setup();
    // Swipe 1: the finger (deltas growing), then seconds of momentum (deltas shrinking).
    const finger = [2, 5, 9, 14, 20, 26, 30];
    const momentum = Array.from({ length: 120 }, (_, i) => Math.max(1, Math.round(30 * 0.97 ** i)));
    let t = 1000;
    const send = (ds: number[]) => ds.forEach((d) => {
      const e = new WheelEvent("wheel", { deltaX: d, deltaY: 0, bubbles: true });
      Object.defineProperty(e, "timeStamp", { value: (t += 16) });
      fireEvent(nav, e);
    });
    send([...finger, ...momentum.slice(0, 40)]);
    expect(actions.call).toHaveBeenCalledTimes(1);
    expect(actions.call).toHaveBeenLastCalledWith("space_select", { id: session.spaces[1].id });
    // Swipe 2 starts while the tail is still coming: deltas grow again.
    send(finger);
    expect(actions.call).toHaveBeenCalledTimes(2);
    // Its momentum alone doesn't switch a third time.
    send(momentum);
    expect(actions.call).toHaveBeenCalledTimes(2);
    // A click ends the gesture too, so the next swipe counts at once.
    fireEvent.pointerDown(nav);
    send([4, 8]);
    send([30, 30]);
    expect(actions.call).toHaveBeenCalledTimes(3);
  });

  it("a horizontal swipe moves one space per gesture, and vertical scrolling doesn't", () => {
    const { session, actions, nav } = setup();
    swipe(nav, 12, 40, 1000);
    expect(actions.call).toHaveBeenCalledTimes(1);
    expect(actions.call).toHaveBeenLastCalledWith("space_select", { id: session.spaces[1].id });
    // From the first space there is no previous one.
    swipe(nav, -12, 40, 5000);
    expect(actions.call).toHaveBeenCalledTimes(1);
    act(() => {
      const e = new WheelEvent("wheel", { deltaX: 30, deltaY: 200, bubbles: true });
      Object.defineProperty(e, "timeStamp", { value: 9000 });
      fireEvent(nav, e);
    });
    expect(actions.call).toHaveBeenCalledTimes(1);
  });

  it("open tabs: labelled with a count, arrows move between rows, Return shows, Delete closes, Close all can be undone", () => {
    vi.useFakeTimers();
    let s = initialSession(catalog);
    const sp = s.spaces.find((x) => x.id === s.activeSpace)!;
    for (const kind of ["inventory.sheet", "mfg.sheet", "changewatch"]) s = apply(catalog, s, "tab_open", { page: { kind }, space: sp.id } as never);
    const { actions } = setup(s);
    render(<UndoToast />);
    const group = screen.getByRole("group", { name: "Open tabs" });
    expect(group.querySelector(".side-count")?.textContent).toBe("3");
    const rows = [...group.querySelectorAll<HTMLElement>("[data-tab-id]")];
    expect(rows).toHaveLength(3);
    // The tab in front is the one Tab lands on.
    expect(rows.filter((r) => r.tabIndex === 0)).toHaveLength(1);
    rows[0].focus();
    fireEvent.keyDown(rows[0], { key: "ArrowDown" });
    expect(document.activeElement).toBe(rows[1]);
    fireEvent.keyDown(rows[1], { key: "Enter" });
    expect(actions.call).toHaveBeenCalledWith("tab_select", { id: rows[1].dataset.tabId });
    fireEvent.keyDown(rows[1], { key: "Delete" });
    expect(actions.call).toHaveBeenCalledWith("tab_close", { id: rows[1].dataset.tabId });

    (actions.call as ReturnType<typeof vi.fn>).mockClear();
    fireEvent.click(within(group).getByRole("button", { name: "Close all" }));
    expect(screen.getByRole("status").textContent).toMatch(/Closed 3 tabs/);
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    vi.useRealTimers();
  });

  it("bookmarks fold away and stay folded for that space", () => {
    localStorage.removeItem("omega.sidebar.bookmarksFolded");
    setup();
    const fold = screen.getByRole("button", { name: /Bookmarks/ });
    expect(fold.getAttribute("aria-expanded")).toBe("true");
    const list = screen.getByRole("list", { name: "Bookmarks" });
    expect(list.querySelectorAll(".tab.bm").length).toBeGreaterThan(1);
    fireEvent.click(fold);
    expect(fold.getAttribute("aria-expanded")).toBe("false");
    // Folded: only the bookmark whose tab is in front (if any) stays, with the count on the label.
    expect(list.querySelectorAll(".tab.bm").length).toBeLessThanOrEqual(1);
    expect(fold.querySelector(".side-count")).toBeTruthy();
    cleanup();
    setup();
    expect(screen.getByRole("button", { name: /Bookmarks/ }).getAttribute("aria-expanded")).toBe("false");
    localStorage.removeItem("omega.sidebar.bookmarksFolded");
  });

  it("pinned rows get a Pinned heading once there is more than the space's Overview", () => {
    let s = initialSession(catalog);
    const sp = s.spaces.find((x) => x.id === s.activeSpace)!;
    const one = sp.pinned.length;
    setup(s);
    const group = () => screen.queryByRole("group", { name: "Pinned" });
    if (one <= 1) expect(group()?.querySelector(".pinned-label") ?? null).toBeNull();
    cleanup();
    s = apply(catalog, s, "tab_open", { page: { kind: "inventory.sheet" }, space: sp.id, pinned: true } as never);
    s = apply(catalog, s, "tab_open", { page: { kind: "mfg.sheet" }, space: sp.id, pinned: true } as never);
    setup(s);
    expect(group()!.querySelector(".pinned-label")?.textContent).toBe("Pinned");
  });
});
