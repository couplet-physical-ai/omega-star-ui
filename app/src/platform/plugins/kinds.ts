// owned by T-09
// Page kinds the layout adds (CONTRACT §2): `cfg:<slug>` and `plugin:<plugin id>/<page id>`. Links may name
// them (shell/deepLink.ts); tab_open still needs the kind in the effective catalog.
const PLUGIN_PAGE = /^plugin:[a-z0-9]+(?:\.[a-z0-9][a-z0-9-]{0,40}){1,3}\/[a-z0-9][a-z0-9._-]{0,63}$/;
const CONFIG_PAGE = /^cfg:[a-z0-9][a-z0-9._-]{0,123}$/;

export const isPluginPageKind = (kind: string): boolean => kind.length <= 128 && PLUGIN_PAGE.test(kind);
export const isLayoutPageKind = (kind: string): boolean => isPluginPageKind(kind) || CONFIG_PAGE.test(kind);
