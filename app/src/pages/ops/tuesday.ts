// Tuesday link rows (mirror type `tuesday_links`) as the O&M board and the deployment timeline
// read them, rolled up to the site they concern. Pure: no React, no store.

import type { Commissioning, Fault, InstalledAsset, Ncr, TuesdayLink } from "../../omega/data";

export type TuesdayStatus = "not_started" | "in_progress" | "blocked" | "done";

/** The item snapshot a link carries (server `TuesdayItem`). */
export interface TuesdayItem {
  kind: "node" | "task";
  id: number;
  title: string;
  status: string | null;
  owner_email: string | null;
  start_date: string | null;
  end_date: string | null;
  board: string | null;
  url: string | null;
  updated_at: string | null;
  state: "ok" | "deleted" | "merged" | "hidden";
}

/** One link row as the sync feed mirrors it. */
export interface LinkRow {
  id: string;
  entity_type: string;
  entity_id: string;
  object_type: "node" | "task";
  object_id: number;
  relation: string;
  active: boolean;
  snapshot: TuesdayItem;
  updated_at: string;
}

/** `GET /tuesday/status`. */
export interface TuesdayStatusInfo {
  enabled: boolean;
  identity: "delegated" | "service" | "off";
  tuesday_web_url: string | null;
}

export const asLink = (r: TuesdayLink) => r as unknown as LinkRow;

/** Writes (status, owner, due, new items) need the server to act as the signed-in person. */
export const tuesdayWritable = (s: TuesdayStatusInfo | null | undefined) => !!s?.enabled && s.identity === "delegated";

/** Usable on the board: active, still in Tuesday and visible to Omegastar. */
export function liveLink(l: LinkRow): boolean {
  return l.active !== false && !!l.snapshot && l.snapshot.state === "ok";
}

/** What the rollup needs to place an entity at a site. */
export interface SiteIndex {
  faults: ReadonlyMap<string, Fault>;
  ncrs: ReadonlyMap<string, Ncr>;
  installed: ReadonlyMap<string, InstalledAsset>;
  commissionings: ReadonlyMap<string, Commissioning>;
  /** serial id → site id (current install first). */
  serialSite: ReadonlyMap<string, string>;
}

const byId = <T extends { id: string }>(rows: readonly T[]) => new Map(rows.map((r) => [r.id, r]));

export function siteIndex(src: {
  faults: readonly Fault[];
  ncrs: readonly Ncr[];
  installed: readonly InstalledAsset[];
  commissionings: readonly Commissioning[];
}): SiteIndex {
  const serialSite = new Map<string, string>();
  // Ended installs first, so a current install overwrites them.
  const ordered = [...src.installed].sort((a, b) => Number(a.valid_to === null) - Number(b.valid_to === null));
  for (const a of ordered) serialSite.set(a.serial_id, a.site_id);
  return {
    faults: byId(src.faults),
    ncrs: byId(src.ncrs),
    installed: byId(src.installed),
    commissionings: byId(src.commissionings),
    serialSite,
  };
}

const SITE_OF: Record<string, (ix: SiteIndex, id: string) => string | null | undefined> = {
  site: (_ix, id) => id,
  installed_asset: (ix, id) => ix.installed.get(id)?.site_id,
  serial: (ix, id) => ix.serialSite.get(id),
  commissioning: (ix, id) => ix.commissionings.get(id)?.site_id,
  fault: (ix, id) => ix.faults.get(id)?.site_id,
  ncr: (ix, id) => ix.ncrs.get(id)?.site_id,
};

/** The site a link's entity sits at, or null (lots, work orders, unplaced serials). */
export function linkSite(l: LinkRow, ix: SiteIndex): string | null {
  return SITE_OF[l.entity_type]?.(ix, l.entity_id) ?? null;
}

/** One Tuesday item at one site, with every link that put it there. */
export interface SiteItem {
  key: string;
  siteId: string | null;
  item: TuesdayItem;
  links: LinkRow[];
}

/** Live links grouped into one entry per (site, Tuesday object). */
export function siteItems(links: readonly LinkRow[], ix: SiteIndex): SiteItem[] {
  const out = new Map<string, SiteItem>();
  for (const l of links) {
    if (!liveLink(l)) continue;
    const siteId = linkSite(l, ix);
    const key = `${siteId ?? "-"}:${l.object_type}:${l.object_id}`;
    const hit = out.get(key);
    if (hit) hit.links.push(l);
    else out.set(key, { key, siteId, item: l.snapshot, links: [l] });
  }
  return [...out.values()];
}

/** The Tuesday status as one of the four we draw (missing → not started). */
export function normStatus(s: string | null | undefined): TuesdayStatus {
  return s === "in_progress" || s === "blocked" || s === "done" ? s : "not_started";
}

export const TUESDAY_STATUS_LABEL: Record<TuesdayStatus, string> = {
  not_started: "Not started",
  in_progress: "In progress",
  blocked: "Blocked",
  done: "Done",
};

/** Same link row with its snapshot patched (optimistic Tuesday updates). */
export function patchSnapshot(l: LinkRow, patch: Partial<TuesdayItem>): TuesdayLink {
  return { ...l, snapshot: { ...l.snapshot, ...patch } } as unknown as TuesdayLink;
}
