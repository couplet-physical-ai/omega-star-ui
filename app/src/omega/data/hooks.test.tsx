import { act, cleanup, render, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setDataBackend } from "./client";
import { fakeData, signedInStatus, type FakeData } from "./fake";
import { mirror } from "./mirror";
import { useIndex, useOsStatus, useRow, useTable, useWrite } from "./hooks";
import { webData } from "./web";
import { useQuery } from "./query";
import type { Part, StockLevel } from "./types";

const part = (id: string, name = id) => ({ id, part_number: `PN-${id}`, name }) as Part;
const level = (id: string, part_id: string, qty: number) => ({ id, part_id, location_id: "L1", lot_id: null, serial_id: null, qty }) as StockLevel;

let fake: FakeData;
const renders = new Map<string, number>();
const hit = (k: string) => renders.set(k, (renders.get(k) ?? 0) + 1);

beforeEach(() => {
  mirror.dispose();
  renders.clear();
  fake = fakeData({
    status: signedInStatus(),
    mirror: { seq: 1, entities: { parts: [part("a"), part("b")], sites: [{ id: "s1" }], stock_levels: [level("l1", "a", 2), level("l2", "a", 3)] } },
  });
  setDataBackend(fake);
});
afterEach(() => {
  cleanup();
  mirror.dispose();
  setDataBackend(null);
});

function Parts() {
  const rows = useTable("parts");
  hit("parts");
  return <span data-testid="parts">{rows.map((r) => r.name).join(",")}</span>;
}
function Sites() {
  hit("sites");
  return <span>{useTable("sites").length}</span>;
}
function RowB() {
  hit("rowB");
  return <span>{useRow("parts", "b")?.name}</span>;
}

describe("hooks re-render only what a delta changed", () => {
  it("useTable / useRow", async () => {
    const r = render(
      <>
        <Parts />
        <Sites />
        <RowB />
      </>,
    );
    await waitFor(() => expect(r.getByTestId("parts").textContent).toBe("a,b"));
    renders.clear();

    act(() => fake.emitDelta({ seq: 2, upserts: { parts: [part("a", "A!")] } }));
    expect(r.getByTestId("parts").textContent).toBe("A!,b");
    expect(Object.fromEntries(renders)).toEqual({ parts: 1 });

    renders.clear();
    act(() => fake.emitDelta({ seq: 3, upserts: { parts: [part("b", "B!")] } }));
    expect(Object.fromEntries(renders)).toEqual({ parts: 1, rowB: 1 });

    renders.clear();
    act(() => fake.emitDelta({ seq: 4, touched: { serials: ["x"] } }));
    expect(renders.size).toBe(0);
  });

  it("useIndex groups by key and keeps the same Map until the type changes", async () => {
    const { result, rerender } = renderHook(() => useIndex("stock_levels", (l) => l.part_id));
    await waitFor(() => expect(result.current.get("a")?.length).toBe(2));
    const first = result.current;
    rerender();
    expect(result.current).toBe(first);
    act(() => fake.emitDelta({ seq: 2, upserts: { parts: [part("z")] } }));
    expect(result.current).toBe(first);
    act(() => fake.emitDelta({ seq: 3, upserts: { stock_levels: [level("l3", "b", 1)] } }));
    expect(result.current).not.toBe(first);
    expect(result.current.get("b")?.map((l) => l.qty)).toEqual([1]);
  });

  it("useOsStatus follows os_status", async () => {
    const { result } = renderHook(() => useOsStatus());
    await waitFor(() => expect(result.current.signedIn).toBe(true));
    act(() => fake.setStatus({ online: false }));
    expect(result.current.online).toBe(false);
  });
});

