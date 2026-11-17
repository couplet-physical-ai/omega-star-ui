// The browser backend (npm run dev:web, Playwright, perf runs): fetch through the Vite dev
// proxy /os-api/* → $OMEGASTAR_URL/api/v1/*, which adds the dev key server-side. It runs the
// same loop as Rust: snapshot, then /sync/changes long-polls, deltas out as os_delta would.
// The web build (`deployed`, served by Omegastar at /app/) calls /api/v1 on its own origin
// instead: the server's os_session cookie signs every call, and sign-in/out are its pages. Like the desktop app,
// it keeps the mirror on disk per server + person (./webDisk.ts): read before the network, wiped on sign-out.

import { normPath, OsError, queryString, toOsError, uuidv7, type DataBackend, type QueryOpts, type WriteOpts, type Unsub } from "./backend";
import { applyDelta, countsOf, fromEntities, isEmptyDelta, toEntities, type Tables } from "./tables";
import { SIGNED_OUT, type OsDelta, type OsMirror, type OsStatus, type QueryParams } from "./types";
import { DiskWriter, idbDisk, onAccountChanged, ownerKey, readAccount, writeAccount, type MirrorDisk, type SavedAccount } from "./webDisk";

export const WEB_BASE = "/os-api";
/** The web build's API: same origin as the page, so the SSO cookie goes with every call. */
export const DEPLOYED_BASE = "/api/v1";
const SIGNED_IN_KEY = "omega-star.os-web.v1";
const WAIT_S = 25;
const MAX_BACKOFF_MS = 30_000;
const MIN_POLL_MS = 1000;

interface Me {
  person_id: string | null;
  person_email: string | null;
  agent_name?: string | null;
  via?: string | null;
}
interface Changes extends OsDelta {
  more?: boolean;
}
interface Snapshot extends OsMirror {
  counts?: Record<string, number>;
}

export interface WebOpts {
  /** Served by Omegastar at /app/: cookie auth, /auth/me at boot, the server's sign-in and sign-out. */
  deployed?: boolean;
  /** Where the browser goes (tests swap it). */
  nav?: { assign(url: string): void; reload(): void };
  /** Where the mirror is kept between page loads: IndexedDB in the web build, nothing for dev:web. */
  disk?: MirrorDisk | null;
}

const browserNav = { assign: (url: string) => window.location.assign(url), reload: () => window.location.reload() };

/** The server's Google sign-in, coming back to this page (path and query; never the hash). */
export function loginUrl(loc: { pathname: string; search: string } = window.location): string {
  return `/auth/login?next=${encodeURIComponent(loc.pathname + loc.search)}`;
}

type Emitter<T> = { add(fn: (v: T) => void): Unsub; emit(v: T): void };
function emitter<T>(): Emitter<T> {
  const fns = new Set<(v: T) => void>();
  return { add: (fn) => (fns.add(fn), () => void fns.delete(fn)), emit: (v) => fns.forEach((f) => f(v)) };
}

/** One run of the sync loop; `wake` cuts a long-poll or a backoff short. */
class Loop {
  stopped = false;
  /** Set by wake: the next poll asks without waiting. */
  kicked = false;
  private ctl = new AbortController();
  private woke: (() => void) | null = null;
  get signal() {
    return this.ctl.signal;
  }
  fresh() {
    if (this.ctl.signal.aborted) this.ctl = new AbortController();
  }
  wake() {
    this.kicked = true;
    this.ctl.abort();
    this.woke?.();
  }
  stop() {
    this.stopped = true;
    this.wake();
  }
  sleep(ms: number) {
    return new Promise<void>((done) => {
      const t = setTimeout(done, ms);
      this.woke = () => (clearTimeout(t), done());
    });
  }
}

/** JSON, else the text as it came (a proxy's HTML error page). */
const parseBody = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
};

const remember = (on: boolean) => {
  try {
    if (on) localStorage.setItem(SIGNED_IN_KEY, "1");
    else localStorage.removeItem(SIGNED_IN_KEY);
  } catch {
    /* private mode: this page load only */
  }
};
const remembered = () => {
  try {
    return localStorage.getItem(SIGNED_IN_KEY) === "1";
  } catch {
    return false;
  }
};

