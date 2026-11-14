// Hosting Copper's canvas.html (app/public/canvas.html) the way Copper hosts it.
//
// The page talks to its host through `window.webkit.messageHandlers.canvas.postMessage(json)`
// (a WKWebView script message handler in Copper) and posts {"type":"ready"} synchronously
// when its module script runs. Without that handler it falls back to a recording test double,
// so the handler must exist before the page's scripts run. We fetch canvas.html, put a small
// classic <script> at the top of <head> that defines the handler (classic scripts run during
// parsing, the page's module script only after it; the page's CSP allows inline scripts), and
// load the result as a same-origin srcdoc iframe. The shim forwards each message to the parent
// with postMessage; the parent answers by calling `contentWindow.copperCanvas.*` directly.
//
// Persistence follows Copper's README › Embedding (host side): every {"type":"update","b64"} is
// appended, in order, to a log kept in the store; next time the latest snapshot goes in
// `init.state` and the updates after it are replayed with `applyUpdate`. The log is compacted
// into a snapshot (`exportState`) after replay and whenever it grows past a limit.

import { createRoom, type PageSocketApi, type Room, type RoomStatus } from "./room";
import type { SocketFactory } from "./socket";

/** The key the shim tags its messages with, so the parent can tell them apart. */
export const SHIM_TAG = "omegaCanvas";

/**
 * The board's own name-and-status pill: Omega Star's header above the board says both (one name,
 * one status in words). Copper's Share button is hidden too, by never calling setShare.
 */
export const HOST_CSS = `[data-testid="canvas-status"]{display:none!important}`;

const SHIM = `<style>${HOST_CSS}</style><script>(function(){var p=window.parent;window.webkit={messageHandlers:{canvas:{postMessage:function(j){try{var m={};m[${JSON.stringify(SHIM_TAG).replace(/</g, "\\u003c")}]=String(j);p.postMessage(m,"*")}catch(e){}}}}}})();</script>`;

/** canvas.html with the host shim (and HOST_CSS) as the first thing in <head>. */
export function injectHostShim(html: string): string {
  const head = /<head[^>]*>/i.exec(html);
  if (head) {
    const at = head.index + head[0].length;
    return html.slice(0, at) + SHIM + html.slice(at);
  }
  return SHIM + html;
}

/** The message text if `data` came from our shim, else null. */
export function shimMessage(data: unknown): string | null {
  if (!data || typeof data !== "object") return null;
  const v = (data as Record<string, unknown>)[SHIM_TAG];
  return typeof v === "string" ? v : null;
}

// ---------- the append-only log ----------

export interface CanvasDoc {
  v: 1;
  /** base64 Yjs state from exportState, or null for a board that was never compacted. */
  snapshot: string | null;
  /** base64 Yjs updates after the snapshot, oldest first. */
  updates: string[];
  /** A server canvas: local edits made since the last sync (shown as pending). */
  pending?: number;
  /** A local board: the server canvas it was uploaded to. */
  migratedTo?: string;
}

export interface BlobStore {
  get<T = unknown>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
}

export const emptyDoc = (): CanvasDoc => ({ v: 1, snapshot: null, updates: [] });

/** Whatever was stored, as a CanvasDoc (a broken or foreign value starts empty). */
export function normalizeDoc(raw: unknown): CanvasDoc {
  if (!raw || typeof raw !== "object") return emptyDoc();
  const r = raw as Partial<CanvasDoc>;
  const doc: CanvasDoc = {
    v: 1,
    snapshot: typeof r.snapshot === "string" && r.snapshot ? r.snapshot : null,
    updates: Array.isArray(r.updates) ? r.updates.filter((u): u is string => typeof u === "string" && !!u) : [],
  };
  if (typeof r.pending === "number" && r.pending > 0) doc.pending = Math.floor(r.pending);
  if (typeof r.migratedTo === "string" && r.migratedTo) doc.migratedTo = r.migratedTo;
  return doc;
}

/** Whether a stored board has anything on it. */
export const hasContent = (d: CanvasDoc) => !!d.snapshot || d.updates.length > 0;

/** How many recent updates the log remembers to drop repeats (two tabs hearing one server update). */
const RECENT = 256;

export interface LogOptions {
  /** Compact once this many updates follow the snapshot. */
  maxUpdates?: number;
  /** …or once they add up to this many base64 characters. */
  maxChars?: number;
  onError?(e: unknown): void;
}

/** What goes in the store: only the optional fields that are set. */
function stored(d: CanvasDoc): CanvasDoc {
  const out: CanvasDoc = { v: 1, snapshot: d.snapshot, updates: d.updates.slice() };
  if (d.pending) out.pending = d.pending;
  if (d.migratedTo) out.migratedTo = d.migratedTo;
  return out;
}

export class CanvasLog {
  doc: CanvasDoc = emptyDoc();
  private chars = 0;
  private recent = new Set<string>();
  private writing: Promise<void> = Promise.resolve();
  private queued = false;
  /** Set by discard: nothing more is kept for this canvas while it stays open. */
  private discarded = false;
  private readonly maxUpdates: number;
  private readonly maxChars: number;

