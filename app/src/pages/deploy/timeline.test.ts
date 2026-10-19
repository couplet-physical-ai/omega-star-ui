import { describe, expect, it } from "vitest";
import type { Commissioning, EmsLink, FunctionalLocation } from "../../omega/data";
import { fixtureInput } from "../ops/testInput";
import { installed, item, link, ncr, NOW, site, STAMP } from "../ops/testRows";
import {
  buildMarks,
  clusterMarks,
  DAY,
  defaultZoom,
  eventGroups,
  shortDay,
  shortRange,
  siteLife,
  siteStages,
  stageEvents,
  stageTotals,
  summaryLine,
  unitRows,
  unitStageOf,
  unitName,
  fmtDay,
  layoutRow,
  localDay,
  markRange,
  packLanes,
  parseDay,
  periodStart,
  scaleFor,
  siteRows,
  timeWindow,
  type Mark,
  type TimelineInput,
} from "./timeline";

const TODAY = parseDay("2026-10-15")!;
const d = (s: string) => parseDay(s)!;
const fl: FunctionalLocation = { ...STAMP, id: "fl1", site_id: "s1", code: "P3-01", name: "Pad 1", kind: "pad", parent_id: null };
const comm = (id: string, p: Partial<Commissioning> = {}): Commissioning => ({
  ...STAMP, id, serial_id: "ser-1", site_id: "s1", functional_location_id: "fl1", ems_link_id: null, checklist: [], status: "open", completed_at: null,
  created_at: "2026-10-01T09:00:00Z", ...p,
});
const ems = (id: string, p: Partial<EmsLink> = {}): EmsLink => ({
  ...STAMP, person_id: null, agent_id: null, id, serial_id: "ser-1", ems_site_id: "site-0042", ems_system_id: "p3-01", tag_map: {}, active: true,
  created_at: "2026-10-09T00:00:00Z", ...p,
});
const input = (p: Partial<TimelineInput> = {}): TimelineInput => ({
  sites: [site("s1", "SITE-A"), { ...site("s2", "SITE-B"), ems_site_id: "site-0099" }],
  commissionings: [],
  installed: [],
  emsLinks: [],
  links: [],
  faults: [],
  ncrs: [],
  fls: [fl],
  ...p,
});
const byId = (ms: Mark[], id: string) => ms.find((m) => m.id === id)!;

describe("days", () => {
  it("parses real days and ISO stamps only", () => {
    expect(parseDay("2026-10-15")).toBe(Date.UTC(2026, 9, 15));
    expect(parseDay("2026-10-15T23:59:00Z")).toBe(Date.UTC(2026, 9, 15));
    expect(parseDay("2026-02-30")).toBeNull();
    expect(parseDay(null)).toBeNull();
    expect(fmtDay(Date.UTC(2026, 0, 2))).toBe("2026-01-02");
    expect(localDay(new Date(2026, 9, 15, 23, 30))).toBe(Date.UTC(2026, 9, 15));
  });
});

