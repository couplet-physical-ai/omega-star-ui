import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Tab } from "../../omega/types";
import type { ToolContext } from "../toolTypes";
import type { Reply } from "../../omega/connect";

const mem = vi.hoisted(() => new Map<string, unknown>());
vi.mock("../../omega/store", async (orig) => ({
  ...(await orig<typeof import("../../omega/store")>()),
  store: {
    get: async (k: string) => structuredClone(mem.get(k)),
    set: async (k: string, v: unknown) => void mem.set(k, structuredClone(v)),
    sync: async () => {},
  },
}));
// pages/tools.ts pulls in every kind's tools (an import cycle); only TAB_ARG is needed.
vi.mock("../tools", () => ({ TAB_ARG: { type: "string" } }));
// The tools run live only; here "live" is ./demo.ts's simulated Omegastar and site EMS.
const sim = vi.hoisted(() => ({ call: null as null | ((...a: unknown[]) => Promise<unknown>) }));
vi.mock("../../omega/connect", async (orig) => ({
  ...(await orig<typeof import("../../omega/connect")>()),
  request: (...a: unknown[]) => sim.call!(...a),
}));

const { commissionTools, within } = await import("./tools");
const { demo, demoTransport } = await import("./demo");
sim.call = (...a: unknown[]) => (demoTransport.call as (...x: unknown[]) => Promise<unknown>)(...a);
const { start } = await import("./live");
const { outcome } = await import("./flow");

const tool = (name: string) => commissionTools.find((t) => t.name === name)!;
const tab = (id: string): Tab => ({ id, page: { kind: "deploy.commission" }, title: "", parent: null, createdAt: "", lastSeen: "" });

function ctx(tabs: Tab[]): ToolContext {
  const findTab = async (_k: string | string[], id?: string) => (id ? tabs.find((t) => t.id === id) ?? null : tabs[0] ?? null);
  return {
    session: async () => {
      throw new Error("unused");
    },
    findTab,
    ensureTab: async (k, id) => (await findTab(k, id))!,
    open: async () => {
      throw new Error("unused");
    },
    show: async () => {
      throw new Error("unused");
    },
    page: async () => undefined,
    call: async () => undefined,
  } as ToolContext;
}

const fix = { lat: 30.2672, lon: -97.7431, accuracy_m: null, captured_at: "2026-10-15T14:02:11Z", source: "manual" as const };

beforeEach(() => {
  mem.clear();
  localStorage.clear();
  const at = { coords: { latitude: 30.2672, longitude: -97.7431, accuracy: 5 }, timestamp: Date.now() };
  Object.defineProperty(navigator, "geolocation", { configurable: true, value: { getCurrentPosition: (ok: (p: typeof at) => void) => ok(at) } });
  demo.setLatency(0);
  demo.reset();
});

describe("commission tools", () => {
  it("scan a QR on the tab and report it (simulated servers)", async () => {
    const out = (await tool("commission_scan_qr").run({ qr: "exowatt://p3-v0-5-1-20261015-P3-SIM-0101" }, ctx([tab("t1")]))) as Record<string, unknown>;
    expect(out).toMatchObject({ tab: "t1", outcome: "done", commissioned: true, openItems: [], next: null, emsSystemId: "p3-p3-sim-0101" });
  });

  it("answer with the run so far when it outlasts the budget; the run carries on", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const transport = {
      mode: "demo" as const,
      async call(service: "omegastar" | "site-ems", method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<Reply> {
        if (method === "POST" && path === "/api/v1/enrollments") await gate; // a slow site
        return demoTransport.call(service, method, path, body);
      },
    };
    const deps = { transport, locate: async () => ({ fix, note: "test" }), operator: null, device: { kind: "desktop" as const, id: "d", app: "omega-star/test" } };
    const p = start("t2", "exowatt://p3-v0-5-1-20261015-P3-SIM-0101", { mode: "demo", settings: null, deps });
    const early = await within("t2", p, 30);
    expect(outcome(early)).toBe("running");
    expect(early.steps.enroll.status).toBe("running");
    const st = (await tool("commission_status").run({ tab: "t2" }, ctx([tab("t2")]))) as { busy: boolean; current: { outcome: string; next: string } };
    expect(st.busy).toBe(true);
    expect(st.current).toMatchObject({ outcome: "running", next: expect.stringMatching(/commission_status until busy is false/) });
    release();
    expect(outcome(await p)).toBe("done");
  });

  it("continue from a named step, and refuse an unknown one", async () => {
    const c = ctx([tab("t3")]);
    await tool("commission_scan_qr").run({ qr: "exowatt://p3-v0-5-1-20261015-P3-SIM-0101" }, c);
    const again = (await tool("commission_continue").run({ from: "enroll" }, c)) as { outcome: string; steps: { id: string; tries: number }[] };
    expect(again.outcome).toBe("done");
    expect(again.steps.find((s) => s.id === "enroll")!.tries).toBe(2);
    expect(again.steps.find((s) => s.id === "scan")!.tries).toBe(1);
    await expect(tool("commission_continue").run({ from: "done" }, c)).rejects.toThrow(/from must be one of parse, resolve, locate, scan, enroll, link/);
  });
});
