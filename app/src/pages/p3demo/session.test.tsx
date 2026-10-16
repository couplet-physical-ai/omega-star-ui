import { act, cleanup, render, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setDataBackend } from "../../omega/data/client";
import { fakeData, signedInStatus, type FakeData } from "../../omega/data/fake";
import { OsError } from "../../omega/data/backend";
import { webData } from "../../omega/data/web";
import { useDemoSession, type DemoSession } from "./session";
import { CameraScanner } from "./CameraScanner";

vi.mock("jsqr", () => ({ default: vi.fn(() => null) }));

const snapshot = (patch: Partial<DemoSession> = {}): DemoSession => ({
  id: "session-a", title: "Commissioning demo", scenario: "p3-qr-demo", siteCode: "DEMO-SITE-01", generation: 1, revision: 0,
  createdAt: "2026-10-16T10:00:00Z", updatedAt: "2026-10-16T10:00:00Z", units: [], events: [], ...patch,
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const flush = () => act(async () => {});
let fake: FakeData;
const originalMediaDevices = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  localStorage.clear();
  sessionStorage.clear();
  fake = fakeData({ status: signedInStatus() });
  fake.onQuery = async () => ({ session: snapshot() });
  setDataBackend(fake);
});
afterEach(() => {
  cleanup();
  setDataBackend(null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  if (originalMediaDevices) Object.defineProperty(navigator, "mediaDevices", originalMediaDevices);
  else Reflect.deleteProperty(navigator, "mediaDevices");
  vi.useRealTimers();
});

describe("shared demo session", () => {
  it("coalesces wake events and manual refresh into one serial, abortable poll", async () => {
    const reply = deferred<{ session: DemoSession }>();
    fake.onQuery = () => reply.promise;
    const { result } = renderHook(() => useDemoSession("session-a", true));
    await act(async () => {
      window.dispatchEvent(new Event("online"));
      document.dispatchEvent(new Event("visibilitychange"));
      void result.current.refresh();
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0].opts).toMatchObject({ networkOnly: true, signal: expect.any(AbortSignal) });
    await act(async () => { reply.resolve({ session: snapshot() }); });
    expect(result.current.connected).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(fake.calls).toHaveLength(2);
  });

  it("keeps a newer reset when a prior GET arrives after the write", async () => {
    const old = deferred<{ session: DemoSession }>();
    let reads = 0;
    fake.onQuery = () => ++reads === 1 ? { session: snapshot({ revision: 4 }) } : old.promise;
    fake.onWrite = async () => ({ session: snapshot({ generation: 2, revision: 0 }) });
    const { result } = renderHook(() => useDemoSession("session-a", true));
    await flush();
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    await act(async () => { await result.current.act({ type: "reset" }); });
    await act(async () => { old.resolve({ session: snapshot({ generation: 1, revision: 99 }) }); });
    expect(result.current.session).toMatchObject({ generation: 2, revision: 0 });
  });

  it("aborts a departing session and ignores its late response", async () => {
    const old = deferred<{ session: DemoSession }>();
    fake.onQuery = (path) => path.endsWith("session-a") ? old.promise : { session: snapshot({ id: "session-b", revision: 2 }) };
    const { result, rerender } = renderHook(({ id }) => useDemoSession(id, true), { initialProps: { id: "session-a" } });
    const signal = (fake.calls[0].opts as { signal: AbortSignal }).signal;
    rerender({ id: "session-b" });
    await flush();
    expect(signal.aborted).toBe(true);
    await act(async () => { old.resolve({ session: snapshot({ revision: 99 }) }); });
    expect(result.current.session).toMatchObject({ id: "session-b", revision: 2 });
  });

  it("aborts a timed-out refresh, preserves its last state and recovers", async () => {
    let reads = 0;
    const query = fake.query;
    fake.query = async <T,>(path: Parameters<typeof query>[0], params?: Parameters<typeof query>[1], opts?: Parameters<typeof query>[2]) => {
      if (++reads !== 2) return query<T>(path, params, opts);
      return new Promise<T>((_resolve, reject) => opts?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true }));
    };
    const { result } = renderHook(() => useDemoSession("session-a", true));
    await flush();
    await act(async () => { await vi.advanceTimersByTimeAsync(13_000); });
    expect(result.current.session?.id).toBe("session-a");
    expect(result.current.connected).toBe(false);
    expect(result.current.error).toContain("timed out");
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(result.current.connected).toBe(true);
    expect(result.current.error).toBeNull();
  });

  it("refreshes a conflict without inventing an advance and rejects duplicate clicks", async () => {
    const write = deferred<{ session: DemoSession }>();
    fake.onWrite = () => write.promise;
    const { result } = renderHook(() => useDemoSession("session-a", true));
    await flush();
    let action!: Promise<DemoSession>;
    await act(async () => { action = result.current.act({ type: "scan", qr: "exowatt://P3" }); void action.catch(() => {}); });
    await expect(result.current.act({ type: "reset" })).rejects.toThrow("Wait for the current");
    const sent = fake.calls.find((c) => c.method === "POST")!;
    expect(sent.body).toMatchObject({ generation: 1, requestId: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-7/) });
    expect(sent.opts).toMatchObject({ idempotencyKey: (sent.body as { requestId: string }).requestId });
    fake.onQuery = async () => ({ session: snapshot({ revision: 2 }) });
    await act(async () => { write.reject(new OsError("Another screen advanced this unit.", 409, "stage_conflict")); await action.catch(() => {}); });
    expect(result.current.session?.revision).toBe(2);
    expect(result.current.error).toContain("Another screen advanced");
    expect(result.current.busy).toBe(false);
    expect(fake.calls.filter((c) => c.method === "POST")).toHaveLength(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(result.current.error).toContain("Another screen advanced");
  });

  it("pauses reads while hidden and resumes once without overlap", async () => {
    const visibility = vi.spyOn(document, "visibilityState", "get");
    const { result } = renderHook(() => useDemoSession("session-a", true));
    await flush();
    act(() => { visibility.mockReturnValue("hidden"); document.dispatchEvent(new Event("visibilitychange")); });
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(fake.calls).toHaveLength(1);
    expect(result.current.connected).toBe(false);
    await act(async () => { visibility.mockReturnValue("visible"); document.dispatchEvent(new Event("visibilitychange")); window.dispatchEvent(new Event("online")); });
    expect(fake.calls).toHaveLength(2);
    expect(result.current.connected).toBe(true);
  });

  it("aborts a stalled POST body and replays the exact committed reset once", async () => {
    let server = snapshot();
    let resets = 0;
    const posts: { body: { generation: number; requestId: string }; key: string | null; signal: AbortSignal }[] = [];
    const json = () => new Response(JSON.stringify({ session: server }), { headers: { "Content-Type": "application/json" } });
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit = {}) => {
      if (init.method !== "POST") return json();
      const body = JSON.parse(String(init.body)) as { generation: number; requestId: string };
      const signal = init.signal!;
      posts.push({ body, key: new Headers(init.headers).get("Idempotency-Key"), signal });
      if (posts.length > 1) return json();
      resets++;
      server = snapshot({ generation: 2 });
      return new Response(new ReadableStream({ start(stream) {
        signal.addEventListener("abort", () => stream.error(new DOMException("Aborted", "AbortError")), { once: true });
      } }), { headers: { "Content-Type": "application/json" } });
    }));
    const backend = webData("/api/v1", { deployed: true });
    vi.spyOn(backend, "status").mockResolvedValue(signedInStatus({ via: "session" }));
    setDataBackend(backend);
    const { result } = renderHook(() => useDemoSession("session-a", true));
    await flush();
    let first!: Promise<DemoSession>;
    await act(async () => { first = result.current.act({ type: "reset" }); void first.catch(() => {}); });
    await act(async () => { await vi.advanceTimersByTimeAsync(12_000); await first.catch(() => {}); });
    expect(posts[0].signal.aborted).toBe(true);
    expect(result.current.busy).toBe(false);
    expect(result.current.session?.generation).toBe(2);
    expect(result.current.error).toContain("outcome is not yet confirmed");
    await act(async () => { await result.current.act({ type: "reset" }); });
    expect(posts).toHaveLength(2);
    expect(posts[1].body).toEqual(posts[0].body);
    expect(posts[1].key).toBe(posts[0].key);
    expect(posts[1].body.generation).toBe(1);
    expect(resets).toBe(1);
    expect(result.current.session?.generation).toBe(2);
    expect(result.current.error).toBeNull();
  });

  it("aborts an in-flight action when its tab switches to a different session", async () => {
    fake.onQuery = (path) => ({ session: snapshot({ id: path.split("/").at(-1) }) });
    let signal!: AbortSignal;
    fake.onWrite = (_method, _path, _body, opts) => {
      signal = opts!.signal!;
      return new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true }));
    };
    const { result, rerender } = renderHook(({ id }) => useDemoSession(id, true), { initialProps: { id: "session-a" } });
    await flush();
    await act(async () => { void result.current.act({ type: "reset" }).catch(() => {}); });
    rerender({ id: "session-b" });
    await flush();
    expect(signal.aborted).toBe(true);
    expect(result.current.busy).toBe(false);
    expect(result.current.session?.id).toBe("session-b");
    expect(result.current.error).toBeNull();
  });
});

