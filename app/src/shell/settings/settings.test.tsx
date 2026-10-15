// The Settings window: the rail's groups and order, deep links by id or alias, search, and the
// Updates and Appearance sections.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { extensions, type ExtSettingsSection } from "../extensions";
import { groupSections, matchSections, resolveSection, SettingsDialog, SETTINGS_GROUPS } from "./SettingsDialog";
import { UpdatesSection, ago, firstNote, latestLine } from "./UpdatesSection";
import { updatesApi, WEB_STATUS, type LatestInfo, type UpdateStatus } from "../updates/api";
import { resetUpdatesForTests } from "../updates/state";
import { glassAlpha, grainImage, sideMix } from "../appearance";

beforeAll(async () => {
  await import("./index");
});
afterEach(cleanup);

const mac = (p: Partial<UpdateStatus> = {}): UpdateStatus => ({
  ...WEB_STATUS, platform: "macos", supported: true, current: "0.2.0", source: "cask", installed: "0.2.0", brew: "/opt/homebrew/bin/brew", tapped: true,
  checkedAt: new Date().toISOString(), logFile: "/Users/x/Library/Logs/com.exowatt.omegastar/update.log", ...p,
});

describe("the rail", () => {
  it("groups sections like Copper's, in order", () => {
    const groups = groupSections(extensions.sections);
    expect(groups.map((g) => g.group)).toEqual([...SETTINGS_GROUPS]);
    expect(groups.map((g) => g.sections.map((s) => s.id))).toEqual([
      ["account", "look", "keyboard", "tabs"],
      ["connections", "passwords"],
      ["intelligence", "agents", "jev"],
      ["updates", "about"],
    ]);
    for (const s of extensions.sections) {
      expect(s.icon, s.id).toBeTruthy();
      expect(s.blurb, s.id).toBeTruthy();
    }
  });

  it("puts an ungrouped or unknown group after the known ones", () => {
    const x = (id: string, order: number, group?: string): ExtSettingsSection => ({ id, title: id, order, group, component: () => null });
    expect(groupSections([x("b", 2), x("a", 1, "Later"), x("c", 1, "General")]).map((g) => [g.group, g.sections.map((s) => s.id)])).toEqual([
      ["General", ["c"]],
      ["Later", ["a"]],
      ["More", ["b"]],
    ]);
  });

  it("opens by id or alias", () => {
    const all = extensions.sections;
    expect(resolveSection(all, "connections")?.title).toBe("Connections");
    expect(resolveSection(all, "appearance")?.id).toBe("look");
    expect(resolveSection(all, "Updates")?.id).toBe("updates");
    expect(resolveSection(all, "nope")).toBeUndefined();
  });

  it("searches titles, blurbs and other words", () => {
    const ids = (q: string) => matchSections(extensions.sections, q).map((s) => s.id);
    expect(ids("homebrew")).toEqual(["updates"]);
    expect(ids("glass")).toEqual(["look"]);
    expect(ids("mcp")).toContain("agents");
    expect(ids("dark mode")).toEqual(["look"]);
    expect(ids("")).toHaveLength(extensions.sections.length);
  });
});

describe("the dialog", () => {
  it("deep-links, switches sections and filters the rail", () => {
    resetUpdatesForTests(WEB_STATUS);
    render(<SettingsDialog onClose={() => {}} initial="connections" />);
    const rail = screen.getByRole("tablist", { name: "Settings sections" });
    expect(within(rail).getByRole("tab", { selected: true }).textContent).toBe("Connections");
    expect(screen.getByRole("heading", { level: 2, name: "Connections" })).toBeTruthy();
    expect(within(rail).getByText("AI & agents")).toBeTruthy();
    fireEvent.click(within(rail).getByRole("tab", { name: "Updates" }));
    expect(screen.getByRole("heading", { level: 2, name: "Updates" })).toBeTruthy();
    expect(screen.getByText("Updates are for the desktop app")).toBeTruthy();
    fireEvent.change(screen.getByRole("searchbox", { name: "Search settings" }), { target: { value: "theme" } });
    expect(within(rail).getAllByRole("tab").map((t) => t.textContent)).toEqual(["Appearance"]);
    expect(screen.getByRole("heading", { level: 2, name: "Appearance" })).toBeTruthy();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "zzz" } });
    expect(screen.getByText(/Nothing matches/)).toBeTruthy();
  });

  it("walks the rail with the arrow keys", () => {
    render(<SettingsDialog onClose={() => {}} initial="look" />);
    const rail = screen.getByRole("tablist");
    fireEvent.keyDown(rail, { key: "ArrowDown" });
    expect(within(rail).getByRole("tab", { selected: true }).textContent).toBe("Keyboard");
    fireEvent.keyDown(rail, { key: "ArrowUp" });
    fireEvent.keyDown(rail, { key: "ArrowUp" });
    expect(within(rail).getByRole("tab", { selected: true }).textContent).toBe("Account");
    fireEvent.keyDown(rail, { key: "ArrowUp" });
    expect(within(rail).getByRole("tab", { selected: true }).textContent).toBe("About");
  });
});

