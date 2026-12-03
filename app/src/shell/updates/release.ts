// The web app's "new version" signal (CONTRACT §4): the build's id is baked in and in /app/release.json (webBuild.ts);
// an open tab checks that file on focus and every 5 min. Desktop has its signed-feed pill; a dev server never asks.
import { useSyncExternalStore } from "react";
import { isDemoMode } from "../../demo/mode";
import { isDesktop } from "../../omega";
import { isWebDeploy } from "../../omega/platform";

declare const __OMEGA_RELEASE__: string | undefined;

/** This bundle's id; "" outside a web build. */
export const BUILD_ID: string = typeof __OMEGA_RELEASE__ === "string" ? __OMEGA_RELEASE__ : "";

export const RELEASE_POLL_MS = 5 * 60_000;
/** Focus checks at most this often (focus and visibilitychange both fire). */
export const RELEASE_FOCUS_MS = 15_000;

export interface ReleaseDeps {
  /** The id this bundle was built with ("" = no checks). */
  build: string;
  /** A web build in a browser (not the desktop app, not a dev server). */
  enabled: boolean;
  fetch(url: string, init: RequestInit): Promise<Pick<Response, "ok" | "json">>;
  now(): number;
}

export interface ReleaseWatch {
  /** The newer build's id, once the server has one. */
  newer(): string | null;
  subscribe(fn: () => void): () => void;
  check(): Promise<void>;
}

export function createReleaseWatch(deps: ReleaseDeps): ReleaseWatch {
  let newer: string | null = null;
  const listeners = new Set<() => void>();

  async function check() {
    if (!deps.enabled || !deps.build) return;
    try {
      const res = await deps.fetch(`/app/release.json?t=${deps.now()}`, { cache: "no-store", credentials: "same-origin" });
      const id = res.ok ? ((await res.json()) as { id?: unknown })?.id : null;
      const next = typeof id === "string" && id && id !== deps.build ? id : null;
      if (next === newer) return;
      newer = next;
      listeners.forEach((l) => l());
    } catch {
      /* offline or mid-deploy: ask again later */
    }
  }

  return {
    newer: () => newer,
    subscribe(fn) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    check,
  };
}

/** Only a built web app checks: never the desktop app (its signed feed covers it), a dev server or a test run. */
export const releaseChecks = (w: { web: boolean; desktop: boolean; dev: boolean }) => w.web && !w.desktop && !w.dev;

export const releaseWatch = createReleaseWatch({
  build: BUILD_ID,
  enabled: releaseChecks({ web: isWebDeploy, desktop: isDesktop, dev: !!import.meta.env.DEV || import.meta.env.MODE === "test" }),
  fetch: (url, init) => fetch(url, init),
  now: () => Date.now(),
});

let started = false;
let lastCheck = 0;

function checkSoon() {
  if (isDemoMode() || document.visibilityState === "hidden" || Date.now() - lastCheck < RELEASE_FOCUS_MS) return;
  lastCheck = Date.now();
  void releaseWatch.check();
}

/** Starts watching (idempotent; nothing at all outside a web build). */
function start() {
  if (started || isDemoMode() || typeof window === "undefined" || !BUILD_ID) return;
  started = true;
  addEventListener("focus", checkSoon);
  document.addEventListener("visibilitychange", checkSoon);
  setInterval(() => { if (!isDemoMode()) void releaseWatch.check(); }, RELEASE_POLL_MS);
}

function subscribe(fn: () => void): () => void {
  start();
  return releaseWatch.subscribe(fn);
}

/** The newer web build's id, or null (always null in the desktop app and in dev). */
export function useNewerRelease(): string | null {
  return useSyncExternalStore(subscribe, releaseWatch.newer, releaseWatch.newer);
}

export const reloadForRelease = () => location.reload();
