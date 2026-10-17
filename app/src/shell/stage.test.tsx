// The stage's own states in people's words: a page that crashed (Try again / Close tab / Copy
// details, no raw error on screen), a tab whose page isn't here (Close tab, never a page kind in the
// sentence), an empty space (its bookmarks to start from), and the split divider by keyboard.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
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

const actions = (): Actions => ({ call: vi.fn(async () => null), palette: vi.fn(), newEasel: vi.fn(), openWeb: vi.fn(), settings: vi.fn() });

function withTab(kind: string, title: string, s: Session = initialSession(catalog)): Session {
  return apply(catalog, s, "tab_open", { page: { kind }, space: s.activeSpace, title } as never);
}

afterEach(() => {
  cleanup();
  h.boom = true;
});

describe("Stage", () => {
  it("a crashed page: plain words, Try again, Close tab, Copy details; the raw error stays off screen", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const a = actions();
    render(<Stage session={withTab("inventory.sheet", "Inventory")} actions={a} />);
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toMatch(/This page hit a problem/);
    expect(alert.textContent).toMatch(/Your other tabs are fine/);
    expect(alert.textContent).not.toMatch(/Cannot read|qty|stopped/);
    expect(screen.getByRole("button", { name: /Copy details/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close tab" }));
    expect(a.call).toHaveBeenCalledWith("tab_close", expect.objectContaining({ id: expect.any(String) }));
    h.boom = false;
    fireEvent.click(screen.getByRole("button", { name: /Try again/ }));
    expect(screen.getByText("Recovered")).toBeTruthy();
    spy.mockRestore();
  });

  it("a page this build doesn't have: says so in words, offers Close tab, keeps the page type in Details", () => {
    const a = actions();
    render(<Stage session={withTab("changewatch", "Old studio")} actions={a} />);
    expect(screen.getByRole("heading", { name: "This page isn't available here" })).toBeTruthy();
    expect(screen.getByText(/“Old studio” was removed in an update\./)).toBeTruthy();
    const details = document.querySelector("details.stage-details")!;
    expect(details.textContent).toMatch(/changewatch/);
    expect(details.hasAttribute("open")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Close tab" }));
    expect(a.call).toHaveBeenCalledWith("tab_close", expect.objectContaining({ id: expect.any(String) }));
  });

  it("an empty space: its name, a few of its bookmarks, and Open a page", () => {
    const s0 = initialSession(catalog);
    const sp = s0.spaces.find((x) => x.id === s0.activeSpace)!;
    const s = { ...s0, spaces: s0.spaces.map((x) => (x.id === sp.id ? { ...x, activeTab: null, split: null } : x)) } as Session;
    const a = actions();
    render(<Stage session={s} actions={a} />);
    expect(screen.getByRole("heading", { name: `Nothing open in ${sp.name}` })).toBeTruthy();
    const picks = document.querySelectorAll(".stage-picks .btn");
    expect(picks.length).toBeLessThanOrEqual(3);
    fireEvent.click(screen.getByRole("button", { name: /Open a page/ }));
    expect(a.palette).toHaveBeenCalledWith("open");
  });

  it("the split divider moves by keyboard in 5% steps, Home back to half; it says where it is", () => {
    let s = withTab("mfg.sheet", "Left page");
    const left = s.spaces.find((x) => x.id === s.activeSpace)!.activeTab!;
    s = withTab("mfg.sheet", "Right page", s);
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
    // Pane heads name the tabs in words, with Close the split.
    expect(screen.getAllByRole("button", { name: "Close the split" })).toHaveLength(2);
  });
});