describe("useQuery", () => {
  it("serves the cached answer at once, stale, and refetches when its type is touched", async () => {
    let n = 0;
    fake.onQuery = async (path) => ({ path, n: ++n });
    const a = renderHook(() => useQuery<{ n: number }>("/serials/s1/history"));
    expect(a.result.current.loading).toBe(true);
    await waitFor(() => expect(a.result.current.data?.n).toBe(1));
    expect(a.result.current.stale).toBe(false);
    a.unmount();

    // Remount: the cached answer shows on the first render, no fetch (fresh and untouched).
    const b = renderHook(() => useQuery<{ n: number }>("/serials/s1/history"));
    expect(b.result.current.data?.n).toBe(1);
    await act(async () => {});
    expect(n).toBe(1);

    // A delta touching serials: stale at once, then the new answer.
    act(() => fake.emitDelta({ seq: 2, touched: { serials: ["s1"] } }));
    expect(b.result.current.data?.n).toBe(1);
    expect(b.result.current.stale).toBe(true);
    await waitFor(() => expect(b.result.current.data?.n).toBe(2));
    expect(b.result.current.stale).toBe(false);

    // An unrelated type leaves it alone.
    act(() => fake.emitDelta({ seq: 3, upserts: { sites: [{ id: "s2" }] } }));
    await act(async () => {});
    expect(n).toBe(2);
  });

  it("follows extra types, passes params, and reports errors without dropping data", async () => {
    let fail = false;
    fake.onQuery = async (_p, q) => {
      if (fail) throw { status: 500, error: { code: "boom", message: "Server fell over" } };
      return { q };
    };
    const { result } = renderHook(() => useQuery<{ q: unknown }>("/genealogy/trace", { serial: "S-1", depth: 3 }, { types: ["genealogy_events", "serials"] }));
    await waitFor(() => expect(result.current.data).toEqual({ q: { serial: "S-1", depth: 3 } }));
    fail = true;
    act(() => fake.emitDelta({ seq: 2, touched: { genealogy_events: ["e"] } }));
    await waitFor(() => expect(result.current.error?.message).toBe("Server fell over"));
    expect(result.current.data).toEqual({ q: { serial: "S-1", depth: 3 } });
  });

  it("asks again every refreshMs while mounted, and not after", async () => {
    vi.useFakeTimers();
    try {
      let n = 0;
      fake.onQuery = async () => ({ n: ++n });
      const { result, unmount } = renderHook(() => useQuery<{ n: number }>("/ems/refresh-check", undefined, { refreshMs: 30_000 }));
      await act(async () => {});
      expect(result.current.data).toEqual({ n: 1 });
      await act(() => vi.advanceTimersByTimeAsync(30_000));
      expect(result.current.data).toEqual({ n: 2 });
      unmount();
      await act(() => vi.advanceTimersByTimeAsync(90_000));
      expect(n).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("waits while disabled", async () => {
    const { result } = renderHook(() => useQuery("/serials", undefined, { enabled: false }));
    await act(async () => {});
    expect(result.current.loading).toBe(false);
    expect(fake.calls).toEqual([]);
  });
});

describe("useWrite", () => {
  it("shows the optimistic row, keeps it on success", async () => {
    fake.onWrite = async (_m, _p, body) => body;
    const { result } = renderHook(() => ({ w: useWrite(), row: useRow("parts", "n1") }));
    await act(async () => void (await result.current.w.write("POST", "/parts", part("n1"), { optimistic: { type: "parts", row: part("n1", "new") } })));
    expect(result.current.row?.name).toBe("new");
    expect(fake.calls[0]).toMatchObject({ method: "POST", path: "/parts" });
    expect(fake.calls[0].opts).toMatchObject({ idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/) });
  });

  it("a 429 on a keyed write (web: not resent there this train): the error once, rolled back; the manual retry stores it once, same key", async () => {
    const sent: { key: string; body: unknown }[] = [];
    let stored = 0;
    vi.stubGlobal("fetch", (url: string, init: RequestInit = {}) => {
      if (!url.includes("/parts/a")) return new Promise(() => {});
      sent.push({ key: (init.headers as Record<string, string>)["Idempotency-Key"], body: init.body });
      if (sent.length === 1) return Promise.resolve(new Response('{"error":{"code":"rate_limited","message":"Too many writes at once"}}', { status: 429, headers: { "Retry-After": "1" } }));
      stored++;
      return Promise.resolve(new Response('{"id":"a","name":"x"}', { status: 200 }));
    });
    const web = webData();
    fake.onWrite = (m, p, body, opts) => web.write(m as "PATCH", p, body, opts);
    const { result } = renderHook(() => ({ w: useWrite(), row: useRow("parts", "a") }));
    await waitFor(() => expect(result.current.row?.name).toBe("a"));
    await act(async () => {
      await result.current.w.write("PATCH", "/parts/a", { name: "x" }, { optimistic: { type: "parts", row: part("a", "x") } }).catch(() => {});
    });
    expect([sent.length, result.current.row?.name, result.current.w.error?.status, result.current.w.error?.message]).toEqual([1, "a", 429, "Too many writes at once"]);
    await act(async () => void (await result.current.w.retry()));
    expect([result.current.w.error, stored, sent.length, sent[1].key, sent[1].body]).toEqual([null, 1, 2, sent[0].key, sent[0].body]);
    vi.unstubAllGlobals();
  });

  it("rolls back on failure and retries with the same Idempotency-Key", async () => {
    let fail = true;
    fake.onWrite = async () => {
      if (fail) throw "offline";
      return { ok: true };
    };
    const { result } = renderHook(() => ({ w: useWrite(), row: useRow("parts", "a") }));
    await waitFor(() => expect(result.current.row?.name).toBe("a"));
    await act(async () => {
      await result.current.w.write("PATCH", "/parts/a", { name: "x" }, { optimistic: { type: "parts", row: part("a", "x") } }).catch(() => {});
    });
    expect(result.current.row?.name).toBe("a");
    expect(result.current.w.error?.message).toBe("offline");
    fail = false;
    await act(async () => void (await result.current.w.retry()));
    expect(result.current.w.error).toBeNull();
    const keys = fake.calls.map((c) => (c.opts as { idempotencyKey: string }).idempotencyKey);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
    expect(result.current.row?.name).toBe("x");
  });
});
