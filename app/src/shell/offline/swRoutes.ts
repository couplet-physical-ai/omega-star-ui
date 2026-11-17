// What the web build's service worker (./sw.ts) does with each request: pure, so it is tested here and bundled
// into /app/sw.js. Nothing private is cached except installed plugin files, which are digest-addressed.

/** One cache per web build; activate drops the others. */
export const APP_CACHE_PREFIX = "omega-star-app-";
/** Plugin files (immutable per digest) for offline loads; dropped on sign-out and a change of person. */
export const PLUGIN_CACHE = "omega-star-plugins";
export const SCOPE = "/app/";
/** Where the shell's index.html is kept: every client route serves it. */
export const INDEX = "/app/index.html";

export type SwRoute =
  /** Hashed build files: cache first. */
  | "asset"
  /** `/api/v1/platform/plugins/{id}/files/{sha256}/{path}`: cache first. */
  | "plugin"
  /** A page load: network first, the cached shell offline. */
  | "navigate"
  /** Other build files (fonts, icons): network first, the cached copy offline. */
  | "static"
  /** Left to the browser: the API, sign-in, release.json, the worker itself, writes, other origins. */
  | "pass";

export interface SwRequest {
  method: string;
  url: string;
  mode: string;
}

const PLUGIN_FILE = /^\/api\/v1\/platform\/plugins\/[a-z0-9]+(?:\.[a-z0-9][a-z0-9-]{0,40}){1,3}\/files\/[0-9a-f]{64}\/[^?#]+$/;
const NEVER = new Set(["/app/release.json", "/app/sw.js"]);

/** The route for `r`, as seen by a worker at `origin`. */
export function routeOf(r: SwRequest, origin: string): SwRoute {
  if (r.method !== "GET") return "pass";
  let u: URL;
  try {
    u = new URL(r.url);
  } catch {
    return "pass";
  }
  if (u.origin !== origin) return "pass";
  if (PLUGIN_FILE.test(u.pathname) && !u.search) return "plugin";
  return appRoute(u.pathname, r.mode);
}

function appRoute(path: string, mode: string): SwRoute {
  if (!path.startsWith(SCOPE) || NEVER.has(path)) return "pass";
  if (mode === "navigate") return "navigate";
  return path.startsWith(`${SCOPE}assets/`) ? "asset" : "static";
}

const KIND = /^[a-z0-9._-]+$/;

/** Served index.html by the server (src/web_app.rs): a page link, or a last segment without a dot. */
export function isClientRoute(path: string): boolean {
  const rel = path.startsWith("/app") ? path.slice(4) || "/" : path;
  if (rel.startsWith("/p/") && KIND.test(rel.slice(3))) return true;
  return !rel.slice(rel.lastIndexOf("/") + 1).includes(".");
}

/** Where a navigation's answer is kept: the shell for client routes, else its own path. */
export const navigationKey = (path: string) => (isClientRoute(path) ? INDEX : path);

/** A response worth keeping: a whole same-origin 200, never a redirect (an SSO bounce) or an error. */
export const keepable = (res: { ok: boolean; status: number; type: string; redirected: boolean }) =>
  res.ok && res.status === 200 && res.type === "basic" && !res.redirected;

/** A gateway that could not reach Omegastar reads as offline for a page load (the cached shell runs). */
export const gatewayDown = (status: number) => status === 502 || status === 503 || status === 504;

/** Caches to drop on activate: every older build's (never the plugin cache). */
export const staleCaches = (names: readonly string[], current: string) => names.filter((n) => n.startsWith(APP_CACHE_PREFIX) && n !== current);

export const appCacheName = (build: string) => `${APP_CACHE_PREFIX}${build}`;
