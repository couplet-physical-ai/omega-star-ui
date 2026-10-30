// Which plugin is rendering: the plugin runtime wraps every plugin render in this scope so the host's per-plugin
// hooks (settings, storage, openPluginPage) know whose they are. One context per window, keyed globally (T-09 seam).
import { createContext, useContext, useMemo, type Context, type ReactNode } from "react";

export interface PluginScopeValue {
  id: string;
  version?: string;
  /** The plugin's settings from the layout inputs, when the runtime has them. */
  settings?: Record<string, unknown>;
  /** Loaded from a developer URL (unverified). */
  dev?: boolean;
}

const KEY = Symbol.for("omegastar.plugin-scope");

/** The window's single plugin-scope context, shared with the plugin runtime through a global symbol. */
export function pluginScopeContext(): Context<PluginScopeValue | null> {
  const g = globalThis as unknown as Record<symbol, Context<PluginScopeValue | null> | undefined>;
  return (g[KEY] ??= createContext<PluginScopeValue | null>(null));
}

export interface PluginScopeProps extends PluginScopeValue {
  children?: ReactNode;
}

export function PluginScope({ id, version, settings, dev, children }: PluginScopeProps) {
  const value = useMemo(() => ({ id, version, settings, dev }), [id, version, settings, dev]);
  const Scope = pluginScopeContext();
  return <Scope.Provider value={value}>{children}</Scope.Provider>;
}

/** The plugin rendering here, or null outside any plugin (built-in and no-code components). */
export const usePluginScope = (): PluginScopeValue | null => useContext(pluginScopeContext());