describe("device camera lifecycle", () => {
  it("stops a camera permission request that resolves after the panel closes", async () => {
    vi.useRealTimers();
    const permission = deferred<MediaStream>();
    const getUserMedia = vi.fn(() => permission.promise);
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
    const stop = vi.fn();
    const onCode = vi.fn();
    const panel = render(<CameraScanner onCode={onCode} onClose={() => {}} />);
    await waitFor(() => expect(getUserMedia).toHaveBeenCalledOnce());
    expect(getUserMedia).toHaveBeenCalledWith(expect.objectContaining({ audio: false, video: expect.objectContaining({ facingMode: { ideal: "environment" } }) }));
    panel.unmount();
    await act(async () => { permission.resolve({ getTracks: () => [{ stop }] } as unknown as MediaStream); });
    expect(stop).toHaveBeenCalledOnce();
    expect(onCode).not.toHaveBeenCalled();
  });

  it("releases active camera tracks when hidden and requires explicit resume", async () => {
    vi.useRealTimers();
    const stop = vi.fn();
    const getUserMedia = vi.fn(async () => ({ getTracks: () => [{ stop }] }) as unknown as MediaStream);
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
    const visibility = vi.spyOn(document, "visibilityState", "get");
    const panel = render(<CameraScanner onCode={() => {}} onClose={() => {}} />);
    await waitFor(() => expect(panel.getByText("Hold the P3 QR label inside the frame")).toBeTruthy());
    panel.rerender(<CameraScanner onCode={() => {}} onClose={() => {}} />);
    expect(getUserMedia).toHaveBeenCalledOnce();
    act(() => { visibility.mockReturnValue("hidden"); document.dispatchEvent(new Event("visibilitychange")); });
    expect(stop).toHaveBeenCalledOnce();
    act(() => { visibility.mockReturnValue("visible"); document.dispatchEvent(new Event("visibilitychange")); });
    expect(panel.getByRole("button", { name: "Resume camera" })).toBeTruthy();
    expect(getUserMedia).toHaveBeenCalledOnce();
  });

  it("stops a late camera permission after the iPad page becomes hidden", async () => {
    vi.useRealTimers();
    const permission = deferred<MediaStream>();
    const getUserMedia = vi.fn(() => permission.promise);
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
    const stop = vi.fn();
    const visibility = vi.spyOn(document, "visibilityState", "get");
    const panel = render(<CameraScanner onCode={() => {}} onClose={() => {}} />);
    await waitFor(() => expect(getUserMedia).toHaveBeenCalledOnce());
    act(() => { visibility.mockReturnValue("hidden"); document.dispatchEvent(new Event("visibilitychange")); });
    await act(async () => { permission.resolve({ getTracks: () => [{ stop }] } as unknown as MediaStream); });
    expect(stop).toHaveBeenCalledOnce();
    expect(panel.getByRole("button", { name: "Resume camera" })).toBeTruthy();
  });
});
