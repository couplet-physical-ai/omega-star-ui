import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setDataBackend } from "../../omega/data/client";
import { fakeData, signedInStatus, type FakeData } from "../../omega/data/fake";
import { OsError } from "../../omega/data/backend";
import { useDemoSession, type DemoSession } from "./session";

const snapshot = (patch: Partial<DemoSession> = {}): DemoSession => ({
  id: "session-a", title: "Commissioning demo", scenario: "p3-qr-demo", siteCode: "DEMO-SITE-01", generation: 1, revision: 0,
  createdAt: "2026-10-16T10:00:00Z", updatedAt: "2026-10-16T10:00:00Z", units: [], events: [], ...patch,
});
const flush = () => act(async () => {});
const receiptKeys = () => Object.keys(sessionStorage).filter((key) => key.startsWith("omega-star.p3-demo-receipts.v1:"));
let fake: FakeData;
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
  vi.useRealTimers();
});

describe("new actions after receipt recovery", () => {
  it("recovers an uncommitted reset before sending a different scan with the new generation", async () => {
    let server = snapshot();
    fake.onQuery = async () => ({ session: server });
    fake.onWrite = async (_method, _path, _body, opts) => untilAborted(opts!.signal!);
    const first = renderHook(() => useDemoSession("session-a", true));
    await flush();
    await act(async () => { void first.result.current.act({ type: "reset" }).catch(() => {}); });
    const original = fake.calls.find((call) => call.method === "POST")!;
    first.unmount();
    await flush();
    let resets = 0;
    let scans = 0;
    fake.onWrite = async (_method, _path, body) => {
      const action = body as { type: string; generation: number };
      if (action.generation !== server.generation) throw new OsError("Stale generation", 409);
      if (action.type === "reset") {
        expect(body).toEqual(original.body);
        resets++;
        server = snapshot({ generation: 2, revision: 1 });
      } else {
        scans++;
        server = snapshot({ generation: 2, revision: 2 });
      }
      return { session: server };
    };
    const reloaded = renderHook(() => useDemoSession("session-a", true));
    await flush();
    await act(async () => { await reloaded.result.current.act({ type: "scan", qr: "new-unit-label" }); });
    const posts = fake.calls.filter((call) => call.method === "POST");
    expect(posts).toHaveLength(3);
    expect(posts[1].body).toEqual(original.body);
    expect(posts[2].body).toMatchObject({ type: "scan", qr: "new-unit-label", generation: 2 });
    expect(resets).toBe(1);
    expect(scans).toBe(1);
    expect(reloaded.result.current.session).toMatchObject({ generation: 2, revision: 2 });
    expect(reloaded.result.current.error).toBeNull();
    expect(receiptKeys()).toHaveLength(0);
  });

  it("preserves an advance's explicit expected stage after recovering a reset", async () => {
    let server = snapshot();
    fake.onQuery = async () => ({ session: server });
    fake.onWrite = async (_method, _path, _body, opts) => untilAborted(opts!.signal!);
    const first = renderHook(() => useDemoSession("session-a", true));
    await flush();
    await act(async () => { void first.result.current.act({ type: "reset" }).catch(() => {}); });
    const original = fake.calls.find((call) => call.method === "POST")!;
    first.unmount();
    await flush();
    fake.onWrite = async (_method, _path, body) => {
      if ((body as { type: string }).type === "reset") {
        expect(body).toEqual(original.body);
        server = snapshot({ generation: 2 });
        return { session: server };
      }
      expect(body).toMatchObject({ type: "advance", generation: 2, expectedStage: "online" });
      throw new OsError("Unit stage changed after the reset", 409, "stage_conflict");
    };
    const reloaded = renderHook(() => useDemoSession("session-a", true));
    await flush();
    await act(async () => { await expect(reloaded.result.current.act({ type: "advance", serial: "P3-DEMO-0001", expectedStage: "online" })).rejects.toThrow("Unit stage changed"); });
    expect(reloaded.result.current.session?.generation).toBe(2);
    expect(receiptKeys()).toHaveLength(0);
  });

});

