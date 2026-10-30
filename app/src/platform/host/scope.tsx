// Which plugin is rendering: the plugin runtime wraps every plugin render in <PluginScope> so the host's
// per-plugin hooks (settings, storage, openPluginPage) know whose they are.
import { createContext, useContext, useMemo, type ReactNode } from "react";

export interface PluginScopeValue {
  id: string;
  /** The plugin's settings from the layout inputs, when the runtime has them. */
  settings?: Record<string, unknown>;
}

const Scope = createContext<PluginScopeValue | null>(null);

export interface PluginScopeProps extends PluginScopeValue {
  children?: ReactNode;
}

export function PluginScope({ id, settings, children }: PluginScopeProps) {
  const value = useMemo(() => ({ id, settings }), [id, settings]);
  return <Scope.Provider value={value}>{children}</Scope.Provider>;
}

/** The plugin rendering here, or null outside any plugin (built-in and no-code components). */
export const usePluginScope = (): PluginScopeValue | null => useContext(Scope);
