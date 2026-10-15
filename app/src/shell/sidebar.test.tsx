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

  it("the Spaces Manager lists every space as a row, the active one lit, names wrapping", () => {
    const { session, actions, nav } = setup();
    const sm = nav.querySelector(".side-foot .spaces-manager")!;
    expect(sm.getAttribute("aria-label")).toBe("Spaces Manager");
    const rows = [...sm.querySelectorAll(".space-row")];
    expect(rows.map((r) => r.textContent)).toEqual(session.spaces.map((s) => s.name));
    expect(rows.map((r) => r.getAttribute("aria-selected"))).toEqual(session.spaces.map((_, i) => String(i === 0)));
    expect(rows[0].querySelector("svg")).toBeTruthy(); // the space's icon, not a number
    expect(nav.querySelector(".chips, .chip, .space-title")).toBeNull();
    expect(nav.textContent).not.toMatch(/\b0\d\b/); // no "01", "02"… anywhere in the column
    fireEvent.click(rows[2]);
    expect(actions.call).toHaveBeenLastCalledWith("space_select", { id: session.spaces[2].id });
    // Spaces come from the catalog: no New space.
    expect(within(sm as HTMLElement).queryByText("New space")).toBeNull();
    expect(sm.querySelectorAll(".space-row")).toHaveLength(session.spaces.length);
    // Names wrap instead of being cut short with an ellipsis.
    const at = sidebarCss.indexOf(".tab.space-row .tt {");
    const rule = sidebarCss.slice(at, sidebarCss.indexOf("}", at));
    expect(rule).toMatch(/white-space: normal/);
    expect(rule).not.toMatch(/ellipsis|nowrap|line-clamp/);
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
    expect(within(row as HTMLElement).getByRole("button", { name: "Sign in with Exowatt" })).toBeTruthy();
  });

  it("signed in to Omegastar: the account row shows the person with the sync dot, one account widget, no sign-in", async () => {
    setDataBackend(fakeData({ status: signedInStatus(), mirror: { seq: 1, entities: {} } }));
    const { nav } = setup();
    const row = nav.querySelector(".side-foot .account-row")!;
    const who = await within(row as HTMLElement).findByRole("button", { name: /Account: Ada Lovelace, Live/ });
    expect(who.querySelector(".os-dot.live")).toBeTruthy();
    expect(row.querySelectorAll(".account-who, .os-pill, .account-signin")).toHaveLength(1);
    expect(row.textContent).not.toMatch(/Sign in|Google/);
  });

  it("sections run pinned → bookmarks (embeds, then sites) → the line with New Tab / New Easel → today", () => {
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
    // Under the hairline: New Tab opens the field, New Easel makes a canvas.
    const below = nav.querySelector(".below-line")!;
    expect([...below.querySelectorAll(".tab.quiet .tt")].map((t) => t.textContent)).toEqual(["New Tab", "New Easel"]);
    fireEvent.click(screen.getByRole("button", { name: /New Tab/ }));
    expect(actions.palette).toHaveBeenCalledWith("open");
    fireEvent.click(screen.getByRole("button", { name: /New Easel/ }));
    expect(actions.newEasel).toHaveBeenCalled();
    expect(nav.querySelector(".today")!.querySelectorAll(".tab")).toHaveLength(0);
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
});
