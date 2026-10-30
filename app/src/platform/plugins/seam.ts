// owned by T-08 (temporary)
// T-09's side of the layout store as stubs with its final signatures; at merge the store imports plugins/{runtime,dev}.ts.
import type { OverlayOps, PluginInput } from "../layout/types";

/** The plugins in the caller's layout inputs, after every fetch and every cache load. */
export function setPluginInputs(plugins: PluginInput[]): void {
  void plugins;
}

/** Dev-loaded plugins' contributions (this device only, never saved): resolved after the person overlay. */
export function devPluginOverlays(): OverlayOps[] {
  return [];
}

/** Calls `fn` when the dev plugins (and so devPluginOverlays()) change. */
export function subscribeDevPlugins(fn: () => void): () => void {
  void fn;
  return () => {};
}

const refreshers = new Set<() => void>();

/** Registers the layout refetch the plugin runtime asks for after an install, update or uninstall. */
export function onLayoutRefreshRequest(fn: () => void): () => void {
  refreshers.add(fn);
  return () => void refreshers.delete(fn);
}
