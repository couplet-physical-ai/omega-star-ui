// Typed Tuesday hooks over omega.data: links from the `tuesday_links` mirror (zero network),
// falling back to GET /{entity}/{id}/tuesday until the server mirrors them; live reads by useQuery.

import { useEffect, useMemo } from "react";
import { mirror, useIndex, useMirrorMeta, useOsStatus, useQuery, useTypeVersion, type Id, type MirrorRows, type OsError, type QueryParams } from "../data";
import { entityKey, isLinkable, linkEntityKey, linkPath, linksFor, siteMemberKeys, sortLinks, toView, type SiteMembers } from "./links";
import { modeHint, tuesdayMode, type TuesdayMode } from "./status";
import type {
  EntityTuesdayLinks, MyTuesdayItems, TuesdayBoards, TuesdayItemDetail, TuesdayLinkRow, TuesdayLinkView,
  TuesdayNotifications, TuesdaySearch, TuesdayStatus,
} from "./types";

/** Query "type" every live Tuesday read depends on; `invalidateTuesday()` bumps it. */
export const TUESDAY_TYPE = "tuesday";
const LINK_TYPES = ["tuesday_links", TUESDAY_TYPE];

/** Re-fetch every live Tuesday read (after a write: Omegastar clears its own caches). */
export function invalidateTuesday() {
  mirror.delta({ seq: 0, touched: { [TUESDAY_TYPE]: ["*"] } });
}

/** Whether the server mirrors `tuesday_links` (the snapshot names the type even when empty). */
export const linksMirrored = (counts: Record<string, number> = mirror.status.counts) =>
  counts?.tuesday_links !== undefined || mirror.counts().tuesday_links !== undefined;

export interface TuesdayState {
  status: TuesdayStatus | undefined;
  mode: TuesdayMode;
  /** Tuesday's web app base, e.g. https://tuesday.exowatt.com. */
  webUrl: string | null;
  /** Writes are allowed (identity "delegated"). */
  canWrite: boolean;
  hint: string | null;
  error: OsError | null;
}

/** GET /tuesday/status (cached 5 min) and what it means for the UI. */
export function useTuesdayStatus(enabled = true): TuesdayState {
  const q = useQuery<TuesdayStatus>("/tuesday/status", undefined, { maxAgeMs: 300_000, enabled });
  const mode = enabled ? tuesdayMode(q) : "loading";
  return {
    status: q.data,
    mode,
    webUrl: q.data?.tuesday_web_url ?? null,
    canWrite: mode === "delegated",
    hint: modeHint(mode),
    error: q.error,
  };
}

const byEntity = (r: MirrorRows["tuesday_links"]) => linkEntityKey(r as unknown as TuesdayLinkRow);
const SITE_MEMBER_TYPES = ["installed_assets", "commissionings", "faults", "ncrs"] as const;

/** The entity keys whose links an entity's panel shows: itself, or a site's whole rollup. */
function useMemberKeys(kind: string, id: Id): string[] {
  const site = kind === "site";
  const versions = SITE_MEMBER_TYPES.map((t) => useTypeVersion(t)).join(".");
  return useMemo(() => {
    void versions;
    if (!site) return [entityKey(kind, id)];
    const at = <T,>(t: string) => mirror.rows(t).filter((r) => (r as { site_id?: Id }).site_id === id) as unknown as T[];
    const m: SiteMembers = { installed_assets: at("installed_assets"), commissionings: at("commissionings"), faults: at("faults"), ncrs: at("ncrs") };
    return [...siteMemberKeys(id, m)];
  }, [site, kind, id, versions]);
}

export interface TuesdayLinksState {
  links: TuesdayLinkView[];
  /** "mirror": rendered from the local mirror; "server": GET /{entity}/{id}/tuesday. */
  source: "mirror" | "server";
  loading: boolean;
  refreshing: boolean;
  error: OsError | null;
}

/** An entity's Tuesday links (a site rolls up its assets, serials, commissionings, faults, NCRs). */
export function useTuesdayLinks(kind: string, id: Id): TuesdayLinksState {
  const status = useOsStatus();
  const { loaded } = useMirrorMeta();
  const mirrored = linksMirrored(status.counts);
  const index = useIndex("tuesday_links", byEntity);
  const keys = useMemberKeys(kind, id);
  const fromMirror = useMemo(() => linksFor(index as unknown as Map<string, TuesdayLinkRow[]>, keys), [index, keys]);
  // Wait for the first mirror before deciding it has no links (and asking the server).
  const path = loaded && !mirrored && isLinkable(kind) ? linkPath(kind, id) : null;
  const q = useQuery<EntityTuesdayLinks>(path, undefined, { types: LINK_TYPES });
  const fromServer = useMemo(() => sortLinks((q.data?.items ?? []).filter((l) => l.active !== false).map(toView)), [q.data]);
  useRereadWhileRefreshing(!!path && !!q.data?.refreshing);
  if (mirrored) return { links: fromMirror, source: "mirror", loading: false, refreshing: false, error: null };
  return { links: fromServer, source: "server", loading: !loaded || (q.loading && !q.data), refreshing: !!q.data?.refreshing, error: q.error };
}

/** The server refreshes stale snapshots in the background: read again a little later. */
function useRereadWhileRefreshing(on: boolean) {
  useEffect(() => {
    if (!on) return;
    const t = setTimeout(invalidateTuesday, 4000);
    return () => clearTimeout(t);
  }, [on]);
}

const live = { types: [TUESDAY_TYPE], maxAgeMs: 30_000 };

/** GET /tuesday/my-items (status, due_before filters). */
export const useMyTuesdayItems = (params?: QueryParams, enabled = true) =>
  useQuery<MyTuesdayItems>("/tuesday/my-items", params, { ...live, types: LINK_TYPES, enabled });

/** GET /tuesday/notifications (delegated only). */
export const useTuesdayNotifications = (enabled = true, unreadOnly = false) =>
  useQuery<TuesdayNotifications>("/tuesday/notifications", unreadOnly ? { unread_only: true } : undefined, { ...live, enabled });

/** GET /tuesday/boards: boards and groups I can write to (delegated only). */
export const useTuesdayBoards = (enabled = true) => useQuery<TuesdayBoards>("/tuesday/boards", undefined, { ...live, maxAgeMs: 60_000, enabled });

/** GET /tuesday/search as me; waits for 2+ characters. */
export function useTuesdaySearch(q: string, enabled = true, kinds = "item,subitem,task") {
  const text = q.trim();
  return useQuery<TuesdaySearch>("/tuesday/search", { q: text, kinds }, { ...live, enabled: enabled && text.length >= 2 });
}

/** GET /tuesday/items/{kind}/{id}: the item, its description, last comments and links. */
export const useTuesdayItem = (kind: string | null, id: number | null, enabled = true) =>
  useQuery<TuesdayItemDetail>(kind && id ? `/tuesday/items/${kind}/${id}` : null, undefined, { ...live, enabled });
