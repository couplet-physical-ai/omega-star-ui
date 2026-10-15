import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { waitFor } from "@testing-library/react";
import { loginUrl, webData } from "./web";
import type { OsDelta, OsStatus } from "./types";

type Reply = { status?: number; body?: unknown; headers?: Record<string, string> } | "hang";
type Handler = (url: string, init: RequestInit) => Reply;

const seen: { url: string; init: RequestInit }[] = [];
let route: Handler;

function mockFetch() {
  vi.stubGlobal("fetch", (url: string, init: RequestInit = {}) => {
    seen.push({ url, init });
    const reply = route(url, init);
    if (reply === "hang")
      return new Promise((_r, reject) => init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));
    const status = reply.status ?? 200;
    const text = reply.body === undefined ? "" : JSON.stringify(reply.body);
    return Promise.resolve(new Response(status === 304 || status === 204 ? null : text, { status, headers: reply.headers }));
  });
}

const me = { person_id: "p1", person_email: "ada@exowatt.com", agent_name: null, via: "personal" };
const snapshot = { seq: 3, generated_at: "x", mirror: {}, counts: { parts: 1 }, entities: { parts: [{ id: "a", name: "A" }] } };

function server(changes: (after: string, wait: string, n: number) => Reply): Handler {
  let n = 0;
  return (url) => {
    const u = new URL(url, "http://x");
    if (u.pathname === "/os-api/__dev") return { body: { serverUrl: "http://omegastar.local", hasKey: true } };
    if (u.pathname === "/os-api/auth/me") return { body: me };
    if (u.pathname === "/os-api/sync/snapshot") return { body: snapshot, headers: { ETag: '"3"' } };
    if (u.pathname === "/os-api/sync/changes") return changes(u.searchParams.get("after")!, u.searchParams.get("wait")!, n++);
    return { status: 404, body: { error: { code: "not_found", message: `no ${u.pathname}` } } };
  };
}

const changesUrls = () => seen.filter((s) => s.url.includes("/sync/changes")).map((s) => s.url.replace("/os-api/sync/changes", ""));

beforeEach(() => {
  seen.length = 0;
  localStorage.clear();
  mockFetch();
});
afterEach(() => vi.unstubAllGlobals());

describe("web backend: snapshot, then the long-poll loop", () => {
  it("signs in with the dev key, loads the snapshot, streams deltas, and stops on sign-out", async () => {
    route = server((_after, _wait, n) => (n === 0 ? { body: { seq: 4, more: false, upserts: { parts: [{ id: "b" }] }, removed: {}, touched: { serials: ["s"] } } } : "hang"));
    const b = webData();
    const statuses: OsStatus[] = [];
    const deltas: OsDelta[] = [];
    let resets = 0;
    b.onStatus((s) => statuses.push(s));
    b.onDelta((d) => deltas.push(d));
    b.onReset(() => resets++);

    expect((await b.status()).signedIn).toBe(false);
    expect((await b.status()).serverUrl).toBe("http://omegastar.local");
    await b.signIn();
    await waitFor(() => expect(deltas).toHaveLength(1));
    expect(resets).toBe(1);
    expect(deltas[0]).toMatchObject({ seq: 4, touched: { serials: ["s"] } });
    expect((await b.mirror()).entities.parts?.map((r) => r.id)).toEqual(["a", "b"]);
    expect(changesUrls()).toEqual(["?after=3&wait=25", "?after=4&wait=25"]);
    const s = await b.status();
    expect(s).toMatchObject({ signedIn: true, via: "personal", online: true, seq: 4, counts: { parts: 2 }, account: { email: "ada@exowatt.com", personId: "p1" } });
    expect(localStorage.getItem("omega-star.os-web.v1")).toBe("1");
    expect(seen.find((x) => x.url.includes("/auth/me"))!.init.headers).not.toHaveProperty("Authorization");

    await b.signOut();
    expect(resets).toBe(2);
    expect((await b.status()).signedIn).toBe(false);
    expect((await b.mirror()).entities).toEqual({});
    const after = seen.length;
    await new Promise((r) => setTimeout(r, 30));
    expect(seen.length).toBe(after);
  });

  it("syncNow cuts the long-poll short and asks without waiting", async () => {
    route = server(() => "hang");
    const b = webData();
    await b.signIn();
    await waitFor(() => expect(changesUrls()).toEqual(["?after=3&wait=25"]));
    route = server((_a, _w, n) => (n === 0 ? { body: { seq: 3, more: false, upserts: {}, removed: {}, touched: {} } } : "hang"));
    await b.syncNow();
    await waitFor(() => expect(changesUrls()[1]).toBe("?after=3&wait=0"));
    await b.signOut();
  });

  it("goes offline on errors, backs off, and comes back", async () => {
    route = server((_a, _w, n) => (n === 0 ? { status: 502, body: { error: { code: "bad_gateway", message: "upstream down" } } } : n === 1 ? { body: { seq: 5, upserts: { parts: [{ id: "c" }] } } } : "hang"));
    const b = webData();
    const statuses: OsStatus[] = [];
    b.onStatus((s) => statuses.push(s));
    await b.signIn();
    await waitFor(() => expect(statuses.some((s) => !s.online && s.error === "upstream down")).toBe(true));
    await waitFor(() => expect(statuses.at(-1)).toMatchObject({ online: true, seq: 5, error: null }), { timeout: 2000 });
    await b.signOut();
  });

  it("a refused key signs out; a pasted key is sent as the Bearer", async () => {
    route = server(() => ({ status: 401, body: { error: { code: "unauthorized", message: "bad key" } } }));
    const b = webData();
    await b.signInWithKey("os_secret");
    expect(seen.find((x) => x.url.includes("/auth/me"))!.init.headers).toMatchObject({ Authorization: "Bearer os_secret" });
    await waitFor(async () => expect((await b.status()).signedIn).toBe(false));
    expect((await b.status()).error).toMatch(/refused/);
    expect(localStorage.getItem("omega-star.os-web.v1")).toBeNull();
  });

  it("queries and writes under /os-api with an Idempotency-Key and X-Agent", async () => {
    route = (url, init) => (url.startsWith("/os-api/serials") ? { body: { items: [], next_cursor: null } } : init.method === "POST" ? { status: 201, body: { id: "m1" } } : server(() => "hang")(url, init));
    const b = webData();
    expect(await b.query("/api/v1/serials", { part_id: "a", limit: 50 })).toEqual({ items: [], next_cursor: null });
    expect(seen.at(-1)!.url).toBe("/os-api/serials?limit=50&part_id=a");
    expect(await b.write("POST", "/stock-moves", { kind: "adjust" }, { agent: "claude" })).toEqual({ id: "m1" });
    const w = seen.at(-1)!;
    expect(w.init.body).toBe('{"kind":"adjust"}');
    expect(w.init.headers).toMatchObject({ "X-Agent": "claude", "Content-Type": "application/json", "Idempotency-Key": expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-7/) });
  });
});

