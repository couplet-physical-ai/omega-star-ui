// What the room is known to hold, learned only from what it sends (its step 1, its updates, replies to our probes):
// an open socket is never taken as "saved" (a server under load can drop updates without a word).

import * as Y from "yjs";

/** Where this window's own changes stand: none yet, sent but unconfirmed, confirmed, unconfirmed past the bound
 *  (resyncing once), still unconfirmed after that resync. */
export type Saving = null | "pending" | "saved" | "behind" | "lost";

/** A probe goes this long after the last local change (typing pauses). */
export const QUIET_MS = 600;
/** Not confirmed this long after the last local change while connected: reconnect once with a full resync. */
export const BOUND_MS = 5_000;

export type Vector = Map<number, number>;

/** Each client's end clock in an update, whatever its start (Yjs's own vector only counts runs from clock 0). */
export function endClocks(update: Uint8Array): Vector {
  const out: Vector = new Map();
  for (const s of Y.decodeUpdate(update).structs) {
    if (!(s instanceof Y.Item) && !(s instanceof Y.GC)) continue;
    const end = s.id.clock + s.length;
    if ((out.get(s.id.client) ?? 0) < end) out.set(s.id.client, end);
  }
  return out;
}

export function merge(into: Vector, sv: Vector) {
  for (const [client, clock] of sv) if ((into.get(client) ?? 0) < clock) into.set(client, clock);
}

/** `known` holds everything in `mine`. */
export const covers = (known: Vector, mine: Vector) => ![...mine].some(([client, clock]) => (known.get(client) ?? 0) < clock);

/** A step-1 vector one clock short of ours for every client the room may lack: its reply then carries the last
 *  struct of each it holds (a few bytes) and so proves how far it is, plus anything we lack. */
export function probeVector(mine: Vector, known: Vector): Vector {
  const sv: Vector = new Map(mine);
  for (const [client, clock] of mine) if ((known.get(client) ?? 0) < clock) sv.set(client, clock - 1);
  return sv;
}

export const vectorOf = (doc: Y.Doc): Vector => Y.decodeStateVector(Y.encodeStateVector(doc));
