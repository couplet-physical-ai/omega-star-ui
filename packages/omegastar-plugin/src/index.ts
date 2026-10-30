// owned by T-14
// The Vite preset for Omega Star plugins (CONTRACT §7.3): federation, shared singletons, manifest output.
import type { PluginOption } from "vite";

export interface OmegastarPluginOptions {
  /** Path to the manifest, relative to the Vite root. Default `omegastar-plugin.json`. */
  manifest?: string;
  /** Dev server port the plugin serves on (`omegastar-plugin dev`). Default 5173. */
  port?: number;
}

export function omegastarPlugin(opts: OmegastarPluginOptions = {}): PluginOption[] {
  void opts;
  throw new Error("omegastarPlugin: not implemented yet (T-14)");
}

export default omegastarPlugin;
