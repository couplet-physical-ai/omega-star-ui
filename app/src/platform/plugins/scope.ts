// owned by T-09
// Which plugin is rendering (for the host's usePluginSettings/usePluginStorage). One context per page, kept
// under a global symbol so the host (platform/host) and the plugin runtime share it without importing each other.
import { createContext, useContext, type Context } from "react";

export interface PluginScope {
  id: string;
  version: string;
  settings: Record<string, unknown>;
  dev: boolean;
}

const KEY = Symbol.for("omegastar.plugin-scope");
type Holder = { [KEY]?: Context<PluginScope | null> };

export function pluginScopeContext(): Context<PluginScope | null> {
  const g = globalThis as Holder;
  return (g[KEY] ??= createContext<PluginScope | null>(null));
}

/** The plugin rendering here, or null outside a plugin. */
export const usePluginScope = (): PluginScope | null => useContext(pluginScopeContext());
