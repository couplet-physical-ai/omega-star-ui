// @vitest-environment node
// The room provider on a real server (the stack; CONTRACT §6), only with DOCS_STACK=1; keys come from its key files.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
// @ts-expect-error: no types for ws in this package (dev test only)
import WebSocket from "ws";
import * as Y from "yjs";
import { LiveProvider, type LiveState } from "./live";
import type { RoomSocket, SocketFactory } from "./transport";
import { unsentChanges } from "../editor/unsent";

const STACK = process.env.DOCS_STACK_DIR ?? "/home/farce/exowatt/reports/2026-11-13-omegastar-docs/stack";
const BASE = process.env.DOCS_STACK_URL ?? "http://127.0.0.1:5360";
const ALICE = "app.alice.test@exowatt.com";
const BOB = "app.bob.test@exowatt.com";
const CAROL = "app.carol.test@exowatt.com";
const auth = (who: string) => readFileSync(who === "dev" ? `${STACK}/dev.hdr` : `${STACK}/keys/${who}.hdr`, "utf8").trim().replace(/^Authorization:\s*/i, "");
const ms = () => performance.now();
const sleep = (n: number) => new Promise((r) => setTimeout(r, n));

async function call(who: string, method: string, path: string, body?: unknown) {
  const res = await fetch(`${BASE}${path.startsWith("/api/") ? "" : "/api/v1/docs"}${path}`, {
    method,
    headers: { Authorization: auth(who), ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15_000),
  });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
}

/** Like the browser: a refused upgrade is a close with 1006 and no code. Counts attempts. */
function factory(who: string) {
  const counter = { n: 0 };
  const connect: SocketFactory = (pageId, h) => {
    counter.n++;
    const ws = new WebSocket(`${BASE.replace("http", "ws")}/api/v1/docs/pages/${pageId}/live`, { headers: { Authorization: auth(who) } });
    ws.binaryType = "arraybuffer";
    let closed = false;
    const close = (code: number) => !closed && ((closed = true), h.closed(code, ""));
    ws.on("open", () => h.open());
    ws.on("message", (d: ArrayBuffer) => h.message(new Uint8Array(d)));
    ws.on("unexpected-response", () => (ws.terminate(), close(1006)));
    ws.on("error", () => close(1006));
    ws.on("close", (code: number) => close(code === 1005 ? 1006 : code));
    const s: RoomSocket = { send: (f) => ws.readyState === 1 && ws.send(f), close: () => ((closed = true), ws.close()) };
    return s;
  };
  return { counter, connect };
}

const REFUSED: Record<number, number> = { 401: 4401, 403: 4403, 404: 4404 };
const options = (who: string, pageId: string) => ({
  probe: async () => REFUSED[(await call(who, "GET", `/pages/${pageId}?format=none&visit=false`)).status] ?? null,
  onLevelChanged: async () => {
    const r = await call(who, "GET", `/pages/${pageId}?format=none&visit=false`);
    return r.status === 200 ? !["edit", "admin"].includes(r.json.my_level) : true;
  },
});

function until(p: LiveProvider, ok: (s: LiveState) => boolean, timeout = 10_000): Promise<number> {
  const t0 = ms();
  return new Promise((resolve, reject) => {
    if (ok(p.current)) return resolve(0);
    const t = setTimeout(() => (off(), reject(new Error(`state never came: ${JSON.stringify(p.current)}`))), timeout);
    const off = p.onState((s) => ok(s) && (clearTimeout(t), off(), resolve(ms() - t0)));
  });
}

function provider(who: string, pageId: string, readOnly: boolean) {
  const f = factory(who);
  const p = new LiveProvider(pageId, new Y.Doc(), { connect: f.connect, readOnly, ...options(who, pageId) });
  return { p, f };
}

const write = (d: Y.Doc, t: string) => {
  const para = new Y.XmlElement("paragraph");
  para.insert(0, [new Y.XmlText(t)]);
  d.getXmlFragment("default").push([para]);
};
const has = (d: Y.Doc, t: string) => d.getXmlFragment("default").toString().includes(t);
const sees = (p: LiveProvider, id: string) => [...p.awareness.getStates().entries()].some(([c, s]) => c !== p.doc.clientID && (s as { user?: { id?: string } }).user?.id === id);

