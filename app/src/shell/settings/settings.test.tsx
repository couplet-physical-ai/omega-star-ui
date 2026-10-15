// The Settings window: the rail's groups and order, deep links by id or alias, search, and the
// Updates and Appearance sections.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { extensions, type ExtSettingsSection } from "../extensions";
import { groupSections, matchSections, resolveSection, SettingsDialog, SETTINGS_GROUPS } from "./SettingsDialog";
import { UpdatesSection, ago, firstNote, latestLine } from "./UpdatesSection";
import { WEB_STATUS, type UpdateStatus } from "../updates/api";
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
      ["connections"],
      ["intelligence", "agents", "jev"],
      ["passwords", "cloud"],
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

  it("on Linux and Windows says the package is the update path", () => {
    show(mac({ platform: "linux", supported: false, source: "unsupported" }));
    expect(screen.getByText(/Updates come from your package \(deb\)/)).toBeTruthy();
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

  it("available → Install; installing → progress; ready → Restart to Update; failed → Retry and Open log", () => {
    const v = show(mac({ available: true, latest: "0.3.0", notes: "## What's Changed\n* Updates in Settings by @x in https://github.com/a/b/pull/1" }));
    expect(screen.getByText("Omega Star 0.3.0 is available")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Install" })).toBeTruthy();
    expect(screen.getByText("Updates in Settings")).toBeTruthy();
    v.unmount();
    show(mac({ available: true, latest: "0.3.0", phase: "installing", progress: 0.5, step: "Downloading…" })).unmount();
    show(mac({ available: true, latest: "0.3.0", phase: "ready", installed: "0.3.0" }));
    expect(screen.getByRole("button", { name: "Restart to Update" })).toBeTruthy();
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

  it("words", () => {
    const now = Date.parse("2026-10-15T12:00:00Z");
    expect(ago(null)).toBe("never");
    expect(ago("2026-10-15T11:59:50Z", now)).toBe("just now");
    expect(ago("2026-10-15T11:00:00Z", now)).toBe("1 hour ago");
    expect(ago("2026-10-14T10:00:00Z", now)).toBe("yesterday");
    expect(latestLine(mac({ phase: "checking" }))).toBe("Checking…");
    expect(latestLine(mac({ checkedAt: null }))).toBe("Not checked yet");
    expect(latestLine(mac({ available: true, latest: "0.3.0", error: "offline", failedStep: "check" }))).toBe("Omega Star 0.3.0 is out · couldn't check again just now");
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
