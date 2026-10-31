// The host-provided singletons (CONTRACT §5.6). Plugins share them with `import: false`, so the host's copy is the
// only one at runtime. Never `react/jsx-dev-runtime`: it breaks dev-server plugins inside production hosts.
import { satisfies } from "./semver";
import type { Problem } from "./manifest";

export const SHARED_MODULES = ["react", "react/jsx-runtime", "react-dom", "react-dom/client", "@exowatt/omegastar-sdk", "@exowatt/omegastar-ui"] as const;

/** What the current Omega Star client provides (Omegastar's default `plugins.host_shared`). */
export const HOST_SHARED: Readonly<Record<string, string>> = {
  react: "19.3.1",
  "react-dom": "19.3.1",
  "@exowatt/omegastar-sdk": "1.1.0",
  "@exowatt/omegastar-ui": "1.1.0",
};

export interface SharedRanges {
  react: string;
  sdk: string;
  ui: string;
}

/** The npm package a shared module belongs to (`react-dom/client` → `react-dom`). */
export function packageOf(name: string): string {
  const parts = name.split("/");
  return name.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
}

const rangeFor = (pkg: string, r: SharedRanges): string => (pkg.startsWith("react") ? r.react : pkg.endsWith("-sdk") ? r.sdk : r.ui);

/** Module Federation `shared` config for a plugin: host singletons, never bundled. */
export function pluginShared(r: SharedRanges): Record<string, { singleton: true; import: false; requiredVersion: string }> {
  const entries = SHARED_MODULES.map((m) => [m, { singleton: true as const, import: false as const, requiredVersion: rangeFor(packageOf(m), r) }]);
  return Object.fromEntries(entries);
}

interface MfShared {
  name?: string;
  requiredVersion?: string;
  singleton?: boolean;
}

/** Checks `mf-manifest.json`'s shared ranges against the host versions, like Omegastar does at ingest. */
export function checkSharedRanges(mfManifest: unknown, host: Readonly<Record<string, string>> = HOST_SHARED): Problem[] {
  const shared = (mfManifest as { shared?: MfShared[] })?.shared;
  if (!Array.isArray(shared)) return [{ path: "mf-manifest.json", message: "has no shared list: build with omegastarPlugin()" }];
  const out: Problem[] = [];
  shared.forEach((s, i) => {
    const pkg = packageOf(String(s.name));
    const have = host[pkg];
    const path = `mf-manifest.json shared[${i}] ${s.name}`;
    if (!have) return;
    if (!s.singleton) out.push({ path, message: "host packages must be shared as singletons" });
    if (s.requiredVersion && !satisfies(have, s.requiredVersion)) out.push({ path, message: `needs ${s.requiredVersion}, the host provides ${have}` });
  });
  return out;
}

/** Parses `react=19.3.1,@exowatt/omegastar-sdk=1.1.0` into host versions on top of the defaults. */
export function parseHostShared(text: string | undefined): Record<string, string> {
  const out: Record<string, string> = { ...HOST_SHARED };
  for (const pair of (text ?? "").split(",").filter(Boolean)) {
    const at = pair.lastIndexOf("=");
    if (at <= 0) throw new Error(`--host-shared: expected name=version, got ${pair}`);
    out[pair.slice(0, at).trim()] = pair.slice(at + 1).trim();
  }
  return out;
}
