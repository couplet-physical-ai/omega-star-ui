import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { clearQueries, mirror, OsError, setDataBackend, type Commissioning } from "../../omega/data";
import { fakeData, signedInStatus, type FakeData } from "../../omega/data/fake";
import type { ToolContext } from "../toolTypes";
import { ada, fault, item, link, site, STAMP } from "../ops/testRows";
import { timelineTools } from "./tools";

let fake: FakeData;
let tuesday: unknown;
const ctx = { caller: { id: "a1", name: "claude", kind: "llm" } } as unknown as ToolContext;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const run = (name: string, args: Record<string, unknown> = {}) => timelineTools.find((t) => t.name === name)!.run(args, ctx) as Promise<any>;
const writes = () => fake.calls.filter((c) => c.method !== "GET");
const comm: Commissioning = {
  ...STAMP, id: "c1", serial_id: "ser-1", site_id: "s1", functional_location_id: null, ems_link_id: null, checklist: [], status: "open",
  completed_at: null, created_at: "2026-10-01T00:00:00Z",
};

beforeEach(() => {
  mirror.dispose();
  clearQueries();
  tuesday = { enabled: true, identity: "delegated" };
  fake = fakeData({
    status: signedInStatus({ account: { email: ada.email, name: ada.name, personId: ada.id } }),
    mirror: {
      seq: 1,
      entities: {
        sites: [site("s1", "SITE-A"), site("s2", "SITE-B")],
        commissionings: [comm],
        faults: [fault("f1", { site_id: "s1" })],
        tuesday_links: [
          link("l1", "site", "s1", item(9, { title: "Grid tie-in", end_date: "2099-02-01" })),
          link("l2", "fault", "f1", item(9, { title: "Grid tie-in", end_date: "2099-02-01" })),
        ],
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

describe("timeline_list", () => {
  it("lists each site's recorded and planned marks", async () => {
    const out = await run("timeline_list");
    expect(out.sites.map((s: { site: { code: string } }) => s.site.code)).toEqual(["SITE-A", "SITE-B"]);
    expect(out.sites[0].marks.map((m: { id: string; kind: string }) => [m.id, m.kind])).toEqual([
      ["commissioning:c1", "recorded"],
      ["planned:s1:node:9", "planned"],
    ]);
    expect(out.sites[0].marks[1]).toMatchObject({ start: "2099-02-01", end: null, state: "planned", status: "Not started" });
    expect(out.tuesday).toEqual({ enabled: true, writable: true });
  });

  it("filters by site and kind", async () => {
    const out = await run("timeline_list", { site: "site-a", kind: "planned" });
    expect(out.sites).toHaveLength(1);
    expect(out.sites[0].marks).toHaveLength(1);
    await expect(run("timeline_list", { kind: "maybe" })).rejects.toThrow(/kind must be/);
  });
});

describe("timeline writes", () => {
  it("timeline_add creates a Tuesday item tracking the site", async () => {
    await run("timeline_add", { site: "SITE-B", title: "Energisation", date: "2026-12-01" });
    expect(writes()[0]).toMatchObject({ method: "POST", path: "/sites/s2/tuesday-item", body: { title: "Energisation", end_date: "2026-12-01" }, opts: { agent: "claude" } });
    await expect(run("timeline_add", { site: "SITE-B", title: "x" })).rejects.toThrow(/date is required/);
  });

  it("timeline_update patches the Tuesday item, never a recorded fact", async () => {
    await run("timeline_update", { id: "planned:s1:node:9", date: "2099-03-01", status: "in_progress" });
    expect(writes()[0]).toMatchObject({ method: "PATCH", path: "/tuesday/items/node/9", body: { end_date: "2099-03-01", status: "in_progress" } });
    await expect(run("timeline_update", { id: "commissioning:c1", date: "2026-10-02" })).rejects.toThrow(/recorded in Omegastar/);
  });

  it("timeline_update needs the server to act as you", async () => {
    tuesday = { enabled: true, identity: "service" };
    await expect(run("timeline_update", { id: "planned:s1:node:9", status: "done" })).rejects.toThrow(/as a service/);
  });

  it("timeline_delete unlinks every link that puts the item on the site", async () => {
    const out = await run("timeline_delete", { id: "planned:s1:node:9" });
    expect(out.unlinked).toEqual(["l1", "l2"]);
    expect(writes().map((w) => [w.method, w.path, w.body])).toEqual([
      ["PATCH", "/tuesday-links/l1", { active: false }],
      ["PATCH", "/tuesday-links/l2", { active: false }],
    ]);
  });
});
