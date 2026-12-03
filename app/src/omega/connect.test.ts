import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConnectError, request, sameOriginRequest } from "./connect";

const seen: { url: string; init: RequestInit }[] = [];
let reply: (url: string) => Response | Promise<Response>;

beforeEach(() => {
  seen.length = 0;
  vi.stubGlobal("fetch", (url: string, init: RequestInit = {}) => {
    seen.push({ url, init });
    return Promise.resolve(reply(url));
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.doUnmock("./index");
  vi.doUnmock("./platform");
  vi.doUnmock("@tauri-apps/api/core");
  vi.resetModules();
});

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("connect in the web build: Omegastar on this origin, with the session cookie", () => {
  it("answers {status, body, contentType, ms} from a same-origin fetch, with no key", async () => {
    reply = () => json(200, { items: [{ id: "s1" }], next_cursor: null });
    const r = await sameOriginRequest("GET", "/api/v1/sites?limit=200");
    expect(r).toMatchObject({ status: 200, body: { items: [{ id: "s1" }] }, contentType: "application/json" });
    expect(r.ms).toBeGreaterThanOrEqual(0);
    expect(seen[0].url).toBe("/api/v1/sites?limit=200");
    expect(seen[0].init).toMatchObject({ method: "GET", credentials: "same-origin" });
    expect(seen[0].init.headers).not.toHaveProperty("Authorization");
    expect(seen[0].init.body).toBeUndefined();
  });

  it("sends a body as JSON and keeps a non-JSON answer (an SVG label) as text", async () => {
    reply = () => new Response("<svg/>", { status: 201, headers: { "Content-Type": "image/svg+xml" } });
    const r = await sameOriginRequest("POST", "/api/v1/provisionings/p1/scan", { qr: "x" });
    expect(r).toMatchObject({ status: 201, body: "<svg/>", contentType: "image/svg+xml" });
    expect(seen[0].init).toMatchObject({ method: "POST", body: '{"qr":"x"}', headers: { "Content-Type": "application/json" } });
  });

  it("turns Omegastar's {error: {code, message, hint}} into a ConnectError", async () => {
    reply = () => json(404, { error: { code: "not_found", message: "no provisioning for serial P3-X", hint: "Create one first." } });
    const e = await sameOriginRequest("GET", "/api/v1/p3/resolve?qr=x").catch((x) => x);
    expect(e).toBeInstanceOf(ConnectError);
    expect(e).toMatchObject({ status: 404, code: "not_found", message: "no provisioning for serial P3-X", hint: "Create one first.", body: { error: { code: "not_found" } } });
  });

  it("names a bare status, a transport failure (network) and a path outside /api/v1/", async () => {
    reply = () => new Response("", { status: 401 });
    await expect(sameOriginRequest("GET", "/api/v1/sites")).rejects.toMatchObject({ status: 401, code: "unauthorized", hint: expect.stringMatching(/sign in|Reload/i) });
    reply = () => Promise.reject(new TypeError("Failed to fetch"));
    await expect(sameOriginRequest("GET", "/api/v1/sites")).rejects.toMatchObject({ status: 0, code: "network", body: "Failed to fetch" });
    const n = seen.length;
    for (const bad of ["/admin", "/api/v1/../auth/logout", "https://evil/api/v1/x", "/api/v1/x#y"])
      await expect(sameOriginRequest("GET", bad), bad).rejects.toMatchObject({ code: "bad_request" });
    expect(seen.length).toBe(n);
  });

  it("request() takes that path for Omegastar in web mode only; the site EMS still needs the desktop app", async () => {
    await expect(request("omegastar", "GET", "/api/v1/sites")).rejects.toMatchObject({ code: "needs_desktop" });
    vi.resetModules();
    vi.stubEnv("MODE", "web");
    const web = await import("./connect");
    reply = () => json(200, { items: [] });
    await expect(web.request("omegastar", "GET", "/api/v1/sites")).resolves.toMatchObject({ status: 200, body: { items: [] } });
    expect(seen.at(-1)!.url).toBe("/api/v1/sites");
    await expect(web.request("site-ems", "GET", "/api/v1/enrollments/capabilities")).rejects.toMatchObject({ code: "needs_desktop" });
  });

  it("a mobile Rust bridge cannot directly call the site EMS or reset its connection", async () => {
    vi.resetModules();
    const invoke = vi.fn(async () => undefined);
    vi.doMock("./index", () => ({ isDesktop: true }));
    vi.doMock("./platform", async () => {
      const actual = await vi.importActual<typeof import("./platform")>("./platform");
      return { ...actual, isMobileApp: true, isWebDeploy: false, caps: { ...actual.caps, directSiteEms: false } };
    });
    vi.doMock("@tauri-apps/api/core", () => ({ invoke }));
    const mobile = await import("./connect");

    await expect(mobile.request("site-ems", "GET", "/api/v1/enrollments/capabilities")).rejects.toMatchObject({ code: "needs_desktop" });
    await expect(mobile.emsRequest("site-1", "GET", "/api/v1/enrollments/capabilities")).rejects.toMatchObject({ code: "needs_desktop" });
    await expect(mobile.reachableEmsSites()).resolves.toEqual([]);
    await mobile.resetSiteLogin();
    expect(invoke).not.toHaveBeenCalled();
  });
});
