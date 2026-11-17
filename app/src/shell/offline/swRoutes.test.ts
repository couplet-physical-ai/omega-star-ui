import { describe, expect, it } from "vitest";
import { appCacheName, gatewayDown, INDEX, isClientRoute, keepable, navigationKey, PLUGIN_CACHE, routeOf, staleCaches } from "./swRoutes";
import { afterLoad, registerAppWorker, wantsWorker } from "./register";

const O = "https://omegastar.exowatt.com";
const get = (path: string, mode = "cors", method = "GET") => routeOf({ method, url: O + path, mode }, O);
const DIGEST = "a".repeat(64);

describe("the service worker's routes", () => {
  it("hashed assets cache first; other build files and page loads go to the network first", () => {
    expect(get("/app/assets/index-Bx1.js", "no-cors")).toBe("asset");
    expect(get("/app/assets/Page-9f.css")).toBe("asset");
    expect(get("/app/fonts/inter-latin.woff2")).toBe("static");
    expect(get("/app/manifest.webmanifest")).toBe("static");
    expect(get("/app/", "navigate")).toBe("navigate");
    expect(get("/app/p/deploy.sites?space=deployment", "navigate")).toBe("navigate");
    expect(get("/app/canvas.html", "navigate")).toBe("navigate");
  });

  it("never touches the API, sign-in, release.json, the worker, writes or other origins", () => {
    for (const p of ["/api/v1/sync/snapshot", "/api/v1/auth/me", "/auth/login?next=%2Fapp%2F", "/auth/logout", "/app/release.json", "/app/sw.js", "/", "/e/parts/1"])
      expect(get(p), p).toBe("pass");
    expect(get("/auth/login?next=%2Fapp%2F", "navigate")).toBe("pass");
    expect(get("/app/assets/x.js", "cors", "POST")).toBe("pass");
    expect(get("/app/", "navigate", "HEAD")).toBe("pass");
    expect(routeOf({ method: "GET", url: "https://cdn.example.com/app/assets/x.js", mode: "cors" }, O)).toBe("pass");
    expect(routeOf({ method: "GET", url: "not a url", mode: "cors" }, O)).toBe("pass");
  });

  it("caches exactly the digest-addressed plugin files route under /api", () => {
    expect(get(`/api/v1/platform/plugins/exowatt.requests/files/${DIGEST}/remoteEntry.js`)).toBe("plugin");
    expect(get(`/api/v1/platform/plugins/exowatt.requests/files/${DIGEST}/assets/chunk-1.js`)).toBe("plugin");
    // Not a sha256, a query, the bundle index, the plugin list, a write: left alone.
    expect(get(`/api/v1/platform/plugins/exowatt.requests/files/${"a".repeat(63)}/x.js`)).toBe("pass");
    expect(get(`/api/v1/platform/plugins/exowatt.requests/files/${"A".repeat(64)}/x.js`)).toBe("pass");
    expect(get(`/api/v1/platform/plugins/exowatt.requests/files/${DIGEST}/x.js?v=1`)).toBe("pass");
    expect(get(`/api/v1/platform/plugins/exowatt.requests/bundle/${DIGEST}`)).toBe("pass");
    expect(get(`/api/v1/platform/plugins/exowatt.requests/files/${DIGEST}/`)).toBe("pass");
    expect(get("/api/v1/platform/plugins")).toBe("pass");
    expect(get(`/api/v1/platform/plugins/Bad_Id/files/${DIGEST}/x.js`)).toBe("pass");
    expect(get(`/api/v1/platform/plugins/exowatt.requests/files/${DIGEST}/x.js`, "cors", "DELETE")).toBe("pass");
  });

  it("keeps client routes as the one shell, other files under their own path", () => {
    expect(isClientRoute("/app/")).toBe(true);
    expect(isClientRoute("/app")).toBe(true);
    expect(isClientRoute("/app/parts/42")).toBe(true);
    expect(isClientRoute("/app/p/deploy.sites")).toBe(true);
    expect(isClientRoute("/app/e/parts/0190")).toBe(true);
    expect(isClientRoute("/app/canvas.html")).toBe(false);
    expect(isClientRoute("/app/p/Deploy.Sites")).toBe(false);
    expect(navigationKey("/app/p/deploy.sites")).toBe(INDEX);
    expect(navigationKey("/app/canvas.html")).toBe("/app/canvas.html");
  });

  it("keeps only whole same-origin 200s: never an SSO redirect, an opaque answer or an error", () => {
    const r = (o: Partial<{ ok: boolean; status: number; type: string; redirected: boolean }>) => ({ ok: true, status: 200, type: "basic", redirected: false, ...o });
    expect(keepable(r({}))).toBe(true);
    expect(keepable(r({ type: "opaqueredirect", status: 0, ok: false }))).toBe(false);
    expect(keepable(r({ redirected: true }))).toBe(false);
    expect(keepable(r({ type: "opaque", status: 0, ok: false }))).toBe(false);
    expect(keepable(r({ status: 206 }))).toBe(false);
    expect(keepable(r({ status: 404, ok: false }))).toBe(false);
    expect([502, 503, 504].every(gatewayDown)).toBe(true);
    expect(gatewayDown(500) || gatewayDown(401)).toBe(false);
  });

  it("versions the shell's cache by build and drops older builds' on activate, never the plugin files", () => {
    const now = appCacheName("abc-20261117");
    expect(staleCaches([appCacheName("old-1"), now, PLUGIN_CACHE, "omega-docs"], now)).toEqual([appCacheName("old-1")]);
  });
});

describe("registering the worker", () => {
  const container = () => ({ register: async (..._a: unknown[]) => ({}) as ServiceWorkerRegistration });
  it("only a built web app in a browser that has service workers", async () => {
    const c = container();
    const calls: unknown[][] = [];
    c.register = async (...a: unknown[]) => (calls.push(a), {} as ServiceWorkerRegistration);
    expect(await registerAppWorker({ web: true, desktop: false, dev: false, container: c })).toBe(true);
    expect(calls).toEqual([["/app/sw.js", { scope: "/app/" }]]);
    expect(wantsWorker({ web: true, desktop: true, dev: false, container: c })).toBe(false);
    expect(wantsWorker({ web: false, desktop: false, dev: false, container: c })).toBe(false);
    expect(wantsWorker({ web: true, desktop: false, dev: true, container: c })).toBe(false);
    expect(wantsWorker({ web: true, desktop: false, dev: false, container: undefined })).toBe(false);
  });

  it("waits for the page's load, or runs at once when it has already loaded (main runs after the bootstrap)", () => {
    const ran: string[] = [];
    afterLoad(() => ran.push("now"), { readyState: "complete" }, { addEventListener: () => ran.push("listened") });
    let later: (() => void) | undefined;
    afterLoad(() => ran.push("later"), { readyState: "interactive" }, { addEventListener: ((_t: string, fn: () => void) => (later = fn)) as unknown as Window["addEventListener"] });
    expect(ran).toEqual(["now"]);
    later?.();
    expect(ran).toEqual(["now", "later"]);
  });

  it("a refused registration costs only the offline shell", async () => {
    const warn = console.warn;
    console.warn = () => {};
    try {
      const c = { register: () => Promise.reject(new Error("insecure")) };
      expect(await registerAppWorker({ web: true, desktop: false, dev: false, container: c })).toBe(false);
    } finally {
      console.warn = warn;
    }
  });
});
