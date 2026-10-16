import { afterEach, describe, expect, it, vi } from "vitest";
import spacesJson from "../../../catalog/spaces.json";
import pagesJson from "../../../catalog/pages.json";
import { isWebDeploy, webCatalog, WEB_HIDDEN_KINDS } from "./platform";
import type { Catalog } from "./types";

const full: Catalog = {
  spaces: spacesJson.spaces as Catalog["spaces"],
  pages: pagesJson.pages as Catalog["pages"],
  apps: pagesJson.apps as Catalog["apps"],
  pinnedSites: (spacesJson as { pinnedSites?: Catalog["pinnedSites"] }).pinnedSites ?? [],
  retiredPinnedSites: (spacesJson as { retiredPinnedSites?: string[] }).retiredPinnedSites ?? [],
};
const HIDDEN = ["deploy.commission", "deploy.sites", "emu.twin", "emu.global", "orb.studio"];

/** The modules as the web build (`vite --mode web`, base /app/) evaluates them. */
async function asWebBuild() {
  vi.resetModules();
  vi.stubEnv("MODE", "web");
  vi.stubEnv("BASE_URL", "/app/");
  return {
    platform: await import("./platform"),
    omega: await import("./index"),
    registry: await import("../pages/registry"),
    tools: await import("../pages/tools"),
    home: await import("../pages/home/home"),
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("the web build's catalog", () => {
  it("drops the EMS pages and Orb, from the pages and from every space's pins", () => {
    expect([...WEB_HIDDEN_KINDS].sort()).toEqual([...HIDDEN].sort());
    const c = webCatalog(full);
    const kinds = c.pages.map((p) => p.kind);
    for (const k of HIDDEN) expect(kinds).not.toContain(k);
    expect(kinds).toEqual(full.pages.map((p) => p.kind).filter((k) => !HIDDEN.includes(k)));
    for (const s of c.spaces) for (const k of s.pinned) expect(HIDDEN, `${s.id} pins ${k}`).not.toContain(k);
    for (const s of c.spaces) for (const b of s.bookmarks ?? []) expect(HIDDEN, `${s.id} bookmarks ${b.kind}`).not.toContain(b.kind);
    const deploy = c.spaces.find((s) => s.id === "deployment")!;
    expect(deploy.pinned).toEqual(["space.home", "deploy.demo"]);
    expect(kinds).toContain("deploy.demo");
    expect(deploy.bookmarks?.map((b) => b.kind)).toContain("deploy.timeline");
    expect(c.apps).toEqual(full.apps);
  });

  it("is the whole catalog everywhere else (tests, desktop, dev:web)", async () => {
    expect(isWebDeploy).toBe(false);
    const { catalog } = await import("./index");
    expect(catalog.pages.map((p) => p.kind)).toEqual(expect.arrayContaining(HIDDEN));
  });

  it("in web mode: no catalog entry, page component, page tool or goal link for a hidden kind", async () => {
    const { platform, omega, registry, tools, home } = await asWebBuild();
    expect(platform.isWebDeploy).toBe(true);
    expect(platform.asset("/brand/mark-192.png")).toBe("/app/brand/mark-192.png");
    expect(omega.catalog.pages.map((p) => p.kind)).toEqual(webCatalog(full).pages.map((p) => p.kind));
    for (const k of HIDDEN) {
      expect(platform.isHiddenKind(k)).toBe(true);
      expect(registry.pages[k], k).toBeUndefined();
    }
    expect(registry.pages["inventory.sheet"]).toBeDefined();
    const names = tools.pageTools.map((t) => t.name);
    for (const n of ["commission_scan_qr", "sites_list", "orb_plan", "orb_apply"]) expect(names).not.toContain(n);
    expect(names).toContain("inventory_query");
    expect(home.goalLink("Enrollment → EMS")).toBeNull();
    for (const info of Object.values(home.LIFECYCLE)) for (const l of info.links) expect(l.page ?? "", l.label).not.toBe("emu.global");
    // A hidden kind can't be opened from a palette entry, a tool or an agent either.
    await expect(omega.omega.open({ kind: "deploy.commission" })).rejects.toThrow(/unknown page kind/);
  });
});
