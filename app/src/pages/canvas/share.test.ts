import { describe, expect, it, vi } from "vitest";
import type { Invite, Member, Mention, Person } from "./api";
import { CanvasLog, normalizeDoc, type BlobStore } from "./canvasHost";
import { chatConfig, chatMembers, mentionBody, mentionIdsFor, readMark } from "./chat";
import { checklistSummaries } from "./checklists";
import { stableColor } from "./identity";
import { finishMigration, isLocalKey, localBoards, migratingKey, pendingMigration, readIds, serverKey, startMigration, verifyUpload } from "./migrate";
import { alreadyIn, initials, pickable, searchable, subtitle } from "./people";
import { browserSocket, createSender, dispatch, refusal, roomUrl, tauriSocket } from "./socket";
import { statusMode, TERMINAL, TOO_MANY } from "./room";
import { routeLink, webCanvasLink } from "./links";
import { joinToken } from "../../shell/deepLink";

const events = vi.hoisted(() => ({ fn: null as null | ((e: { payload: unknown }) => void) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: async (_: string, fn: (e: { payload: unknown }) => void) => ((events.fn = fn), () => {}) }));

const ME = "0190a000-0000-7000-8000-000000000001";
const ADA = "0190a000-0000-7000-8000-000000000002";
const BOB = "0190a000-0000-7000-8000-000000000003";
const CY = "0190a000-0000-7000-8000-000000000004";
const DEE = "0190a000-0000-7000-8000-000000000005";

const person = (id: string, name: string, email: string, extra: Partial<Person> = {}): Person => ({
  person_id: id, email, name, title: null, department: null, photo_url: null, last_sso_at: "2026-08-01T00:00:00Z", ...extra,
});
const member = (id: string, email: string, role: "owner" | "editor" = "editor"): Member => ({ user_id: id, email, display_name: email, role, added_at: "" });
const invite = (email: string, inviteeId: string | null, status: Invite["status"] = "pending"): Invite => ({
  id: `i-${email}`, canvas_id: "c", canvas_name: "C", email, status, invited_by: null,
  invitee: inviteeId ? { id: inviteeId, email, display_name: email } : null, created_at: "", nudged_at: null,
});

describe("the people picker", () => {
  const results = [
    person(ME, "Me Myself", "me@exowatt.com"),
    person(ADA, "Ada Lovelace", "ada@exowatt.com", { title: "Engineer", department: "Controls" }),
    person(BOB, "Bob", "bob@exowatt.com"),
    person(CY, "Cy", "cy@exowatt.com"),
    person(DEE, "Dee", "dee@exowatt.com"),
    person(ADA.toUpperCase(), "Ada again", "ada@exowatt.com"),
  ];
  const ctx = { meId: ME, members: [member(ME, "me@exowatt.com", "owner"), member(BOB, "BOB@exowatt.com")], invites: [invite("cy@exowatt.com", CY), invite("dee@exowatt.com", DEE, "declined")] };

  it("offers only people not on the canvas, not invited and not me, once each", () => {
    expect(pickable(results, ctx).map((p) => p.name)).toEqual(["Ada Lovelace", "Dee"]);
  });

  it("matches members and invites by id or email, in any case", () => {
    expect(alreadyIn(person(BOB.toUpperCase(), "B", "x@y.z"), ctx)).toBe(true);
    expect(alreadyIn(person("other", "B", "bob@exowatt.com"), ctx)).toBe(true);
    expect(alreadyIn(person("other", "C", "CY@exowatt.com"), ctx)).toBe(true);
    expect(alreadyIn(person("other", "D", "dee@exowatt.com"), ctx)).toBe(false); // a declined invite can be re-sent
  });

  it("shows Bingo's title and department, else the email; initials for a missing photo", () => {
    expect(subtitle(results[1])).toBe("Engineer · Controls");
    expect(subtitle(results[2])).toBe("bob@exowatt.com");
    expect(initials("Ada  Lovelace")).toBe("AL");
    expect(initials("cher")).toBe("C");
    expect(initials("")).toBe("?");
    expect(searchable(" a ")).toBe(false);
    expect(searchable("ad")).toBe(true);
  });
});