describe("web build (deployed at /app/): same-origin /api/v1 with the SSO cookie", () => {
  const nav = () => ({ assign: vi.fn(), reload: vi.fn() });
  function api(meStatus = 200, changes: Reply = "hang"): Handler {
    return (url) => {
      const u = new URL(url, "http://x");
      if (u.pathname === "/api/v1/auth/me") return meStatus === 200 ? { body: { ...me, via: "session" } } : { status: meStatus, body: { error: { code: "unauthorized", message: "sign in" } } };
      if (u.pathname === "/api/v1/sync/snapshot") return { body: snapshot, headers: { ETag: '"3"' } };
      if (u.pathname === "/api/v1/sync/changes") return changes;
      if (u.pathname === "/auth/logout") return { status: 204 };
      return { status: 404, body: { error: { code: "not_found", message: `no ${u.pathname}` } } };
    };
  }

  it("is signed in at boot by /api/v1/auth/me (no dev proxy, no key, the remembered flag ignored)", async () => {
    route = api();
    const b = webData("/api/v1", { deployed: true, nav: nav() });
    const s = await b.status();
    expect(s).toMatchObject({ signedIn: true, via: "session", serverUrl: window.location.origin, account: { email: "ada@exowatt.com", personId: "p1" } });
    expect(seen[0].url).toBe("/api/v1/auth/me");
    expect(seen.some((x) => x.url.includes("__dev") || x.url.startsWith("/os-api"))).toBe(false);
    await waitFor(() => expect(changesUrls().length + seen.filter((x) => x.url === "/api/v1/sync/snapshot").length).toBeGreaterThan(0));
    for (const x of seen) {
      expect(x.init.headers ?? {}, x.url).not.toHaveProperty("Authorization");
      expect(x.init.credentials, x.url).toBe("same-origin");
    }
    expect(localStorage.getItem("omega-star.os-web.v1")).toBeNull();
    await b.signOut();
  });

  it("a 401 from /auth/me is signed out, quietly; signIn goes to the server's login with this page as next", async () => {
    route = api(401);
    const n = nav();
    window.history.replaceState(null, "", "/app/inventory?view=parts#row-3");
    const b = webData("/api/v1", { deployed: true, nav: n });
    expect(await b.status()).toMatchObject({ signedIn: false, error: null });
    await b.signIn();
    expect(n.assign).toHaveBeenCalledWith("/auth/login?next=%2Fapp%2Finventory%3Fview%3Dparts");
    expect(loginUrl({ pathname: "/app/", search: "" })).toBe("/auth/login?next=%2Fapp%2F");
    await expect(b.signInWithKey("os_secret")).rejects.toThrow(/desktop app/);
    expect(seen.some((x) => JSON.stringify(x.init.headers ?? {}).includes("os_secret"))).toBe(false);
    window.history.replaceState(null, "", "/");
  });

  it("a 401 anywhere later signs out (the session expired)", async () => {
    route = api();
    const b = webData("/api/v1", { deployed: true, nav: nav() });
    expect((await b.status()).signedIn).toBe(true);
    route = (url) => ({ status: 401, body: { error: { code: "unauthorized", message: `expired ${url}` } } });
    await expect(b.query("/parts")).rejects.toMatchObject({ status: 401 });
    expect(seen.some((x) => x.url === "/api/v1/parts")).toBe(true);
    const s = await b.status();
    expect(s.signedIn).toBe(false);
    expect(s.error).toMatch(/session ended/);
  });

  it("signOut posts the server's /auth/logout, then reloads", async () => {
    route = api();
    const n = nav();
    const b = webData("/api/v1", { deployed: true, nav: n });
    await b.status();
    await b.signOut();
    const out = seen.find((x) => x.url === "/auth/logout");
    expect(out?.init).toMatchObject({ method: "POST", credentials: "same-origin" });
    expect(n.reload).toHaveBeenCalledTimes(1);
    expect((await b.status()).signedIn).toBe(false);
  });
});
