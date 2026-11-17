// The web build's service worker (/app/sw.js, scope /app/; built by webBuild.ts): the app shell
// offline. Hashed assets and plugin files cache first; page loads go to the network first, the cached shell
// when it can't answer. The API, sign-in, release.json and writes are never touched (./swRoutes.ts).

import { appCacheName, gatewayDown, INDEX, keepable, navigationKey, PLUGIN_CACHE, routeOf, staleCaches, type SwRoute } from "./swRoutes";

declare const __OMEGA_RELEASE__: string;
/** The shell's own files, from the built index.html: kept at install so the first offline reload works. */
declare const __OMEGA_PRECACHE__: string[];

interface ExtendableEvent extends Event {
  waitUntil(p: Promise<unknown>): void;
}
interface FetchEvent extends ExtendableEvent {
  readonly request: Request;
  respondWith(r: Promise<Response>): void;
}
interface WorkerScope {
  readonly location: Location;
  skipWaiting(): Promise<void>;
  readonly clients: { claim(): Promise<void> };
  addEventListener(type: "install" | "activate", fn: (e: ExtendableEvent) => void): void;
  addEventListener(type: "fetch", fn: (e: FetchEvent) => void): void;
}

const sw = self as unknown as WorkerScope;
const CACHE = appCacheName(__OMEGA_RELEASE__);

/** The copy is taken at once, before the page reads the body. */
function keep(name: string, key: string | Request, res: Response): Promise<void> {
  if (!keepable(res)) return Promise.resolve();
  const copy = res.clone();
  return caches.open(name).then((c) => c.put(key, copy));
}

async function precacheOne(url: string) {
  try {
    const res = await fetch(url, { cache: "no-cache", credentials: "same-origin", redirect: "manual" });
    await keep(CACHE, url === "/app/" ? INDEX : url, res);
  } catch {
    /* offline or signed out at install: kept on first use instead */
  }
}

/** Keeps a copy without holding the answer back (the worker stays alive until it is written). */
type Later = (p: Promise<unknown>) => void;
const later = (wait: Later, p: Promise<unknown>) => wait(p.catch(() => undefined));

async function cacheFirst(name: string, req: Request, wait: Later): Promise<Response> {
  const hit = await caches.match(req, { cacheName: name });
  if (hit) return hit;
  const res = await fetch(req);
  later(wait, keep(name, req, res));
  return res;
}

async function fallback(key: string, res: Response | null): Promise<Response> {
  const hit = await caches.match(key, { cacheName: CACHE });
  return hit ?? res ?? Response.error();
}

/** Network first; the kept copy when the network (or the gateway in front of Omegastar) can't answer. */
async function networkFirst(req: Request, key: string, wait: Later): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(req);
  } catch {
    return fallback(key, null);
  }
  if (gatewayDown(res.status)) return fallback(key, res);
  later(wait, keep(CACHE, key, res));
  return res;
}

const path = (req: Request) => new URL(req.url).pathname;

const HANDLERS: Record<Exclude<SwRoute, "pass">, (req: Request, wait: Later) => Promise<Response>> = {
  asset: (req, wait) => cacheFirst(CACHE, req, wait),
  plugin: (req, wait) => cacheFirst(PLUGIN_CACHE, req, wait),
  navigate: (req, wait) => networkFirst(req, navigationKey(path(req)), wait),
  static: (req, wait) => networkFirst(req, path(req), wait),
};

sw.addEventListener("install", (e) => {
  e.waitUntil(Promise.all(__OMEGA_PRECACHE__.map(precacheOne)).finally(() => sw.skipWaiting()));
});

sw.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(staleCaches(names, CACHE).map((n) => caches.delete(n))))
      .then(() => sw.clients.claim()),
  );
});

sw.addEventListener("fetch", (e) => {
  const route = routeOf(e.request, sw.location.origin);
  if (route !== "pass") e.respondWith(HANDLERS[route](e.request, (p) => e.waitUntil(p)));
});
