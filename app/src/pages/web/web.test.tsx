// Web pages in the plain browser (no Rust): the quiet header and the open-in-browser line; the field's
// URL/search rows; what counts as covering the page area.
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { catalog } from "../../omega";
import { initialSession, apply } from "../../omega/ops";
import { coveredIn } from "./webtab";
import { addressOrSearch, addressProblem, searchOf, siteName } from "./site";
import { webTitle } from "../../shell/tabTitle";
import WebPage from "./WebPage";

const mobileDescriptors = {
  userAgent: Object.getOwnPropertyDescriptor(navigator, "userAgent"),
  maxTouchPoints: Object.getOwnPropertyDescriptor(navigator, "maxTouchPoints"),
};
const tauriDescriptor = Object.getOwnPropertyDescriptor(window, "__TAURI_INTERNALS__");

afterEach(() => {
  cleanup();
  for (const [key, descriptor] of Object.entries(mobileDescriptors)) {
    if (descriptor) Object.defineProperty(navigator, key, descriptor);
    else Reflect.deleteProperty(navigator, key);
  }
  if (tauriDescriptor) Object.defineProperty(window, "__TAURI_INTERNALS__", tauriDescriptor);
  else Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
  vi.restoreAllMocks();
  vi.resetModules();
});

async function mobileWebPage() {
  Object.defineProperty(window, "__TAURI_INTERNALS__", { value: {}, configurable: true });
  Object.defineProperty(navigator, "userAgent", { value: "iPhone", configurable: true });
  Object.defineProperty(navigator, "maxTouchPoints", { value: 5, configurable: true });
  vi.resetModules();
  return (await import("./WebPage")).default;
}

function tabFor(url: string) {
  let s = initialSession(catalog);
  s = apply(catalog, s, "tab_open", { page: { kind: "web", params: { url } } });
  const tab = s.tabsById[s.spaces[0].activeTab!];
  return { tab, space: s.spaces[0] };
}

describe("WebPage (browser)", () => {
  it("renders an old or agent-opened site quietly: its name, no address field, one way out to the browser", () => {
    const { tab, space } = tabFor("https://example.com/");
    const pop = vi.spyOn(window, "open").mockReturnValue(null);
    const view = render(<WebPage tab={tab} space={space} visible setParams={() => {}} setTitle={() => {}} open={() => {}} />);
    expect(tab.title).toBe("example.com");
    expect(view.container.querySelector("iframe")).toBeNull();
    // Omega Star isn't a browser: nothing invites typing an address.
    expect(view.container.querySelector("input")).toBeNull();
    expect(view.container.textContent).not.toMatch(/Type an address|search|new tab/i);
    expect(view.getByRole("heading", { level: 1 }).textContent).toBe("example.com");
    expect(view.getByText("example.com opens in your browser.")).toBeTruthy();
    fireEvent.click(view.getByRole("button", { name: /Open in browser/ }));
    expect(pop).toHaveBeenCalledWith("https://example.com/", "_blank", "noopener,noreferrer");
    expect(view.queryByRole("button", { name: "Back" })).toBeNull();
    // The ⋯ menu holds the same way out.
    pop.mockClear();
    fireEvent.click(view.getByRole("button", { name: "More for example.com" }));
    fireEvent.click(view.getByRole("menuitem", { name: /Open in browser ↗/ }));
    expect(pop).toHaveBeenCalledWith("https://example.com/", "_blank", "noopener,noreferrer");
    pop.mockRestore();
  });

  it("a stored web tab in the mobile app offers the system browser instead of a child webview", async () => {
    const MobileWebPage = await mobileWebPage();
    const { tab, space } = tabFor("https://example.com/");
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    const view = render(<MobileWebPage tab={tab} space={space} visible setParams={() => {}} setTitle={() => {}} open={() => {}} />);

    expect(view.getByText("Opens in your browser")).toBeTruthy();
    expect(view.getByRole("button", { name: /Open in browser/ })).toBeTruthy();
    expect(view.queryByRole("button", { name: "Back" })).toBeNull();
    fireEvent.click(view.getByRole("button", { name: /Open in browser/ }));
    expect(open).toHaveBeenCalledWith("https://example.com/", "_blank", "noopener,noreferrer");
  });

  it("names the site by its saved title", () => {
    const { tab, space } = tabFor("https://exowatt.zip.com/home");
    const view = render(<WebPage tab={{ ...tab, title: "Zip" }} space={space} visible setParams={() => {}} setTitle={() => {}} open={() => {}} />);
    expect(view.getByRole("heading", { level: 1 }).textContent).toBe("Zip");
    expect(view.getByRole("heading", { level: 1 }).getAttribute("title")).toBe("exowatt.zip.com");
  });

  it("an empty web page says so in one line and never asks for an address", () => {
    const { tab, space } = tabFor("");
    const view = render(<WebPage tab={{ ...tab, page: { kind: "web", params: {} } }} space={space} visible setParams={() => {}} setTitle={() => {}} open={() => {}} />);
    expect(view.getByText("Nothing to show here.")).toBeTruthy();
    expect(view.container.querySelector("input")).toBeNull();
    expect(view.queryByText(/Type an address/)).toBeNull();
  });
});

