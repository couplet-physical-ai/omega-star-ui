// Tuesday via Omegastar: the JSON shapes of /tuesday/* and the entity link routes
// (omega-star src/integrations/tuesday/{model,routes,link_routes,links}.rs).

import type { Id, Iso } from "../data";

/** Tuesday's TaskStatus. */
export type TuesdayStatusValue = "not_started" | "in_progress" | "blocked" | "done";
/** ok · deleted · merged (re-pointed to `merged_into`) · hidden (title withheld from this identity). */
export type TuesdayItemState = "ok" | "deleted" | "merged" | "hidden";
export type TuesdayObjectType = "node" | "task";
export type TuesdayRelation = "tracks" | "related" | "blocks" | "caused_by";
/** Who Tuesday sees: the signed-in person (delegated), Omegastar's agent (service) or nobody. */
export type TuesdayIdentity = "delegated" | "service" | "off";

/** One Tuesday item as Omegastar shows it (a store node or a typed task). */
export interface TuesdayItem {
  kind: TuesdayObjectType;
  id: number;
  title: string;
  status: TuesdayStatusValue | string | null;
  owner_email: string | null;
  start_date?: string | null;
  end_date: string | null;
  space_slug?: string | null;
  board?: string | null;
  board_id?: number | null;
  parent_id?: number | null;
  /** 1 board, 2 group, 3 item, 4 subitem. */
  level?: number | null;
  url: string | null;
  updated_at?: Iso | null;
  state: TuesdayItemState | string;
  merged_into?: number | null;
}

/** A `tuesday_links` mirror row (also the REST link row); `snapshot` is the item as last seen. */
export interface TuesdayLinkRow {
  id: Id;
  /** Singular entity kind: serial, lot, site, installed_asset, ncr, fault, work_order, commissioning. */
  entity_type: string;
  entity_id: Id;
  object_type: TuesdayObjectType;
  object_id: number;
  space_slug: string | null;
  relation: TuesdayRelation | string;
  aliased: boolean;
  snapshot: Partial<TuesdayItem>;
  snapshot_at: Iso | null;
  active: boolean;
  created_at: Iso;
  updated_at: Iso;
  person_id: Id | null;
  agent_id: Id | null;
}

/** LinkView: the link row plus its item and the entity's canonical URL. */
export interface TuesdayLinkView extends TuesdayLinkRow {
  item: TuesdayItem;
  entity_url?: string;
}

/** GET /{entity_type}/{id}/tuesday */
export interface EntityTuesdayLinks {
  items: TuesdayLinkView[];
  /** Some snapshot is older than 5 min and is being refreshed. */
  refreshing: boolean;
  tuesday_enabled: boolean;
}

/** GET /tuesday/status */
export interface TuesdayStatus {
  enabled: boolean;
  identity: TuesdayIdentity;
  server_identity?: TuesdayIdentity;
  tuesday_web_url: string;
  principal: Record<string, unknown> | null;
  service_spaces?: string[];
  circuit_open?: boolean;
  error?: string | null;
}

/** The Omegastar side of a link, attached to items in my-items and item detail. */
export interface TuesdayLinkBrief {
  link_id: Id;
  entity_type: string;
  entity_id: Id;
  relation: string;
  object_type: TuesdayObjectType;
  object_id: number;
  url: string;
}

export interface TuesdayLinkedItem extends TuesdayItem {
  links: TuesdayLinkBrief[];
}

/** GET /tuesday/my-items */
export interface MyTuesdayItems {
  email: string;
  items: TuesdayLinkedItem[];
}

export interface TuesdayBoardGroup {
  id: number;
  title: string;
}
export interface TuesdayBoard {
  id: number;
  title: string;
  groups: TuesdayBoardGroup[];
}
/** GET /tuesday/boards: boards I can write to (delegated only). */
export interface TuesdayBoards {
  items: TuesdayBoard[];
  default_group_id: number | null;
}

export interface TuesdaySearchHit {
  id: number;
  kind: string;
  title: string;
  subtitle?: string | null;
  snippet?: string | null;
  space_slug?: string | null;
  board_id?: number | null;
  updated_at?: string | null;
  url: string | null;
}
/** GET /tuesday/search */
export interface TuesdaySearch {
  query: string;
  total: number;
  groups: { kind: string; items: TuesdaySearchHit[] }[];
}

export interface TuesdayComment {
  id: number;
  author: string | null;
  author_name: string | null;
  at: string | null;
  body: string;
  body_format: string | null;
}
/** GET /tuesday/items/{kind}/{id} */
export interface TuesdayItemDetail {
  item: TuesdayItem;
  description: string | null;
  comments: TuesdayComment[];
  links: TuesdayLinkBrief[];
}

/** One Tuesday inbox entry (Tuesday's NotificationOut; camelCase tolerated). */
export interface TuesdayNotification {
  id: number;
  kind: string;
  title: string;
  preview?: string | null;
  href: string;
  actor?: { email: string; name?: string | null } | null;
  created_at: string;
  read_at: string | null;
  node_id?: number | null;
  target_kind?: string | null;
  target_id?: number | null;
}
/** GET /tuesday/notifications */
export interface TuesdayNotifications {
  items: TuesdayNotification[];
  unread_count: number;
  next_before?: string | null;
}

/** PATCH /tuesday/items/node/{id} */
export interface TuesdayItemPatch {
  status?: TuesdayStatusValue;
  owner_email?: string;
  /** YYYY-MM-DD */
  end_date?: string;
}

/** POST /{entity_type}/{id}/tuesday-item */
export interface NewTrackingItem {
  id?: Id;
  group_id?: number;
  title?: string;
  description?: string;
  owner_email?: string;
  status?: TuesdayStatusValue;
  end_date?: string;
}

/** POST /{entity_type}/{id}/tuesday */
export interface NewTuesdayLink {
  id?: Id;
  object_type?: TuesdayObjectType;
  object_id: number;
  relation?: TuesdayRelation;
}
