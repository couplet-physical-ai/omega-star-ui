import { describe, expect, it } from "vitest";
import { applyPatch, DEFAULT_SETTINGS, settingsFrom } from "./settings";

// The same cases as crates/omega-core/src/settings.rs › patches_merge_clamp_and_refuse.
describe("settings patches", () => {
  it("merge, clamp and trim", () => {
    const s = DEFAULT_SETTINGS;
    let n = applyPatch(s, { appearance: { theme: "dark", sidebarWidth: 9000 } });
    expect(n.appearance).toEqual({ ...DEFAULT_SETTINGS.appearance, theme: "dark", sidebarWidth: 420 });
    n = applyPatch(n, { agent: { maxTurns: 0, modelNames: { gateway: { opus: " big " } } } });
    expect(n.agent.maxTurns).toBe(1);
    expect(n.agent.modelNames.gateway).toEqual({ haiku: "haiku", sonnet: "sonnet", opus: "big" });
    expect(applyPatch(s, { mcp: { port: 80.4 } }).mcp.port).toBe(1024);
    expect(s).toEqual(DEFAULT_SETTINGS);
  });

  it("refuse unknown keys and bad values", () => {
    for (const bad of [
      { appearance: { colour: "red" } },
      { nope: 1 },
      { appearance: { theme: "sepia" } },
      { agent: { gatewayUrl: "ftp://x" } },
      { agent: { maxTurns: "lots" } },
      { jev: { enabled: "yes" } },
      { jev: { model: "  " } },
      { secrets: { jevKey: true } },
      { cloud: { url: "https://x" } },
      { version: 2 },
      "dark",
    ])
      expect(() => applyPatch(DEFAULT_SETTINGS, bad), JSON.stringify(bad)).toThrow();
    expect(() => applyPatch(DEFAULT_SETTINGS, { appearance: { colour: "red" } })).toThrow(/appearance\.colour/);
  });

  // The same cases as settings.rs › connections_take_nulls_numbers_and_urls.
  it("take nulls, fractions and optional URLs for the connections", () => {
    const n = applyPatch(DEFAULT_SETTINGS, {
      siteEms: { url: " https://203.0.113.17/site-api ", auth: "apiKey", acceptSelfSigned: true },
      commission: { mode: "demo", operator: "farce@exowatt.com", gps: { lat: 30.2672, lon: -197.5 } },
    });
    expect(n.siteEms).toEqual({ url: "https://203.0.113.17/site-api", auth: "apiKey", email: null, acceptSelfSigned: true });
    expect(n.commission).toEqual({ mode: "demo", operator: "farce@exowatt.com", gps: { lat: 30.2672, lon: -180 } });
    const c = applyPatch(n, { siteEms: { url: null }, commission: { operator: "", gps: { lat: null } } } as never);
    expect(c.siteEms.url).toBeNull();
    expect(c.commission.operator).toBeNull();
    expect(c.commission.gps).toEqual({ lat: null, lon: -180 });
    expect(c.siteEms.auth).toBe("apiKey");
    for (const bad of [
      { siteEms: { url: "ftp://site" } },
      { siteEms: { auth: "token" } },
      { omegastar: { url: null } },
      { omegastar: { key: "os_x" } },
      { commission: { gps: { lat: "north" } } },
      { commission: { mode: "sim" } },
    ])
      expect(() => applyPatch(DEFAULT_SETTINGS, bad), JSON.stringify(bad)).toThrow();
    expect(DEFAULT_SETTINGS.omegastar.url).toBe("https://omegastar.exowatt.com");
    expect(Object.keys(DEFAULT_SETTINGS.secrets)).toEqual(expect.arrayContaining(["omegastarKey", "siteEmsPassword", "siteEmsApiKey"]));
  });

  // The same cases as settings.rs › appearance_and_updates_take_ranges_and_enums.
  it("appearance and updates", () => {
    const n = applyPatch(DEFAULT_SETTINGS, {
      appearance: { tint: 140, tone: -300, grain: 12.6, glass: false, glassTint: -5, textSize: "large", corners: "round" },
      updates: { autoCheck: false, intervalHours: 0 },
    });
    expect([n.appearance.tint, n.appearance.tone, n.appearance.grain, n.appearance.glassTint]).toEqual([100, -100, 13, 0]);
    expect(n.appearance.glass).toBe(false);
    expect(n.appearance.textSize).toBe("large");
    expect(n.appearance.corners).toBe("round");
    expect(n.updates).toEqual({ autoCheck: false, intervalHours: 1 });
    expect(applyPatch(n, { updates: { intervalHours: 1000 } }).updates.intervalHours).toBe(168);
    for (const bad of [
      { appearance: { textSize: "huge" } },
      { appearance: { corners: 3 } },
      { appearance: { glass: "on" } },
      { updates: { autoCheck: 1 } },
      { updates: { channel: "beta" } },
    ])
      expect(() => applyPatch(DEFAULT_SETTINGS, bad), JSON.stringify(bad)).toThrow();
    const old = settingsFrom({ appearance: { theme: "dark", sidebarWidth: 300 } });
    expect(old.appearance.theme).toBe("dark");
    expect(old.appearance.glass).toBe(true);
    expect(old.updates.intervalHours).toBe(6);
    expect(DEFAULT_SETTINGS.updates).toEqual({ autoCheck: true, intervalHours: 6 });
    // The same cases as settings.rs › tabs_archive_after.
    expect(DEFAULT_SETTINGS.tabs).toEqual({ archiveAfter: "24h" });
    expect(applyPatch(DEFAULT_SETTINGS, { tabs: { archiveAfter: "7d" } }).tabs.archiveAfter).toBe("7d");
    expect(applyPatch(DEFAULT_SETTINGS, { tabs: { archiveAfter: "never" } }).tabs.archiveAfter).toBe("never");
    expect(() => applyPatch(DEFAULT_SETTINGS, { tabs: { archiveAfter: "3d" } })).toThrow();
    expect(() => applyPatch(DEFAULT_SETTINGS, { tabs: { sleep: true } })).toThrow();
  });

  it("load leniently", () => {
    const l = settingsFrom({ appearance: { theme: "sepia", density: "compact", future: 1 }, later: {}, cloud: { url: "https://c" } });
    expect(l.appearance.theme).toBe("system");
    expect(l.appearance.density).toBe("compact");
    expect(l.cloud.url).toBe("https://c");
    expect(settingsFrom("junk")).toEqual(DEFAULT_SETTINGS);
  });
});
