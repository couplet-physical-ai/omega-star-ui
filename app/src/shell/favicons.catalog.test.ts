// Every live site the catalog ships (each space's web bookmarks, the pinned sites, the external apps) has its
// real favicon bundled in public/favicons, or is listed in the manifest's `missing` with a reason.
// And the folder holds only what the manifest names, each file a real image and small.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import spacesJson from "../../../catalog/spaces.json";
import pagesJson from "../../../catalog/pages.json";
import type { CatalogApp, CatalogBookmark, CatalogSpace } from "../omega/types";
import { createHash } from "node:crypto";
import { bundledKey, SHARED_ICON_SITES, siteKey, type BundledManifest } from "./favicons";

const dir = resolve(__dirname, "../../public/favicons");
const manifest = JSON.parse(readFileSync(resolve(dir, "manifest.json"), "utf8")) as BundledManifest;
const files = (e: BundledManifest["sites"][string]) => (typeof e === "string" ? [e] : [e.file, ...(e.dark ? [e.dark] : [])]);

/** Every live site in the catalog: [where, url]. */
function catalogSites(): [string, string][] {
  const out: [string, string][] = [];
  const web = (where: string, b: CatalogBookmark) => {
    if (b.kind === "web" && b.params?.url) out.push([`${where} ${b.title ?? ""}`.trim(), b.params.url]);
  };
  for (const sp of spacesJson.spaces as CatalogSpace[]) for (const b of sp.bookmarks ?? []) web(`spaces.${sp.id}`, b);
  for (const b of ((spacesJson as { pinnedSites?: CatalogBookmark[] }).pinnedSites ?? [])) web("pinnedSites", b);
  // An app built into Omega Star (`page`) shows its own icon, not a site's.
  for (const a of pagesJson.apps as CatalogApp[]) if (!a.page) out.push([`apps.${a.id}`, a.url]);
  return out.filter(([, u]) => siteKey(u));
}

describe("bundled favicons", () => {
  it("every catalog site has a bundled favicon, or a reason in `missing`", () => {
    const sites = catalogSites();
    expect(sites.length).toBeGreaterThan(30);
    const uncovered = sites.filter(([, u]) => !bundledKey(u) && !manifest.missing?.[siteKey(u)!]?.trim());
    expect(uncovered, "add the site's favicon to public/favicons/manifest.json, or say why in `missing`").toEqual([]);
  });

  it("`missing` only lists catalog sites that really have nothing bundled", () => {
    const keys = new Set(catalogSites().map(([, u]) => siteKey(u)));
    for (const [k, why] of Object.entries(manifest.missing ?? {})) {
      expect(keys.has(k), `${k} is not in the catalog any more`).toBe(true);
      expect(bundledKey(k), `${k} is bundled and listed missing`).toBeNull();
      expect(why.length).toBeGreaterThan(10);
    }
  });

  it("every manifest file exists, is an image and small; the folder holds nothing else", () => {
    const named = new Set<string>(["manifest.json"]);
    for (const [key, e] of Object.entries(manifest.sites)) {
      expect(siteKey(key), key).toBeTruthy();
      for (const f of files(e)) {
        named.add(f);
        const p = resolve(dir, f);
        expect(existsSync(p), `${key} → ${f}`).toBe(true);
        expect(statSync(p).size, f).toBeLessThanOrEqual(20_000);
        const b = readFileSync(p);
        const svg = /^\s*(<\?xml[^>]*>\s*)?<svg[\s>]/.test(b.subarray(0, 200).toString("utf8"));
        const png = b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
        expect(svg || png, `${f} is an svg or png`).toBe(true);
        expect(f.endsWith(svg ? ".svg" : ".png"), f).toBe(true);
      }
    }
    expect(readdirSync(dir).filter((f) => !named.has(f))).toEqual([]);
  });

  it("SHARED_ICON_SITES lists exactly the internal apps whose bundled icon another app also ships (S14)", () => {
    const hashOf = (key: string) => {
      const e = manifest.sites[key];
      return e ? createHash("md5").update(readFileSync(resolve(dir, files(e)[0]))).digest("hex") : null;
    };
    const apps = (pagesJson.apps as CatalogApp[]).filter((a) => !a.page).map((a) => siteKey(a.url)!).filter((k) => manifest.sites[k]);
    const byHash = new Map<string, string[]>();
    for (const k of apps) byHash.set(hashOf(k)!, [...(byHash.get(hashOf(k)!) ?? []), k]);
    const shared = [...byHash.values()].filter((g) => g.length > 1).flat().sort();
    expect([...SHARED_ICON_SITES].sort()).toEqual(shared);
  });
});
