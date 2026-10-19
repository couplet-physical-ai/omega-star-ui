// The stage's own states in people's words: a page that crashed (Try again / Close page / Copy
// details, no raw error on screen), a page that isn't here (Close page, never a page kind in the
// sentence), an empty space (its pages to start from), the split divider by keyboard, and the stage
// bar: where you are (Space › Page; a record adds ‹ Back and where it came from), Copy link, the agent.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apply, initialSession } from "../omega/ops";
import { catalog, type Session } from "../omega";
import type { Actions } from "./actions";

const h = vi.hoisted(() => ({ boom: true }));
vi.mock("../pages/registry", () => ({
  pages: {
    "inventory.sheet": () => {
      if (h.boom) throw new Error("Cannot read properties of undefined (reading 'qty')");
      return <p>Recovered</p>;
    },
    "mfg.sheet": () => <p>Fine page</p>,
  },
  prefetchPage: () => {},
}));

import { Stage } from "./Stage";

const actions = (): Actions => ({ call: vi.fn(async () => null), palette: vi.fn(), settings: vi.fn() });

function withTab(kind: string, title: string, s: Session = initialSession(catalog)): Session {
  return apply(catalog, s, "tab_open", { page: { kind }, space: s.activeSpace, title } as never);
}

afterEach(() => {
  cleanup();
  h.boom = true;
});

