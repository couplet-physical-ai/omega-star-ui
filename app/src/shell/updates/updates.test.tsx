// The update pill: its states from Rust's status, the labels and tooltips, the forced states for
// screenshots, Remind Me Later, the colour's contrast, and where it is drawn.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WEB_STATUS, type UpdateStatus } from "./api";
import {
  contrast, cueHelp, cueOf, cueTitle, force, forcedFromQuery, later, luminance, resetUpdatesForTests, shownCue, unsnooze, updateInk,
} from "./state";
import { UpdateCorner, UpdatePillSlot, UpdateToolbarPill } from "./UpdatePill";
import { SWATCH } from "../spaceColors";

const mac = (p: Partial<UpdateStatus> = {}): UpdateStatus => ({
  ...WEB_STATUS, platform: "macos", supported: true, current: "0.2.0", source: "cask", installed: "0.2.0", brew: "/opt/homebrew/bin/brew", tapped: true, ...p,
});

describe("cueOf", () => {
  it("is nothing when there's nothing to do, or no self-update here", () => {
    expect(cueOf(null)).toBeNull();
    expect(cueOf(WEB_STATUS)).toBeNull();
    expect(cueOf(mac())).toBeNull();
    expect(cueOf(mac({ platform: "linux", supported: false, available: true, latest: "0.3.0" }))).toBeNull();
  });

  it("walks available → downloading → ready → installing, and failed", () => {
    expect(cueOf(mac({ available: true, latest: "0.3.0" }))).toEqual({ kind: "available", version: "0.3.0" });
    expect(cueOf(mac({ available: true, latest: "0.3.0", phase: "installing", progress: 0.42 }))).toEqual({ kind: "downloading", version: "0.3.0", progress: 0.42 });
    expect(cueOf(mac({ available: true, latest: "0.3.0", phase: "ready", installed: "0.3.0" }))).toEqual({ kind: "ready", version: "0.3.0" });
    expect(cueOf(mac({ available: true, latest: "0.3.0", phase: "restarting", installed: "0.3.0" }))).toEqual({ kind: "installing", version: "0.3.0" });
    expect(cueOf(mac({ available: true, latest: "0.3.0", phase: "failed", failedStep: "install", error: "Error: 401" }))).toEqual({ kind: "failed", version: "0.3.0", why: "Error: 401", swap: false });
    expect(cueOf(mac({ available: true, latest: "0.3.0", phase: "failed", failedStep: "restart", error: "x" }))).toMatchObject({ kind: "failed", swap: true });
    // A failed re-check keeps the known update.
    expect(cueOf(mac({ available: true, latest: "0.3.0", phase: "failed", failedStep: "check", error: "offline" }))).toEqual({ kind: "available", version: "0.3.0" });
    // Installed in a terminal: only the restart is left.
    expect(cueOf(mac({ phase: "ready", installed: "0.3.0", latest: "0.3.0", available: true }))).toEqual({ kind: "ready", version: "0.3.0" });
  });

  it("says each state in Copper's words, adapted", () => {
    const v = "0.3.0";
    expect(cueTitle({ kind: "available", version: v })).toBe("Update Omega Star");
    expect(cueTitle({ kind: "available", version: v }, true)).toBe("Update");
    expect(cueTitle({ kind: "downloading", version: v, progress: null })).toBe("Updating…");
    expect(cueTitle({ kind: "downloading", version: v, progress: 0.427 })).toBe("Updating… 42%");
    expect(cueTitle({ kind: "downloading", version: v, progress: 0.427 }, true)).toBe("42%");
    expect(cueTitle({ kind: "ready", version: v })).toBe("Restart to Update");
    expect(cueTitle({ kind: "installing", version: v })).toBe("Restarting…");
    expect(cueTitle({ kind: "failed", version: v, why: "w", swap: false })).toBe("Retry Update");
    expect(cueHelp({ kind: "failed", version: v, why: "Error: the token was refused.", swap: false }, "0.2.0")).toContain("Error: the token was refused.");
    expect(cueHelp({ kind: "available", version: v }, "0.2.0")).toContain("you have 0.2.0");
  });
});

