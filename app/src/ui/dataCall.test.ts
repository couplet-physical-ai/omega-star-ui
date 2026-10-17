import { afterEach, describe, expect, it } from "vitest";
import { ConnectError } from "../omega/connect";
import { clearQueries, setDataBackend } from "../omega/data";
import { fakeData, signedInStatus } from "../omega/data/fake";
import { dataCall, splitPath } from "./dataCall";

afterEach(() => {
  setDataBackend(null);
  clearQueries();
});

describe("the shared read-only dataCall", () => {
  it("splits a REST path into omega.data's path and query", () => {
    expect(splitPath("/api/v1/connections?site_id=x&limit=200")).toEqual({ path: "/connections", query: { site_id: "x", limit: "200" } });
    expect(splitPath("/api/v1")).toEqual({ path: "/", query: {} });
  });

  it("reads through omega.data, names the page when it refuses a write, and keeps the old number signature", async () => {
    const fake = fakeData({ status: signedInStatus({ seq: 1 }) });
    fake.onQuery = (path) => (path === "/connections" ? { items: [], next_cursor: null } : null);
    setDataBackend(fake);
    const call = dataCall({ page: "Wiring & cables", maxAgeMs: 0 });
    expect(await call("GET", "/api/v1/connections?site_id=s")).toMatchObject({ status: 200, body: { items: [] } });
    await expect(call("POST", "/api/v1/connections")).rejects.toMatchObject({ code: "read_only", message: "Wiring & cables only reads Omega Star." });
    await expect(dataCall(0)("PATCH", "/api/v1/x")).rejects.toBeInstanceOf(ConnectError);
    expect(fake.calls.filter((c) => c.method !== "GET")).toEqual([]);
  });
});
