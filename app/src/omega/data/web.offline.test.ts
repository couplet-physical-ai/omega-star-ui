// The web build keeps its mirror like the desktop app (omega-data mirror.rs/data.rs): a start reads the person's
// copy before the network (and offline), syncs it, writes it back, and a sign-out or another person wipes it.
import { IDBFactory, IDBKeyRange as FakeKeyRange } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { waitFor } from "@testing-library/react";
import { personOf } from "../../shell/docsHost";
import { webData } from "./web";
import { idbDisk, ownerKey, readAccount, writeAccount, type MirrorDisk } from "./webDisk";
import type { OsStatus } from "./types";

type Reply = { status?: number; body?: unknown; headers?: Record<string, string> } | "hang" | "offline";
const seen: { url: string; init: RequestInit }[] = [];
let route: (url: string, init: RequestInit) => Reply;
let held: (() => void)[] = [];

function mockFetch() {
  vi.stubGlobal("fetch", (url: string, init: RequestInit = {}) => {
    seen.push({ url, init });
    const reply = route(url, init);
    if (reply === "offline") return Promise.reject(new TypeError("Failed to fetch"));
    if (reply === "hang")
      return new Promise((_r, reject) => {
        held.push(() => reject(new TypeError("Failed to fetch")));
        init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      });
    const status = reply.status ?? 200;
    const text = reply.body === undefined ? "" : JSON.stringify(reply.body);
    return Promise.resolve(new Response(status === 304 || status === 204 ? null : text, { status, headers: reply.headers }));
  });
}

const ORIGIN = window.location.origin;
const P1 = ownerKey(ORIGIN, "p1")!;
const me = (person = "p1") => ({ person_id: person, person_email: `${person}@exowatt.com`, via: "session" });
const nav = () => ({ assign: vi.fn(), reload: vi.fn() });
const urls = (part: string) => seen.filter((s) => s.url.includes(part));

function api(o: { me?: Reply; snapshot?: Reply; changes?: Reply } = {}) {
  return (url: string): Reply => {
    const u = new URL(url, ORIGIN);
    if (u.pathname === "/api/v1/auth/me") return o.me ?? { body: me() };
    if (u.pathname === "/api/v1/sync/snapshot") return o.snapshot ?? { body: { seq: 3, entities: { parts: [{ id: "a" }] } }, headers: { ETag: '"3"' } };
    if (u.pathname === "/api/v1/sync/changes") return o.changes ?? "hang";
    if (u.pathname === "/auth/logout") return { status: 204 };
    return { status: 404, body: { error: { message: `no ${u.pathname}` } } };
  };
}

/** p1 signed in here before: their account and a copy at seq 7. */
async function seed(disk: MirrorDisk) {
  writeAccount({ server: ORIGIN, email: "p1@exowatt.com", name: "Ada", personId: "p1", via: "session" });
  await disk.save(P1, { replace: true, seq: 7, savedAt: "2026-11-17T10:42:00.000Z", tables: { parts: [{ id: "a" }, { id: "b" }], people: [{ id: "p1", name: "Ada Lovelace" } as { id: string }] }, removed: [], types: ["parts", "people"] });
}

let disk: MirrorDisk;
beforeEach(() => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("IDBKeyRange", FakeKeyRange);
  vi.stubGlobal("caches", { delete: vi.fn(async () => true) });
  localStorage.clear();
  seen.length = 0;
  held = [];
  mockFetch();
  disk = idbDisk();
});
afterEach(() => vi.unstubAllGlobals());

