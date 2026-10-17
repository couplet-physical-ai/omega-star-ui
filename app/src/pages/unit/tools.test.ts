import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ signedIn: false, calls: [] as string[], fail: false }));

vi.mock("../../omega/data", async (orig) => {
  const real = await orig<typeof import("../../omega/data")>();
  return { ...real, data: { ...real.data, status: async () => ({ signedIn: h.signedIn }), query: async () => { throw Object.assign(new Error("signed out"), { status: 401 }); } } };
});
vi.mock("../../omega/osRest", async (orig) => {
  const real = await orig<typeof import("../../omega/osRest")>();
  return {
    ...real,
    omegastarCall: async (_m: string, path: string) => {
      h.calls.push(path);
      if (h.fail) throw Object.assign(new Error("no key"), { status: 0, code: "not_configured" });
      return { status: 200, body: { items: [] }, contentType: "application/json", ms: 1 };
    },
  };
});

import { unitTools } from "./tools";

const unitGet = unitTools.find((t) => t.name === "unit_get")!;

describe("unit_get without a signed-in session (R4a-29)", () => {
  beforeEach(() => {
    h.signedIn = false;
    h.calls = [];
    h.fail = false;
  });

  it("reads with the desktop's own key, as glance_summary does", async () => {
    await expect(unitGet.run({ serial: "X04R1-P3-SIM-0001", live: false }, {} as never)).rejects.toThrow(/no such unit/);
    expect(h.calls.some((p) => p.includes("serial"))).toBe(true);
  });

  it("asks to sign in when there is no key either", async () => {
    h.fail = true;
    await expect(unitGet.run({ serial: "X04R1-P3-SIM-0001", live: false }, {} as never)).rejects.toThrow(/Not signed in to Omegastar/);
  });
});
