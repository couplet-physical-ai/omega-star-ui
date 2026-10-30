// Navigation for plugins: the same path as a clicked Omega Star link (shell/deepLink.ts → App's drain →
// openDeepLink), so a page or record selects its open tab when there is one and opens a tab otherwise.
import type { Navigator } from "@exowatt/omegastar-sdk";
import { ENTITY_TYPES, stashLink, type DeepLink, type EntityType } from "../../shell/deepLink";

export type Go = (link: DeepLink) => void;

const TYPES: ReadonlySet<string> = new Set(ENTITY_TYPES);

/** The record page's entity type for `kind` (`part`, or the table name `parts`/`people`), or null. */
export function entityType(kind: string): EntityType | null {
  const k = kind === "people" ? "person" : kind;
  if (TYPES.has(k)) return k as EntityType;
  return k.endsWith("s") && TYPES.has(k.slice(0, -1)) ? (k.slice(0, -1) as EntityType) : null;
}

/** `plugin:<id>/<page>` for a plugin's own page id (a full `plugin:` kind passes through). */
export function pluginPageKind(pluginId: string | null, pageId: string): string {
  if (pageId.startsWith("plugin:")) return pageId;
  if (!pluginId) throw new Error(`openPluginPage("${pageId}") needs a plugin: pass the full kind "plugin:<plugin id>/${pageId}"`);
  return `plugin:${pluginId}/${pageId}`;
}

const go_: Go = (l) => stashLink(l);

export function createNavigator(pluginId: string | null, go: Go = go_): Navigator {
  return {
    open: (ref) => go({ kind: "page", page: ref.params ? { kind: ref.kind, params: ref.params } : { kind: ref.kind } }),
    openRecord(kind, id) {
      const type = entityType(kind);
      go(type ? { kind: "entity", type, id } : { kind: "page", page: { kind: "os.entity", params: { type: kind, id } } });
    },
    openPluginPage: (pageId, params) => go({ kind: "page", page: { kind: pluginPageKind(pluginId, pageId), ...(params ? { params } : {}) } }),
  };
}
