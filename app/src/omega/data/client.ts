// omega.data: the one way the UI reaches the shared Omegastar backend. Desktop → the Rust
// client (os_* commands/events); a plain browser → the Vite dev proxy (./web.ts); the web build
// served at /app/ → /api/v1 on its own origin (./web.ts, deployed). Pages use the hooks in
// ./mirror.ts; this is the imperative layer under them (and for page tools).

import { desktopData } from "./desktop";
import { DEPLOYED_BASE, webData } from "./web";
import { isWebDeploy } from "../platform";
import { createDemoBackend } from "../../demo/demoBackend";
import { isDemoMode } from "../../demo/mode";
import type { DataBackend, QueryOpts, WriteOpts } from "./backend";
import type { QueryParams, WriteMethod } from "./types";

const isDesktop = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

let backend: DataBackend | null = null;
const make = (): DataBackend => (isDemoMode() ? createDemoBackend() : isDesktop ? desktopData() : isWebDeploy ? webData(DEPLOYED_BASE, { deployed: true }) : webData());
const current = () => (backend ??= make());

/** Tests and perf harnesses swap the backend (before anything subscribes). */
export function setDataBackend(b: DataBackend | null) {
  backend = b;
}

export const data = {
  status: () => current().status(),
  onStatus: (fn: Parameters<DataBackend["onStatus"]>[0]) => current().onStatus(fn),
  /** Desktop: opens the browser for Exowatt SSO and resolves once signed in. dev:web: uses the dev key.
   *  Web build: goes to the server's sign-in (/auth/login?next=this page). */
  signIn: () => current().signIn(),
  cancelSignIn: () => current().cancelSignIn(),
  signInWithKey: (key: string) => current().signInWithKey(key),
  signOut: () => current().signOut(),
  mirror: () => current().mirror(),
  onDelta: (fn: Parameters<DataBackend["onDelta"]>[0]) => current().onDelta(fn),
  onReset: (fn: () => void) => current().onReset(fn),
  /** GET `path` (relative to /api/v1) for data that is not mirrored. */
  query: <T = unknown>(path: string, q?: QueryParams, opts?: QueryOpts) => current().query<T>(path, q, opts),
  /** POST/PUT/PATCH/DELETE `path`; the mirror catches up through the next delta. */
  write: <T = unknown>(method: WriteMethod, path: string, body?: unknown, opts?: WriteOpts) => current().write<T>(method, path, body, opts),
  syncNow: () => current().syncNow(),
  clearCache: () => current().clearCache(),
};

export type OmegaData = typeof data;
