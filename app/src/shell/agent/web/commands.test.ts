// The web build loads the agent feature: the pane (⌘E), Ask about this page (⌘⇧E) and Agent
// activity are commands the ⌘K palette lists (⌥⌘J is Chrome's DevTools console, so the palette is
// the way there in a browser), the pane is a panel and the driver pill an overlay.
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("the agent feature on the web", () => {
  it("registers the pane, the overlay and the palette commands", async () => {
    vi.resetModules();
    vi.stubEnv("MODE", "web");
    const { isWebDeploy } = await import("../../../omega/platform");
    expect(isWebDeploy).toBe(true);
    const { extensions } = await import("../../extensions");
    const { loadFeatures } = await import("../../features");
    await loadFeatures();
    expect(extensions.panels.map((p) => p.id)).toContain("agent");
    expect(extensions.overlays.map((o) => o.id)).toContain("driver");
    const listed = extensions.commands.filter((c) => !c.hidden);
    for (const [id, title] of [
      ["agent.pane", "Agent pane"],
      ["agent.ask-page", "Ask about this page"],
      ["agent.driver-timeline", "Agent activity"],
      ["agent.new-chat", "New chat"],
    ])
      expect(listed.find((c) => c.id === id)?.title, id).toBe(title);
    const key = (init: KeyboardEventInit) => new KeyboardEvent("keydown", init);
    const pane = extensions.commands.find((c) => c.id === "agent.pane")!;
    expect(pane.match?.(key({ key: "e", code: "KeyE", ctrlKey: true })) || pane.match?.(key({ key: "e", code: "KeyE", metaKey: true }))).toBe(true);
  });
});
