import { describe, expect, it } from "vitest";
import { AGENT_LOCKED, applyPatch, DEFAULT_SETTINGS, settingsFrom } from "./settings";

// The same cases as crates/omega-core/src/settings.rs › passwords_defaults_patches_and_the_agent_lock.
describe("passwords settings", () => {
  it("defaults, patches, clamps and refusals", () => {
    expect(DEFAULT_SETTINGS.passwords).toEqual({ saveTo: "keychain", offerToSave: true, fillEverything: true, stayUnlocked: true, autoLockMinutes: 0, agentAccess: "off" });
    const n = applyPatch(DEFAULT_SETTINGS, { passwords: { saveTo: "bitwarden", autoLockMinutes: 9000, agentAccess: "shared" } });
    expect(n.passwords.saveTo).toBe("bitwarden");
    expect(n.passwords.autoLockMinutes).toBe(1440);
    expect(n.passwords.agentAccess).toBe("shared");
    expect(n.passwords.offerToSave).toBe(true);
    for (const bad of [{ passwords: { saveTo: "lastpass" } }, { passwords: { agentAccess: "some" } }, { passwords: { masterPassword: "x" } }])
      expect(() => applyPatch(DEFAULT_SETTINGS, bad), JSON.stringify(bad)).toThrow();
    // An older settings file without passwords loads with the defaults.
    expect(settingsFrom({ appearance: { theme: "dark" } }).passwords).toEqual(DEFAULT_SETTINGS.passwords);
    expect(settingsFrom({ passwords: { saveTo: "onepassword", agentAccess: "nope" } }).passwords).toEqual({ ...DEFAULT_SETTINGS.passwords, saveTo: "onepassword" });
  });

  it("names the person-only setting the MCP server refuses", () => {
    expect(AGENT_LOCKED).toEqual([["passwords", "agentAccess"]]);
  });
});
