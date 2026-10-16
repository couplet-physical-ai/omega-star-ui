import { describe, expect, it } from "vitest";
import { applyPatch, DEFAULT_SETTINGS, hasOmegastarKey, SECRET_NAMES, settingsFrom } from "./settings";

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
      { secrets: { anthropicKey: true } },
      { cloud: { url: "https://x" } },
      { agent: { lane: "cloud" } },
      { omegastar: { account: null } },
      { version: 2 },
      "dark",
    ])
      expect(() => applyPatch(DEFAULT_SETTINGS, bad), JSON.stringify(bad)).toThrow();
    expect(() => applyPatch(DEFAULT_SETTINGS, { appearance: { colour: "red" } })).toThrow(/appearance\.colour/);
    expect(() => applyPatch(DEFAULT_SETTINGS, { omegastar: { clientId: "c" } })).toThrow(/signing in/);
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
      appearance: { tint: 140, tone: -300, grain: 12.6, glass: false, glassTint: -5, textSize: "large", corners: "round", accent: "orange" },
      updates: { autoCheck: false, intervalHours: 0 },
    });
    expect([n.appearance.tint, n.appearance.tone, n.appearance.grain, n.appearance.glassTint]).toEqual([100, -100, 13, 0]);
    expect(n.appearance.glass).toBe(false);
    expect(n.appearance.textSize).toBe("large");
    expect(n.appearance.corners).toBe("round");
    expect(n.appearance.accent).toBe("orange");
    expect(n.updates).toEqual({ autoCheck: false, intervalHours: 1 });
    expect(applyPatch(n, { updates: { intervalHours: 1000 } }).updates.intervalHours).toBe(168);
    for (const bad of [
      { appearance: { textSize: "huge" } },
      { appearance: { corners: 3 } },
      { appearance: { accent: "blue" } },
      { appearance: { glass: "on" } },
      { updates: { autoCheck: 1 } },
      { updates: { channel: "beta" } },
    ])
      expect(() => applyPatch(DEFAULT_SETTINGS, bad), JSON.stringify(bad)).toThrow();
    const old = settingsFrom({ appearance: { theme: "dark", sidebarWidth: 300 } });
    expect(old.appearance.theme).toBe("dark");
    expect(old.appearance.glass).toBe(true);
    expect(old.appearance.accent).toBe("red");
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
    const l = settingsFrom({ appearance: { theme: "sepia", density: "compact", future: 1 }, later: {}, cloud: { url: "https://c" }, agent: { lane: "cloud", maxTurns: 9 } });
    expect(l.appearance.theme).toBe("system");
    expect(l.appearance.density).toBe("compact");
    // The Copper Cloud days: the cloud block and lane are dropped, the rest kept.
    expect("cloud" in l).toBe(false);
    expect([l.agent.lane, l.agent.maxTurns]).toEqual(["gateway", 9]);
    expect(Object.keys(l.secrets).sort()).toEqual([...SECRET_NAMES].sort());
    expect(settingsFrom("junk")).toEqual(DEFAULT_SETTINGS);
  });

  it("keep the omegastar sign-in (the same JSON as Rust's OmegastarSettings)", () => {
    expect(DEFAULT_SETTINGS.omegastar).toEqual({ url: "https://omegastar.exowatt.com", clientId: null, account: null });
    expect(DEFAULT_SETTINGS.secrets.omegastarToken).toBe(false);
    const account = { email: "ada@exowatt.com", name: "Ada", personId: "p1", keyId: "k1", via: "oauth_key" };
    const l = settingsFrom({ omegastar: { url: "http://localhost:8080", clientId: "c1", account } });
    expect(l.omegastar).toEqual({ url: "http://localhost:8080", clientId: "c1", account });
    expect(settingsFrom({ omegastar: { url: "nope" } }).omegastar).toEqual(DEFAULT_SETTINGS.omegastar);
    // One URL setting: a new server (Settings › Connections) signs out of the old one.
    const signed = settingsFrom({ omegastar: { url: "http://localhost:8080", clientId: "c1", account } });
    expect(applyPatch(signed, { omegastar: { url: "http://LOCALHOST:8080/" } }).omegastar.account).toEqual(account);
    expect(applyPatch(signed, { omegastar: { url: "https://os.example.com" } }).omegastar).toEqual({ url: "https://os.example.com", clientId: null, account: null });
  });

  it("count either the sign-in's token or a pasted key as the one Omegastar identity", () => {
    const with_ = (omegastarToken: boolean, omegastarKey: boolean) => ({ secrets: { ...DEFAULT_SETTINGS.secrets, omegastarToken, omegastarKey } });
    expect([with_(false, false), with_(true, false), with_(false, true), with_(true, true)].map(hasOmegastarKey)).toEqual([false, true, true, true]);
    expect(hasOmegastarKey(null)).toBe(false);
  });
});
