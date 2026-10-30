// Runs client/catalog/fixtures/layout/*.json through resolve.ts and compact.ts; tests/platform_layout.rs runs the
// same files through the Rust resolver, so both must print the same canonical JSON.
// UPDATE_LAYOUT_FIXTURES=1 rewrites each fixture's `expected` from this resolver (review the diff by hand).
import { writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { compact } from "./compact";
import { canonicalJson, pluginOverlays, resolve } from "./resolve";
import type { Layout, LayoutOp, LayoutWarning, OverlayOps, PluginInput } from "./types";

interface Fixture {
  name: string;
  description: string;
  base: string | Layout;
  plugins?: PluginInput[];
  overlays: OverlayOps[];
  expected?: { layout: unknown; warnings: LayoutWarning[]; compacted?: Record<string, LayoutOp[]> };
}

const files = import.meta.glob("../../../../catalog/fixtures/layout/*.json", { eager: true, import: "default" });
const bases = import.meta.glob("../../../../catalog/fixtures/layout/bases/*.json", { eager: true, import: "default" });
const UPDATE = typeof process !== "undefined" && process.env.UPDATE_LAYOUT_FIXTURES === "1";

function baseOf(f: Fixture): Layout {
  if (typeof f.base !== "string") return f.base;
  const hit = Object.entries(bases).find(([path]) => path.endsWith(`/bases/${f.base}.json`));
  if (!hit) throw new Error(`fixture ${f.name}: no base ${f.base}`);
  return hit[1] as Layout;
}

const withoutWarnings = (l: Layout): unknown => ({ ...l, warnings: [] });

function run(f: Fixture, overlays: OverlayOps[]) {
  const all = [...pluginOverlays(f.plugins ?? []), ...overlays];
  const r = resolve(baseOf(f), all);
  return { layout: withoutWarnings(r.layout), warnings: r.warnings };
}

function compacted(f: Fixture): Record<string, LayoutOp[]> {
  return Object.fromEntries(f.overlays.map((o) => [o.overlay, compact(o.ops)]));
}

function update(path: string, f: Fixture): void {
  const got = run(f, f.overlays);
  const shrunk = Object.entries(compacted(f)).filter(([name, ops]) => ops.length < (f.overlays.find((o) => o.overlay === name)?.ops.length ?? 0));
  const expected = { layout: JSON.parse(canonicalJson(got.layout)), warnings: got.warnings, ...(shrunk.length ? { compacted: Object.fromEntries(shrunk) } : {}) };
  const url = new URL(path, import.meta.url);
  writeFileSync(url, `${JSON.stringify({ ...f, expected }, null, 2)}\n`);
}

const cases = Object.entries(files).map(([path, f]) => [path, f as Fixture] as const);

describe("layout fixtures (shared with tests/platform_layout.rs)", () => {
  it("has at least 20 cases, each with expectations", () => {
    expect(cases.length).toBeGreaterThanOrEqual(20);
    if (!UPDATE) for (const [, f] of cases) expect(f.expected, f.name).toBeDefined();
  });

  for (const [path, f] of cases) {
    it(f.name, () => {
      if (UPDATE) return update(path, f);
      const got = run(f, f.overlays);
      expect(canonicalJson(got.layout)).toBe(canonicalJson(f.expected?.layout));
      expect(canonicalJson(got.warnings)).toBe(canonicalJson(f.expected?.warnings));
      const small = compacted(f);
      for (const [name, ops] of Object.entries(f.expected?.compacted ?? {})) {
        expect(canonicalJson(small[name]), `${f.name}: compacted ${name}`).toBe(canonicalJson(ops));
      }
      const again = run(f, f.overlays.map((o) => ({ overlay: o.overlay, ops: small[o.overlay] })));
      expect(canonicalJson(again.layout), `${f.name}: compaction changed the layout`).toBe(canonicalJson(got.layout));
    });
  }
});
