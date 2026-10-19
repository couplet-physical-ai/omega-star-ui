// R4b F1: the web app opening a shared canvas link (/app/c/{id}) says where it opens, never an empty
// board of the tab's own that looks like the shared one.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const who = vi.hoisted(() => ({ identity: null as null | { signedIn: boolean } }));
vi.mock("./identity", () => ({ useCanvasIdentity: () => who.identity, stableColor: () => "#123456" }));

import CanvasPage from "./CanvasPage";

const C1 = "0190a000-0000-7000-8000-0000000000c1";
const props = (params: Record<string, string>) => ({
  tab: { id: "t-1", page: { kind: "canvas", params }, title: "Canvas", parent: null, createdAt: "", lastSeen: "" },
  space: { id: "rnd", name: "R&D", icon: "flask", color: "purple" as const, lifecycle: null, pinned: [], tabs: [], activeTab: null, split: null, bookmarks: [] },
  setParams: vi.fn(),
  setTitle: vi.fn(),
  open: vi.fn(),
  visible: true,
});

afterEach(() => {
  cleanup();
  who.identity = null;
});

describe("a shared canvas where it can't open", () => {
  it("in a browser: opens in the desktop app (with its link), or start a board of your own", () => {
    const p = props({ canvas: C1 });
    render(<CanvasPage {...p} />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Shared canvas");
    expect(screen.getByText("This shared canvas opens in the Omega Star desktop app.")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/Close tab|this tab/i);
    expect(screen.getByRole("link", { name: "Open in the desktop app" }).getAttribute("href")).toBe(`omegastar://canvas/${C1}`);
    expect(document.body.textContent).not.toMatch(/Only in this tab|A blank canvas/);
    fireEvent.click(screen.getByRole("button", { name: "Start a board of your own" }));
    expect(p.setParams).toHaveBeenCalledWith({ canvas: "", join: "" });
  });

  it("in the desktop app, signed out: asks to sign in", () => {
    who.identity = { signedIn: false };
    render(<CanvasPage {...props({ canvas: C1 })} />);
    expect(screen.getByText("Sign in to open this shared canvas.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy();
  });
});
