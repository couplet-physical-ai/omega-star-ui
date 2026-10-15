// Who changed what in the page store. Every store.set/delete announces {key, origin}: in this
// window directly, in other windows (another browser tab of the dev server) over a
// BroadcastChannel. A page reloads its data when a change it didn't make lands on its key
// (an agent's page tool wrote it, or another window did). Kept apart from store.ts so tests
// that mock the store still get a working (silent) bus.

import { useEffect, useRef } from "react";

export interface StoreChange {
  key: string;
  /** Who wrote it: null for a page's own autosave, "tool" for a page tool, or any tag a writer passes. */
  origin: string | null;
  /** True when it came from another window. */
  remote: boolean;
  /** True for a delete. */
  deleted?: boolean;
}

type Listener = (c: StoreChange) => void;

const subs = new Set<{ prefix: string; fn: Listener }>();
const CHANNEL = "omega-star.store";

let channel: BroadcastChannel | null = null;
try {
  if (typeof BroadcastChannel !== "undefined") {
    channel = new BroadcastChannel(CHANNEL);
    channel.onmessage = (e: MessageEvent) => {
      const d = e.data as Partial<StoreChange> | null;
      if (d && typeof d.key === "string") deliver({ key: d.key, origin: d.origin ?? null, remote: true, deleted: !!d.deleted });
    };
  }
} catch {
  channel = null;
}

function deliver(c: StoreChange) {
  for (const s of [...subs]) {
    if (!c.key.startsWith(s.prefix)) continue;
    try {
      s.fn(c);
    } catch (e) {
      console.error("[store] listener", e);
    }
  }
}

/** Announce a write (store.ts calls this after it lands). */
export function announce(key: string, origin: string | null = null, deleted = false) {
  deliver({ key, origin, remote: false, deleted });
  try {
    channel?.postMessage({ key, origin, deleted });
  } catch {
    /* a closed channel: other windows reload on their next open */
  }
}

/** The origin of changes that came from the shared Omegastar server (omega/data). */
export const SERVER_ORIGIN = "server";

/** Key prefix for server data: "os/<type>" announces a synced type changed (omega/data). */
export const SERVER_PREFIX = "os/";

/**
 * Announce in this window only. For server data: every window gets its own os_delta, so
 * re-broadcasting it would only make other windows reload twice.
 */
export function announceLocal(key: string, origin: string | null = SERVER_ORIGIN) {
  deliver({ key, origin, remote: false });
}

/** Calls `fn` for every change to a key starting with `prefix`. Returns the unsubscribe. */
export function subscribe(prefix: string, fn: Listener): () => void {
  const s = { prefix, fn };
  subs.add(s);
  return () => void subs.delete(s);
}

/** Whether a change was made by someone other than the page that owns the key. */
export const isExternal = (c: StoreChange) => c.remote || c.origin !== null;

/**
 * For pages: call `reload` when someone else (a page tool, another window) changes `key`
 * (exactly, or anything under `key/` with `prefix: true`). The page should drop any pending
 * autosave and read the store again.
 */
export function useStoreReload(key: string, reload: (c: StoreChange) => void, opts: { prefix?: boolean } = {}) {
  const ref = useRef(reload);
  ref.current = reload;
  const prefix = !!opts.prefix;
  useEffect(
    () =>
      subscribe(key, (c) => {
        if (!isExternal(c)) return;
        if (!prefix && c.key !== key) return;
        ref.current(c);
      }),
    [key, prefix],
  );
}
