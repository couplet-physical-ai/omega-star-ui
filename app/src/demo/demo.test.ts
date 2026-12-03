import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { docsTransport, setDocsTransport } from "../docs/data/store";
import { data, mirror, setDataBackend } from "../omega/data";
import { enterDemo, exitDemo, getDemoDocsServer } from "./demo";
import { DEMO_STORAGE_KEY, isDemoMode } from "./mode";

beforeEach(() => {
  localStorage.clear();
  mirror.dispose();
  setDataBackend(null);
  setDocsTransport(null);
});

afterEach(() => {
  mirror.dispose();
  setDataBackend(null);
  setDocsTransport(null);
  localStorage.clear();
});

describe("demo lifecycle", () => {
  it("sets the persistent flag and swaps both data clients to local seeded implementations", async () => {
    await enterDemo();

    expect(localStorage.getItem(DEMO_STORAGE_KEY)).toBe("1");
    expect(isDemoMode()).toBe(true);
    expect(await data.status()).toMatchObject({ via: "demo", online: true, account: { email: "demo@exowatt.com" } });
    expect(getDemoDocsServer()).toBe(docsTransport());
    expect(getDemoDocsServer()?.calls).toEqual([]);
    expect((await data.query<{ items: unknown[] }>("/purchase-orders")).items).toHaveLength(2);
  });

  it("clears the flag, resets clients and reloads on exit", async () => {
    await enterDemo();
    const reload = vi.fn();

    exitDemo(reload);

    expect(localStorage.getItem(DEMO_STORAGE_KEY)).toBeNull();
    expect(isDemoMode()).toBe(false);
    expect(getDemoDocsServer()).toBeNull();
    expect(reload).toHaveBeenCalledOnce();
  });
});
