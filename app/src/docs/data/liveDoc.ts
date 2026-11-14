// The open pages' live documents, one per page per window: the Y.Doc, its disk copy and its room. A page view
// takes one and gives it back; the last one out lets it go after a short grace, so StrictMode's double mount,
// a split view or a tab moving between panes reuse the same doc instead of resyncing.

import * as Y from "yjs";
import { IndexeddbPersistence, clearDocument } from "y-indexeddb";
import { hasContent, LiveProvider, type LiveState } from "./live";
import type { SocketFactory } from "./transport";
import { onLeave, warnOnLeave } from "./leave";
import { onDocsPersonReplaced } from "../../shell/docsHost";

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
  /** The person it was started for: never handed to another one (their disk copy, their unsent text). */
  owner: string;
  doc: Y.Doc;
  provider: LiveProvider;
  local: IndexeddbPersistence | null;
  localLoaded: boolean;
  users: number;
  timer: ReturnType<typeof setTimeout> | null;
  fns: Set<(s: LiveState) => void>;
  stopped?: boolean;
}

const held = new Map<string, Held>();

// Closing the tab with edits the room hasn't confirmed asks first; leaving takes this window's presence out.
let leaving: (() => void) | null = null;
function watchLeaving() {
  if (leaving) return;
  const off = [
    warnOnLeave(() => [...held.values()].some((h) => h.provider.unconfirmed)),
    onLeave({ hide: () => held.forEach((h) => h.provider.leave()), show: () => held.forEach((h) => h.provider.back()), flush: () => held.forEach((h) => h.provider.flush()) }),
  ];
  leaving = () => off.forEach((f) => f());
}

export interface AcquireOptions {
  connect: SocketFactory;
  /** 4409 from the room: re-read the level; resolves to "read-only now". */
  onLevelChanged?(): Promise<boolean | void> | void;
  /** A socket that never opened: what REST says (4401/4403/4404, or null for the network). */
  probe?(): Promise<number | null>;
  readOnly: boolean;
  /** Who is signed in: each person's disk copy is their own. */
  owner: string;
  /** No disk copy (tests, private windows). */
  noLocal?: boolean;
}

const localName = (owner: string, pageId: string) => `omega-docs:${owner}:${pageId}`;

/** The disk copy goes once the page is read-only by level or shut (4403/4404): edits the room never took are
 * never kept past this tab, and a later open at that level starts from the room's state. */
const mustForget = (p: LiveProvider) => p.levelReadOnly || p.current.gone === 4403 || p.current.gone === 4404 || p.current.refused !== undefined;

function forgetLocal(h: Held, name: string) {
  const local = h.local;
  h.local = null;
  if (local) void local.clearData().catch(() => {});
  else if (typeof indexedDB !== "undefined") void clearDocument(name).catch(() => {});
}

function start(pageId: string, o: AcquireOptions): Held {
  const doc = new Y.Doc({ gc: true });
  const provider = new LiveProvider(pageId, doc, { connect: o.connect, readOnly: o.readOnly, onLevelChanged: () => o.onLevelChanged?.(), probe: o.probe });
  const h: Held = { owner: o.owner, doc, provider, local: null, localLoaded: false, users: 0, timer: null, fns: new Set() };
  const name = localName(o.owner, pageId);
  let forgot = !!o.noLocal;
  const forget = () => {
    if (forgot) return;
    forgot = true;
    forgetLocal(h, name);
  };
  const tell = () => {
    if (mustForget(provider)) forget();
    [...h.fns].forEach((f) => f(provider.current));
  };
  provider.onState(tell);
  if (o.readOnly) forget();
  else if (!o.noLocal && typeof indexedDB !== "undefined") {
    try {
      h.local = new IndexeddbPersistence(name, doc);
      void h.local.whenSynced.then(() => ((h.localLoaded = true), tell()), () => {});
    } catch {
      h.local = null;
    }
  }
  provider.connect();
  return h;
}

function stop(pageId: string, h: Held) {
  if (h.stopped) return;
  h.stopped = true;
  if (held.get(pageId) === h) held.delete(pageId);
  h.provider.destroy();
  void h.local?.destroy().catch(() => {});
  h.doc.destroy();
}

export function acquireLiveDoc(pageId: string, o: AcquireOptions): LiveDoc {
  watchLeaving();
  let h = held.get(pageId);
  // Started for another person (signed out and in, or not known yet): it leaves the map and ends on its own timer.
  if (h && h.owner !== o.owner) ((held.delete(pageId), !h.users && !h.timer && stop(pageId, h)), (h = undefined));
  if (!h) held.set(pageId, (h = start(pageId, o)));
  if (h.timer) clearTimeout(h.timer);
  h.timer = null;
  h.users++;
  if (h.provider.levelReadOnly !== o.readOnly) h.provider.setReadOnly(o.readOnly);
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

/** Let a page's doc go now, whoever still holds it (access removed: nothing of it stays in memory). */
export function dropLiveDoc(pageId: string) {
  const h = held.get(pageId);
  if (!h) return;
  if (h.timer) clearTimeout(h.timer);
  stop(pageId, h);
}

/** Every open room tries again now (the network came back). */
export function nudgeLiveDocs() {
  for (const h of held.values()) h.provider.nudge();
}

/** Close every room and drop every doc (sign-out, tests). */
// Another person signed in, or the computer signed out: the last person's docs leave this tab's memory.
onDocsPersonReplaced(() => releaseAllLiveDocs());

export function releaseAllLiveDocs() {
  for (const [id, h] of [...held]) {
    if (h.timer) clearTimeout(h.timer);
    stop(id, h);
  }
}

export const liveDocCount = () => held.size;