  constructor(
    private readonly store: BlobStore,
    readonly key: string,
    private readonly opts: LogOptions = {},
  ) {
    this.maxUpdates = opts.maxUpdates ?? 400;
    this.maxChars = opts.maxChars ?? 2_000_000;
  }

  async load(): Promise<CanvasDoc> {
    try {
      this.doc = normalizeDoc(await this.store.get(this.key));
    } catch (e) {
      this.opts.onError?.(e);
      this.doc = emptyDoc();
    }
    this.chars = this.doc.updates.reduce((n, u) => n + u.length, 0);
    return this.doc;
  }

  /** Records one update. Returns true when the log should be compacted. */
  append(b64: string): boolean {
    if (!b64 || this.discarded || this.recent.has(b64)) return false;
    this.recent.add(b64);
    if (this.recent.size > RECENT) this.recent.delete(this.recent.values().next().value!);
    this.doc.updates.push(b64);
    this.chars += b64.length;
    this.save();
    return this.needsCompaction();
  }

  needsCompaction(): boolean {
    return this.doc.updates.length >= this.maxUpdates || this.chars >= this.maxChars;
  }

  /** Replaces the log with one snapshot of the whole document. */
  compact(snapshot: string): void {
    if (!snapshot || this.discarded) return;
    this.doc = { ...this.doc, snapshot, updates: [] };
    this.chars = 0;
    this.save();
  }

  /** Records the count of local edits not yet synced. */
  setPending(n: number): void {
    if (this.discarded || (this.doc.pending ?? 0) === n) return;
    this.doc = { ...this.doc, pending: n > 0 ? n : undefined };
    this.save();
  }

  /** The server refused this copy's changes: forget it, so the next open starts from the server's copy. */
  discard(): void {
    if (this.discarded) return;
    this.discarded = true;
    this.doc = emptyDoc();
    this.chars = 0;
    this.save();
  }

  /** Marks a local board as uploaded to the server canvas `id` (it stays on disk). */
  markMigrated(id: string): void {
    this.doc = { ...this.doc, migratedTo: id };
    this.save();
  }

  /** Resolves once everything recorded so far is in the store. */
  flush(): Promise<void> {
    return this.writing;
  }

  // One write in flight at a time, and at most one queued behind it; the queued write takes
  // the log as it is when it runs, so a burst of updates costs two writes, not one each.
  private save() {
    if (this.queued) return;
    this.queued = true;
    this.writing = this.writing
      .then(() => {
        this.queued = false;
        return this.store.set(this.key, stored(this.doc));
      })
      .catch((e) => this.opts.onError?.(e));
  }
}

// ---------- one log per canvas, shared by every tab showing it ----------

interface SharedEntry {
  log: CanvasLog;
  loaded: Promise<CanvasDoc>;
  boards: Set<() => CopperCanvasApi | null>;
  refs: number;
}

const sharedLogs = new Map<string, SharedEntry>();

/** The log under `key`, loaded once however many tabs show it; `release` when the tab goes. */
export function openSharedLog(store: BlobStore, key: string, opts: LogOptions = {}) {
  let e = sharedLogs.get(key);
  if (!e) {
    const log = new CanvasLog(store, key, opts);
    e = { log, loaded: log.load(), boards: new Set(), refs: 0 };
    sharedLogs.set(key, e);
  }
  e.refs++;
  const entry = e;
  let released = false;
  return {
    log: entry.log,
    loaded: entry.loaded,
    /** Registers this tab's board; the others then get its edits straight away. */
    join(api: () => CopperCanvasApi | null) {
      entry.boards.add(api);
      return () => entry.boards.delete(api);
    },
    /** The other tabs' boards. */
    others(mine: () => CopperCanvasApi | null): CopperCanvasApi[] {
      return [...entry.boards].filter((b) => b !== mine).map((b) => b()).filter((a): a is CopperCanvasApi => !!a);
    },
    release() {
      if (released) return;
      released = true;
      if (--entry.refs <= 0 && sharedLogs.get(key) === entry) sharedLogs.delete(key);
    },
  };
}

// ---------- the host side of the protocol ----------

/** The page's window API (Copper Canvas README › Window API), the parts we use. */
export interface CopperCanvasApi extends PageSocketApi {
  version?: string;
  init(cfg: unknown): void;
  applyUpdate(b64: string): void;
  exportState(): string;
  theme?(mode: "light" | "dark" | "system"): void;
  setStatus?(s: unknown): void;
  setShare?(s: unknown): void;
  setChat?(s: unknown): void;
  revealChat?(t: unknown): unknown;
  read?(opts: unknown): unknown;
  zoomTo?(ids: unknown): void;
}

export interface PageMessage {
  type: string;
  [k: string]: unknown;
}

export interface OnlineOptions {
  kind: "personal" | "shared";
  connect: SocketFactory;
  onStatus?(s: RoomStatus): void;
}

