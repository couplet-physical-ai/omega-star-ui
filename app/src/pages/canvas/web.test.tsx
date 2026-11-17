// The web app (/app/, signed in by the SSO cookie): the same Canvas as the desktop app, not a local board
// that sends shared links to the desktop app.
import { cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../omega/platform", async (orig) => ({ ...(await orig<typeof import("../../omega/platform")>()), isWebDeploy: true }));

const mem = vi.hoisted(() => new Map<string, unknown>());
vi.mock("../../omega/store", () => ({
  store: {
    get: async (k: string) => mem.get(k),
    set: async (k: string, v: unknown) => void mem.set(k, structuredClone(v)),
    delete: async (k: string) => void mem.delete(k),
    keys: async (p: string) => [...mem.keys()].filter((k) => k.startsWith(p)),
  },
}));

const ME = "0190A000-0000-7000-8000-000000000001";
const os = vi.hoisted(() => ({ status: { signedIn: true, serverUrl: "", account: { email: "ada@exowatt.com", name: "Ada", personId: "0190A000-0000-7000-8000-000000000001" } } as Record<string, unknown> }));
vi.mock("../../omega/data/hooks", () => ({ useOsStatus: () => os.status }));

const calls = vi.hoisted(() => [] as string[]);
vi.mock("../../omega/connect", () => ({
  request: async (_svc: string, method: string, path: string) => {
    calls.push(`${method} ${path.split("?")[0]}`);
    if (path === "/api/v1/canvases/0190a000-0000-7000-8000-0000000000c1") return { status: 200, body: { id: C1, name: "Launch plan", kind: "shared", role: "owner", owner: { id: ME, email: "", display_name: "Ada" }, member_count: 1, created_at: "", updated_at: "", app_url: "" } };
    return { status: 200, body: { items: [], next_cursor: null, unread: 0 } };
  },
  asConnectError: (e: unknown) => e,
}));

import CanvasPage from "./CanvasPage";
import { reachesServer, stableColor, useCanvasIdentity } from "./identity";

const C1 = "0190a000-0000-7000-8000-0000000000c1";
const props = (params: Record<string, string>) => ({
  tab: { id: "t-1", page: { kind: "canvas", params }, title: "Canvas", parent: null, createdAt: "", lastSeen: "" },
  space: { id: "dodo", name: "Dodo", icon: "bot", color: "purple" as const, lifecycle: null, pinned: [], tabs: [], activeTab: null, split: null, bookmarks: [] },
  setParams: vi.fn(),
  setTitle: vi.fn(),
  open: vi.fn(),
  visible: true,
});

afterEach(() => {
  cleanup();
  calls.length = 0;
});

describe("the canvas identity in the web app", () => {
  it("is the SSO sign-in, shaped as on the desktop: lower-cased person id, name, presence colour, this origin", () => {
    const { result } = renderHook(() => useCanvasIdentity());
    const id = ME.toLowerCase();
    expect(result.current).toEqual({ signedIn: true, me: { id, name: "Ada", color: stableColor(id) }, serverUrl: location.origin });
  });

  it("only builds that reach the server have one", () => {
    expect(reachesServer(true, false)).toBe(true);
    expect(reachesServer(false, true)).toBe(true);
    expect(reachesServer(false, false)).toBe(false);
  });
});

describe("CanvasPage in the web app", () => {
  it("opens a shared canvas link here instead of sending it to the desktop app", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("<!doctype html><html><head></head><body></body></html>"));
    const p = props({ canvas: C1 });
    render(<CanvasPage {...p} />);
    await waitFor(() => expect(p.setTitle).toHaveBeenCalledWith("Launch plan"));
    expect(calls).toContain(`GET /api/v1/canvases/${C1}`);
    expect(document.body.textContent).not.toMatch(/desktop app/);
    expect(screen.getByRole("button", { name: "Share" })).toBeTruthy();
    vi.restoreAllMocks();
  });

  it("shows the canvas list (personal and shared), not a local board", async () => {
    render(<CanvasPage {...props({})} />);
    await screen.findByRole("heading", { name: "Canvases" });
    expect(calls).toContain("GET /api/v1/canvases");
    expect(screen.getByRole("button", { name: /New canvas/ })).toBeTruthy();
  });
});