function memStore() {
  const data = new Map<string, unknown>();
  return {
    data,
    get: async <T,>(k: string) => data.get(k) as T | undefined,
    set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)),
    delete: async (k: string) => void data.delete(k),
    keys: async (prefix: string) => [...data.keys()].filter((k) => k.startsWith(prefix)),
  };
}

describe("uploading a local board", () => {
  const created = { id: "0190a000-0000-7000-8000-00000000c0de", name: "Plan" };

  it("finds the local boards that have something on them", async () => {
    const s = memStore();
    s.data.set("canvas/t-1", { v: 1, snapshot: "S", updates: [] });
    s.data.set("canvas/t-2", { v: 1, snapshot: null, updates: [] });
    s.data.set("canvas/t-3", { v: 1, snapshot: null, updates: ["u"], migratedTo: "x" });
    s.data.set(serverKey("abc"), { v: 1, snapshot: "S", updates: [] });
    s.data.set(migratingKey("abc"), { from: "canvas/t-1" });
    expect((await localBoards(s)).map((b) => b.key)).toEqual(["canvas/t-1", "canvas/t-3"]);
    expect(isLocalKey("canvas/os/abc")).toBe(false);
  });

  it("creates the canvas and seeds its cache with everything, keeping the local copy", async () => {
    const s = memStore();
    s.data.set("canvas/t-1", { v: 1, snapshot: "SNAP", updates: ["u1", "u2"] });
    const api = { create: vi.fn(async () => created) };
    expect(await startMigration(api as never, s, "canvas/t-1", "  Plan ")).toBe(created);
    expect(api.create).toHaveBeenCalledWith("Plan");
    expect(s.data.get(serverKey(created.id))).toEqual({ v: 1, snapshot: "SNAP", updates: ["u1", "u2"], pending: 3 });
    expect(s.data.get("canvas/t-1")).toEqual({ v: 1, snapshot: "SNAP", updates: ["u1", "u2"] });
    expect(await pendingMigration(s, created.id)).toMatchObject({ from: "canvas/t-1" });
  });

  it("refuses an empty or already uploaded board", async () => {
    const s = memStore();
    s.data.set("canvas/t-2", { v: 1, snapshot: "S", updates: [], migratedTo: "x" });
    const api = { create: vi.fn() };
    await expect(startMigration(api as never, s, "canvas/t-1", "x")).rejects.toThrow(/empty/);
    await expect(startMigration(api as never, s, "canvas/t-2", "x")).rejects.toThrow(/already/);
    expect(api.create).not.toHaveBeenCalled();
  });

  it("waits until the server reads back every shape the board has", async () => {
    const local = JSON.stringify({ shapes: [{ id: "a" }, { id: "b" }] });
    const answers = [{ shapes: [{ id: "a" }] }, { shapes: [{ id: "a" }, { id: "b" }, { id: "c" }] }];
    const serverRead = vi.fn(async () => answers.shift());
    expect(await verifyUpload({ localRead: () => local, serverRead, sleep: async () => {} })).toBe(true);
    expect(serverRead).toHaveBeenCalledTimes(2);
    expect(await verifyUpload({ localRead: () => local, serverRead: async () => ({ shapes: [] }), sleep: async () => {}, tries: 3 })).toBe(false);
    expect(readIds("not json")).toEqual(new Set());
  });

  it("marks the local board once uploaded, through the log a tab may still hold", async () => {
    const s = memStore();
    s.data.set("canvas/t-1", { v: 1, snapshot: "SNAP", updates: ["u1"] });
    s.data.set(migratingKey(created.id), { from: "canvas/t-1", at: 1 });
    await finishMigration(s, created.id, { from: "canvas/t-1", at: 1 });
    expect(s.data.get("canvas/t-1")).toEqual({ v: 1, snapshot: "SNAP", updates: ["u1"], migratedTo: created.id });
    expect(s.data.has(migratingKey(created.id))).toBe(false);
    expect(normalizeDoc(s.data.get("canvas/t-1")).migratedTo).toBe(created.id);
  });
});

