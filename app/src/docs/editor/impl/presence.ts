// Presence is untrusted input from every peer. y-tiptap turns each remote `cursor` into Yjs positions and throws on a
// malformed one inside a plugin, which would break this editor; so the caret plugin sees only well-formed states.
import type { Awareness } from "y-protocols/awareness";
import type { DocUser } from "../types";

type Json = Record<string, unknown>;
type Id = { client: number; clock: number };

const isObj = (v: unknown): v is Json => !!v && typeof v === "object" && !Array.isArray(v);
const isId = (v: unknown): v is Id => isObj(v) && Number.isSafeInteger(v.client) && Number.isSafeInteger(v.clock) && (v.client as number) >= 0 && (v.clock as number) >= 0;
const isOptId = (v: unknown) => v == null || isId(v);
const isTname = (v: unknown) => v == null || (typeof v === "string" && v.length <= 64);

/** A relative position Yjs can resolve without throwing: exactly one anchor (item, type or root name). */
export function isRelPos(v: unknown): boolean {
  if (!isObj(v) || !isOptId(v.item) || !isOptId(v.type) || !isTname(v.tname)) return false;
  if (v.assoc != null && typeof v.assoc !== "number") return false;
  return v.item != null || v.type != null || v.tname != null;
}

const isCursor = (c: unknown) => isObj(c) && isRelPos(c.anchor) && isRelPos(c.head);

/** A peer's state as the caret plugin may read it: odd cursors dropped, user always an object. */
function saneState(s: unknown): Json | null {
  if (!isObj(s)) return null;
  const user = isObj(s.user) ? s.user : {};
  return { ...s, user, cursor: s.cursor != null && isCursor(s.cursor) ? s.cursor : null };
}

function saneStates(aw: Awareness): Map<number, Json> {
  const out = new Map<number, Json>();
  aw.getStates().forEach((s, id) => {
    const v = id === aw.clientID ? s : saneState(s);
    if (v) out.set(id, v);
  });
  return out;
}

/** The same awareness, read through a filter (writes and events go straight to it). */
export function saneAwareness(aw: Awareness): Awareness {
  return new Proxy(aw, {
    get(target, prop) {
      if (prop === "getStates") return () => saneStates(target);
      if (prop === "states") return saneStates(target);
      const v = Reflect.get(target, prop, target) as unknown;
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) : s);
const AVATAR = /^(https:\/\/|\/(?!\/))\S*$/;

/** What this client publishes about its person: bounded fields, so the state stays far below the relay's 8 KiB cap. */
export function awarenessUser(u: DocUser): Record<string, string> {
  const out: Record<string, string> = { id: clip(u.id, 128), name: clip(u.name, 120), email: clip(u.email, 254), color: clip(u.color, 16) };
  if (u.avatar && u.avatar.length <= 1024 && AVATAR.test(u.avatar)) out.avatar = u.avatar;
  return out;
}
