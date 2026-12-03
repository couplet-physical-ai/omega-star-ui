// Leaving Omega Star in a browser: a link click inside a gesture (popup blockers let it through), an
// opener-less window outside one, and a toast that names the site when the browser blocks the tab.
import { afterEach, describe, expect, it, vi } from "vitest";
import { openInBrowserTab, openOutside } from "./external";

const activation = (isActive: boolean | null) =>
  isActive === null ? Reflect.deleteProperty(navigator, "userActivation") : Object.defineProperty(navigator, "userActivation", { value: { isActive }, configurable: true });
const navProps = ["userAgent", "maxTouchPoints"] as const;
const navDescriptors = Object.fromEntries(navProps.map((key) => [key, Object.getOwnPropertyDescriptor(navigator, key)]));
const tauriDescriptor = Object.getOwnPropertyDescriptor(window, "__TAURI_INTERNALS__");

afterEach(() => {
  activation(null);
  for (const key of navProps) {
    const descriptor = navDescriptors[key];
    if (descriptor) Object.defineProperty(navigator, key, descriptor);
    else Reflect.deleteProperty(navigator, key);
  }
  if (tauriDescriptor) Object.defineProperty(window, "__TAURI_INTERNALS__", tauriDescriptor);
  else Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
  vi.restoreAllMocks();
  vi.resetModules();
  document.querySelectorAll(".link-toast").forEach((t) => t.remove());
});

describe("a new browser tab", () => {
  it("in a click: a real target=_blank noopener link, not window.open", () => {
    activation(true);
    const open = vi.spyOn(window, "open");
    const clicked: HTMLAnchorElement[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push(this);
    });
    expect(openInBrowserTab("https://gate.apps.exowatt.com/")).toBe(true);
    expect(open).not.toHaveBeenCalled();
    expect(clicked.map((a) => [a.href, a.target, a.rel])).toEqual([["https://gate.apps.exowatt.com/", "_blank", "noopener noreferrer"]]);
    expect(document.querySelector("a[target=_blank]")).toBeNull();
  });

  it("outside a gesture: an opener-less window pointed at the site", () => {
    activation(false);
    const tab = { opener: window as unknown, location: { href: "" } };
    vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
    expect(openInBrowserTab("https://floor.apps.exowatt.com/")).toBe(true);
    expect(window.open).toHaveBeenCalledWith("about:blank", "_blank");
    expect(tab.opener).toBeNull();
    expect(tab.location.href).toBe("https://floor.apps.exowatt.com/");
  });

  it("blocked: says so, with the site's name", () => {
    activation(false);
    vi.spyOn(window, "open").mockReturnValue(null);
    expect(openInBrowserTab("https://floor.apps.exowatt.com/x")).toBe(false);
    expect(document.querySelector(".link-toast")?.textContent).toBe("The browser blocked a new tabAllow pop-ups for this site to open floor.apps.exowatt.com.");
  });

  it("a browser that can't say: window.open as before", () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    openOutside("https://gate.apps.exowatt.com/");
    expect(open).toHaveBeenCalledWith("https://gate.apps.exowatt.com/", "_blank", "noopener,noreferrer");
  });

  it("a Tauri mobile app opens outside Omega Star without calling a desktop opener", async () => {
    Object.defineProperty(window, "__TAURI_INTERNALS__", { value: {}, configurable: true });
    Object.defineProperty(navigator, "userAgent", { value: "iPhone", configurable: true });
    Object.defineProperty(navigator, "maxTouchPoints", { value: 5, configurable: true });
    activation(null);
    vi.resetModules();
    const mobile = await import("./external");
    const open = vi.spyOn(window, "open").mockReturnValue(null);

    mobile.openOutside("https://gate.apps.exowatt.com/");

    expect(open).toHaveBeenCalledWith("https://gate.apps.exowatt.com/", "_blank", "noopener,noreferrer");
  });

  it("only http(s) leaves", () => {
    const open = vi.spyOn(window, "open");
    openOutside("javascript:alert(1)");
    openOutside("file:///etc/passwd");
    expect(open).not.toHaveBeenCalled();
  });
});
