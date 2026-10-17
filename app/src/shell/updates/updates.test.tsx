// The update pill: its states from Rust's status, the labels and tooltips, the forced states for
// screenshots, Remind me later, the colour's contrast, and where it is drawn; and the signed feed's
// walk (204, offer → quiet download → staged → the click, a quiet 401, a failed check retried).
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { updatesApi, WEB_STATUS, type UpdateStatus } from "./api";
import {
  contrast, cueHelp, cueOf, cueTitle, failLine, force, forcedFromQuery, later, luminance, resetUpdatesForTests, setStatus, shownCue, unsnooze, updateInk,
} from "./state";
import { cleanNote, noteGroups, UpdateCorner, UpdatePillSlot, UpdateToolbarPill } from "./UpdatePill";
import { SWATCH } from "../spaceColors";

// The feed tests click as the desktop app does (the rest run as a browser).
const desktop = vi.hoisted(() => ({ on: false }));
vi.mock("../../omega", async (orig) => {
  const m = await orig<typeof import("../../omega")>();
  return {
    ...m,
    get isDesktop() {
      return desktop.on;
    },
  };
});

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

  it("never shows for a development build, unless Install release anyway was chosen", () => {
    const dev = { channel: "dev" as const, build: { channel: "dev" as const, sha: "9d3e7b1", commitTime: null, committedAt: null, branch: "mvp", run: null } };
    expect(cueOf(mac({ ...dev, available: true, latest: "0.3.0" }))).toBeNull();
    expect(cueOf(mac({ ...dev, available: true, latest: "0.3.0", phase: "ready", installed: "0.3.0" }))).toBeNull();
    expect(cueOf(mac({ ...dev, via: "feed", available: true, latest: "0.3.0", phase: "failed", failedStep: "install", error: "x" }))).toBeNull();
    // Asked for: the walk is the usual one.
    expect(cueOf(mac({ ...dev, overridden: true, via: "feed", available: true, latest: "0.3.0", phase: "ready", staged: "0.3.0" }))).toEqual({ kind: "ready", version: "0.3.0" });
  });

  it("says each state in Copper's words, adapted", () => {
    const v = "0.3.0";
    expect(cueTitle({ kind: "available", version: v })).toBe("Update Omega Star");
    expect(cueTitle({ kind: "available", version: v }, true)).toBe("Update");
    expect(cueTitle({ kind: "downloading", version: v, progress: null })).toBe("Updating…");
    expect(cueTitle({ kind: "downloading", version: v, progress: 0.427 })).toBe("Updating… 42%");
    expect(cueTitle({ kind: "downloading", version: v, progress: 0.427 }, true)).toBe("42%");
    expect(cueTitle({ kind: "ready", version: v })).toBe("Restart to update");
    expect(cueTitle({ kind: "installing", version: v })).toBe("Restarting…");
    expect(cueTitle({ kind: "failed", version: v, why: "w", swap: false })).toBe("Update failed · Retry");
    // The reason in words; no status codes or raw errors on the surface.
    const help = cueHelp({ kind: "failed", version: v, why: "Homebrew couldn't download it: the GitHub token was refused (401).", swap: false }, "0.2.0");
    expect(help).toBe("Couldn't download 0.3.0. GitHub didn't accept your sign-in. Click for options.");
    expect(failLine({ kind: "failed", version: v, why: "signature mismatch", swap: false })).toBe("Couldn't download 0.3.0. The download didn't pass its safety check.");
    expect(failLine({ kind: "failed", version: v, why: "pkexec was dismissed", swap: true })).toBe("Couldn't restart into 0.3.0. The install was cancelled.");
    expect(cueHelp({ kind: "available", version: v }, "0.2.0")).toBe("0.3.0 is ready to install (you have 0.2.0). Nothing restarts until you say so.");
    expect(cueHelp({ kind: "available", version: v }, "dev")).toContain("(you have a test build)");
  });

  it("What's New: GitHub's generated notes, cleaned and grouped as New / Fixed", () => {
    const notes = "## What's Changed\n* feat(shell): tab titles in words by @astherath in https://github.com/x/y/pull/1\n* fix(shell): the update menu is readable by @a in https://github.com/x/y/pull/2\n* Faster canvases\n\n**Full Changelog**: https://github.com/x/y/compare/a...b";
    expect(noteGroups(notes)).toEqual([
      { title: "New", items: ["Tab titles in words"] },
      { title: "Fixed", items: ["The update menu is readable"] },
      { title: "Other changes", items: ["Faster canvases"] },
    ]);
    expect(cleanNote("* fix: x by @a in https://g/1")).toBe("X");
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
    expect(screen.getByRole("button", { name: "Restart to update" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Restart to update" }));
    expect(screen.getByRole("button", { name: "Restarting…" })).toBeTruthy();
    act(() => void vi.advanceTimersByTime(2000));
    expect(screen.getByRole("button", { name: "Restart to update" })).toBeTruthy();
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

  it("right-click: the click's action, Remind me later and Settings…", () => {
    resetUpdatesForTests(mac({ available: true, latest: "0.3.0", notes: "## What's Changed\n* Updates in Settings" }));
    const open = vi.fn();
    addEventListener("omega:open-settings", open);
    render(<UpdatePillSlot color="orange" />);
    fireEvent.contextMenu(screen.getByRole("button", { name: "Update Omega Star" }));
    const items = screen.getAllByRole("menuitem").map((b) => b.textContent);
    expect(items).toEqual(["Update Omega Star", "What's new…", "Remind me later", "Settings…"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Settings…" }));
    expect((open.mock.calls[0][0] as CustomEvent).detail).toEqual({ section: "updates" });
    removeEventListener("omega:open-settings", open);
  });

  it("Remind me later hides this version until a newer one", () => {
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

/** What Rust's `updates` event carries through the feed's walk (crates/omega-update feed_tests.rs). */
const feed = (p: Partial<UpdateStatus> = {}): UpdateStatus =>
  mac({ platform: "linux", source: "unsupported", installed: null, brew: null, tapped: false, feed: true, via: "feed", ...p });
const offered = { available: true, latest: "0.3.0", notes: "* Faster canvases", pubDate: "2026-10-20T18:00:00Z" };

describe("the signed feed", () => {
  let restart: ReturnType<typeof vi.spyOn>;
  let install: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    desktop.on = true;
    restart = vi.spyOn(updatesApi, "restart").mockResolvedValue();
    install = vi.spyOn(updatesApi, "install").mockImplementation(async () => feed({ ...offered, phase: "installing" }));
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    desktop.on = false;
  });
  const pill = () => document.querySelector<HTMLButtonElement>(".upd-pill");

  it("up to date (204): no pill", () => {
    expect(cueOf(feed({ latest: "0.2.0", checkedAt: "2026-10-20T18:00:00Z" }))).toBeNull();
  });

  it("offer → downloading → staged: quiet until Restart to update, which only a click runs", () => {
    resetUpdatesForTests(feed({ phase: "checking" }));
    render(<UpdatePillSlot color="orange" />);
    expect(pill()).toBeNull();
    // The offer: Rust downloads it on its own, so there's nothing to click yet.
    act(() => setStatus(feed(offered)));
    expect(cueOf(feed(offered))).toBeNull();
    expect(pill()).toBeNull();
    act(() => setStatus(feed({ ...offered, phase: "installing", progress: 0.4, step: "Downloading…" })));
    expect(pill()).toBeNull();
    // Downloaded and verified.
    const staged = feed({ ...offered, phase: "ready", staged: "0.3.0" });
    expect(cueOf(staged)).toEqual({ kind: "ready", version: "0.3.0" });
    act(() => setStatus(staged));
    expect(pill()?.textContent).toBe("Restart to update");
    expect(pill()?.getAttribute("title")).toContain("0.3.0 is ready");
    expect(restart).not.toHaveBeenCalled();
    // The click.
    fireEvent.click(screen.getByRole("button", { name: "Restart to update" }));
    expect(restart).toHaveBeenCalledTimes(1);
    expect(install).not.toHaveBeenCalled();
    act(() => setStatus(feed({ ...offered, phase: "restarting", staged: "0.3.0" })));
    expect(pill()?.textContent).toBe("Restarting…");
  });

  it("a re-check that fails keeps the staged update ready", () => {
    expect(cueOf(feed({ ...offered, phase: "ready", staged: "0.3.0", failedStep: "check", error: "offline" }))).toEqual({ kind: "ready", version: "0.3.0" });
  });

  it("signed out (401 or no token): quiet — no pill, no error, no sign-in prompt", () => {
    const s = feed({ signedOut: true });
    expect(cueOf(s)).toBeNull();
    resetUpdatesForTests(s);
    render(<UpdatePillSlot color="orange" />);
    expect(pill()).toBeNull();
    expect(screen.queryByText(/sign in/i)).toBeNull();
  });

  it("a failed check shows nothing in the pill and the next tick recovers", () => {
    resetUpdatesForTests(feed({ phase: "failed", failedStep: "check", error: "Omegastar answered 502" }));
    render(<UpdatePillSlot color="orange" />);
    expect(pill()).toBeNull();
    act(() => setStatus(feed(offered)));
    expect(pill()).toBeNull();
    act(() => setStatus(feed({ ...offered, phase: "ready", staged: "0.3.0" })));
    expect(pill()?.textContent).toBe("Restart to update");
  });

  it("a failed update says why first; Retry downloads again (or retries the relaunch), Fix in Settings opens Updates", () => {
    const failed = feed({ ...offered, phase: "failed", failedStep: "install", error: "Couldn't download 0.3.0: signature mismatch" });
    expect(cueOf(failed)).toEqual({ kind: "failed", version: "0.3.0", why: "Couldn't download 0.3.0: signature mismatch", swap: false });
    resetUpdatesForTests(failed);
    render(<UpdatePillSlot color="orange" />);
    fireEvent.click(screen.getByRole("button", { name: "Update failed · Retry" }));
    expect(install).not.toHaveBeenCalled();
    const pop = screen.getByRole("dialog", { name: "Update failed" });
    expect(pop.textContent).toContain("Couldn't download 0.3.0. The download didn't pass its safety check.");
    fireEvent.click(within(pop).getByRole("button", { name: "Retry" }));
    expect(install).toHaveBeenCalledTimes(1);
    expect(restart).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
    const opened = vi.fn();
    addEventListener("omega:open-settings", (e) => opened((e as CustomEvent).detail), { once: true });
    fireEvent.click(screen.getByRole("button", { name: "Update failed · Retry" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Update failed" })).getByRole("button", { name: "Fix in Settings" }));
    expect(opened).toHaveBeenCalledWith({ section: "updates" });
    cleanup();
    resetUpdatesForTests(feed({ ...offered, phase: "failed", failedStep: "restart", staged: "0.3.0", error: "pkexec was dismissed" }));
    render(<UpdatePillSlot color="orange" />);
    fireEvent.click(screen.getByRole("button", { name: "Update failed · Retry" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Update failed" })).getByRole("button", { name: "Retry" }));
    expect(restart).toHaveBeenCalledTimes(1);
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
