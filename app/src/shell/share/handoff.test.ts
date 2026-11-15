import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import type { DeepLink } from "../deepLink";
import {
  APP_SEEN_WITHIN_MS,
  bootHandoff,
  browserPlatform,
  currentInput,
  decideHandoff,
  DEBUG_KEY,
  getLinkPref,
  GUARD_KEY,
  HANDOFF_WAIT_MS,
  hasDesktopApp,
  isBot,
  isHandheld,
  isHandoffPending,
  hasAnswered,
  linkLabel,
  newNonce,
  setAnswered,
  setLinkPref,
  withNonce,
  type HandoffInput,
} from "./handoff";

const MAC_CHROME = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const WIN_EDGE = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36 Edg/131.0";
const LINUX_FF = "Mozilla/5.0 (X11; Linux x86_64; rv:132.0) Gecko/20100101 Firefox/132.0";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148";
const IPAD_AS_MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
const ANDROID = "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36";

const base: HandoffInput = { desktop: false, handheld: false, bot: false, visible: true, navigation: "navigate", looped: false, pref: null, hasApp: true, answered: false };
const ID = "0190a000-0000-7000-8000-00000000000a";
const serial: DeepLink = { kind: "entity", type: "serial", id: ID };

describe("decideHandoff", () => {
  it.each<[string, Partial<HandoffInput>, string]>([
    ["the server says the app is on this OS: offer it, never launch blind", {}, "offer"],
    ["the app answered a link in this browser", { answered: true, hasApp: null }, "app"],
    ["answered before, but this browser chose itself", { answered: true, pref: "browser" }, "web"],
    ["no app on this computer", { hasApp: false }, "web"],
    ["not known yet: ask the server", { hasApp: null }, "check"],
    ["chose the app", { pref: "app", hasApp: false }, "app"],
    ["chose this browser", { pref: "browser" }, "web"],
    ["already in the desktop app", { desktop: true, pref: "app" }, "web"],
    ["a phone or an iPad", { handheld: true, pref: "app" }, "web"],
    ["a bot or an unfurler", { bot: true, pref: "app" }, "web"],
    ["opened in a background tab", { visible: false }, "web"],
    ["a reload", { navigation: "reload", pref: "app" }, "web"],
    ["back or forward", { navigation: "back_forward" }, "web"],
    ["the same link a moment ago (no loop)", { looped: true, pref: "app" }, "web"],
  ])("%s", (_, over, want) => {
    expect(decideHandoff({ ...base, ...over })).toBe(want);
  });
});

describe("who is asking", () => {
  it("handhelds: phones, Android, and an iPad that says it is a Mac", () => {
    expect(isHandheld(IPHONE)).toBe(true);
    expect(isHandheld(ANDROID)).toBe(true);
    expect(isHandheld(IPAD_AS_MAC, 5)).toBe(true);
    expect(isHandheld(IPAD_AS_MAC, 0)).toBe(false);
    expect(isHandheld(MAC_CHROME)).toBe(false);
  });
  it("bots, previews, headless browsers and empty agents", () => {
    for (const ua of ["Slackbot-LinkExpanding 1.0", "Mozilla/5.0 HeadlessChrome/131", "curl/8.4", "", "Mozilla/5.0 (linux) jsdom/25"]) expect(isBot(ua)).toBe(true);
    expect(isBot(MAC_CHROME)).toBe(false);
  });
  it("the platform the desktop app must be on", () => {
    expect(browserPlatform(MAC_CHROME)).toBe("macos");
    expect(browserPlatform(WIN_EDGE)).toBe("windows");
    expect(browserPlatform(LINUX_FF)).toBe("linux");
    expect(browserPlatform("Mozilla/5.0")).toBeNull();
  });
  it("has the app: on this platform, seen lately", () => {
    const now = Date.parse("2026-10-16T12:00:00Z");
    const seen = (platform: string, daysAgo: number) => ({ platform, last_seen_at: new Date(now - daysAgo * 86_400_000).toISOString() });
    expect(hasDesktopApp([seen("macos", 1)], "macos", now)).toBe(true);
    expect(hasDesktopApp([seen("linux", 1)], "macos", now)).toBe(false);
    expect(hasDesktopApp([seen("macos", APP_SEEN_WITHIN_MS / 86_400_000 + 1)], "macos", now)).toBe(false);
    expect(hasDesktopApp([seen("windows", 1)], null, now)).toBe(true);
    expect(hasDesktopApp(undefined, "macos", now)).toBe(false);
  });
});