describe("forced states (screenshots)", () => {
  it("reads ?updatePill=…", () => {
    expect(forcedFromQuery("")).toBeNull();
    expect(forcedFromQuery("?updatePill=off")).toBeNull();
    expect(forcedFromQuery("?updatePill=ready&v=1.2.3")).toEqual({ kind: "ready", version: "1.2.3" });
    expect(forcedFromQuery("?updatePill=downloading&p=0.42")).toEqual({ kind: "downloading", version: "0.3.0", progress: 0.42 });
    expect(forcedFromQuery("?updatePill=downloading")).toMatchObject({ progress: null });
    expect(forcedFromQuery("?updatePill=failed&why=nope&swap=1")).toEqual({ kind: "failed", version: "0.3.0", why: "nope", swap: true });
    expect(forcedFromQuery("?updatePill=bogus")).toBeNull();
  });

  it("rehearses a forced click: a fake download, then ready", () => {
    vi.useFakeTimers();
    resetUpdatesForTests(WEB_STATUS);
    force({ kind: "available", version: "0.3.0" });
    render(<UpdatePillSlot color="orange" />);
    fireEvent.click(screen.getByRole("button", { name: "Update Omega Star" }));
    expect(screen.getByRole("button").dataset.state).toBe("downloading");
    act(() => void vi.advanceTimersByTime(3000));
    expect(screen.getByRole("button", { name: "Restart to Update" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Restart to Update" }));
    expect(screen.getByRole("button", { name: "Restarting…" })).toBeTruthy();
    act(() => void vi.advanceTimersByTime(2000));
    expect(screen.getByRole("button", { name: "Restart to Update" })).toBeTruthy();
    vi.useRealTimers();
  });
});

describe("the pill", () => {
  beforeEach(() => resetUpdatesForTests(mac({ available: true, latest: "0.3.0" })));
  afterEach(cleanup);

  it("is hidden when there's nothing to do", () => {
    resetUpdatesForTests(mac());
    const { container } = render(
      <>
        <UpdatePillSlot color="orange" />
        <UpdateToolbarPill color="orange" />
        <UpdateCorner color="orange" />
      </>,
    );
    expect(container.querySelector(".upd-pill")).toBeNull();
  });

  it("is wide in the sidebar, a capsule in the toolbar, a badge in the corner", () => {
    const { container } = render(
      <>
        <UpdatePillSlot color="blue" />
        <UpdateToolbarPill color="blue" />
        <UpdateCorner color="blue" />
      </>,
    );
    const pills = [...container.querySelectorAll(".upd-pill")];
    expect(pills.map((p) => [...p.classList].find((c) => ["wide", "compact", "corner"].includes(c)))).toEqual(["wide", "compact", "corner"]);
    expect(pills[0].textContent).toBe("Update Omega Star");
    expect(pills[1].textContent).toBe("Update");
    expect(pills[0].getAttribute("title")).toContain("0.3.0");
    // Space-hued and opaque.
    expect((pills[0] as HTMLElement).style.getPropertyValue("--upd-fill")).toMatch(/^#[0-9a-f]{6}$/);
  });

  it("right-click: the click's action, Remind Me Later and Settings…", () => {
    resetUpdatesForTests(mac({ available: true, latest: "0.3.0", notes: "## What's Changed\n* Updates in Settings" }));
    const open = vi.fn();
    addEventListener("omega:open-settings", open);
    render(<UpdatePillSlot color="orange" />);
    fireEvent.contextMenu(screen.getByRole("button", { name: "Update Omega Star" }));
    const items = screen.getAllByRole("menuitem").map((b) => b.textContent);
    expect(items).toEqual(["Update Omega Star", "What's New…", "Remind Me Later", "Settings…"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Settings…" }));
    expect((open.mock.calls[0][0] as CustomEvent).detail).toEqual({ section: "updates" });
    removeEventListener("omega:open-settings", open);
  });

  it("Remind Me Later hides this version until a newer one", () => {
    resetUpdatesForTests(mac({ available: true, latest: "0.3.0" }));
    force({ kind: "available", version: "0.3.0" });
    later();
    expect(shownCue()).toBeNull();
    force({ kind: "available", version: "0.3.1" });
    expect(shownCue()).toEqual({ kind: "available", version: "0.3.1" });
    force({ kind: "available", version: "0.3.0" });
    unsnooze();
    expect(shownCue()).not.toBeNull();
    // Rust's snooze (the desktop) counts too.
    force(null);
    resetUpdatesForTests(mac({ available: true, latest: "0.3.0", snoozed: "0.3.0" }));
    expect(shownCue()).toBeNull();
  });
});

describe("updateInk", () => {
  it("deepens every space colour until its words read at ≥ 4:1, light and dark", () => {
    for (const [name, hex] of Object.entries(SWATCH))
      for (const dark of [false, true]) {
        const ink = updateInk(hex, dark);
        const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number];
        const c = contrast(luminance(rgb(ink.fill)), luminance(rgb(ink.label)));
        expect(c, `${name} ${dark ? "dark" : "light"}: ${ink.fill} / ${ink.label}`).toBeGreaterThanOrEqual(4);
      }
  });
});