describe("chat", () => {
  const mention = (id: string, messageId: string): Mention => ({
    id, canvas: { id: "c", name: "C" }, from: { id: ADA, email: "ada@x", display_name: "Ada" }, message_id: messageId, excerpt: "", created_at: "", read_at: null,
  });

  it("gives the board members with Copper's colours, and chat only on shared canvases", () => {
    const m = chatMembers([member(ADA.toUpperCase(), "ada@exowatt.com", "owner")]);
    expect(m).toEqual([{ id: ADA, name: "ada@exowatt.com", email: "ada@exowatt.com", role: "owner", color: stableColor(ADA) }]);
    expect(stableColor("abc")).toBe(stableColor("ABC"));
    const read = { lastReadId: "m9", lastReadAt: 5 };
    expect(chatConfig({ shared: false, open: true, members: m, read, mentions: [] })).toEqual({ enabled: false, open: false });
    expect(chatConfig({ shared: true, open: true, members: m, read, mentions: [mention("x", "m1")] })).toEqual({
      enabled: true, open: true, mentionsApi: true, invited: [], lastReadId: "m9", lastReadAt: 5, mentioned: ["m1"], members: m,
    });
    expect(chatConfig({ shared: true, open: false, members: null, read, mentions: [] })).not.toHaveProperty("members");
  });

  it("turns the page's mention message into the server's body", () => {
    expect(mentionBody({ type: "mention", messageId: "m1", userIds: [ADA.toUpperCase(), "nope", 3], excerpt: "x".repeat(300) })).toEqual({
      message_id: "m1", user_ids: [ADA], excerpt: "x".repeat(200),
    });
    expect(mentionBody({ messageId: "m1", userIds: ["nope"] })).toBeNull();
    expect(mentionBody({ userIds: [ADA] })).toBeNull();
  });

  it("maps read chat messages to mention ids and keeps the read mark sane", () => {
    expect(mentionIdsFor(["m1", "m3"], [mention("a", "m1"), mention("b", "m2")])).toEqual(["a"]);
    expect(mentionIdsFor("m1", [mention("a", "m1")])).toEqual([]);
    const old = { lastReadId: "m0", lastReadAt: 1 };
    expect(readMark({ id: "m2", at: 9 }, old)).toEqual({ lastReadId: "m2", lastReadAt: 9 });
    expect(readMark({ id: 4, at: Number.NaN }, old)).toEqual(old);
  });
});

describe("checklists", () => {
  it("lists the board's checklists with their progress", () => {
    const read = JSON.stringify({
      shapes: [
        { id: "n1", type: "note" },
        { id: "c1", type: "checklist", title: " Launch ", rows: [{ id: "r1", label: "a", pick: "Yes" }, { id: "r2", label: "b", pick: null }], tally: { Yes: 1, No: 0 } },
        { id: "c2", type: "checklist", rows: "bad", tally: [["Yes", 0]] },
      ],
    });
    expect(checklistSummaries(read)).toEqual([
      { id: "c1", title: "Launch", rows: 2, picked: 1, tally: [["Yes", 1], ["No", 0]] },
      { id: "c2", title: "Checklist", rows: 0, picked: 0, tally: [["Yes", 0]] },
    ]);
    expect(checklistSummaries(null)).toEqual([]);
  });
});

describe("the Rust socket bridge", () => {
  it("sends frames in order, batching what queues during a call", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const invoke = vi.fn(async () => {
      await gate;
      return true;
    });
    const send = createSender("s1", invoke, Promise.resolve());
    send("a");
    await Promise.resolve();
    send("b");
    send("c");
    release();
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(2));
    expect(invoke.mock.calls).toEqual([
      ["canvas_ws_send", { socket: "s1", frames: ["a"] }],
      ["canvas_ws_send", { socket: "s1", frames: ["b", "c"] }],
    ]);
  });

  it("opens through canvas_ws_open, hears its own events, and closes", async () => {
    const invoke = vi.fn(async (_c: string, _a: Record<string, unknown>) => true);
    const h = { open: vi.fn(), message: vi.fn(), closed: vi.fn() };
    const sock = tauriSocket(invoke)(ADA, h);
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("canvas_ws_open", expect.objectContaining({ canvas: ADA })));
    const socket = invoke.mock.calls[0][1].socket as string;
    events.fn!({ payload: { socket, kind: "open" } });
    dispatch({ socket, kind: "message", b64: "AAE=" });
    dispatch({ socket: "someone-else", kind: "message", b64: "x" });
    expect(h.open).toHaveBeenCalled();
    expect(h.message.mock.calls).toEqual([["AAE="]]);
    sock.send("AQ==");
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("canvas_ws_send", { socket, frames: ["AQ=="] }));
    sock.close();
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("canvas_ws_close", { socket }));
    dispatch({ socket, kind: "closed", code: 1000 });
    expect(h.closed).not.toHaveBeenCalled(); // closed by us: nobody is listening any more
  });

  it("names the board's status the way canvas.html shows it", () => {
    expect(statusMode("shared", true)).toBe("shared-live");
    expect(statusMode("shared", false)).toBe("shared-offline");
    expect(statusMode("personal", true)).toBe("personal-synced");
    expect(statusMode("personal", false)).toBe("local");
  });
});

