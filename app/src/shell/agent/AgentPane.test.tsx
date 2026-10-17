import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { DEFAULT_SETTINGS } from "../../omega/settings";
import { EMPTY_STATE, type AgentItem, type AgentState } from "./types";

const h = vi.hoisted(() => ({ state: null as unknown as AgentState }));
vi.mock("./api", () => ({
  agentApi: {
    isDesktop: false,
    chat: vi.fn(async () => h.state),
    ask: vi.fn(async () => {}),
    stop: vi.fn(async () => {}),
    newChat: vi.fn(async () => {}),
    onState: vi.fn(() => () => {}),
    onDrivers: vi.fn(() => () => {}),
    drivers: vi.fn(async () => ({ drivers: [] })),
    driverStop: vi.fn(async () => {}),
    driverResume: vi.fn(async () => {}),
    settings: vi.fn(async () => structuredClone(DEFAULT_SETTINGS)),
    setSettings: vi.fn(async () => structuredClone(DEFAULT_SETTINGS)),
    onSettings: vi.fn(() => () => {}),
  },
}));

import { AgentPane } from "./AgentPane";
import { agentApi } from "./api";
import { driverStore } from "./store";
import type { ShellContext } from "../extensions";

const ctx = (): ShellContext =>
  ({
    session: {
      activeSpace: "s",
      spaces: [{ id: "s", name: "Procurement", icon: "package", color: "orange", lifecycle: null, pinned: [], tabs: ["t1"], activeTab: "t1", split: null }],
      tabsById: { t1: { id: "t1", page: { kind: "procurement.orders" }, title: "Purchase orders", parent: null, createdAt: "", lastSeen: "" } },
    },
    panel: "agent",
    setPanel: vi.fn(),
  }) as unknown as ShellContext;

const item = (p: Partial<AgentItem> & Pick<AgentItem, "id" | "kind">): AgentItem => ({
  text: "",
  tool: "",
  ok: true,
  ms: 0,
  at: "2026-10-14T10:00:00.000Z",
  aside: false,
  running: false,
  title: "",
  warning: "",
  ...p,
});

const mount = async () => {
  render(<AgentPane ctx={ctx()} onClose={() => {}} />);
  await act(async () => {});
};