describe("buildMarks", () => {
  it("turns commissionings, installs and EMS links into solid facts", () => {
    const { marks } = buildMarks(
      input({
        commissionings: [comm("c1", { status: "complete", completed_at: "2026-10-05T12:00:00Z" }), comm("c2")],
        installed: [installed("ser-1", "s1")],
        emsLinks: [ems("e1"), ems("e2", { serial_id: "ser-x", ems_site_id: "site-0099" }), ems("e3", { serial_id: "ser-y", ems_site_id: "nowhere" })],
      }),
      TODAY,
    );
    const c1 = byId(marks, "commissioning:c1");
    expect([c1.title, c1.start, c1.end, c1.state, c1.plan]).toEqual(["Commissioning P3-01", d("2026-10-01"), d("2026-10-05"), "done", false]);
    expect(c1.open).toEqual({ kind: "os.entity", params: { type: "commissioning", id: "c1" } });
    // an open commissioning runs to today
    expect([byId(marks, "commissioning:c2").end, byId(marks, "commissioning:c2").state]).toEqual([TODAY, "active"]);
    expect(byId(marks, "install:ia-ser-1-s1")).toMatchObject({ siteId: "s1", end: null, state: "done", start: d("2026-09-15") });
    // EMS links find their site through the install, else the site's EMS id; others are dropped
    expect([byId(marks, "ems:e1").siteId, byId(marks, "ems:e2").siteId]).toEqual(["s1", "s2"]);
    expect(marks.some((m) => m.id === "ems:e3")).toBe(false);
  });

  it("draws Tuesday items that track a site as hollow plans, overdue when late", () => {
    const { marks, undated } = buildMarks(
      input({
        ncrs: [ncr("n1", { site_id: "s2" })],
        links: [
          link("l1", "site", "s1", item(1, { start_date: "2026-11-01", end_date: "2026-11-20", owner_email: "ada@exowatt.com" })),
          link("l2", "site", "s1", item(2, { end_date: "2026-10-10" })),
          link("l3", "site", "s1", item(3, { end_date: "2026-10-10", status: "done" })),
          link("l4", "ncr", "n1", item(4, { end_date: "2026-12-01" })),
          link("l5", "site", "s1", item(5, { end_date: "2026-12-01" }), { relation: "related" }),
          link("l6", "site", "s1", item(6)),
        ],
      }),
      TODAY,
    );
    const p1 = byId(marks, "planned:s1:node:1");
    expect([p1.plan, p1.start, p1.end, p1.state, p1.owner]).toEqual([true, d("2026-11-01"), d("2026-11-20"), "planned", "ada@exowatt.com"]);
    expect(p1.open).toEqual({ kind: "app", params: { url: "https://tuesday.test/s/x/nodes/1" } });
    expect([byId(marks, "planned:s1:node:2").state, byId(marks, "planned:s1:node:2").end]).toEqual(["overdue", null]);
    expect(byId(marks, "planned:s1:node:3").state).toBe("done");
    expect(byId(marks, "planned:s2:node:4").siteId).toBe("s2");
    expect(marks.some((m) => m.id.includes("node:5"))).toBe(false); // related, not tracking
    expect(undated.map((u) => u.item.id)).toEqual([6]);
  });

  it("builds a row per site, in code order, counting overdue plans", () => {
    const { marks } = buildMarks(input({ links: [link("l2", "site", "s1", item(2, { end_date: "2026-10-10" }))] }), TODAY);
    const rows = siteRows(input().sites, marks);
    expect(rows.map((r) => [r.site.code, r.marks.length, r.overdue])).toEqual([["SITE-A", 1, 1], ["SITE-B", 0, 0]]);
  });

  it("has facts and plans for a two-site dataset", () => {
    const { marks } = buildMarks(fixtureInput(NOW), localDay(new Date(NOW)));
    expect(marks.some((m) => m.plan)).toBe(true);
    expect(marks.some((m) => !m.plan)).toBe(true);
  });
});

describe("clusterMarks", () => {
  const pt = (id: string, day: string, p: Partial<Mark> = {}): Mark =>
    ({ id, siteId: "s1", type: "install", plan: false, title: "Installed " + id, start: d(day), end: null, state: "done", status: "installed", owner: null, open: { kind: "x" }, ...p }) as Mark;

  it("folds same-kind, same-state points on one day into one mark", () => {
    const out = clusterMarks([pt("a", "2026-10-15"), pt("b", "2026-10-15"), pt("c", "2026-10-16"), pt("d", "2026-10-15", { state: "failed" })]);
    expect(out.map((m) => [m.title, m.count ?? 1])).toEqual([["Install ×2", 2], ["Installed c", 1], ["Installed d", 1]]);
    expect(out[0].open).toBeNull();
  });

  it("leaves ranges alone", () => {
    const r = pt("r", "2026-10-01", { end: d("2026-10-20") });
    expect(clusterMarks([r, { ...r, id: "r2" }])).toHaveLength(2);
  });
});

