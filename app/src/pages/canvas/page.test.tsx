import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { offerJoin } from "../../shell/deepLink";
import type { CanvasApi, CanvasInfo, Invite, Member, Person } from "./api";
import { JoinView, joinFlow } from "./JoinView";
import { COPY_FAILED, SharePanel } from "./SharePanel";
import { SHIM_TAG, type CopperCanvasApi } from "./canvasHost";

const mem = vi.hoisted(() => new Map<string, unknown>());
vi.mock("../../omega/store", () => ({
  store: {
    get: async (k: string) => mem.get(k),
    set: async (k: string, v: unknown) => void mem.set(k, structuredClone(v)),
    delete: async (k: string) => void mem.delete(k),
    keys: async (p: string) => [...mem.keys()].filter((k) => k.startsWith(p)),
  },
}));

// The Omegastar API as Rust would answer it (omega/connect.ts request → omegastar_request).
const server = vi.hoisted(() => ({ routes: new Map<string, (body: unknown) => unknown>(), calls: [] as string[] }));
vi.mock("../../omega/connect", () => ({
  request: async (_svc: string, method: string, path: string, body?: unknown) => {
    const key = `${method} ${path.split("?")[0]}`;
    server.calls.push(key);
    const route = server.routes.get(key);
    if (!route) throw { status: 404, code: "not_found", message: `no route ${key}`, hint: "" };
    return { status: 200, body: route(body), contentType: "application/json", ms: 1 };
  },
}));

const tauri = vi.hoisted(() => ({ invoke: [] as [string, Record<string, unknown>][], emit: null as null | ((e: { payload: unknown }) => void) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: async (cmd: string, args: Record<string, unknown>) => void tauri.invoke.push([cmd, args]) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: async (_: string, fn: (e: { payload: unknown }) => void) => ((tauri.emit = fn), () => {}) }));

// The desktop app relays rooms through Rust; the web app opens the browser's own WebSocket.
const plat = vi.hoisted(() => ({ desktop: true }));
vi.mock("../../omega", async (orig) => {
  const real = await orig<typeof import("../../omega")>();
  return { ...real, get isDesktop() { return plat.desktop; } };
});

const clip = vi.hoisted(() => ({ ok: true, texts: [] as string[] }));
vi.mock("../../shell/share/copy", async (orig) => ({
  ...(await orig<typeof import("../../shell/share/copy")>()),
  writeClipboard: async (t: string) => (clip.texts.push(t), clip.ok),
}));

const ME = "0190a000-0000-7000-8000-000000000001";
vi.mock("./identity", () => ({
  useCanvasIdentity: () => ({ signedIn: true, me: { id: ME, name: "Me", color: "#000" }, serverUrl: "https://omegastar.exowatt.com" }),
  stableColor: () => "#123456",
}));

const C1 = "0190a000-0000-7000-8000-0000000000c1";
const C2 = "0190a000-0000-7000-8000-0000000000c2";
const NEW = "0190a000-0000-7000-8000-0000000000c3";
const TOKEN = "Ab3_-xYz0123456789abcdefghijklmnopqrstuvwxy";

const canvas = (id: string, name: string, role: "owner" | "editor", extra: Partial<CanvasInfo> = {}): CanvasInfo => ({
  id, name, kind: "shared", role, owner: { id: role === "owner" ? ME : "o", email: "o@x", display_name: role === "owner" ? "Me" : "Olga" },
  member_count: 2, created_at: "2026-08-01T00:00:00Z", updated_at: "2026-08-02T00:00:00Z", app_url: `https://omegastar.exowatt.com/c/${id}`, ...extra,
});

function props(params: Record<string, string> = {}) {
  return {
    tab: { id: "t-9", page: { kind: "canvas", params }, title: "Canvas", parent: null, createdAt: "", lastSeen: "" },
    space: { id: "dodo", name: "Dodo", icon: "bot", color: "purple" as const, lifecycle: null, pinned: [], tabs: [], activeTab: null, split: null, bookmarks: [] },
    setParams: vi.fn(),
    setTitle: vi.fn(),
    open: vi.fn(),
    visible: true,
  };
}

beforeEach(() => {
  server.routes.clear();
  server.calls.length = 0;
  server.routes.set("GET /api/v1/canvases/invites", () => ({ items: [], next_cursor: null }));
});

afterEach(() => {
  cleanup();
  mem.clear();
  plat.desktop = true;
});

