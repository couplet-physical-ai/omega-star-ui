// Web tabs in the plain browser (no Rust): the toolbar and the iframe stand-in; the field's
// URL/search rows; what counts as covering the page area.
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { catalog } from "../../omega";
import { initialSession, apply } from "../../omega/ops";
import { webCommands } from "../../shell/Palette";
import { coveredIn } from "./webtab";
import WebPage from "./WebPage";

afterEach(cleanup);

function tabFor(url: string) {
  let s = initialSession(catalog);
  s = apply(catalog, s, "tab_open", { page: { kind: "web", params: { url } } });
  const tab = s.tabsById[s.spaces[0].activeTab!];
  return { tab, space: s.spaces[0] };
}

describe("WebPage (browser fallback)", () => {
  it("shows the site in a frame with the address in the bar, and a typed address updates the tab's params", () => {
    const { tab, space } = tabFor("https://example.com/");
    const setParams = vi.fn();
    const view = render(<WebPage tab={tab} space={space} visible setParams={setParams} setTitle={() => {}} open={() => {}} />);
    expect(tab.title).toBe("example.com");
    const frame = view.container.querySelector("iframe.web-frame")!;
    expect(frame.getAttribute("src")).toBe("https://example.com/");
    const field = view.container.querySelector<HTMLInputElement>("input.web-url")!;
    expect(field.value).toBe("https://example.com/");
    fireEvent.change(field, { target: { value: "exowatt.com/docs" } });
    fireEvent.submit(field.closest("form")!);
    expect(setParams).toHaveBeenCalledWith({ url: "https://exowatt.com/docs" });
    fireEvent.change(field, { target: { value: "not a url at all" } });
    fireEvent.submit(field.closest("form")!);
    expect(field.classList.contains("bad")).toBe(true);
    expect(setParams).toHaveBeenCalledTimes(1);
  });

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
