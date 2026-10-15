import { describe, expect, it } from "vitest";
import { ConnectError } from "../../omega/connect";
import type { Settings } from "../../omega/settings";
import {
  bomView,
  filterRows,
  loadSites,
  loadWiring,
  newestWiredSite,
  partLabel,
  sortRows,
  SPEC_PENDING,
  summarise,
  toRows,
  wiringMode,
  type Call,
  type RawConnection,
  type RawFl,
  type SiteBom,
} from "./data";
import { demoCall } from "./demo";
import fixture from "./fixtures/omegastar-local.json";
import { layout, NODE_W, sharedPrefix, tierOf } from "./graph";

const MIDEAST = "SITE-SIM-MIDEAST-01";
const BENCH = "X04R1-WIR-BENCH-01";

/** demoCall, counting calls and refusing the BOM when asked (an older Omegastar). */
function counting(noBom = false) {
  const paths: string[] = [];
  const call: Call = async (m, path, body) => {
    paths.push(path);
    if (noBom && path.endsWith("/bom")) throw new ConnectError({ status: 404, code: "not_found", message: "no route" });
    return demoCall(m, path, body);
  };
  return { call, paths };
}

async function site(code: string, call: Call = demoCall) {
  return (await loadSites(call)).find((s) => s.code === code)!;
}

const fl = (id: string, code: string, kind: string, parent: string | null = null): RawFl => ({ id, site_id: "s", code, name: code, kind, parent_id: parent });
const conn = (id: string, from: string, to: string, cls: string, extra: Partial<RawConnection> = {}): RawConnection => ({
  id,
  site_id: "s",
  code: id,
  from_functional_location_id: from,
  from_port: "out",
  to_functional_location_id: to,
  to_port: "in",
  cable_part_id: null,
  cable_class: cls,
  length_m: 10,
  route: {},
  source_status: "illustrative",
  status: "planned",
  scenario: null,
  ...extra,
});

describe("the demo Omegastar (the captured fixture)", () => {
  it("keeps every site at 60 runs or fewer, with no keys in it", () => {
    const text = JSON.stringify(fixture);
    expect(text).not.toMatch(/Bearer|os_[A-Za-z0-9]{16}|api[_-]?key/i);
    const per = new Map<string, number>();
    for (const c of fixture.connections) per.set(c.site_id, (per.get(c.site_id) ?? 0) + 1);
    expect([...per.values()].every((n) => n <= 60)).toBe(true);
    expect(per.size).toBe(2);
  });

  it("pages lists by cursor and filters connections like the server", async () => {
    const s = await site(BENCH);
    const first = await demoCall("GET", `/api/v1/connections?site_id=${s.id}&limit=20`);
    const body = first.body as { items: RawConnection[]; next_cursor: string | null };
    expect(body.items).toHaveLength(20);
    expect(body.next_cursor).toBeTruthy();
    const planned = await demoCall("GET", `/api/v1/connections?site_id=${s.id}&limit=200&status=planned`);
    expect((planned.body as { items: unknown[] }).items.length).toBeGreaterThan(20);
    const tested = await demoCall("GET", `/api/v1/connections?site_id=${s.id}&limit=200&status=tested`);
    expect((tested.body as { items: unknown[] }).items).toHaveLength(0);
    await expect(demoCall("POST", "/api/v1/connections", {})).rejects.toMatchObject({ code: "read_only" });
  });

  it("opens on the site with the newest run", async () => {
    const id = await newestWiredSite(demoCall);
    expect([(await site(MIDEAST)).id, (await site(BENCH)).id]).toContain(id);
  });
});

