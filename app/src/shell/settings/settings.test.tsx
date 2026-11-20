// The Settings window: the rail's groups and order, deep links by id or alias, search, and the
// Updates and Appearance sections.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { extensions, type ExtSettingsSection } from "../extensions";
import { groupSections, matchSections, resolveSection, SettingsDialog, SETTINGS_GROUPS } from "./SettingsDialog";
import { UpdatesSection, ago, anywayConfirm, buildLabel, buildTip, day, devLine, firstNote, latestLine, lineagePhrase } from "./UpdatesSection";
import { AboutSection } from "./AboutSection";
import { updatesApi, WEB_STATUS, type BuildInfo, type LatestInfo, type UpdateStatus } from "../updates/api";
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
  it("groups sections plainly: General, Advanced, Omega Star; nothing about tabs, pins, bookmarks or browsing", () => {
    const groups = groupSections(extensions.sections);
    expect(groups.map((g) => g.group)).toEqual([...SETTINGS_GROUPS]);
    expect(groups.map((g) => g.sections.map((s) => s.id))).toEqual([
      ["account", "look", "layout", "keyboard"],
      ["connections", "passwords", "intelligence", "agents", "jev"],
      ["plugins", "updates", "about"],
    ]);
    const browserish = /\b(tabs?|pins?|pinned|bookmarks?|top bar|address bar|url bar|browsing|web tabs?)\b/i;
    for (const s of extensions.sections) {
      expect(s.icon, s.id).toBeTruthy();
      expect(s.blurb, s.id).toBeTruthy();
      expect(`${s.title} ${s.blurb} ${s.lede ?? ""}`, s.id).not.toMatch(browserish);
    }
    // The old Recent and Links sections' ids still open where their rows went.
    expect(resolveSection(extensions.sections, "tabs")?.id).toBe("look");
    expect(resolveSection(extensions.sections, "links")?.id).toBe("about");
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
    expect(within(rail).getByText("Advanced")).toBeTruthy();
    fireEvent.click(within(rail).getByRole("tab", { name: "Updates" }));
    expect(screen.getByRole("heading", { level: 2, name: "Updates" })).toBeTruthy();
    expect(screen.getByText(/^You have Omega Star \d/)).toBeTruthy();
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
    expect(within(rail).getByRole("tab", { selected: true }).textContent).toBe("Layout");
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

  it("Homebrew: available → Install; installing → progress; ready → Restart to update; failed → Retry and Open log", () => {
    const v = show(mac({ available: true, latest: "0.3.0", notes: "## What's Changed\n* Updates in Settings by @x in https://github.com/a/b/pull/1" }));
    expect(screen.getByText("Omega Star 0.3.0 is available")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Install" })).toBeTruthy();
    expect(screen.getByText("Updates in Settings")).toBeTruthy();
    v.unmount();
    show(mac({ available: true, latest: "0.3.0", phase: "installing", progress: 0.5, step: "Downloading…" })).unmount();
    show(mac({ available: true, latest: "0.3.0", phase: "ready", installed: "0.3.0" }));
    expect(screen.getByRole("button", { name: "Restart to update" })).toBeTruthy();
    cleanup();
    show(mac({ available: true, latest: "0.3.0", phase: "failed", failedStep: "install", error: "Error: Download failed: 401" }));
    expect(screen.getByText("Couldn't update to Omega Star 0.3.0")).toBeTruthy();
    // The reason in words; the raw error only in the tooltip.
    expect(screen.getByText("GitHub didn't accept your sign-in.").getAttribute("title")).toBe("Error: Download failed: 401");
    expect(screen.queryByText("Error: Download failed: 401")).toBeNull();
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Open log" }).length).toBeGreaterThan(0);
  });

  it("a manual copy shows how to switch to the cask", () => {
    show(mac({ source: "manual", installed: null, tapped: false }));
    expect(screen.getByText("You have Omega Star 0.2.0")).toBeTruthy();
    // Homebrew's details are folded under "How updates are installed".
    expect(screen.getByRole("button", { name: "Set up Homebrew updates" }).closest("details")!.querySelector("summary")!.textContent).toBe("How updates are installed");
    expect(screen.getByRole("button", { name: "Set up Homebrew updates" })).toBeTruthy();
    expect(screen.getByText("brew tap Exowatt-PhysicalAI/omega-star && brew install --cask --force exowatt-physicalai/omega-star/omega-star")).toBeTruthy();
  });

  it("the feed: downloads in the background (with progress here), then Restart to update", () => {
    const v = show(feed({ available: true, latest: "0.3.0" }));
    expect(screen.getByText("Omega Star 0.3.0 is available")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Download now" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Install" })).toBeNull();
    expect(screen.getByText(/Omega Star's signed update feed/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/this copy|Omegastar/);
    v.unmount();
    const d = show(feed({ available: true, latest: "0.3.0", phase: "installing", progress: 0.5 }));
    expect(screen.getByText("Downloading Omega Star 0.3.0")).toBeTruthy();
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("50");
    d.unmount();
    show(feed({ available: true, latest: "0.3.0", phase: "ready", staged: "0.3.0" }));
    expect(screen.getByText("Omega Star 0.3.0 is ready")).toBeTruthy();
    expect(screen.getByText("Omega Star 0.3.0 is downloaded and ready")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Restart to update" })).toBeTruthy();
    // A dmg copy updates through the feed: no nudge to switch to Homebrew.
    cleanup();
    show(feed({ source: "manual", installed: null, tapped: false }));
    expect(screen.queryByRole("button", { name: "Set up Homebrew updates" })).toBeNull();
    expect(screen.getByText(/the signed feed keeps it current/)).toBeTruthy();
  });

  it("signed out: says why it didn't check, never asks to sign in", () => {
    show(feed({ signedOut: true, checkedAt: null }));
    expect(screen.getByText(/Not checked — sign in to check for updates/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /sign in/i })).toBeNull();
  });

  it("a failed check says so and that it tries again", () => {
    show(feed({ phase: "failed", failedStep: "check", error: "Omegastar answered 502", checkedAt: null }));
    expect(screen.getByText("Couldn't check just now").getAttribute("title")).toBe("Omegastar answered 502");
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
    expect(await screen.findByText("Sign in to see the newest release.")).toBeTruthy();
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
    expect(latestLine(mac({ phase: "failed", error: "offline", failedStep: "check" }))).toBe("Couldn't check just now");
    expect(firstNote("## What's Changed\n* Desktop: Deployment by @astherath in https://github.com/x/y/pull/11\n\n**Full Changelog**: …")).toBe("Desktop: Deployment");
  });
});

describe("Settings › Updates in a development build", () => {
  const DEV: BuildInfo = { channel: "dev", sha: "9d3e7b15c2a4f06e8b1d", commitTime: 1791979200, committedAt: "2026-10-14T12:00:00Z", branch: "mvp", run: "42" };
  const when = day(DEV.committedAt);
  const devMac = (p: Partial<UpdateStatus> = {}) => mac({ feed: true, via: "feed", channel: "dev", build: DEV, current: "0.3.1", ...p });
  const release = (lineage: LatestInfo["lineage"]): LatestInfo => ({
    platformKey: "darwin-aarch64", signedOut: false, error: null, installer: null, lineage,
    release: { version: "0.3.0", pub_date: "2026-10-10T18:00:00Z", notes: null, platforms: {}, installers: {} },
  });
  const show = (s: UpdateStatus) => {
    resetUpdatesForTests(s);
    return render(<UpdatesSection />);
  };
  afterEach(() => vi.restoreAllMocks());

  it("ahead of the release: says so, updates off, no Check now, automatic checks off", async () => {
    vi.spyOn(updatesApi, "latest").mockResolvedValue(release("older"));
    show(devMac());
    expect(await screen.findByText(`Test build from ${when} — ahead of release v0.3.0; updates off`)).toBeTruthy();
    expect(screen.getByText(/^You have Omega Star 0.3.1\. A test build never checks/)).toBeTruthy();
    // The commit and CI run are in the tooltip, not the line.
    expect(screen.getByText(/ahead of release v0.3.0/).getAttribute("title")).toBe("Commit 9d3e7b1 · branch mvp · CI run 42");
    expect(screen.queryByRole("button", { name: "Check now" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Download now" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Restart to update" })).toBeNull();
    const auto = screen.getByRole("switch", { name: "Check for updates automatically" }) as HTMLInputElement;
    expect(auto.disabled).toBe(true);
    expect(auto.checked).toBe(false);
    expect(screen.getByText(/Off in test builds/)).toBeTruthy();
    // The release list says it too.
    expect(screen.getByText(/older than this build/)).toBeTruthy();
  });

  it("behind the release, the same commit, or nothing known", async () => {
    vi.spyOn(updatesApi, "latest").mockResolvedValue(release("newer"));
    const v = show(devMac({ current: "0.1.0" }));
    expect(await screen.findByText(`Test build from ${when} — behind release v0.3.0; updates off`)).toBeTruthy();
    v.unmount();
    vi.spyOn(updatesApi, "latest").mockResolvedValue({ platformKey: null, release: null, installer: null, signedOut: true, error: null });
    show(devMac());
    expect(await screen.findByText("Sign in to see the newest release.")).toBeTruthy();
    expect(screen.getByText(`Test build from ${when} — updates off`)).toBeTruthy();
    cleanup();
    // Signed out, but an explicit check (omega_update_check) found where the release stands.
    show(devMac({ latest: "0.3.0", lineage: "same" }));
    expect(await screen.findByText(`Test build from ${when} — the same commit as release v0.3.0; updates off`)).toBeTruthy();
  });

  it("Install release anyway only after the confirm, and never relaunches by itself", async () => {
    vi.spyOn(updatesApi, "latest").mockResolvedValue(release("older"));
    const anyway = vi.spyOn(updatesApi, "installAnyway").mockResolvedValue(devMac({ overridden: true, phase: "ready", staged: "0.3.0", latest: "0.3.0", available: true }));
    const restart = vi.spyOn(updatesApi, "restart").mockResolvedValue();
    const ask = vi.spyOn(window, "confirm").mockReturnValue(false);
    show(devMac());
    await screen.findByText(/ahead of release v0.3.0/);
    fireEvent.click(screen.getByRole("button", { name: "Install release anyway" }));
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask.mock.calls[0][0]).toContain("older than this build");
    expect(anyway).not.toHaveBeenCalled();
    ask.mockReturnValue(true);
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Install release anyway" })));
    expect(anyway).toHaveBeenCalledTimes(1);
    // Now it walks like any update: ready, waiting for the click.
    expect(await screen.findByText(`Test build from ${when} — installing the release, as you asked`)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Restart to update" })).toBeTruthy();
    expect(restart).not.toHaveBeenCalled();
  });

  it("a dev build that can't update itself still says what it is, without the button", async () => {
    vi.spyOn(updatesApi, "latest").mockResolvedValue(release("older"));
    show(devMac({ platform: "linux", supported: false, feed: false, source: "unsupported" }));
    expect(await screen.findByText(/ahead of release v0.3.0; updates off/)).toBeTruthy();
    expect(screen.getByText(/can't install a release itself/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Install release anyway" })).toBeNull();
  });

  it("About says what the build is and that updates are off", () => {
    vi.spyOn(updatesApi, "latest").mockResolvedValue(release("older"));
    resetUpdatesForTests(devMac());
    render(<AboutSection />);
    expect(screen.getByText(`Test build from ${when}`).getAttribute("title")).toBe("Commit 9d3e7b1 · branch mvp · CI run 42");
    expect(screen.getByText(/updates off/)).toBeTruthy();
    // One header; no row that only points at another section.
    expect(screen.queryByRole("button", { name: "Updates…" })).toBeNull();
  });

  it("words", () => {
    expect(buildLabel({ ...DEV, channel: "release", committedAt: null })).toBe("Release build");
    expect(buildLabel({ ...DEV, sha: null, committedAt: null })).toBe("Test build");
    expect(buildTip({ ...DEV, branch: null, run: null })).toBe("Commit 9d3e7b1");
    expect(lineagePhrase("0.3.0", "older")).toBe("ahead of release v0.3.0");
    expect(lineagePhrase("v0.3.0", "newer")).toBe("behind release v0.3.0");
    expect(lineagePhrase("0.3.0", "unknown")).toBe("release v0.3.0 is out (couldn't tell which is newer)");
    expect(devLine(DEV, { version: "0.3.0", lineage: "older" })).toBe(`Test build from ${when} — ahead of release v0.3.0; updates off`);
    expect(anywayConfirm(DEV, { version: "0.3.0", lineage: "newer" })).toContain("The release is newer than this build.");
    expect(anywayConfirm(DEV, null)).toMatch(/^Replace this test build from .+ with the newest release\?/);
    expect(anywayConfirm(DEV, null)).toContain("nothing changes until you click Restart to update");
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
    // The galaxy is opt-in: Tinted is the default. Recent's clean-up sits with the sidebar.
    expect(within(screen.getByRole("radiogroup", { name: "Sidebar" })).getByRole("radio", { checked: true }).textContent).toBe("Tinted");
    expect(screen.getByLabelText("Clear Recent after")).toBeTruthy();
    // One-line rows: short tips, no paragraphs.
    for (const sub of document.querySelectorAll(".set-sub")) expect((sub.textContent ?? "").length, sub.textContent ?? "").toBeLessThanOrEqual(60);
  });
});
