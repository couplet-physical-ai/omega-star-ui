// Site icons: the bundled icon first (public/favicons/manifest.json, no network); for any other site
// one question to Rust per site (favicon_for, mocked here), the answer shared by every row of that
// site; a monogram when the site has none; a web tab's report replacing it; the plain browser's
// /favicon.ico fallback; and the sidebar's site rows drawing them unfiltered.
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { apply, initialSession } from "../omega/ops";
import { catalog } from "../omega";
import type { Actions } from "./actions";
import { Sidebar } from "./Sidebar";
import { sessionCommands } from "./Palette";
import { SiteIcon, TabGlyph } from "./Favicon";
import {
  __setBundledFaviconsForTest, __setFaviconResolverForTest, bundledFavicon, bundledKey, monogram, prefetchFavicons, requestFavicon, setFavicon, siteKey, sessionSiteUrls,
} from "./favicons";

vi.mock("../pages/registry", () => ({ prefetchPage: () => {} }));

const SVG = "data:image/svg+xml;base64,PHN2Zy8+";
const PNG = "data:image/png;base64,iVBORw0KGgo=";
const css = (f: string) => readFileSync(resolve(__dirname, f), "utf8");

afterEach(() => {
  cleanup();
  __setFaviconResolverForTest(null);
  __setBundledFaviconsForTest(null);
  delete document.documentElement.dataset.theme;
});

