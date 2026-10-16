// What omega.data needs from wherever the data lives: the desktop app's Rust client (os_*
// commands and events) or, in a plain browser, ./web.ts over the Vite dev proxy.

import type { OsDelta, OsMirror, OsStatus, QueryParams, WriteMethod } from "./types";

export type Unsub = () => void;

export interface QueryOpts {
  /** Serve a cached answer younger than this without asking the server (default 0). */
  maxAgeMs?: number;
  /** Require a successful network read; never use cached offline fallback. */
  networkOnly?: boolean;
  /** Stop an in-flight browser read, including response body consumption. */
  signal?: AbortSignal;
}

export interface WriteOpts {
  /** Reuse on a retry so the server applies the write once (a UUIDv7 is made when absent). */
  idempotencyKey?: string;
  /** X-Agent: the agent driving this write (MCP / agent pane), for attribution. */
  agent?: string;
  /** Stop a browser write, including response body consumption; a server commit may still have happened. */
  signal?: AbortSignal;
}

export interface DataBackend {
  status(): Promise<OsStatus>;
  onStatus(fn: (s: OsStatus) => void): Unsub;
  signIn(): Promise<void>;
  cancelSignIn(): Promise<void>;
  signInWithKey(key: string): Promise<void>;
  signOut(): Promise<void>;
  mirror(): Promise<OsMirror>;
  onDelta(fn: (d: OsDelta) => void): Unsub;
  onReset(fn: () => void): Unsub;
  query<T = unknown>(path: string, query?: QueryParams, opts?: QueryOpts): Promise<T>;
  write<T = unknown>(method: WriteMethod, path: string, body?: unknown, opts?: WriteOpts): Promise<T>;
  syncNow(): Promise<void>;
  clearCache(): Promise<void>;
}

/** A failed server call: HTTP status (0 = no answer), the server's error code, message and hint. */
export class OsError extends Error {
  constructor(
    message: string,
    readonly status = 0,
    readonly code: string | null = null,
    readonly hint: string | null = null,
  ) {
    super(message);
    this.name = "OsError";
  }
}

type ErrLike = { message?: unknown; status?: unknown; code?: unknown; hint?: unknown; error?: { message?: unknown; code?: unknown; hint?: unknown } };

const str = (v: unknown) => (typeof v === "string" && v ? v : null);
/** Rust's ApiError as text (`code: message (hint)`), e.g. a sync failure in OsStatus.error. */
const TEXT = /^([a-z][a-z0-9_]*): (.+?)(?: \(([^()]+)\))?$/s;

/** A status error or a command's string rejection, as an OsError (plain sentences stay whole). */
export function parseOsError(text: string): OsError {
  const m = TEXT.exec(text.trim());
  return m ? new OsError(m[2], 0, m[1], m[3] ?? null) : new OsError(text);
}

/** Whatever a command or fetch rejected with, as an OsError. */
export function toOsError(e: unknown): OsError {
  if (e instanceof OsError) return e;
  if (e instanceof Error) return new OsError(e.message);
  if (typeof e === "string") return parseOsError(e);
  const o = (e ?? {}) as ErrLike;
  const inner = o.error ?? o;
  const msg = typeof inner.message === "string" ? inner.message : JSON.stringify(e);
  return new OsError(msg, typeof o.status === "number" ? o.status : 0, str(inner.code), str(inner.hint) ?? str(o.hint));
}

/** "/api/v1/parts" or "parts" → "/parts": paths are relative to /api/v1. */
export function normPath(path: string): string {
  const p = path.startsWith("/") ? path : `/${path}`;
  return p.startsWith("/api/v1/") ? p.slice(7) : p;
}

/** Stable query string: keys sorted, null/undefined dropped. */
export function queryString(q?: QueryParams): string {
  if (!q) return "";
  const parts = Object.keys(q)
    .filter((k) => q[k] !== undefined && q[k] !== null)
    .sort()
    .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(String(q[k]))}`);
  return parts.length ? `?${parts.join("&")}` : "";
}

/** A time-ordered UUIDv7 (idempotency keys). */
export function uuidv7(now = Date.now()): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  for (let i = 0; i < 6; i++) b[i] = Math.floor(now / 2 ** (8 * (5 - i))) & 0xff;
  b[6] = (b[6] & 0x0f) | 0x70;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