export interface HostOptions {
  /** The canvas page's API, once its window has one. */
  api(): CopperCanvasApi | null;
  log: CanvasLog;
  docId: string;
  name: string;
  me?: { id: string; name: string; color: string };
  readOnly?: boolean;
  /** A canvas on the Omegastar server: the board syncs through its room. */
  online?: OnlineOptions;
  /** The other open boards of the same canvas; they get this board's edits at once. */
  siblings?(): CopperCanvasApi[];
  onOpenUrl?(url: string): void;
  onReady?(api: CopperCanvasApi): void;
  onSelection?(ids: string[]): void;
  /** What the host doesn't answer itself: share, chat, chatMembers, chatRead, mention, presence. */
  onPageMessage?(m: PageMessage): void;
}

export const LOCAL_ME = { id: "local-user", name: "You", color: "#FF7212" };

/** The config for copperCanvas.init: a local canvas, or one on the server when `online` is set. */
export function initConfig(o: Pick<HostOptions, "docId" | "name" | "me" | "readOnly" | "online">, state: string | null) {
  return {
    docId: o.docId,
    name: o.name,
    kind: o.online ? o.online.kind : "local",
    me: o.me ?? LOCAL_ME,
    state,
    online: !!o.online,
    readOnly: o.readOnly ?? false,
  };
}

const appTheme = (): "light" | "dark" =>
  typeof document !== "undefined" && document.documentElement.dataset.theme === "dark" ? "dark" : "light";

function parseMessage(json: string): PageMessage | null {
  try {
    const msg = JSON.parse(json);
    return msg && typeof msg.type === "string" ? msg : null;
  } catch {
    return null;
  }
}

function logLine(m: PageMessage) {
  const level = m.level === "error" ? "error" : m.level === "warn" ? "warn" : "debug";
  console[level](`[canvas] ${String(m.msg ?? "")}`);
}

/** What copperCanvas.setStatus shows: the room's state, or a local board. */
function statusFor(room: Room | null) {
  const s = room?.status();
  return s ? { mode: s.mode, pending: s.pending } : { mode: "local" };
}

const text = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

/** Answers the page's messages; the first "ready" waits for `loaded` (the log read from the store). */
export function createCanvasHost(o: HostOptions, loaded: Promise<unknown>) {
  let initialised = false;
  let followingTheme = false;
  // Made once the log is read: the room starts from the pending count on disk.
  let room: Room | null = null;

  function openRoom(online: OnlineOptions) {
    const opts = { canvasId: o.docId, kind: online.kind, connect: online.connect, onRemoteUpdate: keep, onStatus: tellStatus };
    room = createRoom(opts, () => o.api(), o.log.doc.pending ?? 0);
  }

  function tellStatus(s: RoomStatus) {
    if (s.refused) o.log.discard();
    o.log.setPending(s.pending);
    if (initialised) o.api()?.setStatus?.({ mode: s.mode, pending: s.pending });
    o.online?.onStatus?.(s);
  }

  function keep(b64: string) {
    if (o.log.append(b64)) compact();
  }

  function keepLocal(b64: string) {
    for (const other of o.siblings?.() ?? []) other.applyUpdate(b64);
    room?.localUpdate();
    keep(b64);
  }

  // Follow the app's theme (Settings › Look), not the OS's: the shell resolves it on <html>.
  function followTheme() {
    if (followingTheme) return;
    followingTheme = true;
    const follow = () => {
      const a = o.api();
      if (a) return a.theme?.(appTheme());
      removeEventListener("omega:theme", follow); // the canvas is gone
      followingTheme = false;
    };
    addEventListener("omega:theme", follow);
  }

  async function onReady() {
    await loaded;
    const api = o.api();
    if (!api) return;
    if (o.online && !room) openRoom(o.online);
    const { snapshot, updates } = o.log.doc;
    api.init(initConfig(o, snapshot));
    for (const u of updates) api.applyUpdate(u);
    api.theme?.(appTheme());
    followTheme();
    api.setStatus?.(statusFor(room));
    initialised = true;
    // Fold the replayed updates into one snapshot so the next load is a single init.
    if (updates.length) compact();
    o.onReady?.(api);
  }

  function compact() {
    const api = o.api();
    if (!api || !initialised) return;
    const s = api.exportState();
    if (s) o.log.compact(s);
  }

  const handlers: Record<string, (m: PageMessage) => Promise<void> | void> = {
    ready: () => onReady(),
    update: (m) => void (text(m.b64) && keepLocal(m.b64 as string)),
    selection: (m) => void (Array.isArray(m.ids) && o.onSelection?.(m.ids.map(String))),
    openUrl: (m) => void (text(m.url) && o.onOpenUrl?.(m.url as string)),
    log: logLine,
    wsOpen: () => room?.wsOpen(),
    ws: (m) => void (text(m.b64) && room?.send(m.b64 as string)),
    wsClose: () => room?.wsClose(),
  };

  function handle(json: string): Promise<void> | void {
    const msg = parseMessage(json);
    if (!msg) return;
    const h = handlers[msg.type];
    if (h) return h(msg);
    o.onPageMessage?.(msg);
  }

  return {
    handle,
    compact,
    get room() {
      return room;
    },
    dispose: () => room?.dispose(),
    get initialised() {
      return initialised;
    },
  };
}

export type CanvasHost = ReturnType<typeof createCanvasHost>;
