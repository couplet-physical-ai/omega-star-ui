// Registers the web build's service worker (./sw.ts) once the page has loaded. Only a built web app in a browser:
// never the desktop app (Tauri serves its files from disk), a dev server or a test run.
import { SCOPE } from "./swRoutes";

export interface WorkerEnv {
  web: boolean;
  desktop: boolean;
  dev: boolean;
  /** navigator.serviceWorker, when the browser has it (not on plain http, nor in some private windows). */
  container: Pick<ServiceWorkerContainer, "register"> | undefined;
}

export const wantsWorker = (e: WorkerEnv) => e.web && !e.desktop && !e.dev && !!e.container;

/** Registers /app/sw.js for /app/; a failure only costs the offline shell. */
export async function registerAppWorker(e: WorkerEnv): Promise<boolean> {
  if (!wantsWorker(e)) return false;
  try {
    await e.container!.register(`${SCOPE}sw.js`, { scope: SCOPE });
    return true;
  } catch (err) {
    console.warn("[offline] the app shell won't be kept for offline use", err);
    return false;
  }
}

/** Runs `fn` once the page has loaded: at once if it already has (the federation bootstrap loads main late). */
export function afterLoad(fn: () => void, doc: Pick<Document, "readyState"> = document, win: Pick<Window, "addEventListener"> = window) {
  if (doc.readyState === "complete") fn();
  else win.addEventListener("load", fn, { once: true });
}