describe("the canvas list", () => {
  it("shows my canvases and the ones shared with me, and opens a new one in this tab", async () => {
    server.routes.set("GET /api/v1/canvases", () => ({
      items: [canvas(C1, "Launch plan", "owner"), canvas(C2, "Site walk", "editor"), canvas("p", "Personal", "owner", { kind: "personal", member_count: 1 })],
      next_cursor: null,
    }));
    server.routes.set("POST /api/v1/canvases", (b) => canvas(NEW, (b as { name: string }).name, "owner"));
    const { default: CanvasPage } = await import("./CanvasPage");
    const p = props();
    render(<CanvasPage {...p} />);
    await screen.findByText("Launch plan");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Canvases");
    // Two groups, Mine and Shared: Mine opens, Shared waits closed until it's opened.
    expect(screen.getByRole("button", { name: /^Your canvases\s*2/ }).getAttribute("aria-expanded")).toBe("true");
    const sharedGroup = screen.getByRole("button", { name: /^Shared with you\s*1/ });
    expect(sharedGroup.getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByText("My scratchpad")).toBeTruthy();
    expect(screen.getByText(/^Only you · edited/)).toBeTruthy();
    expect(screen.queryByText("Site walk")).toBeNull();
    fireEvent.click(sharedGroup);
    expect(screen.getByText(/^Olga's · edited/)).toBeTruthy();
    // Whose it is and who's on it, on hover.
    expect(screen.getByText("Site walk").closest("button")?.getAttribute("title")).toMatch(/^Olga's · 2 people · edited/);
    expect(document.body.textContent).not.toMatch(/\d{4}-\d{2}-\d{2}T/);

    fireEvent.click(screen.getByRole("button", { name: /New canvas/ }));
    fireEvent.change(screen.getByLabelText("New canvas name"), { target: { value: "Retro" } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(p.setParams).toHaveBeenCalledWith({ canvas: NEW, local: "", join: "" }));

    fireEvent.click(screen.getByText("Site walk"));
    expect(p.setParams).toHaveBeenLastCalledWith({ canvas: C2, local: "", join: "" });
  });

  it("offers this tab's old local board for upload, then opens the new canvas", async () => {
    mem.set("canvas/t-9", { v: 1, snapshot: "SNAP", updates: ["u1"] });
    server.routes.set("GET /api/v1/canvases", () => ({ items: [], next_cursor: null }));
    server.routes.set("POST /api/v1/canvases", (b) => canvas(NEW, (b as { name: string }).name, "owner"));
    const { default: CanvasPage } = await import("./CanvasPage");
    const p = props();
    render(<CanvasPage {...p} />);
    fireEvent.click(await screen.findByRole("button", { name: /1 older board on this computer/ }));
    await screen.findByText("This window's board");
    fireEvent.click(screen.getByRole("button", { name: /Move to Omega Star/ }));
    await waitFor(() => expect(p.setParams).toHaveBeenCalledWith({ canvas: NEW, local: "", join: "" }));
    expect(mem.get(`canvas/os/${NEW}`)).toEqual({ v: 1, snapshot: "SNAP", updates: ["u1"], pending: 2 });
    expect(mem.get("canvas/t-9")).toEqual({ v: 1, snapshot: "SNAP", updates: ["u1"] });
  });
});

describe("joining through a share link", () => {
  const preview = { canvas_id: C2, name: "Site walk", owner: { id: "o", display_name: "Olga" }, role: "editor", member: false, app_url: "" };

  it("previews, joins once confirmed, then opens the canvas", async () => {
    server.routes.set(`GET /api/v1/canvases/links/${TOKEN}`, () => preview);
    server.routes.set(`POST /api/v1/canvases/links/${TOKEN}/join`, () => canvas(C2, "Site walk", "editor"));
    const { default: CanvasPage } = await import("./CanvasPage");
    const p = props({ join: offerJoin(TOKEN) });
    render(<CanvasPage {...p} />);
    await screen.findByText("Site walk");
    expect(screen.getByText("Olga invited you to edit")).toBeTruthy();
    expect(server.calls).not.toContain(`POST /api/v1/canvases/links/${TOKEN}/join`);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Join canvas" })));
    await waitFor(() => expect(p.setParams).toHaveBeenCalledWith({ canvas: C2, local: "", join: "" }));
    expect(server.calls).toContain(`POST /api/v1/canvases/links/${TOKEN}/join`);
  });

  it("opens straight away for a member, and explains a dead link", async () => {
    const api = { preview: vi.fn(async () => ({ ...preview, member: true })), join: vi.fn() } as unknown as CanvasApi;
    const onJoined = vi.fn();
    render(<JoinView api={api} token={TOKEN} onJoined={onJoined} onCancel={() => {}} />);
    await waitFor(() => expect(onJoined).toHaveBeenCalledWith(C2));
    expect(api.join).not.toHaveBeenCalled();
    cleanup();
    const gone = { preview: vi.fn(async () => Promise.reject({ status: 404, code: "link_not_found", message: "share link not found", hint: "call canvas_links_create" })) } as unknown as CanvasApi;
    render(<JoinView api={gone} token={TOKEN} onJoined={onJoined} onCancel={() => {}} />);
    await screen.findByText("This link has expired or was turned off");
    expect(screen.getByText("Ask whoever sent it for a new one.")).toBeTruthy();
    expect(document.body.textContent).not.toContain("canvas_links_create");
    cleanup();
    render(<JoinView api={gone} token={null} onJoined={onJoined} onCancel={() => {}} />);
    await screen.findByText("Open the link again from the message you got it in.");
  });

  it("joinFlow skips the join call for members", async () => {
    const api = { join: vi.fn(async () => canvas(C2, "x", "editor")) } as unknown as CanvasApi;
    expect(await joinFlow(api, TOKEN, { ...preview, member: true })).toBe(C2);
    expect(await joinFlow(api, TOKEN, preview)).toBe(C2);
    expect(api.join).toHaveBeenCalledTimes(1);
  });
});

describe("the people panel", () => {
  const ADA = "0190a000-0000-7000-8000-000000000002";
  const BOB = "0190a000-0000-7000-8000-000000000003";
  const person = (id: string, name: string, email: string): Person => ({ person_id: id, email, name, title: "Engineer", department: "Controls", photo_url: null, last_sso_at: "" });
  const members: Member[] = [
    { user_id: ME, email: "me@exowatt.com", display_name: "Me", role: "owner", added_at: "" },
    { user_id: BOB, email: "bob@exowatt.com", display_name: "Bob", role: "editor", added_at: "" },
  ];

  function panelApi() {
    const invites: Invite[] = [];
    return {
      members: vi.fn(async () => ({ items: members, next_cursor: null })),
      invites: vi.fn(async () => ({ items: invites, next_cursor: null })),
      people: vi.fn(async () => ({ items: [person(ADA, "Ada Lovelace", "ada@exowatt.com"), person(BOB, "Bob", "bob@exowatt.com")], next_cursor: null })),
      invite: vi.fn(async () => Promise.reject({ status: 422, code: "invitee_not_signed_in", message: "Ada has not signed in to Omegastar yet", hint: "call people_search" })),
      removeMember: vi.fn(async () => ({ ok: true })),
    };
  }

  it("searches people, hides members, invites, and shows the server's refusal", async () => {
    const api = panelApi();
    const onMembers = vi.fn();
    render(
      <SharePanel
        canvas={canvas(C1, "Launch plan", "owner")}
        api={api as unknown as CanvasApi}
        meId={ME}
        tab="people"
        onTab={() => {}}
        readBoard={() => null}
        zoomTo={() => {}}
        mentions={[]}
        onRevealMention={() => {}}
        onMarkAllRead={() => {}}
        onMembers={onMembers}
        onLeft={() => {}}
        onClose={() => {}}
      />,
    );
    await screen.findByRole("heading", { name: "People with access 2" });
    expect(onMembers).toHaveBeenCalledWith(members);
    expect(screen.getByText("Owner")).toBeTruthy();
    expect(screen.getByText("Can edit")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Find people to invite"), { target: { value: "ad" } });
    await screen.findByText("Ada Lovelace");
    expect(screen.getByText("Engineer · Controls")).toBeTruthy();
    const results = screen.getByRole("list", { name: "People" });
    expect(results.textContent).not.toContain("Bob");
    fireEvent.click(screen.getByRole("button", { name: /Invite/ }));
    await waitFor(() => expect(api.invite).toHaveBeenCalledWith(C1, { person_id: ADA }));
    await screen.findByText("They haven't signed in to Omega Star yet. Ask them to sign in once, then invite them again.");
    // Removing someone asks first.
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(api.removeMember).not.toHaveBeenCalled();
    expect(screen.getByText("Remove Bob?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(api.removeMember).toHaveBeenCalledWith(C1, BOB));
  });
});

const BOARD_HTML = "<!doctype html><html><head></head><body></body></html>";

/** CanvasPage on C1 with its board's page API stubbed; `post` is a message from the board. */
async function openServerCanvas() {
  server.routes.set(`GET /api/v1/canvases/${C1}`, () => canvas(C1, "Launch plan", "owner"));
  server.routes.set(`GET /api/v1/canvases/${C1}/members`, () => ({ items: [{ user_id: ME, email: "me@x", display_name: "Me", role: "owner", added_at: "" }], next_cursor: null }));
  server.routes.set(`GET /api/v1/canvases/${C1}/invites`, () => ({ items: [], next_cursor: null }));
  server.routes.set("GET /api/v1/canvases/mentions", () => ({ items: [], next_cursor: null, unread: 0 }));
  const posted: unknown[] = [];
  server.routes.set(`POST /api/v1/canvases/${C1}/mentions`, (b) => (posted.push(b), { notified: [], skipped: [] }));
  const { default: CanvasPage } = await import("./CanvasPage");
  const p = props({ canvas: C1 });
  const { container } = render(<CanvasPage {...p} />);
  const iframe = await waitFor(() => {
    const f = container.querySelector("iframe");
    if (!f) throw new Error("no iframe yet");
    return f;
  });
  await waitFor(() => expect(p.setTitle).toHaveBeenCalledWith("Launch plan"));
  const win = iframe.contentWindow as Window & { copperCanvas?: CopperCanvasApi };
  const api = {
    init: vi.fn(), applyUpdate: vi.fn(), exportState: vi.fn(() => ""), theme: vi.fn(), setStatus: vi.fn(),
    setShare: vi.fn(), setChat: vi.fn(), wsState: vi.fn(), wsMessage: vi.fn(),
  };
  win.copperCanvas = api;
  const post = async (m: object) =>
    act(async () => {
      window.dispatchEvent(new MessageEvent("message", { data: { [SHIM_TAG]: JSON.stringify(m) }, source: win }));
      await new Promise((r) => setTimeout(r, 0));
    });
  return { api, post, posted };
}

/** A browser WebSocket the test drives. */
class FakeWs {
  static last: FakeWs | null = null;
  readyState = 0;
  binaryType = "blob";
  sent: Uint8Array[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onclose: ((e: { code: number; reason: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public url: string) {
    FakeWs.last = this;
  }
  send(f: Uint8Array) {
    this.sent.push(f);
  }
  close() {
    this.readyState = 3;
  }
}

describe("a new share link", () => {
  const LINK = `https://omegastar.exowatt.com/c/join/${TOKEN}`;
  const linkApi = () => ({
    members: vi.fn(async () => ({ items: [], next_cursor: null })),
    invites: vi.fn(async () => ({ items: [], next_cursor: null })),
    links: vi.fn(async () => ({ items: [], next_cursor: null })),
    createLink: vi.fn(async () => ({ id: "l1", token: TOKEN, canvas_id: C1, role: "editor", created_at: "", app_url: LINK })),
  });
  const panel = (api: ReturnType<typeof linkApi>) => (
    <SharePanel canvas={canvas(C1, "Launch plan", "owner")} api={api as unknown as CanvasApi} meId={ME} tab="people" onTab={() => {}} readBoard={() => null} zoomTo={() => {}} mentions={[]} onRevealMention={() => {}} onMarkAllRead={() => {}} onMembers={() => {}} onLeft={() => {}} onClose={() => {}} />
  );

  it("copies through the shared clipboard helper, and selects the link when no clipboard works", async () => {
    clip.texts = [];
    clip.ok = false;
    render(panel(linkApi()));
    fireEvent.click(await screen.findByRole("button", { name: /Create a link/ }));
    const field = (await screen.findByLabelText("Share link")) as HTMLInputElement;
    fireEvent.click(screen.getByRole("button", { name: /^Copy$/ }));
    await screen.findByText(COPY_FAILED);
    expect(clip.texts).toEqual([LINK]);
    expect(document.activeElement).toBe(field);
    clip.ok = true;
    fireEvent.click(screen.getByRole("button", { name: /^Copy$/ }));
    await screen.findByRole("button", { name: /Copied/ });
    expect(screen.queryByText(COPY_FAILED)).toBeNull();
  });
});

describe("a server canvas", () => {
  it("opens the board online as me, wires share and chat, and relays mentions", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(BOARD_HTML));
    const { api, post, posted } = await openServerCanvas();
    await post({ type: "ready" });
    await waitFor(() => expect(api.init).toHaveBeenCalled());
    expect(api.init.mock.calls[0][0]).toMatchObject({ docId: C1, kind: "shared", online: true, me: { id: ME } });
    // Omega Star's header has the one Share and the one status: the board's own Share stays hidden.
    expect(api.setShare).toHaveBeenCalledWith(null);
    expect(screen.getByRole("button", { name: /^Share/ })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toMatch(/Connecting…|Offline/);
    await waitFor(() => expect(api.setChat).toHaveBeenCalledWith(expect.objectContaining({ enabled: true, mentionsApi: true, members: [expect.objectContaining({ id: ME })] })));

    // The provider opens its bridge socket: Rust gets canvas_ws_open for this canvas.
    await post({ type: "wsOpen" });
    await waitFor(() => expect(tauri.invoke.find(([c]) => c === "canvas_ws_open")?.[1]).toMatchObject({ canvas: C1 }));
    const socket = tauri.invoke.find(([c]) => c === "canvas_ws_open")![1].socket as string;
    act(() => tauri.emit!({ payload: { socket, kind: "open" } }));
    expect(api.wsState).toHaveBeenCalledWith("open");
    act(() => tauri.emit!({ payload: { socket, kind: "closed", code: 4404, reason: "gone" } }));
    await screen.findByText(/This canvas was deleted/);
    expect(screen.getAllByText("You no longer have access").length).toBeGreaterThan(0);

    const ADA = "0190a000-0000-7000-8000-000000000002";
    await post({ type: "mention", messageId: "m1", userIds: [ADA], excerpt: "@Ada look" });
    await waitFor(() => expect(posted).toEqual([{ message_id: "m1", user_ids: [ADA], excerpt: "@Ada look" }]));

    await post({ type: "share" });
    await screen.findByRole("heading", { name: "People with access 1" });
    vi.restoreAllMocks();
  });

  it("in the web app: the room is the browser's own WebSocket on this origin, and a refused upgrade reads as the desktop's close", async () => {
    plat.desktop = false;
    tauri.invoke.length = 0;
    vi.stubGlobal("WebSocket", FakeWs);
    const probe = vi.fn(async () => new Response(JSON.stringify({ error: { code: "not_found" } }), { status: 404 }));
    vi.spyOn(globalThis, "fetch").mockImplementation(async (u) => (String(u).endsWith("/ws") ? probe() : new Response(BOARD_HTML)));
    const { api, post } = await openServerCanvas();
    await post({ type: "ready" });
    await waitFor(() => expect(api.init).toHaveBeenCalled());
    expect(api.init.mock.calls[0][0]).toMatchObject({ docId: C1, kind: "shared", online: true, me: { id: ME } });

    await post({ type: "wsOpen" });
    const ws = FakeWs.last!;
    expect(ws.url).toBe(`ws://${location.host}/api/v1/canvases/${C1}/ws`);
    expect(ws.binaryType).toBe("arraybuffer");
    expect(tauri.invoke.some(([c]) => c === "canvas_ws_open")).toBe(false);
    act(() => ((ws.readyState = 1), ws.onopen!()));
    expect(api.wsState).toHaveBeenCalledWith("open");
    await post({ type: "ws", b64: "AAE=" });
    expect([...ws.sent[0]]).toEqual([0, 1]);
    act(() => ws.onmessage!({ data: new Uint8Array([1, 2]).buffer }));
    expect(api.wsMessage).toHaveBeenCalledWith("AQI=");
    act(() => ws.onclose!({ code: 1006, reason: "" }));
    await waitFor(() => expect(api.wsState).toHaveBeenCalledWith("closed"));
    expect(probe).not.toHaveBeenCalled();

    // A reconnect the server refuses: the browser only says 1006, the room's GET says why.
    await post({ type: "wsOpen" });
    act(() => FakeWs.last!.onclose!({ code: 1006, reason: "" }));
    await screen.findByText(/This canvas was deleted/);
    expect(probe).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
});
