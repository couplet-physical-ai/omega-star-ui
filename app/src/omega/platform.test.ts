import { afterEach, describe, expect, it, vi } from "vitest";
import spacesJson from "../../../catalog/spaces.json";
import pagesJson from "../../../catalog/pages.json";
import { isWebDeploy, webCatalog, WEB_HIDDEN_KINDS } from "./platform";
import type { Catalog } from "./types";

const full: Catalog = {
  spaces: spacesJson.spaces as Catalog["spaces"],
  pages: pagesJson.pages as Catalog["pages"],
  apps: pagesJson.apps as Catalog["apps"],
  global: (spacesJson as { global?: Catalog["global"] }).global ?? [],
  retiredPinnedSites: (spacesJson as { retiredPinnedSites?: string[] }).retiredPinnedSites ?? [],
};
const HIDDEN = ["orb.studio"];
/** In the web build too: the site twin frames 127.0.0.1 from this computer; EMU Global shows its card. */
const WEB_EMU_PAGES = ["emu.twin", "emu.global"];
/** In the web build too: Commission scans through the site relay, Sites reads Omegastar. */
const WEB_DEPLOY_PAGES = ["deploy.commission", "deploy.sites"];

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
  it("drops Orb, from the pages and from every space's nav, and keeps the EMU pages", () => {
    expect([...WEB_HIDDEN_KINDS].sort()).toEqual([...HIDDEN].sort());
    const c = webCatalog(full);
    const kinds = c.pages.map((p) => p.kind);
    for (const k of HIDDEN) expect(kinds).not.toContain(k);
    expect(kinds).toEqual(full.pages.map((p) => p.kind).filter((k) => !HIDDEN.includes(k)));
    for (const s of c.spaces) for (const e of s.nav) expect(HIDDEN, `${s.id} lists ${e.kind}`).not.toContain(e.kind);
    for (const e of c.global) expect(HIDDEN).not.toContain(e.kind);
    // Operations keeps Dashboard, Faults & work, EMS and both 3D views.
    expect(c.spaces.find((s) => s.id === "operations")!.nav.map((e) => e.kind)).toEqual(["space.home", "ops.board", "ops.ems", "emu.global", "emu.twin"]);
    expect(kinds).toEqual(expect.arrayContaining(WEB_EMU_PAGES));
    const deploy = c.spaces.find((s) => s.id === "deployment")!;
    expect(deploy.nav[0].kind).toBe("space.home");
    expect(deploy.nav.map((e) => e.kind)).toEqual(expect.arrayContaining(["deploy.timeline", ...WEB_DEPLOY_PAGES]));
    expect(kinds).toEqual(expect.arrayContaining(WEB_DEPLOY_PAGES));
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
    for (const k of [...WEB_DEPLOY_PAGES, ...WEB_EMU_PAGES]) expect(registry.pages[k], k).toBeDefined();
    const names = tools.pageTools.map((t) => t.name);
    for (const n of ["orb_plan", "orb_apply"]) expect(names).not.toContain(n);
    for (const n of ["inventory_query", "commission_scan_qr", "sites_list", "embed_info"]) expect(names).toContain(n);
    expect(home.goalLink("Enrollment → EMS")?.kind).toBe("deploy.commission");
    // A desktop-only kind opens as a tab that says where it works (shell/DesktopOnly); an unknown kind still rejects.
    const s = await omega.omega.open({ kind: "orb.studio" });
    const tab = Object.values(s.tabsById).find((t) => t.page.kind === "orb.studio");
    expect(tab).toBeDefined();
    await expect(omega.omega.open({ kind: "no.such.page" })).rejects.toThrow(/unknown page kind/);
  });
});
