// omegastar:// links: open/{type}/{id} (an Omegastar entity card), canvas/{id} and canvas/join/{token}.
// Rust (src-tauri deep_link.rs) focuses the window and emits `deep_link`; this opens the tab. Never Copper.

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

/** What a link names: an entity, a canvas, or a canvas share link to join. */
export type DeepLink =
  | ({ kind: "entity" } & EntityLink)
  | { kind: "canvas"; id: string }
  | { kind: "canvasJoin"; token: string };

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const TAIL = "\\/?(?:[?#].*)?$";
const LINK = new RegExp(`^omegastar:\\/\\/open\\/([a-z_]+)\\/(${UUID})${TAIL}`, "i");
const CANVAS = new RegExp(`^omegastar:\\/\\/canvas\\/(${UUID})${TAIL}`, "i");
// A share-link token is 43 base64url characters (the server's 32 random bytes); its case matters.
const JOIN = new RegExp(`^omegastar:\\/\\/canvas\\/join\\/([A-Za-z0-9_-]{43})${TAIL}`, "i");
const TYPES = new Set<string>(ENTITY_TYPES);
/** Longer than this can't be one of our links (deep_link.rs drops them too). */
export const MAX_LINK = 256;

function parseEntity(raw: string): DeepLink | null {
  const m = LINK.exec(raw);
  return m && TYPES.has(m[1]) ? { kind: "entity", type: m[1] as EntityType, id: m[2].toLowerCase() } : null;
}

function parseCanvas(raw: string): DeepLink | null {
  const join = JOIN.exec(raw);
  if (join) return { kind: "canvasJoin", token: join[1] };
  const m = CANVAS.exec(raw);
  return m ? { kind: "canvas", id: m[1].toLowerCase() } : null;
}

/** What a link names, or null for anything that isn't exactly one of our links. */
export function parseDeepLink(raw: unknown): DeepLink | null {
  if (typeof raw !== "string" || raw.length > MAX_LINK) return null;
  const s = raw.trim();
  return parseEntity(s) ?? parseCanvas(s);
}

export const entityPage = (l: EntityLink): PageRef => ({ kind: "os.entity", params: { type: l.type, id: l.id } });

function findTab(s: Session, hit: (p: PageRef) => boolean): string | null {
  const sp = s.spaces.find((x) => x.id === s.activeSpace);
  const ids = sp ? [...sp.pinned, ...sp.tabs] : [];
  return ids.find((id) => {
    const p = s.tabsById[id]?.page;
    return !!p && hit(p);
  }) ?? null;
}

/** The active space's tab already showing this entity, if any. */
export function findEntityTab(s: Session, l: EntityLink): string | null {
  return findTab(s, (p) => p.kind === "os.entity" && p.params?.type === l.type && p.params?.id === l.id);
}

/** The active space's tab already showing this canvas, if any. */
export function findCanvasTab(s: Session, id: string): string | null {
  return findTab(s, (p) => p.kind === "canvas" && p.params?.canvas === id);
}

type Call = <O extends Op>(op: O, args: OpArgs[O]) => Promise<unknown>;

/** Select the entity's tab in the current space, or open one there. */
export function openEntity(s: Session, call: Call, l: EntityLink) {
  const tab = findEntityTab(s, l);
  if (tab) return call("tab_select", { id: tab });
  return call("tab_open", { page: entityPage(l), space: s.activeSpace });
}

/** Select the canvas's tab in the current space, or open one there. */
export function openCanvas(s: Session, call: Call, id: string) {
  const tab = findCanvasTab(s, id);
  if (tab) return call("tab_select", { id: tab });
  return call("tab_open", { page: { kind: "canvas", params: { canvas: id } }, space: s.activeSpace });
}

// Join tokens stay in memory: the tab gets a one-run reference, so the session file never holds one.
const joins = new Map<string, string>();
let joinSeq = 0;

/** Keeps a share-link token for the canvas page; returns the reference the tab carries. */
export function offerJoin(token: string): string {
  const ref = `j${Date.now().toString(36)}${(++joinSeq).toString(36)}`;
  joins.set(ref, token);
  return ref;
}

/** The token behind a join reference (null after a restart or once it is dropped). */
export const joinToken = (ref: string): string | null => joins.get(ref) ?? null;
export const dropJoin = (ref: string) => void joins.delete(ref);

/** Opens a canvas tab that asks to join (pages/canvas confirms, joins, then shows the board). */
export function openCanvasJoin(s: Session, call: Call, token: string) {
  return call("tab_open", { page: { kind: "canvas", params: { join: offerJoin(token) } }, space: s.activeSpace });
}

/** Route a link by what it names. */
export function openDeepLink(s: Session, call: Call, l: DeepLink) {
  switch (l.kind) {
    case "entity":
      return openEntity(s, call, l);
    case "canvas":
      return openCanvas(s, call, l.id);
    case "canvasJoin":
      return openCanvasJoin(s, call, l.token);
  }
}

/** Desktop only: links that arrive (and any from a cold start) go to `onLink`. Returns stop. */
export function listenDeepLinks(onLink: (l: DeepLink) => void): () => void {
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
