// Tests: the notification routes as the server answers them (newest first, ?unread=true, a `notification` event
// on every change), and `notify` to deliver one as if someone just mentioned you.

import { fakeId, type FakeDocsServer } from "../../data/fake";
import type * as T from "../../data/types";

const unreadCount = (s: FakeDocsServer) => s.notifications.filter((x) => !x.read_at).length;

export function installNotificationsRoutes(s: FakeDocsServer) {
  s.on("GET", /^\/notifications$/, (_m, _b, q) => {
    const only = q.get("unread") === "true";
    const items = [...s.notifications].filter((x) => !only || !x.read_at).sort((a, b) => b.created_at.localeCompare(a.created_at));
    return { items, next_cursor: null, unread_count: unreadCount(s) };
  });
  s.on("POST", /^\/notifications\/read$/, (_m, b) => {
    const ids = Array.isArray(b.ids) ? (b.ids as string[]) : [];
    const now = new Date().toISOString();
    for (const x of s.notifications) if (b.all === true || ids.includes(x.id)) x.read_at ??= now;
    s.emit("notification", { unread_count: unreadCount(s) });
    return { unread_count: unreadCount(s) };
  });
}

export type NewNotification = Partial<T.DocNotification> & Pick<T.DocNotification, "kind">;

/** One notification for the signed-in person, delivered over the event stream. */
export function notify(s: FakeDocsServer, n: NewNotification): T.DocNotification {
  const full: T.DocNotification = {
    id: fakeId(), page: null, space: null, comment_id: null, thread_id: null, actor: null, agent: null, excerpt: null, data: {},
    created_at: new Date().toISOString(), read_at: null, ...n,
  };
  s.notifications.push(full);
  s.emit("notification", { notification_id: full.id, unread_count: unreadCount(s) });
  return full;
}

/** A mention in a page's text from a burst of several (or unknown) authors, as candidate A sends it: no actor or
 *  agent, no comment, `data.block_id` = the first block naming the person (ruled Nov 14). */
export function bodyMentionBurst(s: FakeDocsServer, pageId: string, blockId: string): T.DocNotification {
  return notify(s, { kind: "mention", page: pageRefOf(s, pageId), actor: null, agent: null, comment_id: null, thread_id: null, data: { block_id: blockId } });
}

/** A page as notifications name it. */
export const pageRefOf = (s: FakeDocsServer, id: string): T.PageRef => {
  const m = s.stored(id).meta;
  return { id: m.id, title: m.title, icon: m.icon, space_key: m.space_key };
};
