import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apply, initialSession } from "../../omega/ops";
import { catalog } from "../../omega";
import { TabSwitcherSheet } from "./TabSwitcherSheet";

afterEach(cleanup);

function fixture() {
  let session = initialSession(catalog);
  session = apply(catalog, session, "tab_open", {
    page: { kind: "mfg.sheet" },
    space: "manufacturing",
    title: "Work orders",
  } as never);
  return apply(catalog, session, "space_select", { id: "manufacturing" });
}

function renderSheet() {
  const session = fixture();
  const actions = { onClose: vi.fn(), onSelect: vi.fn(), onCloseTab: vi.fn(), onNewTab: vi.fn() };
  render(<TabSwitcherSheet session={session} {...actions} />);
  return { session, actions };
}

describe("TabSwitcherSheet", () => {
  it("lists open tabs by space, including tabs outside the current space", () => {
    const { session } = renderSheet();
    const dialog = screen.getByRole("dialog", { name: /Open tabs/ });
    const tab = Object.values(session.tabsById).find((item) => item.title === "Work orders");
    expect(within(dialog).getByRole("region", { name: "Manufacturing tabs" })).toBeTruthy();
    expect(dialog.querySelector(`[data-tab-id="${tab?.id}"] .phone-tab-select`)).toBeTruthy();
    expect(within(dialog).getAllByRole("region").length).toBeGreaterThan(1);
  });

  it("selects a tab when its row is chosen", () => {
    const { session, actions } = renderSheet();
    const tab = Object.values(session.tabsById).find((item) => item.title === "Work orders");
    expect(tab).toBeTruthy();
    const select = screen.getByRole("dialog", { name: /Open tabs/ }).querySelector(`[data-tab-id="${tab!.id}"] .phone-tab-select`);
    expect(select).toBeTruthy();
    fireEvent.click(select!);
    expect(actions.onSelect).toHaveBeenCalledWith(tab!.id);
    expect(actions.onClose).not.toHaveBeenCalled();
  });

  it("closes an individual tab without selecting it, or starts a new tab", () => {
    const { session, actions } = renderSheet();
    const tab = Object.values(session.tabsById).find((item) => item.title === "Work orders");
    expect(tab).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close Work orders" }));
    expect(actions.onCloseTab).toHaveBeenCalledWith(tab!.id);
    expect(actions.onSelect).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "New tab" }));
    expect(actions.onNewTab).toHaveBeenCalledTimes(1);
  });
});