describe("Settings › Updates", () => {
  const show = (s: UpdateStatus) => {
    resetUpdatesForTests(s);
    return render(<UpdatesSection />);
  };

  const feed = (p: Partial<UpdateStatus> = {}) => mac({ feed: true, via: "feed", ...p });

  it("a build without the feed (dev, Linux) doesn't update itself", () => {
    show(mac({ platform: "linux", supported: false, source: "unsupported" }));
    expect(screen.getByText(/doesn't update itself/)).toBeTruthy();
    expect((screen.getByRole("switch", { name: "Check for updates automatically" }) as HTMLInputElement).disabled).toBe(true);
  });

  it("up to date, from the cask", () => {
    show(mac());
    expect(screen.getByText("You have Omega Star 0.2.0")).toBeTruthy();
    expect(screen.getByText(/Up to date · checked just now/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Check now" })).toBeTruthy();
    expect(screen.getByText(/The Homebrew cask omega-star \(0.2.0\)/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Set up Homebrew updates" })).toBeNull();
  });

  it("Homebrew: available → Install; installing → progress; ready → Relaunch to Update; failed → Retry and Open log", () => {
    const v = show(mac({ available: true, latest: "0.3.0", notes: "## What's Changed\n* Updates in Settings by @x in https://github.com/a/b/pull/1" }));
    expect(screen.getByText("Omega Star 0.3.0 is available")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Install" })).toBeTruthy();
    expect(screen.getByText("Updates in Settings")).toBeTruthy();
    v.unmount();
    show(mac({ available: true, latest: "0.3.0", phase: "installing", progress: 0.5, step: "Downloading…" })).unmount();
    show(mac({ available: true, latest: "0.3.0", phase: "ready", installed: "0.3.0" }));
    expect(screen.getByRole("button", { name: "Relaunch to Update" })).toBeTruthy();
    cleanup();
    show(mac({ available: true, latest: "0.3.0", phase: "failed", failedStep: "install", error: "Error: Download failed: 401" }));
    expect(screen.getByText("Couldn't update to Omega Star 0.3.0")).toBeTruthy();
    expect(screen.getByText("Error: Download failed: 401")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retry Update" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Open log" }).length).toBeGreaterThan(0);
  });

  it("a manual copy shows how to switch to the cask", () => {
    show(mac({ source: "manual", installed: null, tapped: false }));
    expect(screen.getByText("You have Omega Star 0.2.0 · not from Homebrew")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Set up Homebrew updates" })).toBeTruthy();
    expect(screen.getByText("brew tap Exowatt-ExoDyne/omega-star && brew install --cask --force omega-star")).toBeTruthy();
  });

  it("the feed: downloads in the background (with progress here), then Relaunch to Update", () => {
    const v = show(feed({ available: true, latest: "0.3.0" }));
    expect(screen.getByText("Omega Star 0.3.0 is available")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Download now" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Install" })).toBeNull();
    expect(screen.getByText(/Omegastar's signed update feed/)).toBeTruthy();
    v.unmount();
    const d = show(feed({ available: true, latest: "0.3.0", phase: "installing", progress: 0.5 }));
    expect(screen.getByText("Downloading Omega Star 0.3.0")).toBeTruthy();
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("50");
    d.unmount();
    show(feed({ available: true, latest: "0.3.0", phase: "ready", staged: "0.3.0" }));
    expect(screen.getByText("Omega Star 0.3.0 is ready")).toBeTruthy();
    expect(screen.getByText("Omega Star 0.3.0 is downloaded and ready")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Relaunch to Update" })).toBeTruthy();
    // A dmg copy updates through the feed: no nudge to switch to Homebrew.
    cleanup();
    show(feed({ source: "manual", installed: null, tapped: false }));
    expect(screen.queryByRole("button", { name: "Set up Homebrew updates" })).toBeNull();
    expect(screen.getByText(/the signed feed keeps it current/)).toBeTruthy();
  });

  it("signed out: says why it didn't check, never asks to sign in", () => {
    show(feed({ signedOut: true, checkedAt: null }));
    expect(screen.getByText(/Not checked — the update feed is for signed-in Omegastar accounts/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /sign in/i })).toBeNull();
  });

  it("a failed check says so and that it tries again", () => {
    show(feed({ phase: "failed", failedStep: "check", error: "Omegastar answered 502", checkedAt: null }));
    expect(screen.getByText("Couldn't check: Omegastar answered 502")).toBeTruthy();
    expect(screen.getByText(/it tries again at the next check/)).toBeTruthy();
  });

  it("Latest release: version, date, notes, and Download of this computer's installer", async () => {
    const info: LatestInfo = {
      platformKey: "darwin-aarch64",
      signedOut: false,
      error: null,
      release: { version: "0.3.0", pub_date: "2026-10-20T18:00:00Z", notes: "* Faster canvases", platforms: {}, installers: {} },
      installer: { file: "omega-star-0.3.0-macos-arm64.dmg", url: "https://x/dl", sha256: "ab".repeat(32), size: 48_200_000 },
    };
    vi.spyOn(updatesApi, "latest").mockResolvedValue(info);
    const dl = vi.spyOn(updatesApi, "downloadInstaller").mockResolvedValue({
      path: "/Users/x/Downloads/omega-star-0.3.0-macos-arm64.dmg", file: "omega-star-0.3.0-macos-arm64.dmg", version: "0.3.0", sha256: "ab".repeat(32), size: 48_200_000,
    });
    show(feed());
    expect(await screen.findByText("Omega Star 0.3.0")).toBeTruthy();
    expect(screen.getByText(/Faster canvases/)).toBeTruthy();
    expect(screen.getByText("omega-star-0.3.0-macos-arm64.dmg · 48.2 MB")).toBeTruthy();
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Download" })));
    expect(dl).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("Saved omega-star-0.3.0-macos-arm64.dmg")).toBeTruthy();
    expect(screen.getByText(/SHA-256 checked/)).toBeTruthy();
    vi.restoreAllMocks();
  });

  it("Latest release while signed out or before the bucket is set up", async () => {
    vi.spyOn(updatesApi, "latest").mockResolvedValue({ platformKey: "linux-x86_64", release: null, installer: null, signedOut: true, error: null });
    const v = show(feed());
    expect(await screen.findByText("The release list is for signed-in Omegastar accounts.")).toBeTruthy();
    v.unmount();
    vi.spyOn(updatesApi, "latest").mockResolvedValue({ platformKey: "linux-x86_64", release: null, installer: null, signedOut: false, error: "Updates aren't set up on this Omegastar yet" });
    show(feed());
    expect(await screen.findByText("Updates aren't set up on this Omegastar yet")).toBeTruthy();
    vi.restoreAllMocks();
  });

  it("words", () => {
    const now = Date.parse("2026-10-15T12:00:00Z");
    expect(ago(null)).toBe("never");
    expect(ago("2026-10-15T11:59:50Z", now)).toBe("just now");
    expect(ago("2026-10-15T11:00:00Z", now)).toBe("1 hour ago");
    expect(ago("2026-10-14T10:00:00Z", now)).toBe("yesterday");
    expect(latestLine(mac({ phase: "checking" }))).toBe("Checking…");
    expect(latestLine(mac({ checkedAt: null }))).toBe("Not checked yet");
    expect(latestLine(mac({ available: true, latest: "0.3.0", error: "offline", failedStep: "check" }))).toBe("Omega Star 0.3.0 is out · couldn't check again just now");
    expect(latestLine(mac({ available: true, latest: "0.3.0", staged: "0.3.0", phase: "ready" }))).toBe("Omega Star 0.3.0 is downloaded and ready");
    expect(latestLine(mac({ phase: "failed", error: "offline", failedStep: "check" }))).toBe("Couldn't check: offline");
    expect(firstNote("## What's Changed\n* Desktop: Deployment by @astherath in https://github.com/x/y/pull/11\n\n**Full Changelog**: …")).toBe("Desktop: Deployment");
  });
});

describe("appearance math", () => {
  it("the space colour, glass and grain", () => {
    expect(sideMix(50, false)).toBe(7);
    expect(sideMix(50, true)).toBe(5.5);
    expect(sideMix(0, false)).toBe(0);
    expect(sideMix(100, false)).toBe(30);
    expect(glassAlpha(0)).toBe(0.25);
    expect(glassAlpha(100)).toBe(0.95);
    expect(grainImage(0)).toBe("none");
    expect(grainImage(40)).toMatch(/^url\("data:image\/svg\+xml;utf8,/);
  });

  it("the Appearance section offers every option", async () => {
    const { LookSection } = await import("./LookSection");
    await act(async () => void render(<LookSection />));
    for (const name of ["Theme", "Density", "Text size", "Corners"]) expect(screen.getByRole("radiogroup", { name })).toBeTruthy();
    for (const name of ["Glass tint", "Space colour", "Tone", "Grain", "Sidebar width"]) expect(screen.getByRole("slider", { name })).toBeTruthy();
    // Glass is for the macOS desktop app; in a test (a browser) it is off and says so.
    expect((screen.getByRole("switch", { name: "Glass" }) as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByRole("switch", { name: "Reduce motion" })).toBeTruthy();
  });
});
