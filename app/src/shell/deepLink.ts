// omegastar://open/{type}/{id} links (the "Open in Omega Star" button on an Omegastar entity card).
// Rust (src-tauri deep_link.rs) focuses the window and emits `deep_link`; this opens the tab.

import type { Op, OpArgs, PageRef, Session } from "../omega/types";

/** Entity kinds the `os.entity` page shows (singular, as the server's `/e/{type}/{id}` cards). */
export const ENTITY_TYPES = [
  "part", "part_revision", "serial", "lot", "site", "installed_asset",
  "ncr", "fault", "work_order", "commissioning", "location", "person",
] as const;
export type EntityType = (typeof ENTITY_TYPES)[number];
export interface EntityLink {
  type: EntityType;
  id: string;
}

const LINK = /^omegastar:\/\/open\/([a-z_]+)\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/?(?:[?#].*)?$/i;
const TYPES = new Set<string>(ENTITY_TYPES);

/** The entity a link names, or null for anything that isn't exactly our link. */
export function parseDeepLink(raw: unknown): EntityLink | null {
  if (typeof raw !== "string" || raw.length > 256) return null;
  const m = LINK.exec(raw.trim());
  if (!m || !TYPES.has(m[1])) return null;
  return { type: m[1] as EntityType, id: m[2].toLowerCase() };
}

export const entityPage = (l: EntityLink): PageRef => ({ kind: "os.entity", params: { type: l.type, id: l.id } });

/** The active space's tab already showing this entity, if any. */
export function findEntityTab(s: Session, l: EntityLink): string | null {
  const sp = s.spaces.find((x) => x.id === s.activeSpace);
  const ids = sp ? [...sp.pinned, ...sp.tabs] : [];
  const hit = ids.find((id) => {
    const p = s.tabsById[id]?.page;
    return p?.kind === "os.entity" && p.params?.type === l.type && p.params?.id === l.id;
  });
  return hit ?? null;
}

type Call = <O extends Op>(op: O, args: OpArgs[O]) => Promise<unknown>;

/** Select the entity's tab in the current space, or open one there. */
export function openEntity(s: Session, call: Call, l: EntityLink) {
  const tab = findEntityTab(s, l);
  if (tab) return call("tab_select", { id: tab });
  return call("tab_open", { page: entityPage(l), space: s.activeSpace });
}

/** Desktop only: links that arrive (and any from a cold start) go to `onLink`. Returns stop. */
export function listenDeepLinks(onLink: (l: EntityLink) => void): () => void {
  let dead = false;
  let off: (() => void) | null = null;
  const take = (urls: unknown) => {
    if (dead || !Array.isArray(urls)) return;
    for (const u of urls) {
      const l = parseDeepLink(u);
      if (l) onLink(l);
    }
  };
  void (async () => {
    const [{ listen }, { invoke }] = await Promise.all([import("@tauri-apps/api/event"), import("@tauri-apps/api/core")]);
    const un = await listen<unknown>("deep_link", (e) => take(e.payload));
    if (dead) return un();
    off = un;
    take(await invoke<unknown>("deep_link_take"));
  })().catch(() => {});
  return () => {
    dead = true;
    off?.();
  };
}