describe("the browser's choice and memory", () => {
  beforeEach(() => (localStorage.clear(), sessionStorage.clear()));

  it("the preference is per browser: app, browser or automatic", () => {
    expect(getLinkPref()).toBeNull();
    setLinkPref("browser");
    expect(getLinkPref()).toBe("browser");
    setLinkPref(null);
    expect(getLinkPref()).toBeNull();
    localStorage.setItem("omega-star.links.open-in.v1", "weird");
    expect(getLinkPref()).toBeNull();
  });
  it("a link handed off a moment ago is not handed off again", () => {
    const app = `omegastar://open/serial/${ID}`;
    expect(currentInput(app).looped).toBe(false);
    sessionStorage.setItem(GUARD_KEY, JSON.stringify({ link: app, at: Date.now() }));
    expect(currentInput(app).looped).toBe(true);
    expect(currentInput("omegastar://page/changewatch").looped).toBe(false);
  });
  it("QA can stand in for the server's has-app answer", () => {
    localStorage.setItem(DEBUG_KEY, "1");
    expect(currentInput("x").hasApp).toBe(true);
    localStorage.setItem(DEBUG_KEY, "0");
    expect(currentInput("x").hasApp).toBe(false);
  });
  it("remembers the app answered, per browser and OS", () => {
    // One instant for the test and for setAnswered's own Date.now(): on a busy box the two were 2+ ms apart, and
    // "just past the window" (now + window + 1) was still inside it.
    vi.useFakeTimers({ toFake: ["Date"] });
    onTestFinished(() => void vi.useRealTimers());
    const now = Date.now();
    expect(hasAnswered(now, "linux")).toBe(false);
    setAnswered(true, "linux");
    expect(hasAnswered(now, "linux")).toBe(true);
    expect(hasAnswered(now, "macos")).toBe(false);
    expect(hasAnswered(now + APP_SEEN_WITHIN_MS + 1, "linux")).toBe(false);
    setAnswered(false);
    expect(hasAnswered(now, "linux")).toBe(false);
  });
  it("a handoff carries a one-time nonce on the app link", () => {
    const n = newNonce();
    expect(n).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
    expect(newNonce()).not.toBe(n);
    expect(withNonce("omegastar://page/changewatch", n)).toBe(`omegastar://page/changewatch?handoff=${n}`);
    expect(withNonce("omegastar://page/x?space=rnd", n)).toBe(`omegastar://page/x?space=rnd&handoff=${n}`);
  });
  it("names what is opening before the server does", () => {
    expect(linkLabel(serial)).toBe("Serial");
    expect(linkLabel({ kind: "entity", type: "work_order", id: ID })).toBe("Work order");
    expect(linkLabel({ kind: "page", page: { kind: "deploy.sites" } })).toBe("Sites");
    // An Overview is named by its space (S74).
    expect(linkLabel({ kind: "page", page: { kind: "space.home" }, space: "deployment" })).toBe("Deployment");
    expect(linkLabel({ kind: "canvas", id: ID })).toBe("Canvas");
  });
});

describe("bootHandoff", () => {
  afterEach(() => vi.restoreAllMocks());

  it("in tests (jsdom is a bot) and every other no, the link just opens here", () => {
    const open = vi.fn();
    bootHandoff({ link: serial, app: `omegastar://open/serial/${ID}`, open });
    expect(open).toHaveBeenCalledOnce();
    expect(isHandoffPending()).toBe(false);
  });
  it("waits long enough for the app to come forward, not long enough to feel stuck", () => {
    expect(HANDOFF_WAIT_MS).toBeGreaterThanOrEqual(1500);
    expect(HANDOFF_WAIT_MS).toBeLessThanOrEqual(2500);
  });
});