describe("scale and layout", () => {
  it("spans whole periods around today and every mark", () => {
    const m = { start: d("2026-03-10"), end: d("2027-02-01") } as Mark;
    expect(timeWindow([], TODAY, "month")).toEqual({ from: d("2026-09-01"), to: d("2027-02-01") });
    expect(timeWindow([m], TODAY, "quarter")).toEqual({ from: d("2026-01-01"), to: d("2027-04-01") });
    expect(periodStart(d("2026-11-20"), "quarter")).toBe(d("2026-10-01"));
    expect(periodStart(d("2026-11-20"), "month", 2)).toBe(d("2027-01-01"));
  });

  it("ticks months, or quarters with month gridlines", () => {
    const month = scaleFor({ from: d("2026-11-01"), to: d("2027-02-01") }, "month");
    expect(month.ticks.map((t) => [t.label, t.sub ?? ""])).toEqual([["Nov", "2026"], ["Dec", ""], ["Jan", "2027"]]);
    expect(month.width).toBe(92 * 5);
    expect(month.x(d("2026-11-02"))).toBe(5);
    expect(month.dayAt(12)).toBe(d("2026-11-03"));
    const q = scaleFor({ from: d("2026-10-01"), to: d("2027-04-01") }, "quarter");
    expect(q.ticks.filter((t) => !t.minor).map((t) => `${t.label} ${t.sub}`)).toEqual(["Q4 2026", "Q1 2027"]);
    expect(q.ticks.filter((t) => t.minor)).toHaveLength(4);
  });

  it("packs marks whose labels would collide into separate lanes", () => {
    const scale = scaleFor({ from: d("2026-10-01"), to: d("2027-01-01") }, "month");
    const mk = (id: string, start: string, end: string | null = null) =>
      ({ id, title: "A fairly long milestone title", start: d(start), end: end ? d(end) : null }) as Mark;
    const { placed, lanes } = layoutRow([mk("a", "2026-10-02"), mk("b", "2026-10-04"), mk("c", "2026-12-20"), mk("r", "2026-10-05", "2026-10-09")], scale);
    const lane = Object.fromEntries(placed.map((p) => [p.m.id, p.lane]));
    expect(lane.a).not.toBe(lane.b);
    expect(lane.c).toBe(0);
    expect(lanes).toBe(3);
    const r = placed.find((p) => p.m.id === "r")!;
    expect([r.range, r.x0, r.x1]).toEqual([true, 4 * 5, 9 * 5]);
    expect(packLanes([{ id: "x", x0: 0, x1: 10 }, { id: "y", x0: 20, x1: 30 }]).count).toBe(1);
  });

  it("formats ranges", () => {
    expect(markRange({ start: d("2026-10-14"), end: null } as Mark)).toBe("14 Oct 2026");
    expect(markRange({ start: d("2026-10-14"), end: d("2026-11-02") } as Mark)).toBe("14 Oct 2026 – 2 Nov 2026");
    expect(DAY).toBe(86_400_000);
  });
});