describe("favicons", () => {
  // The resolver's own behaviour, for sites with nothing bundled.
  beforeEach(() => __setBundledFaviconsForTest({ sites: {} }));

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

  it("bundled icons: site key or the longest path prefix, the dark variant in a dark window, under the build's base", () => {
    __setBundledFaviconsForTest({
      sites: {
        "https://docs.test": "docs.png",
        "https://docs.test/forms": "forms.png",
        "https://docs.test/forms/x": "forms-x.png",
        "https://hub.test": { file: "hub.svg", dark: "hub-dark.svg" },
      },
    });
    expect(bundledFavicon("https://www.docs.test/doc/1")).toEqual({ src: "/favicons/docs.png", specific: false });
    expect(bundledFavicon("https://docs.test/forms/d/1/viewform")).toEqual({ src: "/favicons/forms.png", specific: true });
    expect(bundledFavicon("https://docs.test/forms")?.src).toBe("/favicons/forms.png");
    expect(bundledFavicon("https://docs.test/formsy")?.src).toBe("/favicons/docs.png"); // a segment, not a string prefix
    expect(bundledFavicon("https://docs.test/forms/x/y")?.src).toBe("/favicons/forms-x.png");
    expect(bundledFavicon("https://hub.test/a")?.src).toBe("/favicons/hub.svg");
    expect(bundledFavicon("https://hub.test/a", true)?.src).toBe("/favicons/hub-dark.svg");
    expect(bundledFavicon("https://docs.tester/")).toBeNull();
    expect(bundledFavicon("http://docs.test/")).toBeNull(); // another scheme is another site
    expect(bundledFavicon("not a url")).toBeNull();
  });

  it("resolver order: the bundled icon at once with no question to Rust, until a web tab teaches a newer one", async () => {
    __setBundledFaviconsForTest({ sites: { "https://sso.test": "sso.png" } });
    const resolver = vi.fn(async () => PNG);
    __setFaviconResolverForTest(resolver);
    const { container } = render(<SiteIcon url="https://sso.test/app" label="SSO" />);
    expect(container.querySelector(".favicon-wait")).toBeNull(); // no wait: it is right there
    expect(container.querySelector("img.site-icon")!.getAttribute("src")).toBe("/favicons/sso.png");
    expect(requestFavicon("https://sso.test/other")).toBeNull();
    prefetchFavicons(["https://sso.test/"]);
    await new Promise((r) => setTimeout(r, 250));
    expect(resolver).not.toHaveBeenCalled();
    // The tab loaded the live site: its icon is newer than what shipped.
    act(() => setFavicon("https://sso.test", SVG));
    expect(container.querySelector("img.site-icon")!.getAttribute("src")).toBe(SVG);
  });

  it("resolver order: a path-specific bundled icon beats the site-wide icon a tab taught", () => {
    __setBundledFaviconsForTest({ sites: { "https://docs.test/forms": "forms.png" } });
    __setFaviconResolverForTest(async () => PNG);
    act(() => setFavicon("https://docs.test", SVG)); // a Docs tab taught docs.test's icon
    const { container } = render(
      <>
        <SiteIcon url="https://docs.test/forms/d/1" />
        <SiteIcon url="https://docs.test/document/d/2" />
      </>,
    );
    const srcs = [...container.querySelectorAll("img")].map((i) => i.getAttribute("src"));
    expect(srcs).toEqual(["/favicons/forms.png", SVG]);
  });

  it("resolver order: the live tab's reported icon, then the bundled one (the dark file in a dark window), then the monogram", () => {
    __setBundledFaviconsForTest({ sites: { "https://hub.test": { file: "hub.svg", dark: "hub-dark.svg" } } });
    __setFaviconResolverForTest(async () => null);
    document.documentElement.dataset.theme = "dark";
    const { container } = render(<SiteIcon url="https://hub.test/" hint="https://hub.test/live.ico" label="Hub" />);
    const img = () => container.querySelector("img.site-icon");
    expect(img()!.getAttribute("src")).toBe("https://hub.test/live.ico");
    fireEvent.error(img()!); // the reported icon would not load here (signed-out fetch)
    expect(img()!.getAttribute("src")).toBe("/favicons/hub-dark.svg");
    fireEvent.error(img()!);
    expect(container.querySelector(".monogram")?.textContent).toBe("H");
  });

  it("in a plain browser the bundled icon comes before the site's /favicon.ico", () => {
    __setBundledFaviconsForTest({ sites: { "https://zip.test": "zip.svg" } });
    __setFaviconResolverForTest(null);
    const { container } = render(<SiteIcon url="https://zip.test/home" label="Zip" />);
    const img = container.querySelector("img.site-icon")!;
    expect(img.getAttribute("src")).toBe("/favicons/zip.svg");
    fireEvent.error(img);
    expect(container.querySelector("img.site-icon")!.getAttribute("src")).toBe("https://zip.test/favicon.ico");
  });

  it("an app tab draws its app's site icon, not its lucide icon", () => {
    __setBundledFaviconsForTest({ sites: { "https://gate.test": "gate.png" } });
    const tab = { id: "t", title: "Gate", page: { kind: "app", params: { app: "gate", url: "https://gate.test/" } } } as unknown as Parameters<typeof TabGlyph>[0]["tab"];
    const { container } = render(<TabGlyph tab={tab} />);
    expect(container.querySelector("svg")).toBeNull();
    expect(container.querySelector("img.site-icon")!.getAttribute("src")).toBe("/favicons/gate.png");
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

  it("never-opened site bookmarks and pinned sites show their bundled favicon (else resolved, else a monogram); our pages keep lucide icons", async () => {
    const resolver = vi.fn(async (url: string) => (url.includes("cloud-ems") ? PNG : null));
    __setFaviconResolverForTest(resolver);
    const nav = show();
    await waitFor(() => expect(nav.querySelector(".favicon-wait")).toBeNull());
    const site = [...nav.querySelectorAll(".bookmarks .tab.bm.site")];
    const embed = [...nav.querySelectorAll(".bookmarks .tab.bm.embed")];
    expect(site.length).toBeGreaterThan(2);
    for (const row of site) {
      expect(row.querySelector("img.site-icon, .monogram.site-icon")).toBeTruthy();
      expect(row.querySelector("svg")).toBeNull(); // never a lucide glyph
    }
    for (const row of embed) {
      expect(row.querySelector("svg")).toBeTruthy();
      expect(row.querySelector(".site-icon")).toBeNull();
    }
    const src = (host: string) => site.find((r) => r.getAttribute("title")!.includes(host))!.querySelector("img.site-icon")!.getAttribute("src");
    expect(src("monday.com")).toBe("/favicons/exowatt2023.monday.com.png");
    expect(src("zip.com")).toBe("/favicons/exowatt.zip.com.svg");
    expect(src("lightspeed.exowatt.com")).toBe("/favicons/lightspeed.exowatt.com.png");
    // Bundled sites are never asked of Rust; the rest still are.
    expect(resolver.mock.calls.map(([u]) => u).filter((u) => bundledKey(u))).toEqual([]);
    // Pinned Slack / Gmail / Calendar are web tabs: their bundled icons, before they ever load.
    const pins = [...nav.querySelectorAll(".pinned .tab.pin")].filter((r) => /Slack|Gmail|Calendar/.test(r.textContent ?? ""));
    expect(pins).toHaveLength(3);
    for (const p of pins) expect(p.querySelector("svg")).toBeNull();
    expect(pins.map((p) => p.querySelector("img.site-icon")!.getAttribute("src"))).toEqual([
      "/favicons/app.slack.com.png",
      "/favicons/mail.google.com.png",
      "/favicons/calendar.google.com.png",
    ]);
  });

  it("a web tab in Today shows its site's icon by its current address", async () => {
    __setFaviconResolverForTest(async () => SVG);
    const s0 = initialSession(catalog);
    const s1 = apply(catalog, s0, "tab_open", { page: { kind: "web", params: { url: "https://news.ycombinator.com/item?id=1" } }, title: "HN" }); // nothing bundled: asks Rust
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
