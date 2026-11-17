// The browser twins of the chords browsers keep (⌘T, ⌘⇧T, ⌘W, Ctrl+Tab), View › Enter Full Screen in a
// browser, one Mac answer for keys and labels, and Settings › Keyboard listing them all.
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../pages/registry", async () => {
  const Page = ({ tab }: { tab: { id: string; title: string } }) => <div data-page={tab.id}>{tab.title}</div>;
  return { pages: new Proxy({}, { get: () => Page }), prefetchPage: () => {} };
});

import { omega, type Session } from "../omega";
import { App } from "./App";
import { BROWSER_TWINS, shownKeys, twinOf } from "./browserKeys";
import { extensions } from "./extensions";
import { isFullScreenKey, registerFullScreen, toggleFullScreen } from "./fullscreen";
import { platformName, isMac as macOf } from "../ui/human/helpers";
import { shortcutRows } from "./settings/KeyboardSection";

const press = (code: string, init: KeyboardEventInit = {}, target: EventTarget = document.body) =>
  act(() => void target.dispatchEvent(new KeyboardEvent("keydown", { code, key: code.replace(/^Key/, "").toLowerCase(), altKey: true, bubbles: true, cancelable: true, ...init })));

afterEach(cleanup);

describe("browser twins", () => {
  it("map each reserved chord to ⌥ + the same key (⌥↓/⌥↑ for Ctrl+Tab), shown only in a browser", () => {
    expect(BROWSER_TWINS).toEqual({ "mod+t": "alt+t", "mod+shift+t": "alt+shift+t", "mod+w": "alt+w", "ctrl+tab": "alt+down", "ctrl+shift+tab": "alt+up" });
    expect(shownKeys("mod+w", true, true)).toBe("⌥W");
    expect(shownKeys("mod+w", false, true)).toBe("⌘W");
    expect(shownKeys("mod+shift+t", true, false)).toBe("Alt+Shift+T");
    expect(shownKeys("mod+k", true, true)).toBe("⌘K");
  });

  it("are read by e.code, never in a text field, and never with ⌃ or ⌘ (⌃⌥ switches spaces)", () => {
    const e = (code: string, more: Partial<KeyboardEvent> = {}) => ({ altKey: true, ctrlKey: false, metaKey: false, shiftKey: false, isComposing: false, code, target: document.body, ...more });
    expect(twinOf(e("KeyT"))).toBe("palette");
    expect(twinOf(e("KeyT", { shiftKey: true }))).toBe("reopen");
    expect(twinOf(e("KeyW"))).toBe("close");
    expect(twinOf(e("ArrowDown"))).toBe("next");
    expect(twinOf(e("ArrowUp"))).toBe("previous");
    // Docs keeps ⌥← / ⌥→ (off the Mac), its tree ⌥⇧↑/↓; ⌃⌥ is spaces; ⌥ in a field types.
    for (const no of [e("ArrowLeft"), e("ArrowUp", { shiftKey: true }), e("KeyW", { ctrlKey: true }), e("KeyT", { metaKey: true }), e("KeyW", { altKey: false })]) expect(twinOf(no)).toBeNull();
    const field = document.createElement("input");
    expect(twinOf(e("KeyW", { target: field }))).toBeNull();
    const editor = document.createElement("div");
    editor.setAttribute("contenteditable", "true");
    expect(twinOf(e("KeyT", { target: editor }))).toBeNull();
  });

  it("drive the shell: ⌥W closes the page in front, ⌥↓/⌥↑ step, ⌥⇧T reopens, ⌥T opens search", async () => {
    localStorage.clear();
    Element.prototype.scrollIntoView ??= () => {};
    render(<App />);
    await act(async () => {});
    let s: Session = await omega.session();
    const sp = s.activeSpace;
    for (const serial of ["P3-1", "P3-2"]) await act(async () => void (s = await omega.call("tab_open", { page: { kind: "deploy.unit", params: { serial } }, space: sp })));
    const front = () => omega.session().then((x) => x.spaces.find((y) => y.id === sp)!.activeTab);
    const shown = await front();
    const closed = s.tabsById[shown!].page.params?.serial;
    press("KeyW");
    await act(async () => {});
    s = await omega.session();
    expect(s.tabsById[shown!]).toBeUndefined();
    const before = await front();
    press("ArrowDown");
    await act(async () => {});
    expect(await front()).not.toBe(before);
    press("ArrowUp");
    await act(async () => {});
    expect(await front()).toBe(before);
    press("KeyT", { shiftKey: true });
    await act(async () => {});
    expect(Object.values((await omega.session()).tabsById).some((t) => t.page.params?.serial === closed)).toBe(true);
    // Typing ⌥W in a field is a character, not a close.
    const field = document.createElement("input");
    document.body.append(field);
    const count = Object.keys((await omega.session()).tabsById).length;
    press("KeyW", {}, field);
    await act(async () => {});
    expect(Object.keys((await omega.session()).tabsById)).toHaveLength(count);
    field.remove();
    press("KeyT");
    expect(await screen.findByRole("dialog")).toBeTruthy();
  });
});

