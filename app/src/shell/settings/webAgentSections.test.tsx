// Settings › Intelligence, Agents and Jev in the web build: registered, with what works in a browser
// (Exowatt's access and its Test, Omegastar's MCP server and how to connect, Jev's budgets) and an
// honest line for what doesn't (your own Anthropic key, the local MCP server, mcp.json).
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS, type Settings } from "../../omega/settings";
import { EMPTY_STATE, NO_KEYS, type KeysStatus } from "../agent/types";

const h = vi.hoisted(() => ({ settings: null as unknown as Settings, desktop: false }));
vi.mock("../agent/api", () => ({
  agentApi: {
    get isDesktop() { return h.desktop; },
    settings: vi.fn(async () => h.settings),
    setSettings: vi.fn(async () => h.settings),
    onSettings: vi.fn(() => () => {}),
    setSecret: vi.fn(async () => {}),
    test: vi.fn(async () => "claude-sonnet-5-5"),
    chat: vi.fn(async () => ({ ...EMPTY_STATE, ready: true })),
    onState: vi.fn(() => () => {}),
    onDrivers: vi.fn(() => () => {}),
    drivers: vi.fn(async () => ({ drivers: [] })),
    intelligenceStatus: vi.fn(async (): Promise<KeysStatus> => ({ ...NO_KEYS, signedIn: true, provides: ["router", "jev"], outcome: "ok" })),
    intelligenceRefresh: vi.fn(async () => ({ ...NO_KEYS, outcome: "ok" })),
    onIntelligence: vi.fn(() => () => {}),
    mcpInfo: vi.fn(async () => null),
    openMcpJson: vi.fn(async () => ""),
    reloadServers: vi.fn(async () => {}),
  },
}));

import { agentApi } from "../agent/api";
import { OWN_KEY_DESKTOP_ONLY } from "../agent/format";
import { AgentsSection } from "./AgentsSection";
import { IntelligenceSection } from "./IntelligenceSection";
import { JevSection } from "./JevSection";

const mount = async (ui: React.ReactElement) => {
  render(ui);
  await act(async () => {});
};

beforeEach(() => {
  h.settings = structuredClone(DEFAULT_SETTINGS);
  h.desktop = false;
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.doUnmock("../../omega/platform");
  vi.resetModules();
});

describe("the web build's settings", () => {
  it("registers Intelligence, Agents, Jev and Connections; Cloud stays desktop-only", async () => {
    vi.resetModules();
    vi.stubEnv("MODE", "web");
    const { extensions } = await import("../extensions");
    await import("./index");
    const ids = extensions.sections.map((s) => s.id);
    expect(ids).toEqual(expect.arrayContaining(["intelligence", "agents", "jev"]));
    expect(ids).toContain("connections");
    expect(ids).not.toContain("cloud");
    expect(extensions.sections.find((s) => s.id === "intelligence")!.blurb).not.toMatch(/Anthropic key/);
  });

  it("Intelligence: Exowatt's access, the own-key lane desktop-only with the reason, and a working Test", async () => {
    await mount(<IntelligenceSection />);
    expect(screen.getByRole("status").textContent).toMatch(/^Ready, from your Exowatt sign-in/);
    expect(screen.getByText("Exowatt (default)")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "My Anthropic key" })).toBeNull();
    expect(screen.queryByLabelText("Anthropic key")).toBeNull();
    expect(screen.getByText(OWN_KEY_DESKTOP_ONLY)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Balanced" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Test" }));
    await act(async () => {});
    expect(agentApi.test).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Working. Answered by claude-sonnet-5-5")).toBeTruthy();
  });

  it("Agents: Omegastar's MCP server with how to connect; no local port or mcp.json", async () => {
    await mount(<AgentsSection />);
    const url = `${location.origin}/mcp`;
    expect(screen.getByText(url)).toBeTruthy();
    expect(screen.getByText(`claude mcp add --transport http omegastar ${url}`)).toBeTruthy();
    expect(document.body.textContent).toContain(JSON.stringify({ mcpServers: { omegastar: { url } } }, null, 2));
    expect(screen.getByRole("link", { name: "How to connect" }).getAttribute("href")).toMatch(/^https:\/\/omega-star\.docs\.exowatt\.com\//);
    expect(screen.queryByLabelText("Port")).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit the list" })).toBeNull();
    expect(screen.getByText(/your own MCP servers from mcp\.json/)).toBeTruthy();
    expect(screen.getByLabelText("Step limit")).toBeTruthy();
  });

  it("mobile keeps the Rust-backed agent step limit but hides local MCP controls", async () => {
    h.desktop = true;
    vi.resetModules();
    vi.doMock("../../omega/platform", async () => {
      const actual = await vi.importActual<typeof import("../../omega/platform")>("../../omega/platform");
      return { ...actual, isMobileApp: true, caps: { ...actual.caps, localMcp: false } };
    });
    const { AgentsSection: MobileAgentsSection } = await import("./AgentsSection");

    await mount(<MobileAgentsSection />);

    expect(screen.getByLabelText("Step limit")).toBeTruthy();
    expect(screen.queryByLabelText("Port")).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit the list" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Your developer tools (MCP)" })).toBeNull();
    expect(screen.queryByText(`${location.origin}/mcp`)).toBeNull();
  });

  it("Jev: the same budgets and switch as the desktop app", async () => {
    await mount(<JevSection />);
    expect(screen.getByRole("switch", { name: "Let the agent hand Jev a goal" })).toBeTruthy();
    expect(screen.getByLabelText("Step limit")).toBeTruthy();
    expect(screen.getByLabelText("Time limit")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toMatch(/^Ready, from your Exowatt sign-in/);
  });
});
