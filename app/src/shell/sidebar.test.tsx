// The column: pinned pages as full-width rows, no New tab row, the Spaces Manager (every space as a
// row) above the account row, and a two-finger swipe (horizontal wheel) moving one space per gesture.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { initialSession } from "../omega/ops";
import { catalog } from "../omega";
import type { Actions } from "./actions";
import { Sidebar } from "./Sidebar";
import { __setAccountForTest } from "./account/state";
import { SIGNED_OUT } from "./account/api";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const sidebarCss = readFileSync(resolve(__dirname, "sidebar.css"), "utf8");

vi.mock("../pages/registry", () => ({ prefetchPage: () => {} }));

function setup() {
  const session = initialSession(catalog);
  const actions: Actions = { call: vi.fn(async () => null), palette: vi.fn(), newSpace: vi.fn(), settings: vi.fn() };
  const view = render(<Sidebar session={session} actions={actions} onContextMenu={() => {}} onSpaceMenu={() => {}} />);
  return { session, actions, nav: view.container.querySelector("nav.sidebar")! };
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
  afterEach(() => {
    cleanup();
    __setAccountForTest(SIGNED_OUT, false);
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
    // In a browser (no Rust): signing in needs the desktop app.
    const sign = within(row as HTMLElement).getByRole("button", { name: /Sign in \(desktop app\)/ });
    expect((sign as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows pinned pages as rows and no New tab row", () => {
    const { session, nav } = setup();
    const sp = session.spaces[0];
    const rows = nav.querySelectorAll(".pinned .tab.pin");
    expect(rows).toHaveLength(sp.pinned.length);
    expect([...rows].map((r) => r.textContent)).toEqual(sp.pinned.map((id) => session.tabsById[id].title));
    expect(screen.queryByText("New tab")).toBeNull();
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
