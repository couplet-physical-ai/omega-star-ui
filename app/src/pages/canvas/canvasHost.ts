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

/** The key the shim tags its messages with, so the parent can tell them apart. */
export const SHIM_TAG = "omegaCanvas";

const SHIM = `<script>(function(){var p=window.parent;window.webkit={messageHandlers:{canvas:{postMessage:function(j){try{var m={};m[${JSON.stringify(
  SHIM_TAG,
)}]=String(j);p.postMessage(m,"*")}catch(e){}}}}}})();</script>`;

/** canvas.html with the host shim as the first thing in <head>. */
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
  return {
    v: 1,
    snapshot: typeof r.snapshot === "string" && r.snapshot ? r.snapshot : null,
    updates: Array.isArray(r.updates) ? r.updates.filter((u): u is string => typeof u === "string" && !!u) : [],
  };
}

export interface LogOptions {
  /** Compact once this many updates follow the snapshot. */
  maxUpdates?: number;
  /** …or once they add up to this many base64 characters. */
  maxChars?: number;
  onError?(e: unknown): void;
}

export class CanvasLog {
  doc: CanvasDoc = emptyDoc();
  private chars = 0;
  private writing: Promise<void> = Promise.resolve();
  private queued = false;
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
    if (!b64) return false;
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
    if (!snapshot) return;
    this.doc = { v: 1, snapshot, updates: [] };
    this.chars = 0;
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
        return this.store.set(this.key, { v: 1, snapshot: this.doc.snapshot, updates: this.doc.updates.slice() });
      })
      .catch((e) => this.opts.onError?.(e));
  }
}

// ---------- the host side of the protocol ----------

/** The page's window API (Copper Canvas README › Window API), the parts we use. */
export interface CopperCanvasApi {
  version?: string;
  init(cfg: unknown): void;
  applyUpdate(b64: string): void;
  exportState(): string;
  theme?(mode: "light" | "dark" | "system"): void;
  setStatus?(s: unknown): void;
}

export interface PageMessage {
  type: string;
  [k: string]: unknown;
}

export interface HostOptions {
  /** The canvas page's API, once its window has one. */
  api(): CopperCanvasApi | null;
  log: CanvasLog;
  docId: string;
  name: string;
  me?: { id: string; name: string; color: string };
  readOnly?: boolean;
  onOpenUrl?(url: string): void;
  onReady?(): void;
  onSelection?(ids: string[]): void;
}

export const LOCAL_ME = { id: "local-user", name: "You", color: "#FF7212" };

/** The config for copperCanvas.init: a local, offline canvas. */
export function initConfig(o: Pick<HostOptions, "docId" | "name" | "me" | "readOnly">, state: string | null) {
  return {
    docId: o.docId,
    name: o.name,
    kind: "local",
    me: o.me ?? LOCAL_ME,
    state,
    online: false,
    readOnly: o.readOnly ?? false,
  };
}

/**
 * Answers the page's messages. `loaded` must resolve (the log read from the store) before the
 * first "ready" is answered; messages that arrive earlier wait for it.
 */
const appTheme = (): "light" | "dark" =>
  typeof document !== "undefined" && document.documentElement.dataset.theme === "dark" ? "dark" : "light";

export function createCanvasHost(o: HostOptions, loaded: Promise<unknown>) {
  let initialised = false;
  let followingTheme = false;

  async function onReady() {
    await loaded;
    const api = o.api();
    if (!api) return;
    const { snapshot, updates } = o.log.doc;
    api.init(initConfig(o, snapshot));
    for (const u of updates) api.applyUpdate(u);
    // Follow the app's theme (Settings › Look), not the OS's: the shell resolves it on <html>.
    api.theme?.(appTheme());
    if (!followingTheme) {
      followingTheme = true;
      const follow = () => {
        const a = o.api();
        if (a) a.theme?.(appTheme());
        else {
          removeEventListener("omega:theme", follow); // the canvas is gone
          followingTheme = false;
        }
      };
      addEventListener("omega:theme", follow);
    }
    api.setStatus?.({ mode: "local" });
    initialised = true;
    // Fold the replayed updates into one snapshot so the next load is a single init.
    if (updates.length) compact();
    o.onReady?.();
  }

  function compact() {
    const api = o.api();
    if (!api || !initialised) return;
    const s = api.exportState();
    if (s) o.log.compact(s);
  }

  function handle(json: string): Promise<void> | void {
    let msg: PageMessage;
    try {
      msg = JSON.parse(json);
    } catch {
      return;
    }
    if (!msg || typeof msg.type !== "string") return;
    switch (msg.type) {
      case "ready":
        return onReady();
      case "update":
        if (typeof msg.b64 === "string" && o.log.append(msg.b64)) compact();
        return;
      case "selection":
        if (Array.isArray(msg.ids)) o.onSelection?.(msg.ids.map(String));
        return;
      case "openUrl":
        if (typeof msg.url === "string" && msg.url) o.onOpenUrl?.(msg.url);
        return;
      case "log": {
        const level = msg.level === "error" ? "error" : msg.level === "warn" ? "warn" : "debug";
        console[level](`[canvas] ${String(msg.msg ?? "")}`);
        return;
      }
      default:
        // share, presence, ws*: no sharing or sync socket in the local MVP.
        return;
    }
  }

  return {
    handle,
    compact,
    get initialised() {
      return initialised;
    },
  };
}
