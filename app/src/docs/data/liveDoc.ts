// The open pages' live documents, one per page per window: the Y.Doc, its disk copy and its room. A page view
// takes one and gives it back; the last one out lets it go after a short grace, so StrictMode's double mount,
// a split view or a tab moving between panes reuse the same doc instead of resyncing.

import * as Y from "yjs";
import { IndexeddbPersistence } from "y-indexeddb";
import { hasContent, LiveProvider, type LiveState } from "./live";
import type { SocketFactory } from "./transport";

export const RELEASE_GRACE_MS = 5_000;

export interface LiveDoc {
  pageId: string;
  doc: Y.Doc;
  provider: LiveProvider;
  /** Holds the page: the disk copy had content, or the room synced once (the editor takes over then). */
  synced(): boolean;
  /** Fires when `synced()` turns true, and on every provider state change. */
  onChange(fn: (s: LiveState) => void): () => void;
  release(): void;
}

interface Held {
  doc: Y.Doc;
  provider: LiveProvider;
  local: IndexeddbPersistence | null;
  localLoaded: boolean;
  users: number;
  timer: ReturnType<typeof setTimeout> | null;
  fns: Set<(s: LiveState) => void>;
}

const held = new Map<string, Held>();

export interface AcquireOptions {
  connect: SocketFactory;
  /** 4409 from the room: the viewer's level changed. */
  onLevelChanged?(): void;
  readOnly: boolean;
  /** Who is signed in: each person's disk copy is their own. */
  owner: string;
  /** No disk copy (tests, private windows). */
  noLocal?: boolean;
}

function start(pageId: string, o: AcquireOptions): Held {
  const doc = new Y.Doc({ gc: true });
  const provider = new LiveProvider(pageId, doc, { connect: o.connect, readOnly: o.readOnly, onLevelChanged: () => o.onLevelChanged?.() });
  const h: Held = { doc, provider, local: null, localLoaded: false, users: 0, timer: null, fns: new Set() };
  const tell = () => [...h.fns].forEach((f) => f(provider.current));
  provider.onState(tell);
  if (!o.noLocal && typeof indexedDB !== "undefined") {
    try {
      h.local = new IndexeddbPersistence(`omega-docs:${o.owner}:${pageId}`, doc);
      void h.local.whenSynced.then(() => ((h.localLoaded = true), tell()), () => {});
    } catch {
      h.local = null;
    }
  }
  provider.connect();
  return h;
}

function stop(pageId: string, h: Held) {
  held.delete(pageId);
  h.provider.destroy();
  void h.local?.destroy().catch(() => {});
  h.doc.destroy();
}

export function acquireLiveDoc(pageId: string, o: AcquireOptions): LiveDoc {
  let h = held.get(pageId);
  if (!h) held.set(pageId, (h = start(pageId, o)));
  if (h.timer) clearTimeout(h.timer);
  h.timer = null;
  h.users++;
  h.provider.setReadOnly(o.readOnly);
  const me = h;
  let released = false;
  return {
    pageId,
    doc: me.doc,
    provider: me.provider,
    synced: () => me.provider.current.synced || (me.localLoaded && hasContent(me.doc)),
    onChange: (fn) => {
      me.fns.add(fn);
      return () => void me.fns.delete(fn);
    },
    release: () => {
      if (released) return;
      released = true;
      if (--me.users > 0) return;
      me.timer = setTimeout(() => me.users === 0 && stop(pageId, me), RELEASE_GRACE_MS);
    },
  };
}

/** Every open room tries again now (the network came back). */
export function nudgeLiveDocs() {
  for (const h of held.values()) h.provider.nudge();
}

/** Close every room and drop every doc (sign-out, tests). */
export function releaseAllLiveDocs() {
  for (const [id, h] of [...held]) {
    if (h.timer) clearTimeout(h.timer);
    stop(id, h);
  }
}

export const liveDocCount = () => held.size;
