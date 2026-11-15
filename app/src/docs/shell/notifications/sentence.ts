// A notification as the sentence a person would write ("Grace mentioned you in Pump spec"), and where it leads.

import type { PageRef } from "../../../omega";
import type { DocNotification } from "../../data/types";
import { docsRef } from "../nav";
import { personLabel } from "../ui";

/** Plain words, or a name to set in bold. */
export type Part = string | { name: string };

const LEVEL: Record<string, string> = { view: "view", comment: "comment", edit: "edit", admin: "admin" };

export function actorName(n: DocNotification): string {
  if (n.actor) return personLabel(n.actor);
  return n.agent?.name?.trim() || "Someone";
}

/** What it's about: the page's title, else the space's name. */
export function subjectName(n: DocNotification): string {
  if (n.page) return n.page.title.trim() || "Untitled";
  return n.space?.name?.trim() || "a page";
}

const levelOf = (n: DocNotification) => {
  const l = n.data?.level;
  return typeof l === "string" && LEVEL[l] ? `${LEVEL[l]} ` : "";
};

function granted(n: DocNotification, who: Part | "", what: Part): Part[] {
  if (who && (n.actor || n.agent)) return [who, ` gave you ${levelOf(n)}access to `, what];
  return [`You now have ${levelOf(n)}access to `, what];
}

/** No actor and no agent: a burst with several authors, or unknown ones (ruled Nov 14). Said without a name. */
function unnamed(n: DocNotification, what: Part): Part[] {
  switch (n.kind) {
    case "mention":
      return ["You were mentioned on ", what];
    case "comment":
      return ["New comments on ", what];
    case "reply":
      return ["New replies to your comment on ", what];
    case "share":
      return [what, " was shared with you"];
    case "access_request":
      return [`New requests for ${levelOf(n)}access to `, what];
    case "access_granted":
      return granted(n, "", what);
    case "watch_update":
      return [what, " changed"];
    default:
      return [what, " was updated"];
  }
}

export function sentence(n: DocNotification): Part[] {
  const what = { name: subjectName(n) };
  if (!n.actor && !n.agent?.name?.trim()) return unnamed(n, what);
  const who = { name: actorName(n) };
  switch (n.kind) {
    case "mention":
      return [who, " mentioned you in ", what];
    case "comment":
      return [who, " commented on ", what];
    case "reply":
      return [who, " replied to your comment on ", what];
    case "watch_update":
      return [what, " changed"];
    case "share":
      return [who, " shared ", what, " with you"];
    case "access_request":
      return [who, ` asked for ${levelOf(n)}access to `, what];
    case "access_granted":
      return granted(n, who, what);
    default:
      return [who, " updated ", what];
  }
}

export const sentenceText = (n: DocNotification) => sentence(n).map((p) => (typeof p === "string" ? p : p.name)).join("");

/** The page it's about (with `t` = the thread, so the comments panel opens on it; a mention in the page's text at
 *  its block when `data.block_id` names one), else its space. */
export function notificationRef(n: DocNotification): PageRef | null {
  if (n.page) {
    const block = !n.thread_id && typeof n.data?.block_id === "string" ? `b-${n.data.block_id}` : null;
    const ref = docsRef.page(n.page.space_key, n.page.id, block);
    return n.thread_id ? { ...ref, params: { ...ref.params, t: n.thread_id } } : ref;
  }
  return n.space ? docsRef.space(n.space.key) : null;
}

/** Today's, then everything earlier (newest first within each). */
export function byDay(items: DocNotification[], now = new Date()): { title: string; items: DocNotification[] }[] {
  const today = now.toDateString();
  const sorted = [...items].sort((a, b) => b.created_at.localeCompare(a.created_at));
  const isToday = (n: DocNotification) => new Date(n.created_at).toDateString() === today;
  return [
    { title: "Today", items: sorted.filter(isToday) },
    { title: "Earlier", items: sorted.filter((n) => !isToday(n)) },
  ].filter((g) => g.items.length > 0);
}