describe("site words", () => {
  it("reads a typed line as an address or a search, and names sites", () => {
    expect(addressOrSearch("exowatt.zip.com/home")).toBe("https://exowatt.zip.com/home");
    expect(addressOrSearch("localhost:5173")).toBe("http://localhost:5173/");
    expect(addressOrSearch("p3 lens")).toBe("https://www.google.com/search?q=p3%20lens");
    expect(addressOrSearch("  ")).toBeNull();
    // An address with a scheme that isn't one is said, never silently searched.
    expect(addressProblem("http://exa mple .com/<>")).toMatch(/^That address has spaces in it/);
    expect(addressProblem("p3 lens")).toBeNull();
    expect(addressProblem("https://exowatt.com/")).toBeNull();
    expect(searchOf("https://www.google.com/search?q=p3%20lens")).toBe("p3 lens");
    expect(searchOf("https://github.com/search?q=x")).toBeNull();
    expect(webTitle("https://www.google.com/search?q=p3%20lens")).toBe("p3 lens · Google search");
    expect(siteName("Zip", "https://exowatt.zip.com/home")).toBe("Zip");
    expect(siteName("www.github.com", "https://www.github.com/x")).toBe("github.com");
    expect(siteName("https://a.example/x", "https://a.example/x")).toBe("a.example");
    expect(siteName("", "nonsense")).toBe("this site");
    // An Exowatt app by its name, as the sidebar and breadcrumb call it.
    expect(siteName("gate.apps.exowatt.com", "https://gate.apps.exowatt.com/")).toBe("Gate");
  });
});

describe("web tabs and the session", () => {
  it("the tab's title and favicon follow tab_update (what Rust writes as the page loads)", () => {
    let s = initialSession(catalog);
    s = apply(catalog, s, "tab_open", { page: { kind: "web", params: { url: "https://github.com/Exowatt-PhysicalAI" } } });
    const id = s.spaces[0].activeTab!;
    expect(s.tabsById[id].title).toBe("github.com");
    s = apply(catalog, s, "tab_update", { id, title: "Exowatt-PhysicalAI", params: { url: "https://github.com/Exowatt-PhysicalAI/omega-star", favicon: "https://github.com/favicon.ico" } });
    expect(s.tabsById[id]).toMatchObject({ title: "Exowatt-PhysicalAI", page: { kind: "web", params: { url: "https://github.com/Exowatt-PhysicalAI/omega-star", favicon: "https://github.com/favicon.ico" } } });
  });
});

describe("covering the page area", () => {
  it("the palette's scrim and a menu cover it; a side panel doesn't", () => {
    const root = document.createElement("div");
    expect(coveredIn(root)).toBe(false);
    root.innerHTML = '<div class="side-panel"></div>';
    expect(coveredIn(root)).toBe(false);
    root.innerHTML = '<div class="pal-scrim"><div class="pal"></div></div>';
    expect(coveredIn(root)).toBe(true);
    root.innerHTML = '<div class="menu" role="menu"></div>';
    expect(coveredIn(root)).toBe(true);
  });
});