describe("loadWiring + toRows", () => {
  it("joins each run with its functional locations, following cursors", async () => {
    const { call, paths } = counting();
    const d = await loadWiring(await site(MIDEAST, call), call);
    expect(d.connections.length).toBe(fixture.connections.filter((c) => c.site_id === d.site.id).length);
    expect(paths.some((p) => p.includes("/functional-locations?") && p.includes(`site_id=${d.site.id}`))).toBe(true);
    const rows = toRows(d);
    expect(rows.every((r) => !/^[0-9a-f]{8}$/.test(r.from.code) && !/^[0-9a-f]{8}$/.test(r.to.code))).toBe(true);
    const tap = rows.find((r) => r.to.kind === "hive")!;
    expect(tap.from.kind).toBe("slot");
    expect(tap.from.port).toBe("tap");
    expect(tap.simulated).toBe(true);
    expect(tap.scenario).toBe("mideast-deployment-sim");
    expect(tap.sourceStatus).toBe("illustrative");
  });

  it("says spec pending for a run without a cable part, never a made-up part", async () => {
    const d = await loadWiring(await site(BENCH), demoCall);
    const rows = toRows(d);
    expect(rows.every((r) => r.partId === null && partLabel(r) === SPEC_PENDING)).toBe(true);
    const named = toRows({
      connections: [conn("c1", "a", "b", "fibre", { cable_part_id: "p-1" }), conn("c2", "a", "b", "fibre", { cable_part_id: "p-2" })],
      fls: [fl("a", "A", "net_switch"), fl("b", "B", "net_switch")],
      bom: {
        lines: [
          {
            source: "connection",
            part_id: "p-1",
            part_number: "CBL-FIBRE-SM",
            cable_class: "fibre",
            runs: 1,
            qty: 10,
            uom: "m",
            pulled_m: 0,
            source_status: "illustrative",
          },
        ],
      } as SiteBom,
    });
    expect(named.map(partLabel)).toEqual(["CBL-FIBRE-SM", "p-2"]);
  });

  it("still loads when the server has no BOM route", async () => {
    const { call } = counting(true);
    const d = await loadWiring(await site(BENCH, call), call);
    expect(d.bom).toBeNull();
    expect(d.bomError).toBeNull();
    expect(bomView(d.bom)).toBeNull();
  });
});

describe("summary, filters and sort", () => {
  const rows = toRows({
    connections: [
      conn("1", "a", "b", "ground", { length_m: 5 }),
      conn("2", "a", "c", "fibre", { length_m: 30, status: "tested", source_status: "measured" }),
      conn("3", "b", "c", "fibre", { length_m: 12, scenario: "wiring-bench/X04R1", route: { simulated: true } }),
      conn("4", "c", "a", "exotic", { length_m: 1 }),
    ],
    fls: [fl("a", "A-1", "ac_combiner"), fl("b", "A-10", "p3_slot"), fl("c", "A-2", "ground_grid")],
    bom: null,
  });

  it("counts by class (all six, plus unknown ones) and by status", () => {
    const s = summarise(rows);
    expect(s.classes.map((c) => c.cls)).toEqual(["control", "lv_power", "fibre", "dc_power", "mv_power", "ground", "exotic"]);
    expect(s.classes.find((c) => c.cls === "fibre")).toEqual({ cls: "fibre", runs: 2, metres: 42 });
    expect(s.statuses).toEqual({ planned: 3, tested: 1 });
    expect(s.sourceStatuses).toEqual({ illustrative: 3, measured: 1 });
    expect(s.scenarios).toEqual(["wiring-bench/X04R1"]);
    expect(s.simulated).toBe(1);
    expect(s.specPending).toBe(4);
  });

  it("filters by class and status, and sorts by each column", () => {
    expect(filterRows(rows, { cls: "fibre" }).map((r) => r.id)).toEqual(["2", "3"]);
    expect(filterRows(rows, { cls: "fibre", status: "tested" }).map((r) => r.id)).toEqual(["2"]);
    expect(sortRows(rows, "length").map((r) => r.id)).toEqual(["4", "1", "3", "2"]);
    expect(sortRows(rows, "length", true).map((r) => r.id)).toEqual(["2", "3", "1", "4"]);
    // natural order: A-1 < A-2 < A-10
    expect(sortRows(rows, "from").map((r) => r.id)).toEqual(["2", "1", "4", "3"]);
    expect(sortRows(rows, "class").map((r) => r.cls)).toEqual(["fibre", "fibre", "ground", "exotic"]);
    expect(sortRows(rows, "status").map((r) => r.status)).toEqual(["planned", "planned", "planned", "tested"]);
  });
});

