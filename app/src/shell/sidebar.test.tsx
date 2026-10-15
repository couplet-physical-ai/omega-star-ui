// The column: pinned pages as full-width rows, no New tab row, the space's name at the foot, and a
// two-finger swipe (horizontal wheel) across it moving one space per gesture.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { initialSession } from "../omega/ops";
import { catalog } from "../omega";
import type { Actions } from "./actions";
import { Sidebar } from "./Sidebar";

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
  afterEach(cleanup);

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
