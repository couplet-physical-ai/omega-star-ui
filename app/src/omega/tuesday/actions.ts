// Tuesday writes through Omegastar (delegated only, D1), optimistic on the `tuesday_links`
// mirror when it is there. Each write re-reads the live Tuesday answers it affects.

import { useCallback, useMemo } from "react";
import { mirror, uuidv7, useWrite, type Id, type LocalChange, type MirrorRows } from "../data";
import { invalidateTuesday, linksMirrored } from "./hooks";
import { linkPath, type LinkableKind } from "./links";
import type {
  NewTrackingItem, NewTuesdayLink, TuesdayComment, TuesdayItem, TuesdayItemPatch, TuesdayLinkRow, TuesdayLinkView,
  TuesdayObjectType, TuesdayRelation,
} from "./types";

type LinkRowJson = MirrorRows["tuesday_links"];
const asRow = (r: TuesdayLinkRow): LinkRowJson => r as unknown as LinkRowJson;

/** A link row as it will look once the server stores it (shown until the delta lands). */
export function draftLink(kind: string, entityId: Id, id: Id, item: Partial<TuesdayItem>, relation: string, objectType: TuesdayObjectType = "node"): TuesdayLinkRow {
  const now = new Date().toISOString();
  return {
    id, entity_type: kind, entity_id: entityId, object_type: objectType, object_id: item.id ?? 0, space_slug: item.space_slug ?? null,
    relation, aliased: false, snapshot: { state: "ok", ...item }, snapshot_at: null, active: true,
    created_at: now, updated_at: now, person_id: mirror.status.account?.personId ?? null, agent_id: null,
  };
}

/** Optimistic link changes only make sense when the panel reads the mirror. */
const optimistic = (rows: TuesdayLinkRow[]): LocalChange[] | undefined =>
  linksMirrored() ? rows.map((r) => ({ type: "tuesday_links", row: asRow(r) })) : undefined;

/** Mirror rows that point at one Tuesday node, patched (status/owner/due shown at once). */
function patchedSnapshots(nodeId: number, patch: TuesdayItemPatch): TuesdayLinkRow[] {
  const rows = mirror.rows("tuesday_links") as unknown as TuesdayLinkRow[];
  const hits = rows.filter((r) => r.object_type === "node" && r.object_id === nodeId);
  return hits.map((r) => ({ ...r, snapshot: { ...r.snapshot, ...patch } }));
}

export interface LinkTarget {
  object_type: TuesdayObjectType;
  object_id: number;
  title: string;
  url?: string | null;
}

/** Link/create/unlink for one entity, plus item updates, comments and inbox reads. */
export function useTuesdayActions(kind: LinkableKind | null, entityId: Id | null) {
  const w = useWrite();
  const { write } = w;
  const after = useCallback(<T,>(p: Promise<T>) => p.then((v) => (invalidateTuesday(), v)), []);

  const createItem = useCallback(
    (body: NewTrackingItem & { title: string }) => {
      if (!kind || !entityId) return Promise.reject(new Error("No entity"));
      const id = uuidv7();
      const draft = draftLink(kind, entityId, id, { title: body.title, status: body.status ?? null, owner_email: body.owner_email ?? null, end_date: body.end_date ?? null }, "tracks");
      return after(write<TuesdayLinkView>("POST", linkPath(kind, entityId, "tuesday-item"), { ...body, id }, { optimistic: optimistic([draft]) }));
    },
    [kind, entityId, write, after],
  );

  const linkItem = useCallback(
    (target: LinkTarget, relation: TuesdayRelation = "related") => {
      if (!kind || !entityId) return Promise.reject(new Error("No entity"));
      const id = uuidv7();
      const body: NewTuesdayLink = { id, object_type: target.object_type, object_id: target.object_id, relation };
      const draft = draftLink(kind, entityId, id, { id: target.object_id, kind: target.object_type, title: target.title, url: target.url ?? null }, relation, target.object_type);
      return after(write<TuesdayLinkView>("POST", linkPath(kind, entityId), body, { optimistic: optimistic([draft]) }));
    },
    [kind, entityId, write, after],
  );

  const unlink = useCallback(
    (link: TuesdayLinkRow) => after(write<TuesdayLinkView>("PATCH", `/tuesday-links/${link.id}`, { active: false }, { optimistic: optimistic([{ ...link, active: false }]) })),
    [write, after],
  );

  const patchItem = useCallback(
    (nodeId: number, patch: TuesdayItemPatch) =>
      after(write<TuesdayItem>("PATCH", `/tuesday/items/node/${nodeId}`, patch, { optimistic: optimistic(patchedSnapshots(nodeId, patch)) })),
    [write, after],
  );

  const comment = useCallback(
    (objectType: TuesdayObjectType, itemId: number, body: string, mentions: string[] = []) =>
      after(write<TuesdayComment>("POST", `/tuesday/items/${objectType}/${itemId}/comments`, { body, mentions })),
    [write, after],
  );

  const markRead = useCallback((notificationId: number) => after(write("POST", `/tuesday/notifications/${notificationId}/read`)), [write, after]);

  return useMemo(
    () => ({ createItem, linkItem, unlink, patchItem, comment, markRead, pending: w.pending, error: w.error, clearError: w.clearError, retry: w.retry }),
    [createItem, linkItem, unlink, patchItem, comment, markRead, w.pending, w.error, w.clearError, w.retry],
  );
}

export type TuesdayActions = ReturnType<typeof useTuesdayActions>;