describe("for people", () => {
  it("names places in the kit's words: grid spots, slots; never the code", () => {
    const f = (code: string, name = "") => ({ code, name });
    expect(unitName(f("B00-R0-C1"))).toBe("Block 0, row 0, spot 1");
    expect(unitName(f("X04R1-B00-R0-C7"))).toBe("Block 0, row 0, spot 7");
    expect(unitName(f("P3-QR-06"))).toBe("Slot 6");
    expect(unitName(f("LIVE3-P3-SLOT-01"))).toBe("Slot 1");
    expect(unitName(f("ODD-1", "Pad 1 (sim)"))).toBe("Pad 1");
    expect(unitName(null)).toBe("A unit");
  });

  it("short dates drop the year only for this year", () => {
    expect(shortDay(d("2026-10-05"), TODAY)).toBe("Oct 5");
    expect(shortDay(d("2020-02-01"), TODAY)).toBe("Feb 1, 2020");
    expect(shortRange({ start: d("2026-10-01"), end: d("2026-10-05") }, TODAY)).toBe("Oct 1 – Oct 5");
    expect(shortRange({ start: d("2026-10-01"), end: null }, TODAY)).toBe("Oct 1");
  });

  it("week zoom ticks Mondays with day gridlines", () => {
    const w = scaleFor({ from: d("2026-10-12"), to: d("2026-10-26") }, "week");
    expect(w.ticks.filter((t) => !t.minor).map((t) => t.label)).toEqual(["Oct 12", "Oct 19"]);
    expect(w.ticks.filter((t) => t.minor)).toHaveLength(12);
    expect(periodStart(d("2026-10-15"), "week")).toBe(d("2026-10-12"));
  });

  it("picks the week view when everything is within six weeks of today", () => {
    expect(defaultZoom([{ start: d("2026-10-01"), end: d("2026-10-20") } as Mark], TODAY)).toBe("week");
    expect(defaultZoom([{ start: d("2026-12-07"), end: null } as Mark], TODAY)).toBe("month");
    expect(defaultZoom([], TODAY)).toBe("month");
  });

  const flC = (n: number): FunctionalLocation => ({ ...STAMP, id: `fl-${n}`, site_id: "s1", code: `B00-R0-C${n}`, name: `C${n}`, kind: "p3_slot", parent_id: null });
  const loop = () => {
    const fls = [flC(1), flC(2)];
    const inst = [{ ...installed("ser-1", "s1"), functional_location_id: "fl-1" }, { ...installed("ser-2", "s1"), functional_location_id: "fl-2", valid_from: "2026-12-07T00:00:00Z" }];
    // three check runs for unit C1 (a simulation loop), one passed; C2 has one open run
    const comms = [
      comm("k1", { functional_location_id: "fl-1", status: "complete", completed_at: "2026-10-03T00:00:00Z" }),
      comm("k2", { functional_location_id: "fl-1", status: "complete", completed_at: "2026-10-04T00:00:00Z" }),
      comm("k3", { functional_location_id: "fl-1", status: "complete", completed_at: "2026-10-05T00:00:00Z" }),
      comm("k4", { functional_location_id: "fl-2", serial_id: "ser-2" }),
    ];
    const links = [ems("e1"), ems("e2", { serial_id: "ser-2", active: false })];
    const { marks } = buildMarks(input({ sites: [{ ...site("s1", "SITE-A"), status: "planned" }], fls, installed: inst, commissionings: comms, emsLinks: links }), TODAY);
    return siteRows([{ ...site("s1", "SITE-A"), status: "planned" }], marks);
  };

  it("labels marks as sentences about units", () => {
    const marks = loop()[0].marks;
    expect(marks.find((m) => m.id === "commissioning:k3")?.label).toBe("Block 0, row 0, spot 1 commissioned");
    expect(marks.find((m) => m.id === "commissioning:k4")?.label).toBe("Block 0, row 0, spot 2: checks in progress");
    expect(marks.find((m) => m.id === "ems:e1")?.label).toBe("Block 0, row 0, spot 1 enrolled in EMS");
    expect(marks.find((m) => m.id === "ems:e2")?.label).toBe("Block 0, row 0, spot 2: EMS link removed");
    expect(marks.find((m) => m.type === "install" && m.unitKey === "fl-2")?.future).toBe(true);
  });

  it("names a unit by its serial when it is known, so live-demo and QR-bench units stay apart", () => {
    const fls = [flC(1), flC(2)];
    const inst = [{ ...installed("ser-1", "s1"), functional_location_id: "fl-1" }, { ...installed("ser-2", "s1"), functional_location_id: "fl-2" }];
    const serials = new Map([["ser-1", "LIVE2-P3-SIM-0001"], ["ser-2", "X04R1-QR-P3-0001"]]);
    const { marks } = buildMarks(input({ sites: [site("s1", "SITE-A")], fls, installed: inst, emsLinks: [ems("e1")] }), TODAY, serials);
    expect(marks.filter((m) => m.type === "install").map((m) => m.label).sort()).toEqual(["P3 #0001 · Live demo 2 installed", "P3 #0001 · QR bench installed"]);
    expect(marks.find((m) => m.id === "ems:e1")?.label).toBe("P3 #0001 · Live demo 2 enrolled in EMS");
  });

  it("drops the run's tail inside one site when nothing there collides (the group already names the site)", () => {
    const fls = [flC(1), flC(2)];
    const inst = [{ ...installed("ser-1", "s1"), functional_location_id: "fl-1" }, { ...installed("ser-2", "s1"), functional_location_id: "fl-2" }];
    const serials = new Map([["ser-1", "X04R1-P3-SIM-0001"], ["ser-2", "X04R1-P3-SIM-0002"]]);
    const { marks } = buildMarks(input({ sites: [site("s1", "SITE-A")], fls, installed: inst, emsLinks: [] }), TODAY, serials);
    expect(marks.map((m) => m.unitName).sort()).toEqual(["P3 #0001", "P3 #0002"]);
    expect(marks.map((m) => m.label).sort()).toEqual(["P3 #0001 installed", "P3 #0002 installed"]);
  });

  it("counts stages by unit, not by record, and says what looks wrong", () => {
    const [s] = siteStages(loop(), TODAY, () => 0);
    expect([s.install.units, s.commissioning.units, s.commissioning.records, s.commissioning.other, s.ems.units, s.ems.other]).toEqual([2, 1, 4, 1, 1, 1]);
    expect(s.warnings).toEqual(["Install dated Dec 7 (future)", "Site still marked Planned"]);
    expect(summaryLine([s])).toBe("1 site · 2 units installed · 1 commissioned · 1 enrolled · 0 online now · nothing late");
    // Without the fleet's facts the line leaves "online now" out rather than guess.
    expect(summaryLine(siteStages(loop(), TODAY))).toBe("1 site · 2 units installed · 1 commissioned · 1 enrolled · nothing late");
  });

  it("groups repeated records into one event per unit, newest first", () => {
    const groups = eventGroups(loop()[0].marks);
    const c1 = groups.find((g) => g.type === "commissioning" && g.mark.unitKey === "fl-1")!;
    expect([c1.runs, c1.mark.id, c1.first, c1.last]).toEqual([3, "commissioning:k3", d("2026-10-01"), d("2026-10-05")]);
    const at = groups.map((g) => g.last);
    expect([...at].sort((a, b) => b - a)).toEqual(at);
    expect(groups[0].mark.label).toBe("Block 0, row 0, spot 2 installed");
  });

  it("strip totals, stage filters and the old kind links", () => {
    const stages = siteStages(loop(), TODAY, () => 1);
    expect(stageTotals(stages)).toEqual({ deploy: 2, commission: 1, ems: 1, operate: 1, future: 1, late: 0 });
    expect(unitStageOf("commission")).toBe("commission");
    expect(unitStageOf(null, "install")).toBe("deploy");
    expect(unitStageOf("", "planned")).toBeNull();
    const groups = eventGroups(loop()[0].marks);
    expect(stageEvents(groups, "deploy").every((g) => g.type === "install")).toBe(true);
    expect(stageEvents(groups, "operate").every((g) => g.type === "ems" && g.mark.raw !== "inactive")).toBe(true);
    expect(stageEvents(groups, null)).toHaveLength(groups.length);
  });

  it("a site's own lifetime: done when every unit got there, the first short step is current", () => {
    const [s] = siteStages(loop(), TODAY, () => 0);
    const life = siteLife(s, TODAY);
    expect(life.map((x) => [x.key, x.state, x.note])).toEqual([
      ["deploy", "problem", "Dec 7 · future"],
      ["commission", "current", "1 of 2"],
      ["ems", "upcoming", "1 of 2"],
      ["operate", "upcoming", "None"],
    ]);
    expect(life[0].hint).toMatch(/dated Dec 7, after today/);
    expect(siteLife(siteStages(siteRows([site("s9", "EMPTY")], []), TODAY)[0], TODAY)).toEqual([]);
  });

  it("folds a site's events to one row per unit: furthest milestone, problems first", () => {
    const rows = unitRows(eventGroups(loop()[0].marks));
    expect(rows.map((r) => [r.name, r.stage, r.problem, r.serialId])).toEqual([
      ["Block 0, row 0, spot 2", "deploy", "future", "ser-2"],
      ["Block 0, row 0, spot 1", "ems", null, "ser-1"],
    ]);
    expect(rows[1].last).toBe(d("2026-10-09"));
    // a stage keeps only units with its events, dated by them
    const commissioned = unitRows(eventGroups(loop()[0].marks), "commission");
    expect(commissioned.map((r) => [r.name, r.last])).toEqual([["Block 0, row 0, spot 1", d("2026-10-05")]]);
  });
});
