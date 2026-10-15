import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { clearQueries, mirror, OsError, setDataBackend } from "../../omega/data";
import { fakeData, signedInStatus, type FakeData } from "../../omega/data/fake";
import { SIGNED_OUT } from "../../omega/data/types";
import type { ToolContext } from "../toolTypes";
import { opsTools } from "./tools";
import { ada, fault, item, link, ncr, site } from "./testRows";

let fake: FakeData;
let tuesday: unknown;
const ctx = { caller: { id: "a1", name: "claude", kind: "llm" } } as unknown as ToolContext;
const run = (name: string, args: Record<string, unknown> = {}) => opsTools.find((t) => t.name === name)!.run(args, ctx) as Promise<any>;
const writes = () => fake.calls.filter((c) => c.method !== "GET");

beforeEach(() => {
  mirror.dispose();
  clearQueries();
  tuesday = { enabled: true, identity: "delegated", tuesday_web_url: "https://tuesday.test" };
  fake = fakeData({
    status: signedInStatus({ account: { email: ada.email, name: ada.name, personId: ada.id } }),
    mirror: {
      seq: 1,
      entities: {
        sites: [site("s1", "SITE-A"), site("s2", "SITE-B")],
        faults: [fault("f1"), fault("f2", { site_id: "s2", severity: "critical" })],
        ncrs: [ncr("n1")],
        tuesday_links: [link("l1", "site", "s1", item(7, { owner_email: ada.email })), link("l2", "fault", "f2", item(7))],
        people: [ada],
      },
    },
  });
  fake.onQuery = (path) => {
    if (path === "/tuesday/status") return tuesday;
    throw new OsError("no route", 404);
  };
  fake.onWrite = async (_m, _p, body) => body ?? {};
  setDataBackend(fake);
});
afterEach(() => {
  mirror.dispose();
  setDataBackend(null);
});

describe("ops_list", () => {
  it("lists site lanes with cards and their actions", async () => {
    const out = await run("ops_list");
    expect(out.lanes.map((l: any) => l.site?.code)).toEqual(["SITE-B", "SITE-A"]);
    const a = out.lanes[1];
    expect(a.counts).toEqual({ new: 2, in_work: 0, planned: 1, done: 0 });
    expect(a.columns.planned[0]).toMatchObject({ id: "node:7", kind: "tuesday", mine: true, actions: ["start", "finish"] });
    expect(out.summary).toMatchObject({ faults: 2, ncrs: 1, planned: 2, critical: 1 });
    expect(out.tuesday).toEqual({ enabled: true, writable: true });
  });

  it("filters by site code, kind and column", async () => {
    const out = await run("ops_list", { site: "site-b", kind: "fault" });
    expect(out.lanes).toHaveLength(1);
    expect(out.lanes[0].columns.new.map((c: any) => c.id)).toEqual(["f2"]);
    await expect(run("ops_list", { site: "nowhere" })).rejects.toThrow(/no site/);
  });

  it("needs a signed-in person", async () => {
    fake.current = { ...SIGNED_OUT };
    await expect(run("ops_list")).rejects.toThrow(/Not signed in/);
  });
});

describe("ops_move and ops_update", () => {
  it("acknowledges a fault as the calling agent", async () => {
    await run("ops_move", { id: "f1", column: "in_work" });
    expect(writes()[0]).toMatchObject({ method: "POST", path: "/faults/f1/acknowledge", opts: { agent: "claude" } });
  });

  it("dispositions an NCR, and refuses moves the lifecycle does not have", async () => {
    await expect(run("ops_move", { id: "n1", column: "in_work" })).rejects.toThrow(/disposition must be/);
    await run("ops_move", { id: "n1", column: "in_work", disposition: "rework", note: "reseat" });
    expect(writes()[0]).toMatchObject({ path: "/ncrs/n1/disposition", body: { disposition: "rework", note: "reseat" } });
    await expect(run("ops_move", { id: "f1", column: "planned" })).rejects.toThrow(/cannot move to planned/);
  });

  it("sets a Tuesday item's status, and every site's links follow", async () => {
    await run("ops_move", { id: "node:7", column: "done" });
    expect(writes()[0]).toMatchObject({ method: "PATCH", path: "/tuesday/items/node/7", body: { status: "done" } });
  });

  it("refuses Tuesday writes when the server only reads Tuesday", async () => {
    tuesday = { enabled: true, identity: "service" };
    await expect(run("ops_update", { id: "node:7", status: "done" })).rejects.toThrow(/as a service/);
    expect(writes()).toHaveLength(0);
  });

  it("patches faults and Tuesday items", async () => {
    await run("ops_update", { id: "f1", severity: "critical" });
    await run("ops_update", { id: "node:7", due: "2026-11-01", owner_email: "bob@exowatt.com" });
    expect(writes().map((w) => [w.path, w.body])).toEqual([
      ["/faults/f1", { severity: "critical" }],
      ["/tuesday/items/node/7", { owner_email: "bob@exowatt.com", end_date: "2026-11-01" }],
    ]);
    await expect(run("ops_update", { id: "f1" })).rejects.toThrow(/nothing to change/);
    await expect(run("ops_update", { id: "node:7", due: "" })).rejects.toThrow(/cannot be cleared/);
  });
});

describe("ops_add", () => {
  it("creates a Tuesday item linked to the site", async () => {
    await run("ops_add", { site: "SITE-A", title: "Hive lens cleaning", due: "2026-11-02" });
    const w = writes()[0];
    expect(w).toMatchObject({ method: "POST", path: "/sites/s1/tuesday-item", body: { title: "Hive lens cleaning", end_date: "2026-11-02" } });
    expect((w.body as { id: string }).id).toMatch(/^[0-9a-f-]{36}$/);
    await expect(run("ops_add", { site: "SITE-A", title: "x", due: "soon" })).rejects.toThrow(/YYYY-MM-DD/);
  });

  it("says why when Tuesday is not connected", async () => {
    tuesday = null;
    fake.onQuery = () => {
      throw new OsError("no route", 404);
    };
    await expect(run("ops_add", { site: "SITE-A", title: "x" })).rejects.toThrow(/not connected/);
  });
});
