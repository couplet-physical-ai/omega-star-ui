import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { waitFor } from "@testing-library/react";
import { webData } from "./web";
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
    return Promise.resolve(new Response(status === 304 ? null : text, { status, headers: reply.headers }));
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
