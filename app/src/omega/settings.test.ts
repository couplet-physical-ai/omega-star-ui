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
      { omegastar: { url: "https://x" } },
      { omegastar: { account: null } },
      { version: 2 },
      "dark",
    ])
      expect(() => applyPatch(DEFAULT_SETTINGS, bad), JSON.stringify(bad)).toThrow();
    expect(() => applyPatch(DEFAULT_SETTINGS, { appearance: { colour: "red" } })).toThrow(/appearance\.colour/);
    expect(() => applyPatch(DEFAULT_SETTINGS, { omegastar: { clientId: "c" } })).toThrow(/signing in/);
  });

  it("load leniently", () => {
    const l = settingsFrom({ appearance: { theme: "sepia", density: "compact", future: 1 }, later: {}, cloud: { url: "https://c" } });
    expect(l.appearance.theme).toBe("system");
    expect(l.appearance.density).toBe("compact");
    expect(l.cloud.url).toBe("https://c");
    expect(settingsFrom("junk")).toEqual(DEFAULT_SETTINGS);
  });

  it("keep the omegastar sign-in (the same JSON as Rust's OmegastarSettings)", () => {
    expect(DEFAULT_SETTINGS.omegastar).toEqual({ url: "https://omegastar.exowatt.com", clientId: null, account: null });
    expect(DEFAULT_SETTINGS.secrets.omegastarToken).toBe(false);
    const account = { email: "ada@exowatt.com", name: "Ada", personId: "p1", keyId: "k1", via: "oauth_key" };
    const l = settingsFrom({ omegastar: { url: "http://localhost:8080", clientId: "c1", account } });
    expect(l.omegastar).toEqual({ url: "http://localhost:8080", clientId: "c1", account });
    expect(settingsFrom({ omegastar: { url: "nope" } }).omegastar).toEqual(DEFAULT_SETTINGS.omegastar);
  });
});
