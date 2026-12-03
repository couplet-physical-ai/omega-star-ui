// The phone drawer stays up while you drill down: a space (a row with children) opens in place and keeps
// the drawer; a leaf (a page, a record, Home) takes you there and closes it; the row buttons (…, ×) and a
// vertical scroll never close it; a sideways swipe toward the edge does.
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apply, initialSession } from "../omega/ops";
import { catalog, type Session } from "../omega";
import type { Actions } from "./actions";
import { Sidebar } from "./Sidebar";
import { mirror, setDataBackend } from "../omega/data";
import { fakeData } from "../omega/data/fake";

vi.mock("../pages/registry", () => ({ prefetchPage: () => {} }));

function setup(session: Session = initialSession(catalog)) {
  const actions: Actions = { call: vi.fn(async () => null), palette: vi.fn(), settings: vi.fn() };
  const close = vi.fn();
  const view = render(<Sidebar session={session} actions={actions} onRowMenu={vi.fn()} drawer onCloseDrawer={close} />);
  return { actions, close, nav: view.container.querySelector<HTMLElement>("nav.sidebar")! };
}
const withRecord = (s: Session) => apply(catalog, s, "tab_open", { page: { kind: "os.entity", params: { type: "serial", id: "u-1" } }, space: s.activeSpace, title: "Unit 1" } as never);

describe("phone drawer navigation", () => {
  beforeEach(() => {
    mirror.dispose();
    setDataBackend(fakeData());
  });
  afterEach(() => {
    cleanup();
    mirror.dispose();
    setDataBackend(null);
  });

  it("tapping a space opens it and keeps the drawer up", () => {
    const { actions, close, nav } = setup();
    const manufacturing = [...nav.querySelectorAll<HTMLElement>(".space-row")].find((r) => r.textContent === "Manufacturing")!;
    fireEvent.click(manufacturing);
    expect(actions.call).toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
  });

  it("tapping a page (a leaf) goes there and closes the drawer", () => {
    const { actions, close, nav } = setup();
    fireEvent.click(nav.querySelector<HTMLElement>(".space.open .space-pages > .nav-row")!);
    expect(actions.call).toHaveBeenCalled();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("Home and the foot rows are leaves too", () => {
    const { close, nav } = setup();
    fireEvent.click(nav.querySelector<HTMLElement>(".side-scroll .nav-row")!);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("a Recent record closes it; its … and × buttons don't", () => {
    const { close, nav } = setup(withRecord(initialSession(catalog)));
    const row = nav.querySelector<HTMLElement>(".recent-row")!;
    fireEvent.click(row.querySelector<HTMLElement>(".tx")!);
    fireEvent.click(row.querySelector<HTMLElement>(".row-more")!);
    expect(close).not.toHaveBeenCalled();
    fireEvent.click(row.querySelector<HTMLElement>(".tab")!);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("Search and the Apps/Docs switch don't close it", () => {
    const { close, nav } = setup();
    fireEvent.click(nav.querySelector<HTMLElement>(".field-button")!);
    nav.querySelectorAll<HTMLElement>(".h-seg-btn").forEach((b) => fireEvent.click(b));
    expect(close).not.toHaveBeenCalled();
  });

  it("a sideways swipe toward the edge closes it; a vertical scroll doesn't", () => {
    const { close, nav } = setup();
    fireEvent.touchStart(nav, { touches: [{ clientX: 300, clientY: 400 }] });
    fireEvent.touchEnd(nav, { changedTouches: [{ clientX: 290, clientY: 150 }] });
    expect(close).not.toHaveBeenCalled();
    fireEvent.touchStart(nav, { touches: [{ clientX: 300, clientY: 400 }] });
    fireEvent.touchEnd(nav, { changedTouches: [{ clientX: 150, clientY: 420 }] });
    expect(close).toHaveBeenCalledTimes(1);
  });
});
