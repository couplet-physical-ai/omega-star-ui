import { describe, expect, it } from "vitest";
import type { Commissioning, EmsLink, FunctionalLocation } from "../../omega/data";
import { fixtureInput } from "../ops/testInput";
import { installed, item, link, ncr, NOW, site, STAMP } from "../ops/testRows";
import {
  buildMarks,
  clusterMarks,
  DAY,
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
