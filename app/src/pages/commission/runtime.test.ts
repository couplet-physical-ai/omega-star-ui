import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS, type Settings } from "../../omega/settings";

const signedIn: Settings = {
  ...DEFAULT_SETTINGS,
  omegastar: { ...DEFAULT_SETTINGS.omegastar, url: "https://omegastar.exowatt.com" },
  secrets: { ...DEFAULT_SETTINGS.secrets, omegastarToken: true },
};

const tauriDescriptor = Object.getOwnPropertyDescriptor(window, "__TAURI_INTERNALS__");
const userAgentDescriptor = Object.getOwnPropertyDescriptor(navigator, "userAgent");
const touchDescriptor = Object.getOwnPropertyDescriptor(navigator, "maxTouchPoints");

/** runtime.ts as the desktop app (Tauri) evaluates it. */
async function asDesktop() {
  Object.defineProperty(window, "__TAURI_INTERNALS__", { value: {}, configurable: true });
  vi.resetModules();
  return import("./runtime");
}

/** A mobile Tauri app still has the Rust bridge; the platform caps distinguish it from desktop. */
async function asMobile() {
  Object.defineProperty(window, "__TAURI_INTERNALS__", { value: {}, configurable: true });
  Object.defineProperty(navigator, "userAgent", { value: "iPhone", configurable: true });
  Object.defineProperty(navigator, "maxTouchPoints", { value: 5, configurable: true });
  vi.resetModules();
  return import("./runtime");
}

afterEach(() => {
  if (tauriDescriptor) Object.defineProperty(window, "__TAURI_INTERNALS__", tauriDescriptor);
  else Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
  if (userAgentDescriptor) Object.defineProperty(navigator, "userAgent", userAgentDescriptor);
  else Reflect.deleteProperty(navigator, "userAgent");
  if (touchDescriptor) Object.defineProperty(navigator, "maxTouchPoints", touchDescriptor);
  else Reflect.deleteProperty(navigator, "maxTouchPoints");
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

  it("routes mobile commissioning through the relay even if a desktop EMS URL is saved", async () => {
    const { viaRelay, liveGaps, depsFor, deviceKind } = await asMobile();
    const { caps } = await import("../../omega/platform");
    const direct: Settings = { ...signedIn, siteEms: { ...signedIn.siteEms, url: "https://10.0.0.12/site-api" } };

    expect(caps.directSiteEms).toBe(false);
    expect(deviceKind()).toBe("phone");
    expect(viaRelay(direct)).toBe(true);
    expect(liveGaps(direct)).toEqual([]);
    expect(depsFor("live", direct).relay).toBeTruthy();
  });

  it("still asks for Omegastar itself", async () => {
    const { liveGaps } = await asDesktop();
    expect(liveGaps(DEFAULT_SETTINGS)).toEqual(["Omegastar sign-in or key"]);
  });
});
