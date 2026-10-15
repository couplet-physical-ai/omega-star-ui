// The column: pinned pages as full-width rows, no New tab row, the space's name at the foot, and a
// two-finger swipe (horizontal wheel) across it moving one space per gesture.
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

  it("the Spaces Manager: the title alone (no number, no icon) over the chips, wrapping", () => {
    const { session, nav } = setup();
    const sp = session.spaces[0];
    expect(sp.name).toBe("Procurement & Inventory");
    expect(sp.lifecycle).toBe("01"); // kept in data, never drawn
    const sm = nav.querySelector(".side-foot .spaces-manager")!;
    expect(sm.getAttribute("aria-label")).toBe("Spaces Manager");
    const title = sm.querySelector(".space-title")!;
    expect(title.textContent).toBe("Procurement & Inventory");
    expect(title.children).toHaveLength(1);
    expect(title.querySelector("svg, .lifecycle, .space-glyph")).toBeNull();
    expect(sm.querySelector(".chips")).toBeTruthy();
    // The title is above the chips, in that order.
    expect([...sm.children].map((c) => c.className.split(" ")[0])).toEqual(["space-title", "chips"]);
    // No "01", "02"… anywhere in the column.
    expect(nav.textContent).not.toMatch(/\b0\d\b/);
    // It wraps instead of being cut short with an ellipsis.
    const rule = sidebarCss.slice(sidebarCss.indexOf(".space-title .name {"), sidebarCss.indexOf("}", sidebarCss.indexOf(".space-title .name {")));
    expect(rule).toMatch(/white-space: normal/);
    expect(rule).not.toMatch(/ellipsis|nowrap|line-clamp/);
  });

  it("the account row sits above the Spaces Manager, with Settings on its far right", () => {
    const { actions, nav } = setup();
    const foot = nav.querySelector(".side-foot")!;
    expect([...foot.children].map((c) => c.className)).toEqual(["account-row", "spaces-manager"]);
    const row = foot.querySelector(".account-row")!;
    const gear = screen.getByRole("button", { name: "Settings" });
    expect(row.lastElementChild).toBe(gear);
    expect(foot.querySelector(".spaces-manager [aria-label=Settings]")).toBeNull();
    fireEvent.click(gear);
    expect(actions.settings).toHaveBeenCalled();
    // In a browser (no Rust): signing in needs the desktop app.
    const sign = within(row as HTMLElement).getByRole("button", { name: /Sign in \(desktop app\)/ });
    expect((sign as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows pinned pages as rows, no New tab, and the space's name at the foot", () => {
    const { session, nav } = setup();
    const sp = session.spaces[0];
    const rows = nav.querySelectorAll(".pinned .tab.pin");
    expect(rows).toHaveLength(sp.pinned.length);
    expect([...rows].map((r) => r.textContent)).toEqual(sp.pinned.map((id) => session.tabsById[id].title));
    expect(screen.queryByText("New tab")).toBeNull();
    expect(nav.querySelector(".side-foot .space-title")?.textContent).toContain(sp.name);
    expect(nav.querySelector(".side-top .space-title")).toBeNull();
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