beforeEach(() => {
  driverStore.reset();
  vi.clearAllMocks();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("AgentPane", () => {
  it("shows the setup state when no model is ready", async () => {
    h.state = { ...EMPTY_STATE };
    await mount();
    const setup = screen.getByRole("group", { name: "Set up a model" });
    // One button; the Anthropic key lives in Settings.
    expect(within(setup).getAllByRole("button").map((b) => b.textContent)).toEqual(["Check again"]);
    expect(screen.getByRole("heading", { name: "Getting the agent ready…" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
    const box = screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
    expect(box.disabled).toBe(true);
    expect(box.placeholder).toBe("Getting the agent ready…");
    expect(document.body.textContent).not.toMatch(/Copper Cloud|Pair|Omegastar/);

    // After a check that didn't help, a quiet link says why (Settings › Intelligence).
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Check again" })));
    const opened = vi.fn((e: Event) => (e as CustomEvent).detail.section);
    window.addEventListener("omega:open-settings", opened);
    fireEvent.click(screen.getByRole("button", { name: "Still waiting? See why" }));
    window.removeEventListener("omega:open-settings", opened);
    expect(opened).toHaveReturnedWith("intelligence");
  });

  it("offers suggestions for the page kind when ready and empty", async () => {
    h.state = { ...EMPTY_STATE, ready: true };
    await mount();
    expect(within(screen.getByRole("group", { name: "Suggestions" })).getByRole("button", { name: /Which requests are waiting for approval/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Page: Purchase orders" }).getAttribute("aria-pressed")).toBe("true");
    expect((screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement).placeholder).toBe("Ask about this page…");
  });

  it("draws a conversation: bubble, markdown answer and a folded activity row", async () => {
    h.state = {
      ...EMPTY_STATE,
      ready: true,
      items: [
        item({ id: "u1", kind: "user", text: "Which POs are open?", at: "2026-10-14T10:00:00.000Z" }),
        item({ id: "n1", kind: "note", text: "About Purchase orders" }),
        item({ id: "t1", kind: "tool", tool: "orders_query", title: "Read 12 orders", ms: 380, at: "2026-10-14T10:00:01.000Z" }),
        item({ id: "a1", kind: "assistant", aside: true, text: "Now the vendors.", at: "2026-10-14T10:00:02.000Z" }),
        item({ id: "t2", kind: "tool", tool: "page_click", title: "Clicked Vendors", ok: false, warning: "No element e12", ms: 1400, at: "2026-10-14T10:00:10.600Z" }),
        item({ id: "a2", kind: "assistant", text: "Open POs:\n\n- **Acme**: 3\n- Borealis: 1\n\n<script>alert(1)</script>", at: "2026-10-14T10:00:12.000Z" }),
      ],
    };
    await mount();

    const bubble = screen.getByText("Which POs are open?");
    expect(bubble.className).toBe("ag-bubble");
    expect(bubble.parentElement?.className).toBe("ag-user");

    const strong = screen.getByText("Acme");
    expect(strong.tagName).toBe("STRONG");
    expect(strong.closest("li")).toBeTruthy();
    expect(document.querySelector(".ag-answer script")).toBeNull();
    expect(screen.getByText(/<script>alert\(1\)<\/script>/)).toBeTruthy();

    expect(screen.getByText("About Purchase orders")).toBeTruthy();

    const row = screen.getByRole("button", { name: /Worked for 12 s · 2 steps · 1 failed/ });
    expect(row.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("No element e12")).toBeNull();
    fireEvent.click(row);
    expect(row.getAttribute("aria-expanded")).toBe("true");
    const steps = screen.getByRole("list", { name: "Steps" });
    expect(within(steps).getByText("Clicked Vendors")).toBeTruthy();
    expect(within(steps).getByText("No element e12").className).toContain("ag-step-error");
    expect(within(steps).getByText("1.4 s")).toBeTruthy();
    expect(within(steps).getByText("380 ms")).toBeTruthy();
    expect(within(steps).getByText("Now the vendors.")).toBeTruthy();
  });

  it("shows a failure note as a callout", async () => {
    h.state = {
      ...EMPTY_STATE,
      ready: true,
      items: [item({ id: "u1", kind: "user", text: "Hi" }), item({ id: "n1", kind: "note", ok: false, text: "The reply was cut off at the output limit." })],
    };
    await mount();
    expect(screen.getByRole("alert").textContent).toContain("cut off");
  });

  it("while running: Stop instead of Send, and the shimmering step with a ticking clock", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    vi.setSystemTime(new Date("2026-10-14T10:00:04.000Z"));
    h.state = {
      ...EMPTY_STATE,
      ready: true,
      busy: true,
      status: "Reading the page…",
      items: [
        item({ id: "u1", kind: "user", text: "What's here?", at: "2026-10-14T10:00:00.000Z" }),
        item({ id: "t1", kind: "tool", tool: "page_text", title: "Reading the page", running: true, at: "2026-10-14T10:00:01.000Z" }),
      ],
    };
    await mount();
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
    const stop = screen.getByRole("button", { name: "Stop" });
    fireEvent.click(stop);
    expect(agentApi.stop).toHaveBeenCalled();

    const current = screen.getByTestId("activity-current");
    expect(current.className).toContain("ag-shimmer");
    expect(current.textContent).toBe("Reading the page…");
    expect(screen.getByText("· 4 s")).toBeTruthy();
    act(() => vi.advanceTimersByTime(3000));
    expect(screen.getByText("· 7 s")).toBeTruthy();
  });

  it("sends on Return with the page, keeps Shift+Return for a new line", async () => {
    h.state = { ...EMPTY_STATE, ready: true };
    await mount();
    const box = screen.getByRole("textbox", { name: "Message" });
    fireEvent.change(box, { target: { value: "Sum up the open POs" } });
    fireEvent.keyDown(box, { key: "Enter", shiftKey: true });
    expect(agentApi.ask).not.toHaveBeenCalled();
    fireEvent.keyDown(box, { key: "Enter" });
    expect(agentApi.ask).toHaveBeenCalledWith("Sum up the open POs", true);

    fireEvent.click(screen.getByRole("button", { name: "Page: Purchase orders" }));
    fireEvent.change(box, { target: { value: "And now?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(agentApi.ask).toHaveBeenLastCalledWith("And now?", false);
  });

  it("picks a model tier from the header menu", async () => {
    h.state = { ...EMPTY_STATE, ready: true };
    await mount();
    // Opus is the default tier.
    fireEvent.click(screen.getByRole("button", { name: "Model: Opus" }));
    expect(screen.getByText("Using Exowatt's access").getAttribute("title")).toBe("Sends opus");
    expect(screen.queryByText(/gateway|Omegastar/)).toBeNull();
    fireEvent.click(screen.getByRole("menuitemradio", { name: /Sonnet/ }));
    expect(agentApi.setSettings).toHaveBeenCalledWith({ agent: { model: "sonnet" } });
    expect(screen.getByRole("button", { name: "Model: Sonnet" })).toBeTruthy();
  });
});
