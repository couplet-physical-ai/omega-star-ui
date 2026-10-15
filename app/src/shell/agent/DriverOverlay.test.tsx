import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { DEFAULT_SETTINGS } from "../../omega/settings";
import type { DriverEvent, DriverRun } from "./types";

const h = vi.hoisted(() => ({ drivers: [] as unknown[], push: null as null | ((e: unknown) => void), announce: true }));
vi.mock("./api", () => ({
  agentApi: {
    onDrivers: vi.fn((fn: (e: unknown) => void) => ((h.push = fn), () => (h.push = null))),
    drivers: vi.fn(async () => ({ drivers: h.drivers })),
    driverStop: vi.fn(async () => {}),
    driverResume: vi.fn(async () => {}),
    settings: vi.fn(async () => ({ ...structuredClone(DEFAULT_SETTINGS), mcp: { ...DEFAULT_SETTINGS.mcp, announce: h.announce } })),
    onSettings: vi.fn(() => () => {}),
  },
}));

import { DriverOverlay } from "./DriverOverlay";
import { DriverCard } from "./DriverCard";
import { agentApi } from "./api";
import { driverStore } from "./store";
import type { ShellContext } from "../extensions";

const claude: DriverRun = {
  id: "mcp-1",
  name: "Claude Code",
  kind: "mcp",
  state: "acting",
  since: "2026-10-14T10:00:00.000Z",
  goal: "Raise a PO for lens panels",
  reason: "Opening the orders page to add the PO",
  steps: [
    { tool: "omega_tab_open", title: "Opened Purchase orders", ok: true, ms: 220, at: "2026-10-14T10:00:01.000Z" },
    { tool: "page_click", element: "New request", ok: false, error: "No element e7", ms: 90, at: "2026-10-14T10:00:02.000Z" },
  ],
};

const ctx = () => ({ session: {}, panel: null, setPanel: vi.fn() }) as unknown as ShellContext;
const mount = async (c = ctx()) => {
  const r = render(<DriverOverlay ctx={c} />);
  await act(async () => {});
  return r;
};

beforeEach(() => {
  driverStore.reset();
  vi.clearAllMocks();
  h.drivers = [];
  h.announce = true;
});
afterEach(cleanup);

describe("DriverOverlay", () => {
  it("draws nothing when nobody is driving", async () => {
    const { container } = await mount();
    expect(container.innerHTML).toBe("");
  });

  it("names the driver, draws the ring, and Stop stops it", async () => {
    h.drivers = [claude];
    const c = ctx();
    const { container } = await mount(c);
    expect(screen.getByText("Claude Code is driving")).toBeTruthy();
    expect(container.querySelector(".driver-ring")).toBeTruthy();
    expect(container.querySelector(".dc-dot.breathing")).toBeNull(); // acting: solid

    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(agentApi.driverStop).toHaveBeenCalledWith("mcp-1");

    const reveal = vi.fn();
    window.addEventListener("omega:agent-reveal", reveal);
    fireEvent.click(screen.getByText("Claude Code is driving"));
    window.removeEventListener("omega:agent-reveal", reveal);
    expect(c.setPanel).toHaveBeenCalledWith("agent");
    expect(reveal).toHaveBeenCalled();
  });

  it("breathes while thinking and goes when the driver lets go", async () => {
    h.drivers = [{ ...claude, state: "thinking" }];
    const { container } = await mount();
    expect(container.querySelector(".dc-dot.breathing")).toBeTruthy();
    act(() => h.push?.({ drivers: [] } satisfies DriverEvent));
    expect(container.innerHTML).toBe("");
    const ended = driverStore.get().ended;
    expect(ended).toHaveLength(1);
    expect(ended[0].status).toBe("ended");
  });

  it("hides outside agents when announce is off, but not Jev", async () => {
    h.announce = false;
    h.drivers = [claude, { ...claude, id: "jev:1", name: "Jev", kind: "jev" }];
    await mount();
    expect(screen.queryByText("Claude Code is driving")).toBeNull();
    expect(screen.getByText("Jev is driving")).toBeTruthy();
  });
});

describe("DriverCard", () => {
  it("shows who, goal, reason, steps with errors, and Stop then Let it back in", async () => {
    render(<DriverCard run={claude} />);
    expect(screen.getByText("Claude Code")).toBeTruthy();
    expect(screen.getByText("Raise a PO for lens panels")).toBeTruthy();
    expect(screen.getByText("Opening the orders page to add the PO")).toBeTruthy();
    expect(screen.getByText("Opened Purchase orders")).toBeTruthy();
    expect(screen.getByText("No element e7").className).toContain("dc-step-error");
    expect(screen.getByText("Driving · 2 calls")).toBeTruthy();

    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Stop Claude Code" })));
    expect(agentApi.driverStop).toHaveBeenCalledWith("mcp-1");
    const back = screen.getByRole("button", { name: "Let it back in" });
    await act(async () => void fireEvent.click(back));
    expect(agentApi.driverResume).toHaveBeenCalledWith("mcp-1");
    expect(screen.queryByRole("button", { name: "Let it back in" })).toBeNull();
  });

  it("keeps a finished card with how it ended", () => {
    render(<DriverCard run={{ ...claude, state: "ended", status: "done", note: "Raised PO-1042", ended: "2026-10-14T10:00:12.000Z" }} />);
    expect(screen.getByText("Done — Raised PO-1042")).toBeTruthy();
    expect(screen.getByText("12 s")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Stop/ })).toBeNull();
  });
});