describe("durable uncertain demo writes", () => {
  it("replays a lost reset after remount without clearing later paired registrations", async () => {
    let server = snapshot();
    fake.onQuery = async () => ({ session: server });
    let resets = 0;
    fake.onWrite = async (_method, _path, _body, opts) => {
      if (++resets > 1) return { session: server };
      server = snapshot({ generation: 2 });
      return untilAborted(opts!.signal!);
    };
    const first = renderHook(() => useDemoSession("session-a", true));
    await flush();
    await act(async () => { void first.result.current.act({ type: "reset" }).catch(() => {}); });
    const original = fake.calls.find((call) => call.method === "POST")!;
    expect(receiptKeys()).toHaveLength(1);
    first.unmount();
    await flush();
    server = snapshot({ generation: 2, revision: 7, events: [{ id: "paired-scan", at: server.updatedAt, type: "scan", serial: "P3-DEMO-0002", message: "Paired unit registered after reset", title: "Registered", detail: "Keep this new registration" }] });
    const reloaded = renderHook(() => useDemoSession("session-a", true));
    await flush();
    await act(async () => { await reloaded.result.current.act({ type: "reset" }); });
    const sent = fake.calls.filter((call) => call.method === "POST");
    expect(sent).toHaveLength(2);
    expect(sent[1].body).toEqual(original.body);
    expect(sent[1].opts).toMatchObject({ idempotencyKey: (original.opts as { idempotencyKey: string }).idempotencyKey });
    expect(reloaded.result.current.session).toMatchObject({ generation: 2, revision: 7, events: server.events });
    expect(receiptKeys()).toHaveLength(0);
  });

  it.each([401, 403])("keeps an ambiguous %i receipt across reauthentication", async (status) => {
    fake.onWrite = async () => { throw new OsError("Sign in again", status); };
    const first = renderHook(() => useDemoSession("session-a", true));
    await flush();
    await act(async () => { await first.result.current.act({ type: "reset" }).catch(() => {}); });
    const original = fake.calls.find((call) => call.method === "POST")!;
    first.unmount();
    expect(receiptKeys()).toHaveLength(1);
    fake.onWrite = async () => ({ session: snapshot({ generation: 2 }) });
    const signedInAgain = renderHook(() => useDemoSession("session-a", true));
    await flush();
    await act(async () => { await signedInAgain.result.current.act({ type: "reset" }); });
    const posts = fake.calls.filter((call) => call.method === "POST");
    expect(posts[1].body).toEqual(original.body);
    expect(receiptKeys()).toHaveLength(0);
  });

  it("does not restore another verified owner's pending receipt", async () => {
    fake.onWrite = async (_method, _path, _body, opts) => untilAborted(opts!.signal!);
    const alice = renderHook(() => useDemoSession("session-a", true));
    await flush();
    await act(async () => { void alice.result.current.act({ type: "reset" }).catch(() => {}); });
    const original = fake.calls.find((call) => call.method === "POST")!;
    alice.unmount();
    await flush();
    const stored = receiptKeys()[0];
    expect(Object.keys(localStorage)).toHaveLength(0);
    fake.setStatus(signedInStatus({ via: "personal_key", account: { personId: "p-bea", email: "bea@exowatt.com", name: "Bea" } }));
    fake.onWrite = async () => ({ session: snapshot() });
    const bea = renderHook(() => useDemoSession("session-a", true));
    await flush();
    await act(async () => { await bea.result.current.act({ type: "scan", qr: "owner-bea-label" }); });
    const beaPost = fake.calls.filter((call) => call.method === "POST")[1];
    expect(beaPost.body).toMatchObject({ type: "scan", qr: "owner-bea-label" });
    expect(beaPost.body).not.toEqual(original.body);
    expect(receiptKeys()).toEqual([stored]);
    bea.unmount();
    fake.setStatus(signedInStatus());
    const aliceAgain = renderHook(() => useDemoSession("session-a", true));
    await flush();
    await act(async () => { await aliceAgain.result.current.act({ type: "reset" }); });
    expect(fake.calls.filter((call) => call.method === "POST")[2].body).toEqual(original.body);
    expect(receiptKeys()).toHaveLength(0);
  });

  it("restores interrupted create semantics without creating another session", async () => {
    let attempts = 0;
    fake.onWrite = async (_method, _path, _body, opts) => {
      if (++attempts > 1) return { session: snapshot() };
      return untilAborted(opts!.signal!);
    };
    const first = renderHook(() => useDemoSession(undefined, true));
    await act(async () => { void first.result.current.create().catch(() => {}); });
    first.unmount();
    await flush();
    const second = renderHook(() => useDemoSession(undefined, true));
    await act(async () => { await second.result.current.create(); });
    const posts = fake.calls.filter((call) => call.method === "POST");
    expect(posts).toHaveLength(2);
    expect(posts.map((call) => call.body)).toEqual([{}, {}]);
    expect(posts[1].opts).toMatchObject({ idempotencyKey: (posts[0].opts as { idempotencyKey: string }).idempotencyKey });
    expect(receiptKeys()).toHaveLength(0);
  });

  it("refuses a new write when durable storage is unavailable", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("Full", "QuotaExceededError"); });
    const demo = renderHook(() => useDemoSession("session-a", true));
    await flush();
    await act(async () => { await expect(demo.result.current.act({ type: "reset" })).rejects.toThrow("browser storage"); });
    expect(fake.calls.filter((call) => call.method === "POST")).toHaveLength(0);
  });

  it("does not restore the same person's receipt onto a different API server", async () => {
    fake.onWrite = async (_method, _path, _body, opts) => untilAborted(opts!.signal!);
    const first = renderHook(() => useDemoSession("session-a", true));
    await flush();
    await act(async () => { void first.result.current.act({ type: "reset" }).catch(() => {}); });
    const stored = receiptKeys()[0];
    first.unmount();
    await flush();
    fake.setStatus({ serverUrl: "https://other-omega.test" });
    fake.onWrite = async () => ({ session: snapshot() });
    const otherServer = renderHook(() => useDemoSession("session-a", true));
    await flush();
    await act(async () => { await otherServer.result.current.act({ type: "scan", qr: "other-server-label" }); });
    const posts = fake.calls.filter((call) => call.method === "POST");
    expect(posts).toHaveLength(2);
    expect(posts[1].body).toMatchObject({ type: "scan", qr: "other-server-label" });
    expect(receiptKeys()).toEqual([stored]);
  });

  it("checks the current person again before sending a restored or new request", async () => {
    const demo = renderHook(() => useDemoSession("session-a", true));
    await flush();
    vi.spyOn(fake, "status")
      .mockResolvedValueOnce(signedInStatus())
      .mockResolvedValue(signedInStatus({ account: { personId: "p-bea", email: "bea@exowatt.com", name: "Bea" } }));
    await act(async () => { await expect(demo.result.current.act({ type: "reset" })).rejects.toThrow("account changed"); });
    expect(fake.calls.filter((call) => call.method === "POST")).toHaveLength(0);
    expect(receiptKeys()).toHaveLength(1);
  });

  it("blocks new actions if an unresolved receipt cannot be decoded", async () => {
    fake.onWrite = async (_method, _path, _body, opts) => untilAborted(opts!.signal!);
    const first = renderHook(() => useDemoSession("session-a", true));
    await flush();
    await act(async () => { void first.result.current.act({ type: "reset" }).catch(() => {}); });
    first.unmount();
    await flush();
    sessionStorage.setItem(receiptKeys()[0], "corrupt request");
    const second = renderHook(() => useDemoSession("session-a", true));
    await flush();
    await act(async () => { await expect(second.result.current.act({ type: "reset" })).rejects.toThrow("could not be restored"); });
    expect(fake.calls.filter((call) => call.method === "POST")).toHaveLength(1);
    expect(receiptKeys()).toHaveLength(1);
  });
});

function untilAborted(signal: AbortSignal) {
  return new Promise((_resolve, reject) => {
    signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
  });
}
