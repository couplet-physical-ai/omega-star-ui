import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.doUnmock("../../omega");
  vi.doUnmock("../../omega/platform");
  vi.doUnmock("@tauri-apps/api/core");
  vi.resetModules();
  vi.restoreAllMocks();
});

describe("agent API when Rust is present but local MCP is unavailable", () => {
  it("keeps the Rust-backed remote agent and skips local MCP commands", async () => {
    vi.resetModules();
    const invoke = vi.fn(async () => undefined);
    vi.doMock("../../omega", () => ({ isDesktop: true, omega: {} }));
    vi.doMock("../../omega/platform", async () => {
      const actual = await vi.importActual<typeof import("../../omega/platform")>("../../omega/platform");
      return { ...actual, isMobileApp: true, caps: { ...actual.caps, localMcp: false } };
    });
    vi.doMock("@tauri-apps/api/core", () => ({ invoke }));

    const { agentApi } = await import("./api");

    expect(agentApi.isDesktop).toBe(true);
    await expect(agentApi.mcpInfo()).resolves.toBeNull();
    await expect(agentApi.reloadServers()).resolves.toBeUndefined();
    await expect(agentApi.openMcpJson()).rejects.toThrow("Needs the desktop app.");
    expect(invoke).not.toHaveBeenCalled();

    await agentApi.ask("show current state", false);
    expect(invoke).toHaveBeenCalledWith("agent_ask", { args: { text: "show current state", withPage: false } });
  });
});
