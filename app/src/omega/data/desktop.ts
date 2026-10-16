// The desktop backend: the Rust Omegastar client (crates/omega-data via client/app/src-tauri
// omegastar.rs) through the os_* commands and events. Rust owns the token, the mirror on disk
// and the long-poll; this side only asks and listens.

import { normPath, toOsError, uuidv7, type DataBackend, type Unsub } from "./backend";
import type { OsDelta, OsMirror, OsStatus } from "./types";

const core = () => import("@tauri-apps/api/core");
const event = () => import("@tauri-apps/api/event");

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await (await core()).invoke<T>(cmd, args);
  } catch (e) {
    throw toOsError(e);
  }
}

function listen<T>(name: string, fn: (payload: T) => void): Unsub {
  let off: Unsub | null = null;
  let dead = false;
  void event().then((e) => e.listen<T>(name, (ev) => fn(ev.payload)).then((u) => (dead ? u() : (off = u))));
  return () => {
    dead = true;
    off?.();
  };
}

const utf8 = new TextDecoder();

/** os_mirror answers with raw JSON bytes (tauri::ipc::Response); tolerate a parsed value too. */
export function decodeMirror(raw: unknown): OsMirror {
  // toString, not instanceof: buffers can come from another realm (IPC, workers, jsdom).
  if (Object.prototype.toString.call(raw) === "[object ArrayBuffer]") return JSON.parse(utf8.decode(raw as ArrayBuffer));
  if (ArrayBuffer.isView(raw)) return JSON.parse(utf8.decode(raw));
  if (Array.isArray(raw)) return JSON.parse(utf8.decode(Uint8Array.from(raw as number[])));
  if (typeof raw === "string") return JSON.parse(raw);
  return (raw ?? { seq: 0, entities: {} }) as OsMirror;
}

export function desktopData(): DataBackend {
  return {
    status: () => call<OsStatus>("os_status"),
    onStatus: (fn) => listen<OsStatus>("os_status", fn),
    signIn: () => call<void>("os_sign_in"),
    // Optional on the Rust side: without it, the browser tab is simply left behind.
    cancelSignIn: () => call<void>("os_sign_in_cancel").catch(() => {}),
    signInWithKey: (key) => call<void>("os_sign_in_key", { key }),
    signOut: () => call<void>("os_sign_out"),
    mirror: async () => decodeMirror(await call<unknown>("os_mirror")),
    onDelta: (fn) => listen<OsDelta>("os_delta", fn),
    onReset: (fn) => listen<unknown>("os_reset", () => fn()),
    query: (path, query, opts) => {
      opts?.signal?.throwIfAborted();
      return call("os_query", { path: normPath(path), query: query ?? null, maxAgeMs: opts?.maxAgeMs ?? null, networkOnly: opts?.networkOnly ?? false });
    },
    write: (method, path, body, opts) =>
      call("os_write", { method, path: normPath(path), body: body ?? null, idempotencyKey: opts?.idempotencyKey ?? uuidv7(), agent: opts?.agent ?? null }),
    syncNow: () => call<void>("os_sync_now"),
    clearCache: () => call<void>("os_clear_cache"),
  };
}