describe("web build: the mirror on disk", () => {
  it("a start shows the person's copy before the network answers, then asks for a snapshot only if it changed", async () => {
    await seed(disk);
    route = api({ me: "hang" });
    const b = webData("/api/v1", { deployed: true, nav: nav(), disk });
    const s = await b.status();
    expect(s).toMatchObject({ signedIn: true, via: "session", seq: 7, counts: { parts: 2, people: 1 }, lastSyncAt: "2026-11-17T10:42:00.000Z" });
    expect(s.account).toEqual({ email: "p1@exowatt.com", name: "Ada Lovelace", personId: "p1" });
    expect((await b.mirror()).entities.parts?.map((r) => r.id)).toEqual(["a", "b"]);
    expect(urls("/sync/")).toHaveLength(0);
    // /auth/me answers: the same person, so the copy stays and the snapshot is conditional.
    route = api({ snapshot: { status: 304 } });
    held.splice(0).forEach((f) => f());
    await waitFor(() => expect(urls("/sync/snapshot")).toHaveLength(1));
    expect(urls("/sync/snapshot")[0].init.headers).toMatchObject({ "If-None-Match": '"7"' });
    await waitFor(() => expect(urls("/sync/changes")[0]?.url).toBe("/api/v1/sync/changes?after=7&wait=25"));
    expect((await b.mirror()).seq).toBe(7);
  });

  it("offline, a reload still signs the person in from the copy, says offline, and Docs knows who it is", async () => {
    await seed(disk);
    route = () => "offline";
    const b = webData("/api/v1", { deployed: true, nav: nav(), disk });
    const statuses: OsStatus[] = [];
    b.onStatus((x) => statuses.push(x));
    expect((await b.status()).signedIn).toBe(true);
    await waitFor(() => expect(statuses.at(-1)).toMatchObject({ online: false, signedIn: true, seq: 7 }));
    expect((await b.mirror()).entities.parts).toHaveLength(2);
    expect(personOf(undefined, await b.status(), true)).toBe("p1");
    expect(urls("/sync/")).toHaveLength(0);
  });

  it("syncs, writes the copy back (on pagehide at the latest), and the next start opens it", async () => {
    let n = 0;
    route = api({ changes: undefined });
    const base = route;
    route = (url, init) => (url.includes("/sync/changes") ? (n++ === 0 ? { body: { seq: 4, upserts: { parts: [{ id: "b" }] } } } : "hang") : base(url, init));
    const b = webData("/api/v1", { deployed: true, nav: nav(), disk });
    await b.status();
    await waitFor(() => expect(n).toBe(2));
    expect(readAccount(ORIGIN)).toMatchObject({ personId: "p1", via: "session" });
    window.dispatchEvent(new Event("pagehide"));
    await waitFor(async () => expect(await disk.load(P1)).toMatchObject({ seq: 4, entities: { parts: [{ id: "a" }, { id: "b" }] } }));

    seen.length = 0;
    route = api({ me: "hang" });
    const next = webData("/api/v1", { deployed: true, nav: nav(), disk });
    expect(await next.status()).toMatchObject({ signedIn: true, seq: 4, counts: { parts: 2 } });
    expect(urls("/sync/")).toHaveLength(0);
  });

  it("another person signing in wipes the last one's copy and syncs theirs from scratch", async () => {
    await seed(disk);
    route = api({ me: { body: me("p2") } });
    const b = webData("/api/v1", { deployed: true, nav: nav(), disk });
    let resets = 0;
    b.onReset(() => resets++);
    await b.status();
    await waitFor(() => expect(urls("/sync/snapshot")).toHaveLength(1));
    expect(urls("/sync/snapshot")[0].init.headers).not.toHaveProperty("If-None-Match");
    expect(await disk.load(P1)).toBeNull();
    expect(caches.delete).toHaveBeenCalledWith("omega-star-plugins");
    await waitFor(async () => expect((await b.status()).account?.personId).toBe("p2"));
    expect((await b.mirror()).entities).toEqual({ parts: [{ id: "a" }] });
    expect(resets).toBeGreaterThanOrEqual(2);
    expect(readAccount(ORIGIN)?.personId).toBe("p2");
  });

  it("a sign-out wipes the copy, the saved account and the offline plugin files before reloading", async () => {
    await seed(disk);
    route = api();
    const n = nav();
    const b = webData("/api/v1", { deployed: true, nav: n, disk });
    await b.status();
    await waitFor(() => expect(urls("/sync/changes").length).toBeGreaterThan(0));
    await b.signOut();
    expect(await disk.load(P1)).toBeNull();
    expect(readAccount(ORIGIN)).toBeNull();
    expect(caches.delete).toHaveBeenCalledWith("omega-star-plugins");
    expect((await b.mirror()).entities).toEqual({});
    expect(n.reload).toHaveBeenCalledTimes(1);
  });

  it("an ended session signs out but keeps the copy for the same person's next sign-in (data.rs refused)", async () => {
    await seed(disk);
    route = api({ me: { status: 401, body: { error: { code: "unauthorized", message: "sign in" } } } });
    const b = webData("/api/v1", { deployed: true, nav: nav(), disk });
    await b.status();
    await waitFor(async () => expect((await b.status()).signedIn).toBe(false));
    expect((await b.status()).error).toMatch(/session ended/);
    expect(await disk.load(P1)).toMatchObject({ seq: 7 });
    expect(urls("/sync/")).toHaveLength(0);
  });

  it("another tab's sign-out signs this one out and clears its mirror", async () => {
    await seed(disk);
    route = api();
    const b = webData("/api/v1", { deployed: true, nav: nav(), disk });
    await b.status();
    window.dispatchEvent(new StorageEvent("storage", { key: "omega-star.os-web.account.v1", newValue: null }));
    await waitFor(async () => expect((await b.status()).signedIn).toBe(false));
    expect((await b.mirror()).entities).toEqual({});
  });

  it("offline, a GET answers with its last body (query.rs); a network-only read still fails", async () => {
    route = (url) => (url.startsWith("/api/v1/documents") ? { body: { items: [1] } } : api()(url));
    const b = webData("/api/v1", { deployed: true, nav: nav(), disk: null });
    expect(await b.query("/documents")).toEqual({ items: [1] });
    route = () => "offline";
    expect(await b.query("/documents")).toEqual({ items: [1] });
    await expect(b.query("/documents", undefined, { networkOnly: true })).rejects.toThrow(/Failed to fetch/);
    await expect(b.query("/other")).rejects.toThrow(/Failed to fetch/);
  });
});
