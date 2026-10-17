import { afterEach, describe, expect, it } from "vitest";
import { ConnectError, setDevProxy } from "../../omega/connect";
import { omegastarReady, signInLine } from "../../omega/osRest";
import type { Settings } from "../../omega/settings";
import {
  bomView,
  caveatLine,
  exceptions,
  groupRuns,
  wiringSentence,
  filterRows,
  loadSites,
  loadWiring,
  newestWiredSite,
  partLabel,
  sortRows,
  SPEC_PENDING,
  summarise,
  toRows,
  type Call,
  type RawConnection,
  type RawFl,
  type SiteBom,
} from "./data";
import { fakeCall } from "./__tests__/fakeOmegastar";
import fixture from "./__tests__/fixtures/omegastar-local.json";
import { setWiringCall, wiringTools } from "./tools";
import { defaultPlane, inPlane, layout, NODE_W, planeOf, sharedPrefix, tierOf } from "./graph";

const MIDEAST = "SITE-SIM-MIDEAST-01";
const BENCH = "X04R1-WIR-BENCH-01";

/** fakeCall, counting calls and refusing the BOM when asked (an older Omegastar). */
function counting(noBom = false) {
  const paths: string[] = [];
  const call: Call = async (m, path, body) => {
    paths.push(path);
    if (noBom && path.endsWith("/bom")) throw new ConnectError({ status: 404, code: "not_found", message: "no route" });
    return fakeCall(m, path, body);
  };
  return { call, paths };
}

async function site(code: string, call: Call = fakeCall) {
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

describe("the test fake Omegastar (a devbox capture)", () => {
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
    const first = await fakeCall("GET", `/api/v1/connections?site_id=${s.id}&limit=20`);
    const body = first.body as { items: RawConnection[]; next_cursor: string | null };
    expect(body.items).toHaveLength(20);
    expect(body.next_cursor).toBeTruthy();
    const planned = await fakeCall("GET", `/api/v1/connections?site_id=${s.id}&limit=200&status=planned`);
    expect((planned.body as { items: unknown[] }).items.length).toBeGreaterThan(20);
    const tested = await fakeCall("GET", `/api/v1/connections?site_id=${s.id}&limit=200&status=tested`);
    expect((tested.body as { items: unknown[] }).items).toHaveLength(0);
    await expect(fakeCall("POST", "/api/v1/connections", {})).rejects.toMatchObject({ code: "read_only" });
  });

  it("opens on the site with the newest run", async () => {
    const id = await newestWiredSite(fakeCall);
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
    const d = await loadWiring(await site(BENCH), fakeCall);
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
    expect(sortRows(rows, "from").map((r) => r.id)).toEqual(["2", "1", "4", "3"]);
    expect(sortRows(rows, "class").map((r) => r.cls)).toEqual(["fibre", "fibre", "ground", "exotic"]);
    expect(sortRows(rows, "status").map((r) => r.status)).toEqual(["planned", "planned", "planned", "tested"]);
  });
});

