// Web tabs in the plain browser (no Rust): the toolbar and the iframe stand-in; the field's
// URL/search rows; what counts as covering the page area.
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { catalog } from "../../omega";
import { initialSession, apply } from "../../omega/ops";
import { webCommands } from "../../shell/Palette";
import { coveredIn } from "./webtab";
import { addressOrSearch, addressProblem, searchOf, siteName } from "./site";
import { webTitle } from "../../shell/tabTitle";
import WebPage from "./WebPage";

afterEach(cleanup);

function tabFor(url: string) {
  let s = initialSession(catalog);
  s = apply(catalog, s, "tab_open", { page: { kind: "web", params: { url } } });
  const tab = s.tabsById[s.spaces[0].activeTab!];
  return { tab, space: s.spaces[0] };
}

describe("WebPage (browser)", () => {
  it("shows a card that opens the site in a browser tab, not a blank frame; a typed address updates the tab's params", () => {
    const { tab, space } = tabFor("https://example.com/");
    const setParams = vi.fn();
    const pop = vi.spyOn(window, "open").mockReturnValue(null);
    const view = render(<WebPage tab={tab} space={space} visible setParams={setParams} setTitle={() => {}} open={() => {}} />);
    expect(tab.title).toBe("example.com");
    expect(view.container.querySelector("iframe")).toBeNull();
    expect(view.getByText("Websites open in your browser here. In the desktop app they open inside Omega Star.")).toBeTruthy();
    fireEvent.click(view.getByRole("button", { name: /Open example.com in a new tab/ }));
    expect(pop).toHaveBeenCalledWith("https://example.com/", "_blank", "noopener,noreferrer");
    expect(view.queryByRole("button", { name: "Back" })).toBeNull();
    expect(view.queryByRole("button", { name: "Forward" })).toBeNull();
    const field = view.container.querySelector<HTMLInputElement>("input.web-url")!;
    expect(field.value).toBe("https://example.com/");
    fireEvent.change(field, { target: { value: "exowatt.com/docs" } });
    fireEvent.submit(field.closest("form")!);
    expect(setParams).toHaveBeenCalledWith({ url: "https://exowatt.com/docs" });
    fireEvent.change(field, { target: { value: "lens cleaning robot" } });
    fireEvent.submit(field.closest("form")!);
    expect(setParams).toHaveBeenLastCalledWith({ url: "https://www.google.com/search?q=lens%20cleaning%20robot" });
    pop.mockRestore();
  });

  it("names the site by its bookmark title", () => {
    const { tab, space } = tabFor("https://exowatt.zip.com/home");
    const view = render(<WebPage tab={{ ...tab, title: "Zip" }} space={space} visible setParams={() => {}} setTitle={() => {}} open={() => {}} />);
    expect(view.getByRole("button", { name: /Open Zip in a new tab/ })).toBeTruthy();
    expect(view.getByText("exowatt.zip.com")).toBeTruthy();
  });

  it("an empty tab asks for an address, and has nothing to open yet", () => {
    const { tab, space } = tabFor("");
    const view = render(<WebPage tab={{ ...tab, page: { kind: "web", params: {} } }} space={space} visible setParams={() => {}} setTitle={() => {}} open={() => {}} />);
    expect(view.getByText("Type an address or search")).toBeTruthy();
    expect(view.getByRole("button", { name: "Open in your browser" }).hasAttribute("disabled")).toBe(true);
    expect(document.activeElement).toBe(view.getByLabelText("Address"));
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
  });
});

describe("web tabs and the session", () => {
  it("the tab's title and favicon follow tab_update (what Rust writes as the page loads)", () => {
    let s = initialSession(catalog);
    s = apply(catalog, s, "tab_open", { page: { kind: "web", params: { url: "https://github.com/Exowatt-ExoDyne" } } });
    const id = s.spaces[0].activeTab!;
    expect(s.tabsById[id].title).toBe("github.com");
    s = apply(catalog, s, "tab_update", { id, title: "Exowatt-ExoDyne", params: { url: "https://github.com/Exowatt-ExoDyne/omega-star", favicon: "https://github.com/favicon.ico" } });
    expect(s.tabsById[id]).toMatchObject({ title: "Exowatt-ExoDyne", page: { kind: "web", params: { url: "https://github.com/Exowatt-ExoDyne/omega-star", favicon: "https://github.com/favicon.ico" } } });
  });
});

describe("the field's web rows", () => {
  it("a URL opens as a web tab; anything else can be searched", () => {
    const open = vi.fn();
    const a = webCommands("exowatt.zip.com/home", open);
    expect(a.url?.title).toBe("Open https://exowatt.zip.com/home");
    a.url!.run();
    expect(open).toHaveBeenCalledWith("https://exowatt.zip.com/home");
    expect(webCommands("http://10.0.0.12/", open).url?.title).toBe("Open http://10.0.0.12/");
    expect(webCommands("localhost:5173", open).url?.title).toBe("Open http://localhost:5173/");
    const b = webCommands("lens cleaning robot", open);
    expect(b.url).toBeNull();
    b.search.run();
    expect(open).toHaveBeenLastCalledWith("https://www.google.com/search?q=lens%20cleaning%20robot");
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