describe("bomView", () => {
  it("splits connection lines (by class while the spec is open) from the kit, with totals", async () => {
    const d = await loadWiring(await site(MIDEAST), demoCall);
    const b = bomView(d.bom)!;
    expect(b.runs.length).toBeGreaterThan(0);
    expect(b.runs.every((l) => l.source === "connection" && l.label === SPEC_PENDING)).toBe(true);
    expect(b.runs.map((l) => l.cable_class)).toEqual(["control", "lv_power", "mv_power"]);
    const rows = toRows(d);
    expect(b.runs.reduce((s, l) => s + l.runs, 0)).toBe(rows.length);
    expect(b.metres).toBeCloseTo(
      rows.reduce((s, r) => s + r.lengthM, 0),
      2,
    );
    expect(b.kit.length).toBeGreaterThan(0);
    expect(b.kit.every((l) => l.source === "kit_bom_line")).toBe(true);
    expect(b.slots[0]).toMatchObject({ part_number: "SIM-P3" });
  });
});

describe("the diagram layout", () => {
  it("puts nodes in role columns, sorted by code, and draws every run", async () => {
    const rows = toRows(await loadWiring(await site(BENCH), demoCall));
    const g = layout(rows);
    expect(g.edges).toHaveLength(rows.length);
    expect(g.columns.map((c) => c.id)).toEqual(["grid", "dist", "net", "unit", "ground"]);
    const units = g.nodes.filter((n) => n.tier === "unit").sort((a, b) => a.y - b.y);
    expect(units.map((n) => n.code)).toEqual([...units.map((n) => n.code)].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })));
    expect(g.nodes.every((n) => !n.label.startsWith("X04R1-"))).toBe(true);
    expect(g.nodes.every((n) => n.x + NODE_W <= g.width && n.y <= g.height)).toBe(true);
    for (const e of g.edges) expect(e.d).toMatch(/^M[\d.]+ [\d.-]+ C/);
  });

  it("fans out runs between the same two nodes and arcs runs inside one column", () => {
    const rows = toRows({
      connections: [conn("1", "a", "b", "control"), conn("2", "a", "b", "lv_power"), conn("3", "b", "c", "lv_power")],
      fls: [fl("a", "S/C1", "slot"), fl("b", "S/C1/HIVE-1", "hive"), fl("c", "S/C1/PCU", "pcu")],
      bom: null,
    });
    const g = layout(rows);
    const [one, two, three] = ["1", "2", "3"].map((id) => g.edges.find((e) => e.id === id)!.d);
    expect(one).not.toEqual(two);
    const xs = (d: string) => d.match(/[\d.]+/g)!.map(Number);
    // b and c share the "Unit equipment" column: the arc starts and ends on its right edge
    expect(xs(three)[0]).toBe(xs(three)[6]);
    expect(xs(three)[2]).toBeGreaterThan(xs(three)[0]);
  });

  it("knows the kinds the producers write, and the shared code prefix", () => {
    expect(["grid_poi", "block", "net_switch", "p3_slot", "hive", "ground_grid"].map(tierOf)).toEqual(["grid", "dist", "net", "unit", "part", "ground"]);
    expect(tierOf("something_new")).toBe("unit");
    expect(sharedPrefix(["X04R1-B01-SB01-GG", "X04R1-B01-SB02-PR", "X04R1-MTR"])).toBe("X04R1-");
    expect(sharedPrefix(["B00-R0-C1/HIVE-5", "B00-R0-C7"])).toBe("B00-R0-");
    expect(sharedPrefix(["only"])).toBe("");
  });
});

describe("mode", () => {
  const settings = (patch: Partial<{ url: string; key: boolean; mode: string }>) =>
    ({ omegastar: { url: patch.url ?? "" }, secrets: { omegastarKey: patch.key ?? false }, commission: { mode: patch.mode ?? "auto" } }) as unknown as Settings;
  it("is demo in a browser or without a key, and follows a forced mode", () => {
    expect(wiringMode(null)).toBe("demo");
    expect(wiringMode(settings({ url: "http://127.0.0.1:8080", key: true }))).toBe("demo"); // a browser: no desktop app
    expect(wiringMode(settings({ mode: "live" }))).toBe("live");
    expect(wiringMode(settings({ url: "x", key: true, mode: "demo" }))).toBe("demo");
  });
});