/** A browser WebSocket the test drives. */
class FakeWs {
  static all: FakeWs[] = [];
  readyState = 0;
  binaryType = "blob";
  sent: number[][] = [];
  closedWith: [number, string] | null = null;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onclose: ((e: { code: number; reason: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public url: string) {
    FakeWs.all.push(this);
  }
  send(f: Uint8Array) {
    this.sent.push([...f]);
  }
  close(code: number, reason: string) {
    this.closedWith = [code, reason];
  }
  opened() {
    this.readyState = 1;
    this.onopen!();
  }
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const HTTPS = { protocol: "https:", host: "omegastar.exowatt.com" };

describe("the browser's room socket (the web app)", () => {
  const open = (f = vi.fn(async () => json(400, {})), id = ADA) => {
    FakeWs.all = [];
    const h = { open: vi.fn(), message: vi.fn(), closed: vi.fn() };
    const sock = browserSocket(FakeWs as unknown as new (u: string) => WebSocket, f, HTTPS)(id, h);
    return { h, sock, f, ws: FakeWs.all[0] };
  };

  it("connects to this origin's room with binary frames, in order, queued until it opens", () => {
    expect(roomUrl(ADA, HTTPS)).toBe(`wss://omegastar.exowatt.com/api/v1/canvases/${ADA}/ws`);
    expect(roomUrl("personal", { protocol: "http:", host: "127.0.0.1:8080" })).toBe("ws://127.0.0.1:8080/api/v1/canvases/personal/ws");
    const { h, sock, ws } = open();
    expect(ws.url).toBe(`wss://omegastar.exowatt.com/api/v1/canvases/${ADA}/ws`);
    expect(ws.binaryType).toBe("arraybuffer");
    sock.send("AAE=");
    sock.send("AQI=");
    expect(ws.sent).toEqual([]);
    ws.opened();
    expect(h.open).toHaveBeenCalled();
    sock.send("Ag==");
    expect(ws.sent).toEqual([[0, 1], [1, 2], [2]]);
    ws.onmessage!({ data: new Uint8Array([0, 0, 1]).buffer });
    ws.onmessage!({ data: "a text frame" });
    expect(h.message.mock.calls).toEqual([["AAAB"]]);
  });

  it("closes quietly when we close it, and passes on the server's close once open", async () => {
    const a = open();
    a.ws.opened();
    a.sock.close();
    expect(a.ws.closedWith).toEqual([1000, "closed"]);
    a.ws.onclose!({ code: 1000, reason: "closed" });
    expect(a.h.closed).not.toHaveBeenCalled();
    const b = open();
    b.ws.opened();
    b.ws.onclose!({ code: 1006, reason: "" });
    await vi.waitFor(() => expect(b.h.closed).toHaveBeenCalledWith(1006, "the connection ended"));
    expect(b.f).not.toHaveBeenCalled();
    const c = open();
    c.ws.onclose!({ code: 4403, reason: "revoked" });
    await vi.waitFor(() => expect(c.h.closed).toHaveBeenCalledWith(4403, "revoked"));
  });

  it("reads a refused upgrade as the desktop relay does: 4000 + the status, the error code", async () => {
    const cases: [Response, [number, string]][] = [
      [json(404, { error: { code: "canvas_not_found" } }), [4404, "canvas_not_found"]],
      [json(401, { error: { code: "unauthorized" } }), [4401, "unauthorized"]],
      [json(429, { error: { code: "room_update_refused" } }), [TOO_MANY, "room_update_refused"]],
      [new Response("busy", { status: 503 }), [4503, "the server answered 503"]],
      [json(400, { error: { code: "bad_request" } }), [1006, "the connection ended"]],
    ];
    for (const [res, want] of cases) {
      const f = vi.fn(async () => res);
      const { h, ws } = open(f);
      ws.onclose!({ code: 1006, reason: "" });
      await vi.waitFor(() => expect(h.closed).toHaveBeenCalledWith(...want));
      expect(f).toHaveBeenCalledWith(`/api/v1/canvases/${ADA}/ws`, expect.objectContaining({ method: "GET", credentials: "same-origin" }));
    }
    expect(TERMINAL.has(4404) && TERMINAL.has(4401)).toBe(true);
    expect(await refusal(ADA, async () => Promise.reject(new TypeError("offline")))).toBeNull();
  });

  it("never opens anything but a canvas id or personal", async () => {
    const { h, ws } = open(undefined, "../x");
    expect(ws).toBeUndefined();
    await vi.waitFor(() => expect(h.closed).toHaveBeenCalledWith(1006, "that isn't a canvas id"));
  });
});

describe("CanvasLog", () => {
  it("drops an update it just logged (two tabs hearing the same server update)", async () => {
    const s: BlobStore = memStore();
    const log = new CanvasLog(s, "k");
    await log.load();
    log.append("u1");
    log.append("u1");
    log.append("u2");
    expect(log.doc.updates).toEqual(["u1", "u2"]);
    log.setPending(3);
    log.compact("SNAP");
    await log.flush();
    expect(await s.get("k")).toEqual({ v: 1, snapshot: "SNAP", updates: [], pending: 3 });
  });
});

describe("links clicked on a board", () => {
  const SERVER = "https://omegastar.exowatt.com";
  const C = "0190a000-0000-7000-8000-0000000000c1";
  const TOKEN = "Ab3_-xYz0123456789abcdefghijklmnopqrstuvwxy";

  it("opens our canvas links here, from the app scheme or the server's /c/ pages", () => {
    expect(routeLink(`omegastar://canvas/${C}`, SERVER)).toEqual({ page: { kind: "canvas", params: { canvas: C } } });
    expect(routeLink(`${SERVER}/c/${C}`, SERVER)).toEqual({ page: { kind: "canvas", params: { canvas: C } } });
    expect(routeLink(`${SERVER}/api/v1/canvases/${C}`, SERVER)).toEqual({ page: { kind: "app", params: { url: `${SERVER}/api/v1/canvases/${C}` } } });
    const join = routeLink(`${SERVER}/c/join/${TOKEN}`, SERVER) as unknown as { page: { params: { join: string } } };
    expect(joinToken(join.page.params.join)).toBe(TOKEN);
    expect(JSON.stringify(join)).not.toContain(TOKEN);
    expect(routeLink(`omegastar://open/ncr/${C}`, null)).toEqual({ page: { kind: "os.entity", params: { type: "ncr", id: C } } });
  });

  it("never launches Copper or a stray omegastar:// link, and treats other sites as web pages", () => {
    expect(routeLink(`copper://canvas/${C}`, SERVER)).toEqual({ blocked: true });
    expect(routeLink(`COPPER://canvas`, SERVER)).toEqual({ blocked: true });
    expect(routeLink("omegastar://canvas/not-an-id", SERVER)).toEqual({ blocked: true });
    expect(routeLink(`https://evil.example/c/${C}`, SERVER)).toEqual({ page: { kind: "app", params: { url: `https://evil.example/c/${C}` } } });
    expect(routeLink("mailto:a@exowatt.com", SERVER)).toEqual({ external: "mailto:a@exowatt.com" });
    expect(webCanvasLink(`${SERVER}/c/${C}`, "not a url")).toBeNull();
    expect(webCanvasLink(`${SERVER}/c/${C}`, null)).toBeNull();
  });
});
