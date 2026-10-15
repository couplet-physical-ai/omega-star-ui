import { describe, expect, it } from "vitest";
import { applyPatch, DEFAULT_SETTINGS, settingsFrom } from "./settings";

// The same cases as crates/omega-core/src/settings.rs › patches_merge_clamp_and_refuse.
describe("settings patches", () => {
  it("merge, clamp and trim", () => {
    const s = DEFAULT_SETTINGS;
    let n = applyPatch(s, { appearance: { theme: "dark", sidebarWidth: 9000 } });
    expect(n.appearance).toEqual({ theme: "dark", density: "comfortable", reduceMotion: false, sidebarWidth: 420 });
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

  it("load leniently", () => {
    const l = settingsFrom({ appearance: { theme: "sepia", density: "compact", future: 1 }, later: {}, cloud: { url: "https://c" } });
    expect(l.appearance.theme).toBe("system");
    expect(l.appearance.density).toBe("compact");
    expect(l.cloud.url).toBe("https://c");
    expect(settingsFrom("junk")).toEqual(DEFAULT_SETTINGS);
  });
});
