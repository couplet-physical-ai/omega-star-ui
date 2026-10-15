// Pure helpers over Tuesday links: which entity kinds can link, their REST segments, mirror
// rows → views, the site rollup, and the words and tones for item states and statuses.

import type { Id } from "../data";
import type { TuesdayItem, TuesdayLinkRow, TuesdayLinkView, TuesdayStatusValue } from "./types";

/** Singular entity kind → REST segment of `/{segment}/{id}/tuesday` (tuesday.md › Links). */
export const LINK_SEGMENTS = {
  serial: "serials",
  lot: "lots",
  site: "sites",
  installed_asset: "installed-assets",
  ncr: "ncrs",
  fault: "faults",
  work_order: "work-orders",
  commissioning: "commissionings",
} as const;
export type LinkableKind = keyof typeof LINK_SEGMENTS;

export const isLinkable = (kind: string): kind is LinkableKind => kind in LINK_SEGMENTS;

/** `/ncrs/<id>/tuesday` (and `…/tuesday-item` with `suffix`). */
export const linkPath = (kind: LinkableKind, id: Id, suffix = "tuesday") => `/${LINK_SEGMENTS[kind]}/${id}/${suffix}`;

/** Key for "this entity's links" lookups. */
export const entityKey = (kind: string, id: Id) => `${kind}:${id}`;
export const linkEntityKey = (l: Pick<TuesdayLinkRow, "entity_type" | "entity_id">) => entityKey(l.entity_type, l.entity_id);

const HIDDEN_TITLE = "Item you can't see in Tuesday";

const NULLABLE = ["status", "owner_email", "end_date", "board", "level", "url", "merged_into", "updated_at"] as const;
type Snapshot = Partial<TuesdayItem>;

const snapshotOf = (l: TuesdayLinkRow | TuesdayLinkView): Snapshot => ("item" in l && l.item ? l.item : l.snapshot) ?? {};

function titleOf(s: Snapshot, l: TuesdayLinkRow): string {
  if (s.title) return s.title;
  return s.state === "hidden" ? HIDDEN_TITLE : `Tuesday ${l.object_type} ${l.object_id}`;
}

/** The item of a mirror row or a LinkView, filled in so the UI never sees holes. */
export function itemOf(l: TuesdayLinkRow | TuesdayLinkView): TuesdayItem {
  const s = snapshotOf(l);
  const blanks = Object.fromEntries(NULLABLE.map((k) => [k, s[k] ?? null])) as Pick<TuesdayItem, (typeof NULLABLE)[number]>;
  return {
    ...blanks,
    kind: s.kind ?? l.object_type,
    id: s.id ?? l.object_id,
    title: titleOf(s, l),
    state: s.state || "ok",
    space_slug: s.space_slug ?? l.space_slug,
  };
}

export const toView = (l: TuesdayLinkRow | TuesdayLinkView): TuesdayLinkView => ({ ...l, item: itemOf(l) });

/** Active links first by due date (undated last), then newest. */
export function sortLinks(list: TuesdayLinkView[]): TuesdayLinkView[] {
  const due = (v: TuesdayLinkView) => v.item.end_date ?? "9999";
  return [...list].sort((a, b) => due(a).localeCompare(due(b)) || b.id.localeCompare(a.id));
}

/** Entity members a site rolls up (tuesday.md: its assets, their serials, commissionings, faults, NCRs). */
export interface SiteMembers {
  installed_assets: { id: Id; serial_id: Id }[];
  commissionings: { id: Id }[];
  faults: { id: Id }[];
  ncrs: { id: Id }[];
}

export function siteMemberKeys(siteId: Id, m: SiteMembers): Set<string> {
  const keys = new Set([entityKey("site", siteId)]);
  for (const a of m.installed_assets) keys.add(entityKey("installed_asset", a.id)).add(entityKey("serial", a.serial_id));
  for (const c of m.commissionings) keys.add(entityKey("commissioning", c.id));
  for (const f of m.faults) keys.add(entityKey("fault", f.id));
  for (const n of m.ncrs) keys.add(entityKey("ncr", n.id));
  return keys;
}

/** Active links whose entity is one of `keys`, as views. */
export function linksFor(byEntity: Map<string, TuesdayLinkRow[]>, keys: Iterable<string>): TuesdayLinkView[] {
  const out: TuesdayLinkView[] = [];
  for (const k of keys) for (const l of byEntity.get(k) ?? []) if (l.active) out.push(toView(l));
  return sortLinks(out);
}

export const STATUS_LABEL: Record<TuesdayStatusValue, string> = {
  not_started: "Not started",
  in_progress: "In progress",
  blocked: "Blocked",
  done: "Done",
};
export const STATUSES = Object.keys(STATUS_LABEL) as TuesdayStatusValue[];

const STATUS_TONE: Record<string, string> = { in_progress: "warn", blocked: "bad", done: "ok" };
export const statusLabel = (s: string | null | undefined) => (s ? (STATUS_LABEL[s as TuesdayStatusValue] ?? s.replace(/_/g, " ")) : "No status");
export const statusTone = (s: string | null | undefined) => STATUS_TONE[s ?? ""] ?? "";

const STATE_LABEL: Record<string, string> = { deleted: "Deleted in Tuesday", merged: "Merged", hidden: "Hidden" };
const STATE_TONE: Record<string, string> = { deleted: "bad", merged: "warn", hidden: "" };
/** Badge for a non-ok snapshot state; null when the item is fine. */
export function stateBadge(state: string): { label: string; tone: string } | null {
  if (!state || state === "ok") return null;
  return { label: STATE_LABEL[state] ?? state, tone: STATE_TONE[state] ?? "" };
}

export const RELATION_LABEL: Record<string, string> = { tracks: "Tracks", related: "Related", blocks: "Blocks", caused_by: "Caused by" };

/** An item's web URL, or the Tuesday home when it has none. */
export function itemUrl(item: Pick<TuesdayItem, "url" | "kind" | "id" | "space_slug">, webUrl: string | null | undefined): string | null {
  if (item.url) return item.url;
  if (!webUrl) return null;
  const base = webUrl.replace(/\/+$/, "");
  if (item.kind === "task") return `${base}/tasks/${item.id}`;
  return item.space_slug ? `${base}/s/${item.space_slug}/nodes/${item.id}` : base;
}

/** A Tuesday href (often relative, "/s/…") as an absolute URL. */
export function absoluteUrl(href: string | null | undefined, webUrl: string | null | undefined): string | null {
  if (!href) return null;
  if (/^https?:\/\//.test(href)) return href;
  return webUrl ? `${webUrl.replace(/\/+$/, "")}/${href.replace(/^\/+/, "")}` : null;
}
