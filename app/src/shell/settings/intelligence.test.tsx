// Settings › Intelligence and Jev: what Omegastar provides shows as a read-only line, there is
// no field for the gateway or Jev key, and no key reaches the page even if one were sent.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS, type Settings } from "../../omega/settings";
import { NO_KEYS, type KeysStatus } from "../agent/types";

const h = vi.hoisted(() => ({
  settings: null as unknown as Settings,
  keys: null as unknown as KeysStatus,
  onKeys: null as null | ((k: KeysStatus) => void),
  mobile: false,
}));
vi.mock("../../omega/platform", async (orig) => {
  const actual = await orig<typeof import("../../omega/platform")>();
  return { ...actual, get isMobileApp() { return h.mobile; }, caps: { ...actual.caps, get localMcp() { return !h.mobile; } } };
});
vi.mock("../agent/api", () => ({
  agentApi: {
    isDesktop: true,
    settings: vi.fn(async () => h.settings),
    setSettings: vi.fn(async (p: { agent?: Partial<Settings["agent"]> }) => (h.settings = { ...h.settings, agent: { ...h.settings.agent, ...p.agent } })),
    onSettings: vi.fn(() => () => {}),
    setSecret: vi.fn(async () => {}),
    test: vi.fn(async () => "claude-sonnet-5-5"),
    intelligenceStatus: vi.fn(async () => h.keys),
    intelligenceRefresh: vi.fn(async () => ({ ...h.keys, outcome: "ok" })),
    onIntelligence: vi.fn((fn: (k: KeysStatus) => void) => ((h.onKeys = fn), () => (h.onKeys = null))),
  },
}));

import { agentApi } from "../agent/api";
import { keysLine } from "../agent/format";
import { clock } from "../osFormat";
import { IntelligenceSection } from "./IntelligenceSection";
import { JevSection } from "./JevSection";

const UPDATED = "2026-10-05T12:00:00Z";
const provided: KeysStatus = { ...NO_KEYS, signedIn: true, host: "omegastar.exowatt.com", provides: ["router", "jev"], updatedAt: UPDATED, fetchedAt: UPDATED, outcome: "ok" };
// What a careless backend might add; none of it may reach the page.
const leaky = { ...provided, routerKey: "sk-live-SECRET", jevKey: "ts-SECRET", token: "os_oauth_SECRET" } as KeysStatus;

const mount = async (ui: React.ReactElement) => {
  render(ui);
  await act(async () => {});
};

beforeEach(() => {
  h.settings = structuredClone(DEFAULT_SETTINGS);
  h.keys = leaky;
  vi.clearAllMocks();
});
afterEach(() => {
  cleanup();
  h.mobile = false;
  vi.resetModules();
});

describe("Settings › Intelligence", () => {
  it("says Omegastar provides the keys and when, with no key field and no key in the page", async () => {
    await mount(<IntelligenceSection />);
    expect(screen.getByRole("status").textContent).toBe(`Ready, from your Exowatt sign-in · updated ${clock(UPDATED)}`);
    // Plain choices; model names and "Sends …" only under Advanced.
    expect(screen.getByRole("button", { name: "Balanced" })).toBeTruthy();
    expect(screen.getByText("Advanced: model names").closest("details")!.textContent).toMatch(/Sends /);
    expect(document.body.textContent).not.toMatch(/Omegastar/);
    for (const gone of ["Gateway key", "Jev key", "Gateway URL"]) expect(screen.queryByLabelText(gone)).toBeNull();
    expect(document.querySelectorAll("input[type=password]")).toHaveLength(0);
    expect(document.body.innerHTML).not.toMatch(/SECRET|Copper Cloud/);

    fireEvent.click(screen.getByRole("button", { name: "Check now" }));
    await act(async () => {});
    expect(agentApi.intelligenceRefresh).toHaveBeenCalledTimes(1);
    expect(document.body.innerHTML).not.toMatch(/SECRET/);
  });

  it("keeps your own Anthropic key as the fallback lane", async () => {
    await mount(<IntelligenceSection />);
    expect(screen.getByRole("button", { name: "Exowatt (default)" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "My Anthropic key" }));
    await act(async () => {});
    expect(agentApi.setSettings).toHaveBeenCalledWith({ agent: { lane: "anthropic" } });
    expect(screen.getByLabelText("Anthropic key")).toBeTruthy();
    expect(screen.getByText(/Used only when Exowatt's access isn't ready/)).toBeTruthy();
  });

  it("mobile keeps remote Intelligence status and tests while hiding the custom key lane", async () => {
    h.mobile = true;
    vi.resetModules();
    const { IntelligenceSection: MobileIntelligenceSection } = await import("./IntelligenceSection");

    await mount(<MobileIntelligenceSection />);

    expect(screen.getByRole("button", { name: "Balanced" })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain("Ready, from your Exowatt sign-in");
    expect(screen.getByText("Custom model access is unavailable in the mobile app.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "My Anthropic key" })).toBeNull();
    expect(screen.queryByLabelText("Anthropic key")).toBeNull();
    expect(screen.queryByLabelText("Sonnet on anthropic")).toBeNull();
  });

  it("follows the intelligence event and says why nothing is provided", async () => {
    await mount(<IntelligenceSection />);
    act(() => h.onKeys?.({ ...NO_KEYS, signedIn: true, outcome: "exowatt_only (403)" }));
    expect(screen.getByRole("status").textContent).toBe("Only for @exowatt.com accounts");
  });
});

describe("Settings › Jev", () => {
  it("keeps the budgets, drops the key, endpoint and model fields", async () => {
    await mount(<JevSection />);
    for (const gone of ["Jev key", "Endpoint", "Model"]) expect(screen.queryByLabelText(gone)).toBeNull();
    expect(screen.getByLabelText("Step limit")).toBeTruthy();
    expect(screen.getByLabelText("Time limit")).toBeTruthy();
    expect(screen.getByRole("switch", { name: "Let the agent hand Jev a goal" })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toMatch(/^Ready, from your Exowatt sign-in/);
    act(() => h.onKeys?.({ ...provided, provides: ["router"] }));
    expect(screen.getByRole("status").textContent).toBe("Waiting for access from Exowatt");
    expect(screen.getByRole("button", { name: "Intelligence…" })).toBeTruthy();
    expect(document.body.innerHTML).not.toMatch(/SECRET/);
  });
});

describe("keysLine", () => {
  it("says whether access is ready, in words (never a server name or a code)", () => {
    const line = (outcome: string) => keysLine({ ...NO_KEYS, outcome });
    expect(line("never")).toBe("Checking for access…");
    expect(line("signed out (401)")).toBe("Sign in to get access");
    expect(line("sso_required (403)")).toBe("Sign in with Google to get access");
    expect(line("person_required (403)")).toMatch(/linked to a person/);
    expect(line("sso_not_configured (503)")).toBe("Sign-in isn't set up on this server");
    expect(line("ok (nothing provided)")).toBe("Waiting for access from Exowatt");
    expect(line("offline (can't reach Omegastar)")).toBe("Offline: can't check for access");
    expect(line("weird (500)")).toBe("Waiting for access from Exowatt");
    expect(keysLine({ ...provided, updatedAt: null, fetchedAt: null })).toBe("Ready, from your Exowatt sign-in");
  });
});
