// The Omega Star platform on the client (CONTRACT §6): layout runtime, component registry, page host,
// the platform API, and its Settings sections and sidebar slot.
export * from "./layout/types";
export * from "./layout/address";
export { baseFile, buildBase, builtinBase } from "./layout/base";
export { resolve, type Resolved } from "./layout/resolve";
export { canonicalJson, inputsOverlays, pluginOps, pluginOverlays, pluginPageId } from "./layout/resolve";
export { compact } from "./layout/compact";
export * from "./layout/hooks";
export {
  applyLocalOps, saveOps, resetMyLayout, refreshLayout, effectiveCatalog, INPUTS_KEY,
  type LayoutTarget, type LayoutSnapshot, type LayoutSource,
} from "./layout/store";
export * from "./registry";
export type * from "./types";
export * as platformApi from "./api";
export { PlatformPageHost, isPlatformKind, pluginOf, type HostedPageProps, type PlatformPageProps } from "./pageHost";
export { PlatformSidebarSlot } from "./SidebarSlot";
export { LayoutSection } from "./settings/LayoutSection";
export { PluginsSection } from "./plugins/PluginsSection";
export { setPluginInputs, onLayoutRefreshRequest, requestLayoutRefresh, devPluginOverlays, subscribeDevPlugins } from "./plugins/runtime";
export { usePluginInputs, isLoadable } from "./plugins/inputs";
export { PluginBoundary, PluginMount, PluginNotInstalled } from "./plugins/PluginBoundary";
export { useFreshPluginPages, markPluginPageOpened, openPluginSettings } from "./plugins/actions";
export { platformTools } from "./tools";
export * from "./customize";
export * from "./sections";
export { createHost, currentHost, installHost, PluginScope, pluginScopeContext, usePluginScope, showToast, type HostDeps, type OmegaStarHost, type PluginScopeProps, type PluginScopeValue } from "./host";
export { NOCODE_REFS, registerNocode } from "./nocode";
import { registerNocode } from "./nocode";
registerNocode();
