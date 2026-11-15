// Unread notifications: the count Me carries, set straight from each `notification` event (it carries the new
// count) so the bell changes the moment the server says so; the refetch that follows confirms it.

import { useCallback } from "react";
import { paths } from "../../data/client";
import { useDocsEvent, useDocsQuery, useMe } from "../../data/hooks";
import { cache, docs } from "../../data/store";
import type { DocsEvent, Me, NotificationList } from "../../data/types";

function setUnread(n: number) {
  const m = cache.peek<Me>(paths.me());
  if (m && m.counts.unread_notifications !== n) cache.set<Me>(paths.me(), { ...m, counts: { ...m.counts, unread_notifications: n } });
}

export function useUnreadCount(): number {
  const me = useMe();
  useDocsEvent(
    useCallback((e: DocsEvent) => {
      if (e.type === "notification" && typeof e.unread_count === "number") setUnread(Math.max(0, e.unread_count));
    }, []),
  );
  return me.data?.counts.unread_notifications ?? 0;
}

const KEY = paths.notifications();
const load = () => docs().notifications();

/** The list, read only while the panel is open (what is cached shows at once, then it revalidates). */
export const useNotifications = (open: boolean) => useDocsQuery<NotificationList>(open ? KEY : null, load, { persist: true, maxAgeMs: 15_000 });

/** Warm the list before the panel opens (hovering or focusing the bell). */
export function prefetchNotifications() {
  if (cache.due(KEY, 15_000)) void cache.fetch(KEY, load, { persist: true }).catch(() => {});
}
