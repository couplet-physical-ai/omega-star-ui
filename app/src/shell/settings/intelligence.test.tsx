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
}));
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
afterEach(cleanup);

describe("Settings › Intelligence", () => {
  it("says Omegastar provides the keys and when, with no key field and no key in the page", async () => {
    await mount(<IntelligenceSection />);
    expect(screen.getByRole("status").textContent).toBe(`Provided by Omegastar · updated ${clock(UPDATED)}`);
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
    expect(screen.getByRole("button", { name: "Omegastar" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "My Anthropic key" }));
    await act(async () => {});
    expect(agentApi.setSettings).toHaveBeenCalledWith({ agent: { lane: "anthropic" } });
    expect(screen.getByLabelText("Anthropic key")).toBeTruthy();
    expect(screen.getByText(/Used only while Omegastar provides no model key/)).toBeTruthy();
  });

  it("follows the intelligence event and says why nothing is provided", async () => {
    await mount(<IntelligenceSection />);
    act(() => h.onKeys?.({ ...NO_KEYS, signedIn: true, outcome: "exowatt_only (403)" }));
    expect(screen.getByRole("status").textContent).toBe("Omegastar provides keys to @exowatt.com accounts only");
  });
});

describe("Settings › Jev", () => {
  it("keeps the budgets, drops the key, endpoint and model fields", async () => {
    await mount(<JevSection />);
    for (const gone of ["Jev key", "Endpoint", "Model"]) expect(screen.queryByLabelText(gone)).toBeNull();
    expect(screen.getByLabelText("Max actions")).toBeTruthy();
    expect(screen.getByLabelText("Max seconds")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("Provided by Omegastar");
    act(() => h.onKeys?.({ ...provided, provides: ["router"] }));
    expect(screen.getByRole("status").textContent).toMatch(/Not provided by Omegastar yet/);
    expect(document.body.innerHTML).not.toMatch(/SECRET/);
  });
});

describe("keysLine", () => {
  it("says what Omegastar answered, in words", () => {
    const line = (outcome: string) => keysLine({ ...NO_KEYS, outcome });
    expect(line("never")).toBe("Asking Omegastar…");
    expect(line("signed out (401)")).toBe("Sign in with Exowatt SSO to get the keys");
    expect(line("sso_required (403)")).toMatch(/pasted key/);
    expect(line("person_required (403)")).toMatch(/linked to a person/);
    expect(line("sso_not_configured (503)")).toMatch(/SSO isn't set up/);
    expect(line("ok (nothing provided)")).toBe("Omegastar provides no keys for this account yet");
    expect(line("offline (can't reach Omegastar)")).toBe("Not provided yet · offline (can't reach Omegastar)");
    expect(keysLine({ ...provided, updatedAt: null, fetchedAt: null })).toBe("Provided by Omegastar");
  });
});