export function webData(base = WEB_BASE, opts: WebOpts = {}): DataBackend {
  const deployed = !!opts.deployed;
  const nav = opts.nav ?? browserNav;
  const refused = deployed ? "Your Omegastar session ended; sign in again." : "The server refused the key; sign in again.";
  let status: OsStatus = { ...SIGNED_OUT };
  let tables: Tables = new Map();
  let etag: string | null = null;
  let needSnapshot = true;
  let key: string | null = null; // a pasted key, memory only
  let loop: Loop | null = null;
  let booted: Promise<void> | null = null;
  /** Whose mirror `tables` is (server + person); null until someone is known. */
  let owner: string | null = null;
  /** /auth/me has answered for this sign-in (a cached start syncs only after it does). */
  let verified = false;
  /** Bumped by every sign-out or refusal: an answer that lands after one is dropped (data.rs mirror_gen). */
  let epoch = 0;
  const disk = opts.disk !== undefined ? opts.disk : deployed ? idbDisk() : null;
  const writer = disk ? new DiskWriter(disk, () => ({ owner, tables, seq: status.seq, savedAt: status.lastSyncAt })) : null;
  const cache = new Map<string, { at: number; value: unknown }>();
  const statusEv = emitter<OsStatus>();
  const deltaEv = emitter<OsDelta>();
  const resetEv = emitter<void>();

  const set = (patch: Partial<OsStatus>) => {
    status = { ...status, ...patch };
    statusEv.emit(status);
  };

  async function http<T>(method: string, path: string, init: { body?: unknown; headers?: Record<string, string>; signal?: AbortSignal; cache?: RequestCache } = {}) {
    const headers: Record<string, string> = { Accept: "application/json", ...init.headers };
    if (key && !deployed) headers.Authorization = `Bearer ${key}`;
    if (init.body !== undefined) headers["Content-Type"] = "application/json";
    const body = init.body === undefined ? undefined : JSON.stringify(init.body);
    const res = await fetch(base + path, { method, headers, body, signal: init.signal, cache: init.cache, credentials: "same-origin" });
    if (res.status === 304) return { res, data: null as T | null };
    const text = await res.text();
    const data = text ? parseBody(text) : null;
    // The web build: a 401 anywhere means the session cookie is gone or expired.
    if (deployed && res.status === 401 && status.signedIn) refuse(refused);
    if (!res.ok) throw httpError(res.status, data);
    return { res, data: data as T | null };
  }

  function httpError(code: number, data: unknown) {
    const e = toOsError(data ?? `HTTP ${code}`);
    return new OsError(e.message, code, e.code, e.hint);
  }

  async function info() {
    if (deployed) return set({ serverUrl: window.location.origin });
    try {
      const { data } = await http<{ serverUrl: string }>("GET", "/__dev");
      set({ serverUrl: data?.serverUrl ?? "" });
    } catch {
      set({ error: "No Omegastar dev proxy here (npm run dev:web serves /os-api)." });
    }
  }

  async function verify(via: string, signal?: AbortSignal) {
    const at = epoch;
    const { data } = await http<Me>("GET", "/auth/me", { signal });
    if (at !== epoch) throw new OsError("signed out meanwhile", 0, "cancelled");
    const email = data?.person_email ?? "";
    const account = { email, name: email.split("@")[0] ?? "", personId: data?.person_id ?? null };
    await adopt(account.personId);
    verified = true;
    // The dev proxy's key stands in for the SSO sign-in in a browser; the app gate reads "dev".
    set({ signedIn: true, account: named(account), via: via === "dev" ? via : (data?.via ?? via), error: null, online: true });
    keepAccount();
  }

  /** Remember who signed in (never a credential), so the next start opens their mirror before the network. */
  function keepAccount() {
    const a = status.account;
    if (disk && a?.personId) writeAccount({ server: status.serverUrl, email: a.email, name: a.name, personId: a.personId, via: status.via ?? "session" });
  }

  /** The mirror follows the person: another one wipes the last one's (memory and disk) and opens theirs. */
  async function adopt(personId: string | null) {
    const next = ownerKey(status.serverUrl, personId);
    if (next === owner) return;
    const before = owner;
    owner = next;
    if (before) await wipe(before);
    if (next) await loadCached(next);
  }

  /** The person's mirror from disk, into an empty mirror only (data.rs load_cached). */
  async function loadCached(o: string) {
    const m = await disk?.load(o).catch(() => null);
    if (!m || owner !== o || tables.size) return;
    tables = fromEntities(m.entities);
    etag = `"${m.seq}"`;
    set({ seq: m.seq, counts: countsOf(tables), lastSyncAt: m.savedAt, account: named(status.account) });
    resetEv.emit();
  }

  function clearMemory() {
    tables = new Map();
    etag = null;
    needSnapshot = true;
    cache.clear();
    set({ seq: 0, counts: {} });
    resetEv.emit();
  }

  /** Forget `o`'s mirror in memory and on disk, after any write under way. */
  async function wipe(o: string | null) {
    writer?.cancel();
    clearMemory();
    await writer?.settled();
    if (o) await disk?.drop(o);
  }

  /** A web start with a remembered account: its mirror at once, signed in until /auth/me says otherwise. */
  async function resume(a: SavedAccount) {
    owner = ownerKey(status.serverUrl, a.personId);
    set({ signedIn: true, via: a.via, account: { email: a.email, name: a.name, personId: a.personId }, online: true, error: null });
    await loadCached(owner!);
    start();
  }

  /** /auth/me has no display name; the mirrored people row does. */
  function named(a: OsStatus["account"]): OsStatus["account"] {
    const p = a?.personId ? (tables.get("people")?.get(a.personId) as { name?: string } | undefined) : undefined;
    return a && p?.name ? { ...a, name: p.name } : a;
  }

  async function snapshot(l: Loop) {
    set({ syncing: true });
    const headers: Record<string, string> = etag ? { "If-None-Match": etag } : {};
    const { res, data } = await http<Snapshot>("GET", "/sync/snapshot", { headers, signal: l.signal });
    if (l.stopped) return;
    if (data) {
      tables = fromEntities(data.entities ?? {});
      etag = res.headers.get("ETag");
      set({ seq: data.seq, counts: countsOf(tables), account: named(status.account) });
      resetEv.emit();
    }
    needSnapshot = false;
    set({ syncing: false, online: true, lastSyncAt: new Date().toISOString(), error: null });
    writer?.mark(data ? "all" : []);
  }

  /** One /sync/changes call; true when the server says more is waiting. */
  async function poll(l: Loop, wait: number) {
    const q = queryString({ after: status.seq, wait });
    const t0 = Date.now();
    const { data } = await http<Changes>("GET", `/sync/changes${q}`, { signal: l.signal });
    if (!data || l.stopped) return false;
    // A proxy that answers a long-poll at once must not turn this into a busy loop.
    if (wait && data.seq === status.seq && Date.now() - t0 < MIN_POLL_MS) await l.sleep(MIN_POLL_MS);
    const delta: OsDelta = { seq: data.seq, upserts: data.upserts, removed: data.removed, touched: data.touched };
    const changed = isEmptyDelta(delta) ? new Set<string>() : applyDelta(tables, delta);
    if (changed.size) cache.clear();
    set({ seq: data.seq, online: true, lastSyncAt: new Date().toISOString(), error: null, ...(changed.size ? { counts: countsOf(tables) } : {}) });
    if (changed.size) deltaEv.emit(delta);
    writer?.mark(changed);
    return !!data.more;
  }

  async function failed(l: Loop, e: unknown, attempt: number) {
    const err = toOsError(e);
    if (err.status === 401) return void refuse(refused);
    if (err.status >= 400 && err.status < 500) needSnapshot = true;
    set({ online: false, syncing: false, error: err.message });
    await l.sleep(Math.min(MAX_BACKOFF_MS, 500 * 2 ** attempt));
  }

  async function run(l: Loop) {
    let attempt = 0;
    let more = false;
    while (!l.stopped) {
      l.fresh();
      try {
        if (!verified) await verify(status.via ?? "session", l.signal);
        else if (needSnapshot) await snapshot(l);
        else more = await poll(l, more || l.kicked ? 0 : WAIT_S);
        l.kicked = false;
        attempt = 0;
      } catch (e) {
        if (l.stopped || l.signal.aborted) continue;
        await failed(l, e, attempt++);
      }
    }
  }

  function start() {
    if (loop && !loop.stopped) return;
    loop = new Loop();
    void run(loop);
  }

  /** The server refused the session or key: signed out, the account and mirror kept (data.rs refused). */
  function refuse(error: string | null) {
    epoch++;
    loop?.stop();
    loop = null;
    key = null;
    verified = false;
    remember(false);
    set({ signedIn: false, syncing: false, error });
  }

  /** A sign-out: the mirror goes too, in memory and on disk (data.rs sign_out). */
  async function signedOut() {
    refuse(null);
    const o = owner;
    owner = null;
    if (disk) writeAccount(null);
    await wipe(o);
    set({ ...SIGNED_OUT, serverUrl: status.serverUrl });
  }

  /** Another tab signed out, or in as someone else (the cookie is shared): follow it. */
  function otherTab(a: SavedAccount | null) {
    if (!a) return void (owner && signedOut());
    if (ownerKey(a.server, a.personId) === owner) return;
    verified = false;
    if (loop) loop.wake();
    else start();
  }

  function watchOtherTabs() {
    if (!disk) return;
    onAccountChanged(otherTab);
    addEventListener("pagehide", () => void writer?.flush());
  }

  async function signInAs(via: string) {
    try {
      await verify(via);
    } catch (e) {
      key = null;
      throw toOsError(e);
    }
    if (!deployed) remember(via === "dev");
    start();
  }

  async function bootDeployed() {
    const saved = disk ? readAccount(status.serverUrl) : null;
    if (saved) return resume(saved);
    await signInAs("session").catch((e: OsError) => set({ error: e.status === 401 ? null : e.message }));
  }

  function boot() {
    return (booted ??= (async () => {
      watchOtherTabs();
      await info();
      if (deployed) await bootDeployed();
      else if (remembered()) await signInAs("dev").catch((e) => set({ error: toOsError(e).message }));
    })());
  }

  async function query<T>(path: string, q?: QueryParams, opts?: QueryOpts): Promise<T> {
    opts?.signal?.throwIfAborted();
    const url = normPath(path) + queryString(q);
    const hit = opts?.networkOnly ? undefined : cache.get(url);
    if (hit && opts?.maxAgeMs && Date.now() - hit.at < opts.maxAgeMs) return hit.value as T;
    try {
      const { data } = await http<T>("GET", url, { signal: opts?.signal, cache: opts?.networkOnly ? "no-store" : undefined });
      opts?.signal?.throwIfAborted();
      cache.set(url, { at: Date.now(), value: data });
      return data as T;
    } catch (e) {
      // Offline, the last answer is better than nothing (query.rs); never for a network-only read.
      opts?.signal?.throwIfAborted();
      if (hit && toOsError(e).status === 0) return hit.value as T;
      throw e;
    }
  }

  return {
    status: async () => (await boot(), status),
    onStatus: statusEv.add,
    signIn: async () => (deployed ? nav.assign(loginUrl()) : signInAs("dev")),
    cancelSignIn: async () => {},
    signInWithKey: (k) => (deployed ? Promise.reject(new OsError("API keys are for the desktop app; here, sign in with Exowatt", 0, "not_supported")) : ((key = k.trim()), signInAs("personal"))),
    signOut: async () => {
      if (!deployed) return signedOut();
      await fetch("/auth/logout", { method: "POST", credentials: "same-origin" }).catch(() => undefined);
      await signedOut();
      nav.reload();
    },
    // After the start, so a cached mirror is what the page reads first.
    mirror: async () => (await boot(), { seq: status.seq, entities: toEntities(tables) }),
    onDelta: deltaEv.add,
    onReset: (fn) => resetEv.add(() => fn()),
    query,
    write: async <T>(method: string, path: string, body?: unknown, opts: WriteOpts = {}) => {
      const headers: Record<string, string> = { "Idempotency-Key": opts.idempotencyKey ?? uuidv7() };
      if (opts.agent) headers["X-Agent"] = opts.agent;
      return (await http<T>(method, normPath(path), { body, headers, signal: opts.signal })).data as T;
    },
    syncNow: async () => (status.signedIn ? (loop ? loop.wake() : start()) : undefined),
    // Like data.rs clear_cache: this person's mirror goes from memory and disk, then a fresh snapshot.
    clearCache: async () => {
      await wipe(owner);
      loop?.wake();
    },
  };
}