describe("bomView", () => {
  it("splits connection lines (by class while the spec is open) from the kit, with totals", async () => {
    const d = await loadWiring(await site(MIDEAST), fakeCall);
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

describe("the diagram: bundled, by plane, with names", () => {
  // A cable schedule: a block, one unit with two hives and a PCU, a second unit.
  const fls = [
    fl("blk", "B00", "block"),
    fl("sub", "SUBSTATION", "substation"),
    fl("c0", "B00-R0-C0", "slot", "blk"),
    fl("h1", "B00-R0-C0/HIVE-1", "hive", "c0"),
    fl("h2", "B00-R0-C0/HIVE-2", "hive", "c0"),
    fl("pcu", "B00-R0-C0/PCU", "pcu", "c0"),
    fl("c1", "B00-R0-C1", "slot", "blk"),
  ];
  const rows = toRows({
    connections: [
      conn("1", "c0", "h1", "control"),
      conn("2", "c0", "h1", "lv_power"),
      conn("3", "c0", "h2", "lv_power"),
      conn("4", "pcu", "c0", "lv_power"),
      conn("5", "c0", "blk", "lv_power"),
      conn("6", "c1", "blk", "lv_power"),
      conn("7", "blk", "sub", "mv_power"),
    ],
    fls,
    bom: null,
  });

  it("folds a unit's equipment into the unit, with a count, and opens it on request", () => {
    const g = layout(rows, fls);
    expect(g.nodes.map((n) => n.id).sort()).toEqual(["blk", "c0", "c1", "sub"]);
    const c0 = g.nodes.find((n) => n.id === "c0")!;
    expect([c0.inner, c0.expandable, c0.name]).toEqual([4, true, "Spot 0"]);
    expect(g.edges.map((e) => e.id).sort()).toEqual(["blk|c0|lv_power", "blk|c1|lv_power", "blk|sub|mv_power"]);
    const open = layout(rows, fls, new Set(["c0"]));
    expect(open.nodes.map((n) => n.name).sort()).toEqual([
      "Block 0",
      "Spot 0",
      "Spot 0 · Hive 1",
      "Spot 0 · Hive 2",
      "Spot 0 · PCU",
      "Spot 1",
      "Substation",
    ]);
    // c0 → h1 carries two classes: two curves, a few pixels apart
    const toH1 = open.edges.filter((e) => e.from === "c0" && e.to === "h1");
    expect(toH1.map((e) => e.cls).sort()).toEqual(["control", "lv_power"]);
    expect(toH1[0].d).not.toEqual(toH1[1].d);
    expect(open.nodes.find((n) => n.id === "c0")!.expanded).toBe(true);
  });

  it("folds P3 units into their sub-block, and bundles their runs into one line with a count", () => {
    const bf = [
      fl("sb", "X04R1-B01-SB01", "subblock"),
      fl("m1", "X04R1-B01-SB01-G1-M01", "p3_slot", "sb"),
      fl("m2", "X04R1-B01-SB01-G1-M02", "p3_slot", "sb"),
      fl("acc", "X04R1-B01-SB01-G1-ACC", "ac_combiner", "sb"),
    ];
    const br = toRows({ connections: [conn("a", "acc", "m1", "lv_power"), conn("b", "acc", "m2", "lv_power")], fls: bf, bom: null });
    const g = layout(br, bf);
    const sb = g.nodes.find((n) => n.id === "sb")!;
    expect([sb.members, sb.tier, sb.name, sb.short]).toEqual([2, "unit", "Sub-block SB01", "SB01"]);
    expect(g.edges).toHaveLength(1);
    expect(g.edges[0].runs).toEqual(["a", "b"]);
    expect(
      layout(br, bf, new Set(["sb"]))
        .nodes.map((n) => n.name)
        .sort(),
    ).toEqual(["AC combiner", "P3 unit M01", "P3 unit M02"]);
  });

  it("opens a whole wiring model on Power and a cable schedule on All", async () => {
    expect(defaultPlane(rows)).toBe("all");
    const bench = toRows(await loadWiring(await site(BENCH), fakeCall));
    expect(defaultPlane(bench)).toBe("power");
    expect(bench.filter((r) => inPlane(r, "power")).every((r) => ["lv_power", "mv_power", "dc_power"].includes(r.cls))).toBe(true);
    expect(["fibre", "control", "ground", "dc_power"].map(planeOf)).toEqual(["network", "control", "ground", "power"]);
  });

  it("lays out the captured sites in role columns within the drawing", async () => {
    for (const code of [MIDEAST, BENCH]) {
      const d = await loadWiring(await site(code), fakeCall);
      const all = toRows(d);
      const g = layout(
        all.filter((r) => inPlane(r, defaultPlane(all))),
        d.fls,
      );
      expect(g.nodes.every((n) => n.x + NODE_W <= g.width && n.y <= g.height)).toBe(true);
      for (const e of g.edges) expect(e.d).toMatch(/^M[\d.]+ [\d.-]+ C/);
      expect(g.nodes.length).toBeLessThan(25);
    }
  });

  it("with every plane drawn, the site controller and ground grid share the switch's column (no line behind a node)", async () => {
    const d = await loadWiring(await site(BENCH), fakeCall);
    const g = layout(toRows(d), d.fls);
    const net = g.nodes.filter((n) => ["net_switch", "ground_grid", "site_controller"].includes(n.kind));
    if (net.some((n) => n.kind === "net_switch") && net.some((n) => n.kind !== "net_switch")) {
      expect(new Set(net.map((n) => n.x)).size).toBe(1);
      expect(g.columns.map((c) => c.label)).toContain(net.some((n) => n.kind === "ground_grid") ? "Network & ground" : "Network");
    }
    expect(g.columns.map((c) => c.id)).not.toContain("ground");
  });

  it("knows the kinds the producers write, and the shared code prefix", () => {
    expect(["grid_poi", "block", "net_switch", "p3_slot", "hive", "ground_grid"].map(tierOf)).toEqual(["grid", "dist", "net", "unit", "part", "ground"]);
    expect(tierOf("something_new")).toBe("unit");
    expect(sharedPrefix(["X04R1-B01-SB01-GG", "X04R1-B01-SB02-PR", "X04R1-MTR"])).toBe("X04R1-");
    expect(sharedPrefix(["B00-R0-C1/HIVE-5", "B00-R0-C7"])).toBe("B00-R0-");
    expect(sharedPrefix(["only"])).toBe("");
  });
});

describe("the page's words", () => {
  it("says the site in one sentence", async () => {
    const rows = toRows(await loadWiring(await site(MIDEAST), fakeCall));
    expect(wiringSentence(rows)).toBe("56 cable runs planned for 6 units · 1.1 km · none pulled yet · cable specs waiting on electrical design");
    const moved = rows.map((r, i) => (i < 3 ? { ...r, status: i === 0 ? "tested" : "pulled", partId: "p" } : r));
    expect(wiringSentence(moved)).toMatch(/^56 cable runs for 6 units · 1.1 km · 3 pulled, 1 tested · 53 cable specs waiting on electrical design$/);
    expect(wiringSentence([])).toBe("No cable runs at this site yet.");
  });

  it("says the caveats once", async () => {
    const rows = toRows(await loadWiring(await site(BENCH), fakeCall));
    expect(caveatLine(rows)).toBe("Simulated (scenario wiring-bench/X04R1). Lengths are illustrative, not measured.");
    const mixed = rows.map((r, i) => (i === 0 ? { ...r, sourceStatus: "measured", simulated: false } : r));
    expect(caveatLine(mixed)).toBe(
      `${rows.length - 1} of ${rows.length} runs simulated (scenario wiring-bench/X04R1). Lengths: ${rows.length - 1} illustrative, 1 measured.`,
    );
  });

  it("groups the table by unit, site-wide first, and shows only exceptions on a run", async () => {
    const rows = toRows(await loadWiring(await site(MIDEAST), fakeCall));
    const groups = groupRuns(rows);
    expect(groups[0].label).toBe("Site-wide");
    expect(groups.slice(1).map((g) => g.label)).toEqual(["Spot 0", "Spot 1", "Spot 4", "Spot 5", "Spot 6", "Spot 7"]);
    expect(groups.reduce((n, g) => n + g.rows.length, 0)).toBe(rows.length);
    expect(groups[1].classes.map((c) => c.cls)).toEqual(["control", "lv_power"]);
    expect(exceptions(rows[0])).toEqual([]);
    expect(exceptions({ ...rows[0], partId: "p", part: "CBL-4C-16", sourceStatus: "measured" })).toEqual(["CBL-4C-16", "measured length"]);
  });
});

describe("live only: Omegastar or a sign-in state, never bundled data", () => {
  const settings = (patch: Partial<{ url: string; key: boolean; mode: string }>) =>
    ({ omegastar: { url: patch.url ?? "" }, secrets: { omegastarKey: patch.key ?? false }, commission: { mode: patch.mode ?? "auto" } }) as unknown as Settings;
  afterEach(() => setDevProxy(null));

  it("is not ready in a browser or without settings, whatever the Commission mode says", () => {
    expect(omegastarReady(null)).toBe(false);
    expect(omegastarReady(settings({ url: "http://127.0.0.1:8080", key: true }))).toBe(false); // a browser: no desktop app
    expect(omegastarReady(settings({ mode: "live" }))).toBe(false);
    expect(signInLine(settings({ url: "x", key: true }))).toMatch(/desktop app/);
  });

  it("reads live through the dev proxy, even with the Commission mode on demo", () => {
    setDevProxy({ enabled: true, omegastar: "127.0.0.1:8080", ems: [], writes: false } as never);
    expect(omegastarReady(settings({ mode: "demo" }))).toBe(true);
  });

  it("connections_list refuses instead of answering from a capture when Omegastar isn't connected", async () => {
    setWiringCall(null);
    await expect(wiringTools[0].run({}, {} as never)).rejects.toThrow(/Not connected to Omegastar/);
  });
});
