// Chat lives in the board (the document's `chat` array); the host gives it the member list for
// @mentions, remembers what was read, and tells the server who got mentioned.

import type { CanvasApi, Member, Mention } from "./api";
import { stableColor } from "./identity";

export interface ChatMember {
  id: string;
  name: string;
  email: string;
  role: string;
  color: string;
}

export interface ReadMark {
  lastReadId: string | null;
  lastReadAt: number | null;
}

export const readKey = (id: string) => `canvas/read/${id}`;

export function chatMembers(members: Member[]): ChatMember[] {
  return members.map((m) => {
    const id = m.user_id.toLowerCase();
    return { id, name: m.display_name || m.email, email: m.email, role: m.role, color: stableColor(id) };
  });
}

/** What copperCanvas.setChat gets: chat only on shared canvases (the server has none for personal). */
export function chatConfig(o: { shared: boolean; open: boolean; members: ChatMember[] | null; read: ReadMark; mentions: Mention[] }) {
  if (!o.shared) return { enabled: false, open: false };
  const cfg: Record<string, unknown> = {
    enabled: true,
    open: o.open,
    mentionsApi: true,
    invited: [],
    lastReadId: o.read.lastReadId,
    lastReadAt: o.read.lastReadAt,
    mentioned: o.mentions.map((m) => m.message_id),
  };
  if (o.members) cfg.members = o.members;
  return cfg;
}

/** The page's `chatRead` as a read mark (anything malformed keeps the old one). */
export function readMark(m: Record<string, unknown>, old: ReadMark): ReadMark {
  const id = typeof m.id === "string" && m.id ? m.id : old.lastReadId;
  const at = typeof m.at === "number" && Number.isFinite(m.at) ? m.at : old.lastReadAt;
  return { lastReadId: id, lastReadAt: at };
}

/** Server mention ids for the chat messages the page says were read. */
export function mentionIdsFor(messageIds: unknown, mentions: Mention[]): string[] {
  if (!Array.isArray(messageIds)) return [];
  const read = new Set(messageIds.filter((x): x is string => typeof x === "string"));
  return mentions.filter((m) => read.has(m.message_id)).map((m) => m.id);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The page's `mention` message as the server's body; null when it names nobody we can notify. */
export function mentionBody(m: Record<string, unknown>) {
  if (typeof m.messageId !== "string" || !m.messageId) return null;
  const ids = Array.isArray(m.userIds) ? m.userIds.filter((u): u is string => typeof u === "string" && UUID.test(u)) : [];
  if (!ids.length) return null;
  const excerpt = typeof m.excerpt === "string" ? m.excerpt.slice(0, 200) : "";
  return { message_id: m.messageId, user_ids: ids.map((u) => u.toLowerCase()), excerpt };
}

/** Unread mentions on one canvas. */
export async function canvasMentions(api: CanvasApi, id: string): Promise<Mention[]> {
  const list = await api.mentions(true);
  return list.items.filter((m) => m.canvas.id === id && !m.read_at);
}
