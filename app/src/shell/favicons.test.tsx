// Site icons: one question to Rust per site (favicon_for, mocked here), the answer shared by every
// row of that site; a monogram when the site has none; a web tab's report replacing it; the plain
// browser's /favicon.ico fallback; and the sidebar's site rows drawing them unfiltered.
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { apply, initialSession } from "../omega/ops";
import { catalog } from "../omega";
import type { Actions } from "./actions";
import { Sidebar } from "./Sidebar";
import { sessionCommands } from "./Palette";
import { SiteIcon } from "./Favicon";
import { __setFaviconResolverForTest, monogram, prefetchFavicons, setFavicon, siteKey, sessionSiteUrls } from "./favicons";

vi.mock("../pages/registry", () => ({ prefetchPage: () => {} }));

const SVG = "data:image/svg+xml;base64,PHN2Zy8+";
const PNG = "data:image/png;base64,iVBORw0KGgo=";
const css = (f: string) => readFileSync(resolve(__dirname, f), "utf8");

afterEach(() => {
  cleanup();
  __setFaviconResolverForTest(null);
});

describe("favicons", () => {
  it("site keys drop www and default ports, like Rust's site_key", () => {
    expect(siteKey("https://www.github.com/a?b")).toBe("https://github.com");
    expect(siteKey("https://Slack.com:443/x")).toBe("https://slack.com");
    expect(siteKey("http://localhost:5173/")).toBe("http://localhost:5173");
    expect(siteKey("file:///etc/passwd")).toBeNull();
    expect(siteKey("not a url")).toBeNull();
    expect(siteKey(undefined)).toBeNull();
  });

  it("a monogram is the label's (else the host's) first letter on a colour hashed from the host", () => {
    const a = monogram("https://feads.apps.exowatt.com/board", "Feads");
    expect(a.letter).toBe("F");
    expect(a.color).toMatch(/^hsl\(\d+ 78% 46%\)$/);
    expect(monogram("https://feads.apps.exowatt.com/other")).toEqual(a); // same host, same colour
    expect(monogram("https://www.zeta.test/").letter).toBe("Z");
    expect(monogram("https://zeta.test/", "  · Monday").letter).toBe("M");
    expect(monogram("https://alpha.test/").color).not.toBe(monogram("https://omega.test/").color);
  });

  it("asks Rust once per site and every row of that site shows its icon in an <img>", async () => {
    const resolver = vi.fn(async (url: string) => (url.includes("github") ? SVG : PNG));
    __setFaviconResolverForTest(resolver);
    const { container } = render(
      <>
        <SiteIcon url="https://github.com/Exowatt-ExoDyne" />
        <SiteIcon url="https://www.github.com/orgs/x" />
        <SiteIcon url="https://exowatt2023.monday.com/boards/1" />
      </>,
    );
    // While asking: the space is held, no monogram flash.
    expect(container.querySelectorAll(".favicon-wait")).toHaveLength(3);
    await waitFor(() => expect(container.querySelectorAll("img.site-icon")).toHaveLength(3));
    expect(resolver).toHaveBeenCalledTimes(2); // github once, monday once
    const srcs = [...container.querySelectorAll("img")].map((i) => i.getAttribute("src"));
    expect(srcs).toEqual([SVG, SVG, PNG]);
    // Asked again later (a new row): answered from memory.
    render(<SiteIcon url="https://github.com/" />);
    expect(resolver).toHaveBeenCalledTimes(2);
  });

  it("a site with no icon (SSO-gated) gets a monogram until a web tab reports its own", async () => {
    __setFaviconResolverForTest(async () => null);
    const { container } = render(<SiteIcon url="https://feads.apps.exowatt.com/" label="Feads" />);
    await waitFor(() => expect(container.querySelector(".monogram")).toBeTruthy());
    const m = container.querySelector<HTMLElement>(".monogram")!;
    expect(m.textContent).toBe("F");
    expect(m.style.background).toBeTruthy();
    expect(container.querySelector("img")).toBeNull();
    // The tab loaded once, signed in: Rust's `favicon` event.
    act(() => setFavicon("https://feads.apps.exowatt.com", PNG));
    expect(container.querySelector("img.site-icon")?.getAttribute("src")).toBe(PNG);
    expect(container.querySelector(".monogram")).toBeNull();
  });

  it("a failed resolver falls back to the tab's reported icon, then the monogram", async () => {
    __setFaviconResolverForTest(async () => {
      throw new Error("offline");
    });
    const { container } = render(<SiteIcon url="https://slack.com/" hint="https://slack.com/favicon.ico" />);
    expect(container.querySelector("img")?.getAttribute("src")).toBe("https://slack.com/favicon.ico");
    fireEvent.error(container.querySelector("img")!);
    await waitFor(() => expect(container.querySelector(".monogram")?.textContent).toBe("S"));
  });

  it("in a plain browser (no Rust) a row loads the site's /favicon.ico, monogram on error", () => {
    __setFaviconResolverForTest(null);
    const { container } = render(<SiteIcon url="https://exowatt.zip.com/home" label="Zip" />);
    const img = container.querySelector("img.site-icon")!;
    expect(img.getAttribute("src")).toBe("https://exowatt.zip.com/favicon.ico");
    fireEvent.error(img);
    expect(container.querySelector(".monogram")?.textContent).toBe("Z");
  });

  it("prefetch asks each unknown site once, a few at a time, at idle", async () => {
    const resolver = vi.fn(async () => PNG);
    __setFaviconResolverForTest(resolver);
    prefetchFavicons(["https://a.test/1", "https://a.test/2", "https://www.b.test/", "ftp://x", "https://c.test/"]);
    await waitFor(() => expect(resolver).toHaveBeenCalledTimes(3));
    prefetchFavicons(["https://a.test/3", "https://c.test/"]); // all known now
    await new Promise((r) => setTimeout(r, 250));
    expect(resolver).toHaveBeenCalledTimes(3);
  });

  it("every space's site urls, the active space's pinned sites first", () => {
    const s = initialSession(catalog);
    const urls = sessionSiteUrls(s);
    expect(urls.slice(0, 3).map((u) => siteKey(u))).toEqual(["https://app.slack.com", "https://mail.google.com", "https://calendar.google.com"]);
    expect(urls.length).toBeGreaterThan(3);
    expect(urls.every((u) => /^https?:\/\//.test(u))).toBe(true);
    // Other spaces' bookmarks too (not just the active space's).
    const other = s.spaces[1].bookmarks.find((b) => b.page.kind === "web")!;
    expect(urls).toContain(other.page.params!.url);
  });
});

describe("sidebar site rows", () => {
  const actions = (): Actions => ({ call: vi.fn(async () => null), palette: vi.fn(), newEasel: vi.fn(), openWeb: vi.fn(), settings: vi.fn() });
  const show = (session = initialSession(catalog)) =>
    render(<Sidebar session={session} actions={actions()} onContextMenu={() => {}} onSpaceMenu={() => {}} />).container.querySelector("nav.sidebar")!;

  it("never-opened site bookmarks and pinned sites show their real favicon or a monogram; our pages keep lucide icons", async () => {
    __setFaviconResolverForTest(async (url) => (url.includes("monday.com") || url.includes("slack.com") ? PNG : null));
    const nav = show();
    await waitFor(() => expect(nav.querySelector(".favicon-wait")).toBeNull());
    const site = [...nav.querySelectorAll(".bookmarks .tab.bm.site")];
    const embed = [...nav.querySelectorAll(".bookmarks .tab.bm.embed")];
    expect(site.length).toBeGreaterThan(2);
    for (const row of site) expect(row.querySelector("img.site-icon, .monogram.site-icon")).toBeTruthy();
    for (const row of embed) {
      expect(row.querySelector("svg")).toBeTruthy();
      expect(row.querySelector(".site-icon")).toBeNull();
    }
    const monday = site.find((r) => r.getAttribute("title")!.includes("monday.com"))!;
    expect(monday.querySelector("img.site-icon")!.getAttribute("src")).toBe(PNG);
    const zip = site.find((r) => r.getAttribute("title")!.includes("zip.com"))!;
    expect(zip.querySelector(".monogram")!.textContent).toBe("Z");
    // Pinned Slack / Gmail / Calendar are web tabs: their site icons too, before they ever load.
    const pins = [...nav.querySelectorAll(".pinned .tab.pin")].filter((r) => /Slack|Gmail|Calendar/.test(r.textContent ?? ""));
    expect(pins).toHaveLength(3);
    for (const p of pins) expect(p.querySelector("svg")).toBeNull();
    expect(pins[0].querySelector("img.site-icon")!.getAttribute("src")).toBe(PNG);
    expect(pins[1].querySelector(".monogram")!.textContent).toBe("G");
  });

  it("a web tab in Today shows its site's icon by its current address", async () => {
    __setFaviconResolverForTest(async () => SVG);
    const s0 = initialSession(catalog);
    const s1 = apply(catalog, s0, "tab_open", { page: { kind: "web", params: { url: "https://github.com/Exowatt-ExoDyne" } }, title: "GitHub" });
    const nav = show(s1);
    await waitFor(() => expect(nav.querySelector(".today img.site-icon")?.getAttribute("src")).toBe(SVG));
  });

  it("the palette's web tab rows carry their address for the site icon", () => {
    const s = initialSession(catalog);
    const cmds = sessionCommands(s, vi.fn());
    const slack = cmds.find((c) => c.group === "Tabs" && c.title === "Slack")!;
    expect(siteKey(slack.site)).toBe("https://app.slack.com");
    expect(cmds.find((c) => c.group === "Pages")!.site).toBeUndefined();
  });

  it("site icons are kept out of the dimming and tinting .ti rules", () => {
    const sidebar = css("sidebar.css");
    // Every rule that dims or tints a row icon excludes site icons.
    for (const m of sidebar.matchAll(/([^{}]*\.ti[^{}]*)\{([^}]*)\}/g)) {
      const [, sel, body] = m;
      if (!/opacity:\s*0\.|color:/.test(body) || sel.includes("space-row")) continue;
      expect(sel, sel.trim()).toMatch(/:not\(\.site-icon\)/);
    }
    expect(sidebar).toMatch(/\.tab \.ti\.site-icon \{ opacity: 1; \}/);
    const own = css("favicon.css");
    expect(own).toMatch(/\.site-icon \{[^}]*opacity: 1;[^}]*filter: none;/);
  });
});
