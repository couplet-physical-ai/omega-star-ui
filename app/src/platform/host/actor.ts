// Who plugins see as signed in: `GET /platform/me`, fetched on first use and again when it is old.
import { useEffect, useSyncExternalStore } from "react";
import type { Actor } from "@exowatt/omegastar-sdk";
import type { PlatformMe } from "../types";

export const ACTOR_TTL_MS = 5 * 60_000;
/** After a failure (signed out, offline), wait this long before asking again. */
export const ACTOR_RETRY_MS = 60_000;

export const toActor = (me: PlatformMe): Actor => ({ personId: me.person.id, email: me.person.email, name: me.person.name, roles: [...me.roles], admin: me.admin });

export function createActorStore(load: () => Promise<PlatformMe>, now: () => number = Date.now) {
  let actor: Actor | null = null;
  let due = 0;
  let inflight = false;
  const subs = new Set<() => void>();
  const subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f));
  const settle = (a: Actor | null, wait: number) => {
    inflight = false;
    due = now() + wait;
    actor = a;
    subs.forEach((f) => f());
  };
  const refresh = () => {
    if (inflight || now() < due) return;
    inflight = true;
    load().then(
      (me) => settle(toActor(me), ACTOR_TTL_MS),
      () => settle(null, ACTOR_RETRY_MS),
    );
  };
  function use(): Actor | null {
    const a = useSyncExternalStore(subscribe, () => actor, () => actor);
    useEffect(refresh, []);
    return a;
  }
  return { use, refresh, get: () => actor };
}