describe("Stage", () => {
  it("a crashed page: plain words, Try again, Close page, Copy details; the raw error stays off screen", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const a = actions();
    render(<Stage session={withTab("inventory.sheet", "Inventory")} actions={a} />);
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toMatch(/This page hit a problem/);
    expect(alert.textContent).toMatch(/The rest of Omega Star is fine/);
    expect(alert.textContent).not.toMatch(/Cannot read|qty|stopped/);
    expect(screen.getByRole("button", { name: /Copy details/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close page" }));
    expect(a.call).toHaveBeenCalledWith("tab_close", expect.objectContaining({ id: expect.any(String) }));
    h.boom = false;
    fireEvent.click(screen.getByRole("button", { name: /Try again/ }));
    expect(screen.getByText("Recovered")).toBeTruthy();
    spy.mockRestore();
  });

  it("a page this build doesn't have: says so in words, offers Close page, keeps the page type in Details", () => {
    const a = actions();
    render(<Stage session={withTab("changewatch", "Old studio")} actions={a} />);
    expect(screen.getByRole("heading", { name: "This page isn't available here" })).toBeTruthy();
    expect(screen.getByText(/“Old studio” was removed in an update\./)).toBeTruthy();
    const details = document.querySelector("details.stage-details")!;
    expect(details.textContent).toMatch(/changewatch/);
    expect(details.hasAttribute("open")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Close page" }));
    expect(a.call).toHaveBeenCalledWith("tab_close", expect.objectContaining({ id: expect.any(String) }));
  });

  it("an empty space: its name, its pages to start from, and Search", () => {
    const s0 = initialSession(catalog);
    const sp = s0.spaces.find((x) => x.id === s0.activeSpace)!;
    const s = { ...s0, spaces: s0.spaces.map((x) => (x.id === sp.id ? { ...x, activeTab: null, split: null } : x)) } as Session;
    const a = actions();
    render(<Stage session={s} actions={a} />);
    expect(screen.getByRole("heading", { name: `Nothing open in ${sp.name}` })).toBeTruthy();
    const picks = [...document.querySelectorAll<HTMLElement>(".stage-picks .btn")];
    expect(picks.map((p) => p.textContent?.trim())).toEqual(["Dashboard", "Inventory", "Inbound", "Purchase orders"]);
    fireEvent.click(picks[0]);
    expect(a.call).toHaveBeenCalledWith("tab_select", { id: sp.tabs[0] });
    fireEvent.click(screen.getByRole("button", { name: /Search/ }));
    expect(a.palette).toHaveBeenCalledWith("switch");
  });

  it("the split divider moves by keyboard in 5% steps, Home back to half; it says where it is", () => {
    // Two records (a nav page has one tab, so two of one would be the same page).
    let s = withTab("deploy.unit", "Left page");
    const left = s.spaces.find((x) => x.id === s.activeSpace)!.activeTab!;
    s = withTab("mfg.journey", "Right page", s);
    const right = s.spaces.find((x) => x.id === s.activeSpace)!.activeTab!;
    s = apply(catalog, s, "split_set", { space: s.activeSpace, left, right } as never);
    render(<Stage session={s} actions={actions()} />);
    const d = screen.getByRole("separator", { name: "Resize the split" });
    expect(d.tabIndex).toBe(0);
    expect(d.getAttribute("aria-valuenow")).toBe("50");
    act(() => void fireEvent.keyDown(d, { key: "ArrowLeft" }));
    expect(d.getAttribute("aria-valuenow")).toBe("45");
    for (let i = 0; i < 10; i++) act(() => void fireEvent.keyDown(d, { key: "ArrowLeft" }));
    expect(d.getAttribute("aria-valuenow")).toBe("20");
    act(() => void fireEvent.keyDown(d, { key: "Home" }));
    expect(d.getAttribute("aria-valuetext")).toBe("Left 50%");
    // Pane heads name the pages in words, with Close the split.
    expect(screen.getAllByRole("button", { name: "Close the split" })).toHaveLength(2);
  });

  describe("the stage bar", () => {
    const bar = () => document.querySelector<HTMLElement>(".stage-bar")!;
    const crumbs = () => [...bar().querySelectorAll(".crumb")].map((c) => c.textContent);

    it("a page: Space › Page, the space going to its Dashboard; never a heading", () => {
      const s = withTab("mfg.sheet", "Work orders", apply(catalog, initialSession(catalog), "space_select", { id: "manufacturing" }));
      const a = actions();
      render(<Stage session={s} actions={a} />);
      expect(crumbs()).toEqual(["Manufacturing", "Work orders"]);
      expect(within(bar()).queryByRole("button", { name: /Back/ })).toBeNull();
      expect(bar().querySelector("h1, h2, h3, [role=heading]")).toBeNull();
      fireEvent.click(within(bar()).getByRole("button", { name: "Manufacturing" }));
      const mfg = s.spaces.find((x) => x.id === "manufacturing")!;
      expect(a.call).toHaveBeenCalledWith("tab_select", { id: mfg.tabs[0] });
      // The Dashboard reads "Space › Dashboard".
      cleanup();
      render(<Stage session={apply(catalog, s, "tab_select", { id: mfg.tabs[0] })} actions={a} />);
      expect(crumbs()).toEqual(["Manufacturing", "Dashboard"]);
    });

    it("a record: ‹ Back · Space › the page it came from › the record; Back goes to that page", () => {
      let s = withTab("inventory.sheet", "Inventory");
      const inv = s.spaces[0].activeTab!;
      s = apply(catalog, s, "tab_open", { page: { kind: "os.entity", params: { type: "lot", id: "L-1" } }, space: s.activeSpace, parent: inv, title: "Lot L-1" } as never);
      const a = actions();
      render(<Stage session={s} actions={a} />);
      expect(crumbs()).toEqual(["Procurement", "Inventory", "Lot L-1"]);
      fireEvent.click(within(bar()).getByRole("button", { name: /Back/ }));
      expect(a.call).toHaveBeenCalledWith("tab_select", { id: inv });
      fireEvent.click(within(bar()).getByRole("button", { name: "Inventory" }));
      expect(a.call).toHaveBeenLastCalledWith("tab_select", { id: inv });
    });

    it("a global page is just its name; Copy link, and the agent toggle only when there is an agent", () => {
      const s = withTab("changewatch", "Activity");
      const toggle = vi.fn();
      render(<Stage session={s} actions={actions()} agent={{ open: true, toggle }} />);
      expect(crumbs()).toEqual(["Activity"]);
      expect(within(bar()).getByRole("button", { name: "Copy link" })).toBeTruthy();
      const agent = within(bar()).getByRole("button", { name: "Agent" });
      expect(agent.getAttribute("aria-pressed")).toBe("true");
      fireEvent.click(agent);
      expect(toggle).toHaveBeenCalled();
      cleanup();
      render(<Stage session={s} actions={actions()} />);
      expect(within(bar()).queryByRole("button", { name: "Agent" })).toBeNull();
    });
  });
});