describe.skipIf(!process.env.DOCS_STACK)("the room provider on the real server", () => {
  let space = "";
  let pageId = "";
  const ids: Record<string, string> = {};
  const grant = (alice: string | null) =>
    call("dev", "PUT", `/pages/${pageId}/access`, {
      restricted: true,
      grants: [{ principal: `person:${BOB}`, level: "edit" }, ...(alice ? [{ principal: `person:${ALICE}`, level: alice }] : [])],
    });
  const log: string[] = [];
  const note = (s: string) => (log.push(s), console.log(`stack: ${s}`));

  beforeAll(async () => {
    for (const who of [ALICE, BOB]) ids[who] = (await call(who, "GET", "/me")).json.person.id;
    space = `APP${Date.now().toString(36).toUpperCase().slice(-5)}`;
    expect((await call("dev", "POST", "/spaces", { key: space, name: "docs-app provider run" })).status).toBeLessThan(300);
    const pg = await call("dev", "POST", "/pages", { space_key: space, title: "Provider run" });
    pageId = pg.json.id;
    await call("dev", "PUT", `/pages/${pageId}/content`, { format: "markdown", content: "# Provider run\n\nFirst paragraph.\n", overwrite: true });
    expect((await grant("edit")).status).toBe(200);
  }, 60_000);
  afterAll(() => console.log(`stack summary:\n  ${log.join("\n  ")}`));

  it("presence under the socket's own person id shows; another id never does; it is back at once after a reconnect", async () => {
    const a = provider(ALICE, pageId, false);
    const b = provider(BOB, pageId, false);
    a.p.awareness.setLocalStateField("user", { id: ids[ALICE], name: "App Alice" });
    b.p.awareness.setLocalStateField("user", { id: ids[BOB], name: "App Bob" });
    a.p.connect();
    b.p.connect();
    await until(a.p, (s) => s.status === "live");
    await until(b.p, (s) => s.status === "live");
    let t0 = ms();
    while (!sees(b.p, ids[ALICE]) && ms() - t0 < 5000) await sleep(20);
    note(`presence: Bob sees Alice ${sees(b.p, ids[ALICE])} after ${Math.round(ms() - t0)} ms`);
    expect(sees(b.p, ids[ALICE])).toBe(true);
    const m = provider(ALICE, pageId, false);
    m.p.awareness.setLocalStateField("user", { id: "someone-else", name: "Mallory" });
    m.p.connect();
    await until(m.p, (s) => s.status === "live");
    await sleep(1500);
    note(`presence: a state claiming another id reaches Bob: ${sees(b.p, "someone-else")}`);
    expect(sees(b.p, "someone-else")).toBe(false);
    m.p.destroy();
    a.p.disconnect();
    t0 = ms();
    while (sees(b.p, ids[ALICE]) && ms() - t0 < 5000) await sleep(20);
    note(`presence: Alice gone from Bob ${Math.round(ms() - t0)} ms after her socket closed`);
    a.p.connect();
    t0 = ms();
    while (!sees(b.p, ids[ALICE]) && ms() - t0 < 15_000) await sleep(20);
    note(`presence: Alice back at Bob ${Math.round(ms() - t0)} ms after reconnecting (was up to ~15 s)`);
    expect(ms() - t0).toBeLessThan(3000);
    a.p.destroy();
    b.p.destroy();
  }, 60_000);

  it("4409 edit → view: read-only in the same tick as the close, rejoined read-only; offline edits it refused are counted", async () => {
    const a = provider(ALICE, pageId, false);
    a.p.connect();
    await until(a.p, (s) => s.status === "live" && !s.readOnly);
    write(a.p.doc, "taken while edit");
    await sleep(500);
    const seen: { code: string; readOnly: boolean }[] = [];
    a.p.onState((s) => seen.push({ code: s.status, readOnly: s.readOnly }));
    expect((await grant("view")).status).toBe(200);
    for (let t0 = ms(); !seen.some((x) => x.code !== "live") && ms() - t0 < 10_000; ) await sleep(10);
    const first = seen.find((x) => x.code !== "live");
    note(`4409: first state after the close ${JSON.stringify(first)}; states ${JSON.stringify(seen)}`);
    expect(first?.readOnly).toBe(true);
    await until(a.p, (s) => s.status === "live");
    expect(a.p.current.readOnly).toBe(true);
    expect(a.p.levelReadOnly).toBe(true);
    note(`4409: rejoined ${JSON.stringify({ status: a.p.current.status, readOnly: a.p.current.readOnly, attempts: a.f.counter.n })}`);
    a.p.disconnect();
    a.p.setReadOnly(false);
    write(a.p.doc, "typed offline, refused");
    a.p.connect();
    await until(a.p, (s) => s.status === "live");
    await until(a.p, (s) => s.readOnly);
    const u = unsentChanges(a.p.doc, a.p.serverState()!);
    const bob = provider(BOB, pageId, false);
    bob.p.connect();
    await until(bob.p, (s) => s.status === "live");
    note(`4409: unsent after an offline edit at a dropped level: ${u.blocks} (${JSON.stringify(u.text)}); server has it: ${has(bob.p.doc, "typed offline")}, has the edit-time text: ${has(bob.p.doc, "taken while edit")}`);
    expect(u.text).toContain("typed offline, refused");
    expect(u.text).not.toContain("taken while edit");
    expect(has(bob.p.doc, "typed offline")).toBe(false);
    a.p.destroy();
    bob.p.destroy();
    expect((await grant("edit")).status).toBe(200);
  }, 60_000);

  it("4403: read-only at once, zero further socket attempts; a refused upgrade asks REST once and stops", async () => {
    const a = provider(ALICE, pageId, false);
    a.p.connect();
    await until(a.p, (s) => s.status === "live" && !s.readOnly);
    expect((await grant(null)).status).toBe(200);
    await until(a.p, (s) => s.gone !== null);
    expect(a.p.current).toMatchObject({ gone: 4403, readOnly: true, status: "gone" });
    a.p.nudge();
    a.p.retry();
    a.p.setVisible(true);
    await sleep(5000);
    note(`4403: gone ${a.p.current.gone}, readOnly ${a.p.current.readOnly}, socket attempts ${a.f.counter.n} (5 s after, nudge+retry+visible)`);
    expect(a.f.counter.n).toBe(1);
    a.p.destroy();
    const cold = provider(ALICE, pageId, false);
    cold.p.connect();
    await until(cold.p, (s) => s.gone !== null);
    await sleep(3000);
    note(`refused upgrade: gone ${cold.p.current.gone}, attempts ${cold.f.counter.n} in 3 s`);
    expect(cold.f.counter.n).toBe(1);
    expect([4403, 4404]).toContain(cold.p.current.gone);
    cold.p.destroy();
    expect((await grant("edit")).status).toBe(200);
  }, 60_000);

  it("Saved on the real room only from its count of stored messages (102), deletions too; without counts: Not confirmed", async () => {
    const a = provider(ALICE, pageId, false);
    a.p.connect();
    await until(a.p, (s) => s.status === "live" && !s.readOnly);
    write(a.p.doc, "confirmed by the room");
    expect(["pending", "unknown"]).toContain(a.p.current.saving);
    const took = await until(a.p, (s) => s.saving === "saved" || s.saving === "unknown", 6000);
    const counts = a.p.current.saving === "saved";
    note(`saved: ${a.p.current.saving} ${Math.round(took)} ms after the change (${counts ? "the server's count of stored messages" : "this server sends no count (API.md §9 type 102): never Saved"})`);
    if (counts) {
      const frag = a.p.doc.getXmlFragment("default");
      a.p.doc.transact(() => frag.delete(frag.length - 1, 1));
      expect(a.p.current.saving).toBe("pending");
      const del = await until(a.p, (s) => s.saving === "saved", 6000);
      note(`a deletion: Saved ${Math.round(del)} ms later, from the count`);
    }
    a.p.destroy();
  }, 30_000);

  it("4401: the person's key is revoked mid-session: signed out, read-only, zero further attempts", async () => {
    execFileSync(`${STACK}/stack.sh`, ["person", CAROL, "Engineering", "App Carol"], { timeout: 60_000, stdio: "ignore" });
    expect(
      (await call("dev", "PUT", `/pages/${pageId}/access`, { restricted: true, grants: [{ principal: `person:${BOB}`, level: "edit" }, { principal: `person:${ALICE}`, level: "edit" }, { principal: `person:${CAROL}`, level: "edit" }] })).status,
    ).toBe(200);
    const c = provider(CAROL, pageId, false);
    c.p.connect();
    await until(c.p, (s) => s.status === "live" && !s.readOnly);
    const key = readFileSync(`${STACK}/keys/${CAROL}.key`, "utf8").trim();
    const mine = (await call(CAROL, "GET", "/api/v1/api-keys?limit=100")).json.items as { id: string; prefix: string; revoked_at?: string | null }[];
    const k = mine.find((x) => !x.revoked_at && key.startsWith(x.prefix));
    expect((await call(CAROL, "POST", `/api/v1/api-keys/${k!.id}/revoke`)).status).toBe(200);
    await until(c.p, (s) => s.gone !== null);
    c.p.nudge();
    c.p.setVisible(true);
    await sleep(5000);
    note(`4401: gone ${c.p.current.gone}, readOnly ${c.p.current.readOnly}, attempts ${c.f.counter.n} in 5 s (nudge+visible)`);
    expect(c.p.current).toMatchObject({ gone: 4401, readOnly: true, status: "gone" });
    expect(c.f.counter.n).toBe(1);
    c.p.destroy();
  }, 90_000);

  it("4404: the page goes to the trash: read-only, no retries", async () => {
    const a = provider(ALICE, pageId, false);
    a.p.connect();
    await until(a.p, (s) => s.status === "live" && !s.readOnly);
    expect((await call("dev", "DELETE", `/pages/${pageId}`)).status).toBe(200);
    await until(a.p, (s) => s.gone !== null);
    await sleep(3000);
    note(`4404: gone ${a.p.current.gone}, readOnly ${a.p.current.readOnly}, attempts ${a.f.counter.n}`);
    expect(a.p.current).toMatchObject({ gone: 4404, readOnly: true });
    expect(a.f.counter.n).toBe(1);
    a.p.destroy();
  }, 60_000);
});
