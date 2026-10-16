import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CanvasLog,
  createCanvasHost,
  injectHostShim,
  normalizeDoc,
  shimMessage,
  SHIM_TAG,
  type BlobStore,
  type CopperCanvasApi,
} from "./canvasHost";

const mem = vi.hoisted(() => new Map<string, unknown>());
vi.mock("../../omega/store", () => ({
  store: {
    get: async (k: string) => mem.get(k),
    set: async (k: string, v: unknown) => void mem.set(k, structuredClone(v)),
    delete: async (k: string) => void mem.delete(k),
    keys: async () => [...mem.keys()],
  },
}));

function memStore(): BlobStore & { data: Map<string, unknown>; writes: number } {
  const data = new Map<string, unknown>();
  const s = {
    data,
    writes: 0,
    get: async <T,>(k: string) => data.get(k) as T | undefined,
    set: async (k: string, v: unknown) => {
      s.writes++;
      data.set(k, structuredClone(v));
    },
  };
  return s;
}

function fakeApi(state = "SNAP") {
  const api = {
    init: vi.fn(),
    applyUpdate: vi.fn(),
    exportState: vi.fn(() => state),
    theme: vi.fn(),
    setStatus: vi.fn(),
  } satisfies CopperCanvasApi;
  return api;
}

describe("injectHostShim", () => {
  const html = `<!doctype html><html><head><meta charset="UTF-8"><script type="module">ready()</script></head><body></body></html>`;

  it("puts the handler before the page's own scripts", () => {
    const out = injectHostShim(html);
    const shim = out.indexOf("window.webkit=");
    expect(shim).toBeGreaterThan(out.indexOf("<head>"));
    expect(shim).toBeLessThan(out.indexOf('<script type="module">'));
    expect(out).toContain("messageHandlers:{canvas:");
  });

  it("defines a handler that forwards to the parent", () => {
    const out = injectHostShim(html);
    const code = /<script>([\s\S]*?)<\/script>/.exec(out)![1];
    const posted: unknown[] = [];
    const win: Record<string, unknown> = { parent: { postMessage: (m: unknown) => posted.push(m) } };
    new Function("window", code)(win);
    (win.webkit as { messageHandlers: { canvas: { postMessage(j: string): void } } }).messageHandlers.canvas.postMessage(
      '{"type":"ready"}',
    );
    expect(posted).toEqual([{ [SHIM_TAG]: '{"type":"ready"}' }]);
    expect(shimMessage(posted[0])).toBe('{"type":"ready"}');
    expect(shimMessage({ other: 1 })).toBeNull();
    expect(shimMessage("x")).toBeNull();
  });

  it("works on the real canvas.html", async () => {
    const real = (await import("../../../public/canvas.html?raw")).default;
    const out = injectHostShim(real);
    expect(out.indexOf("window.webkit=")).toBeLessThan(out.indexOf('<script type="module"'));
    // The page's CSP must allow the inline shim.
    expect(real).toMatch(/script-src[^;]*'unsafe-inline'/);
  });
});

describe("CanvasLog", () => {
  it("normalises whatever was stored", () => {
    expect(normalizeDoc(null)).toEqual({ v: 1, snapshot: null, updates: [] });
    expect(normalizeDoc({ snapshot: "S", updates: ["a", 3, "", "b"] })).toEqual({ v: 1, snapshot: "S", updates: ["a", "b"] });
  });

  it("appends in order, coalesces writes, and compacts", async () => {
    const s = memStore();
    const log = new CanvasLog(s, "canvas/t-1", { maxUpdates: 3 });
    await log.load();
    expect(log.append("u1")).toBe(false);
    expect(log.append("u2")).toBe(false);
    await log.flush();
    expect(s.data.get("canvas/t-1")).toEqual({ v: 1, snapshot: null, updates: ["u1", "u2"] });
    expect(s.writes).toBeLessThanOrEqual(2);
    expect(log.append("u3")).toBe(true);
    log.compact("SNAP");
    await log.flush();
    expect(s.data.get("canvas/t-1")).toEqual({ v: 1, snapshot: "SNAP", updates: [] });
    log.append("u4");
    await log.flush();
    const again = new CanvasLog(s, "canvas/t-1");
    expect(await again.load()).toEqual({ v: 1, snapshot: "SNAP", updates: ["u4"] });
  });

  it("compacts on size too", async () => {
    const log = new CanvasLog(memStore(), "k", { maxChars: 10 });
    await log.load();
    expect(log.append("12345")).toBe(false);
    expect(log.append("67890")).toBe(true);
  });
});

