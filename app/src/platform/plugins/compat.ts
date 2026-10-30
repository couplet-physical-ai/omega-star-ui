// owned by T-09
// What a plugin needs from this client (`host.sdk`, `host.app`, CONTRACT §5.1); a client that falls
// short skips the plugin and says "Needs a newer Omega Star".
import { satisfy } from "@module-federation/runtime";
import { SDK_VERSION } from "@exowatt/omegastar-sdk";
import { version } from "../../../package.json";

export const APP_VERSION: string = version;

export interface HostNeeds {
  sdk?: string;
  app?: string;
}

const fits = (version: string, range: string | undefined) => {
  if (!range || range === "*") return true;
  try {
    return satisfy(version, range);
  } catch {
    return false;
  }
};

/** Why this client can't run a plugin with these needs, or null when it can. */
export function blockedReason(host: HostNeeds | null | undefined, versions = { sdk: SDK_VERSION, app: APP_VERSION }): string | null {
  if (!host) return null;
  if (!fits(versions.app, host.app)) return `Needs a newer Omega Star (app ${host.app}; this is ${versions.app}).`;
  if (!fits(versions.sdk, host.sdk)) return `Needs a newer Omega Star (SDK ${host.sdk}; this has ${versions.sdk}).`;
  return null;
}

/** A plugin load that failed for a reason the card can name. */
export class PluginLoadError extends Error {
  constructor(
    readonly code: "not_installed" | "no_expose" | "needs_newer" | "not_ready" | "bad_export",
    message: string,
  ) {
    super(message);
    this.name = "PluginLoadError";
  }
}
