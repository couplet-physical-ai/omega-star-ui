import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS, type Settings } from "../../omega/settings";

const signedIn: Settings = {
  ...DEFAULT_SETTINGS,
  omegastar: { ...DEFAULT_SETTINGS.omegastar, url: "https://omegastar.exowatt.com" },
  secrets: { ...DEFAULT_SETTINGS.secrets, omegastarToken: true },
};

/** runtime.ts as the desktop app (Tauri) evaluates it. */
async function asDesktop() {
  (window as unknown as { __TAURI_INTERNALS__?: object }).__TAURI_INTERNALS__ = {};
  vi.resetModules();
  return import("./runtime");
}

afterEach(() => {
  delete (window as unknown as { __TAURI_INTERNALS__?: object }).__TAURI_INTERNALS__;
  vi.resetModules();
});

describe("the desktop and the site relay", () => {
  it("relays when Settings has Omegastar but no site EMS, and goes direct once it has one", async () => {
    const { viaRelay, liveGaps, depsFor } = await asDesktop();
    expect(viaRelay(signedIn)).toBe(true);
    expect(liveGaps(signedIn)).toEqual([]);
    expect(depsFor("live", signedIn).relay).toBeTruthy();
    const direct: Settings = { ...signedIn, siteEms: { ...signedIn.siteEms, url: "https://10.0.0.12/site-api" } };
    expect(viaRelay(direct)).toBe(false);
    expect(liveGaps(direct)).toEqual(["site login email", "site password"]);
    expect(depsFor("live", direct).relay).toBeUndefined();
  });

  it("still asks for Omegastar itself", async () => {
    const { liveGaps } = await asDesktop();
    expect(liveGaps(DEFAULT_SETTINGS)).toEqual(["Omegastar sign-in or key"]);
  });
});