describe("createCanvasHost", () => {
  it("answers ready with a local init, replays the log, then compacts it", async () => {
    const s = memStore();
    s.data.set("canvas/t-1", { v: 1, snapshot: "S0", updates: ["u1", "u2"] });
    const log = new CanvasLog(s, "canvas/t-1");
    const api = fakeApi("S1");
    const onReady = vi.fn();
    const host = createCanvasHost({ api: () => api, log, docId: "t-1", name: "Canvas", onReady }, log.load());
    await host.handle(JSON.stringify({ type: "ready", version: "1.0.0" }));
    expect(api.init).toHaveBeenCalledWith({
      docId: "t-1",
      name: "Canvas",
      kind: "local",
      me: { id: "local-user", name: "You", color: "#FF7212" },
      state: "S0",
      online: false,
      readOnly: false,
    });
    expect(api.applyUpdate.mock.calls.map((c) => c[0])).toEqual(["u1", "u2"]);
    expect(api.theme).toHaveBeenCalledWith("light"); // the app theme resolved on <html> (light when unset)
    expect(onReady).toHaveBeenCalled();
    await log.flush();
    expect(s.data.get("canvas/t-1")).toEqual({ v: 1, snapshot: "S1", updates: [] });
  });

  it("logs updates and routes links", async () => {
    const log = new CanvasLog(memStore(), "k");
    const onOpenUrl = vi.fn();
    const api = fakeApi();
    const host = createCanvasHost({ api: () => api, log, docId: "k", name: "C", onOpenUrl }, log.load());
    await host.handle('{"type":"ready","version":"1.0.0"}');
    host.handle('{"type":"update","b64":"AAA"}');
    host.handle('{"type":"openUrl","url":"https://example.com"}');
    host.handle("not json");
    host.handle('{"type":"wsOpen","url":"wss://x"}');
    expect(log.doc.updates).toEqual(["AAA"]);
    expect(onOpenUrl).toHaveBeenCalledWith("https://example.com");
  });

  it("waits for the store before answering ready", async () => {
    let release!: () => void;
    const loaded = new Promise<void>((r) => (release = r));
    const api = fakeApi();
    const host = createCanvasHost({ api: () => api, log: new CanvasLog(memStore(), "k"), docId: "k", name: "C" }, loaded);
    const p = host.handle('{"type":"ready"}');
    await Promise.resolve();
    expect(api.init).not.toHaveBeenCalled();
    release();
    await p;
    expect(api.init).toHaveBeenCalledTimes(1);
  });
});

describe("CanvasPage", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    mem.clear();
  });

  it("loads canvas.html with the shim and answers the page's ready", async () => {
    mem.set("canvas/t-9", { v: 1, snapshot: "STORED", updates: [] });
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("<!doctype html><html><head></head><body><div id=root></div></body></html>"),
    );
    const { default: CanvasPage } = await import("./CanvasPage");
    const props = {
      tab: { id: "t-9", page: { kind: "canvas" }, title: "Canvas", parent: null, createdAt: "", lastSeen: "" },
      space: { id: "dodo", name: "Dodo", icon: "bot", color: "purple" as const, lifecycle: null, pinned: [], tabs: [], activeTab: null, split: null, bookmarks: [] },
      setParams: vi.fn(),
      setTitle: vi.fn(),
      open: vi.fn(),
      visible: true,
    };
    const { container, findByText } = render(<CanvasPage {...props} />);
    await findByText("Opening the canvas…");
    const iframe = await waitFor(() => {
      const f = container.querySelector("iframe");
      if (!f) throw new Error("no iframe yet");
      return f;
    });
    expect(iframe.getAttribute("srcdoc")).toContain("messageHandlers:{canvas:");

    // Stand in for the page: give its window the API and post "ready" through the shim's channel.
    const win = iframe.contentWindow as Window & { copperCanvas?: CopperCanvasApi };
    const api = fakeApi();
    win.copperCanvas = api;
    await act(async () => {
      window.dispatchEvent(new MessageEvent("message", { data: { [SHIM_TAG]: '{"type":"ready","version":"1.0.0"}' }, source: win }));
      await new Promise((r) => setTimeout(r, 0));
    });
    await waitFor(() => expect(api.init).toHaveBeenCalled());
    expect(api.init.mock.calls[0][0]).toMatchObject({ docId: "t-9", kind: "local", state: "STORED", online: false });
    await waitFor(() => expect(iframe.dataset.ready).toBe("true"));

    // An edit on the board lands in the store.
    await act(async () => {
      window.dispatchEvent(new MessageEvent("message", { data: { [SHIM_TAG]: '{"type":"update","b64":"U1"}' }, source: win }));
      await new Promise((r) => setTimeout(r, 0));
    });
    await waitFor(() => expect(mem.get("canvas/t-9")).toEqual({ v: 1, snapshot: "STORED", updates: ["U1"] }));
  });
});