describe("full screen in a browser", () => {
  const doc = () => {
    const d = {
      fullscreenElement: null as Element | null,
      fullscreenEnabled: true,
      exitFullscreen: vi.fn(async () => void (d.fullscreenElement = null)),
      documentElement: { requestFullscreen: vi.fn(async () => void (d.fullscreenElement = document.body)) },
    };
    return d;
  };

  it("enters and leaves with the Fullscreen API; ⌃⌘F on a Mac", async () => {
    const d = doc();
    await toggleFullScreen(d);
    expect(d.documentElement.requestFullscreen).toHaveBeenCalledOnce();
    await toggleFullScreen(d);
    expect(d.exitFullscreen).toHaveBeenCalledOnce();
    await expect(toggleFullScreen({ ...doc(), fullscreenEnabled: false })).rejects.toThrow(/can't show Omega Star full screen/);
    expect(isFullScreenKey({ ctrlKey: true, metaKey: true, altKey: false, shiftKey: false, code: "KeyF" }, true)).toBe(true);
    expect(isFullScreenKey({ ctrlKey: true, metaKey: true, altKey: false, shiftKey: false, code: "KeyF" }, false)).toBe(false);
  });

  it("is one command whose title follows the state, with the platform's keys", () => {
    const d = doc();
    registerFullScreen(d, true);
    const cmd = () => extensions.commands.find((c) => c.id === "view.fullscreen")!;
    expect(cmd()).toMatchObject({ title: "Enter full screen", keys: "⌃⌘F" });
    d.fullscreenElement = document.body;
    registerFullScreen(d, false);
    expect(cmd()).toMatchObject({ title: "Exit full screen", keys: "F11" });
  });
});

describe("one Mac answer", () => {
  it("prefers userAgentData, then navigator.platform, then the user agent", () => {
    expect(platformName({ userAgentData: { platform: "macOS" }, platform: "Win32", userAgent: "" })).toBe("macOS");
    expect(macOf({ userAgentData: { platform: "macOS" }, platform: "", userAgent: "" })).toBe(true);
    expect(macOf({ userAgentData: { platform: "Windows" }, platform: "MacIntel", userAgent: "" })).toBe(false);
    expect(macOf({ platform: "", userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)" })).toBe(true);
    expect(macOf({ platform: "Linux x86_64", userAgent: "X11; Linux" })).toBe(false);
  });
});

describe("Settings › Keyboard", () => {
  it("lists search's ⌘T/⌘L and Docs back/forward, with the browser's twins in a browser", () => {
    const web = Object.fromEntries(shortcutRows(true, true).map(([k, w]) => [w, k]));
    expect(web["Open a page, record or app (the same search)"]).toBe("⌥T / ⌘L");
    expect(web["Close the record or page in front"]).toBe("⌥W");
    expect(web["Reopen what you just closed"]).toBe("⌥⇧T");
    expect(web["Next / previous open page"]).toBe("⌥↓ / ⌥↑");
    expect(web["Back / forward in Docs"]).toBe("⌘[ / ⌘]");
    const app = Object.fromEntries(shortcutRows(false, false).map(([k, w]) => [`${w}|${k}`, true]));
    expect(app["Close the record or page in front|Ctrl+W"]).toBe(true);
    expect(app["Next / previous open page|Ctrl+Tab / Ctrl+Shift+Tab"]).toBe(true);
    expect(app["Back / forward in Docs|Alt+← / Alt+→"]).toBe(true);
  });
});

