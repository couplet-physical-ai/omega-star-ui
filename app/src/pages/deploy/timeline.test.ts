import { describe, expect, it } from "vitest";
import {
  DAY,
  bands,
  dailyScale,
  fmtDay,
  labelWidth,
  layoutBand,
  normaliseDoc,
  normaliseMilestone,
  packLanes,
  parseDay,
  quarterLabel,
  quarterOf,
  quarterTicks,
  quarterlyScale,
  seedMilestones,
  sortMilestones,
  type Milestone,
} from "./timeline";

const d = (s: string) => parseDay(s)!;

describe("dates", () => {
  it("parses YYYY-MM-DD as UTC midnight and round-trips", () => {
    expect(d("2026-10-14")).toBe(Date.UTC(2026, 9, 14));
    expect(fmtDay(d("2026-10-14"))).toBe("2026-10-14");
    expect(fmtDay(d("2028-02-29"))).toBe("2028-02-29");
  });
  it("rejects malformed and impossible days", () => {
    for (const s of ["2026-13-01", "2026-02-30", "2026-1-01", "", "nope", 20261014, null, undefined]) {
      expect(parseDay(s)).toBeNull();
    }
  });
});

describe("daily scale", () => {
  const s = dailyScale(d("2026-10-07"), d("2026-10-15"), 100, d("2026-10-14"));
  it("covers both ends inclusively", () => {
    expect(s.ticks).toHaveLength(9);
    expect(s.width).toBe(900);
    expect(s.to).toBe(d("2026-10-16"));
  });
  it("maps days linearly and centres points", () => {
    expect(s.x(d("2026-10-07"))).toBe(0);
    expect(s.x(d("2026-10-10"))).toBe(300);
    expect(s.point(d("2026-10-10"))).toBe(350);
  });
  it("labels ticks and flags today", () => {
    expect(s.ticks[0].label).toBe("Wed 7");
    expect(s.ticks[0].sub).toBe("Oct");
    expect(s.ticks.filter((t) => t.today).map((t) => t.key)).toEqual(["2026-10-14"]);
  });
});

describe("quarterly scale", () => {
  it("indexes and labels quarters", () => {
    expect(quarterOf(d("2026-10-01"))).toBe(2026 * 4 + 3);
    expect(quarterOf(d("2027-03-31"))).toBe(2027 * 4);
    expect(quarterLabel(quarterOf(d("2027-07-01")))).toBe("Q3 2027");
  });
  it("ticks every quarter from Q4 2026 to Q4 2028", () => {
    const t = quarterTicks(d("2026-10-01"), d("2028-12-31"), 100);
    expect(t).toHaveLength(9);
    expect(t[0]).toMatchObject({ label: "Q4", sub: "2026", x: 0, w: 100 });
    expect(t[8]).toMatchObject({ label: "Q4", sub: "2028", x: 800 });
  });
  it("maps within a quarter linearly", () => {
    const s = quarterlyScale(d("2026-10-01"), d("2028-12-31"), 100);
    expect(s.width).toBe(900);
    expect(s.x(d("2026-10-01"))).toBe(0);
    expect(s.x(d("2027-01-01"))).toBe(100);
    expect(s.x(d("2029-01-01"))).toBe(900);
    const mid = s.x(d("2027-02-15"));
    expect(mid).toBeGreaterThan(140);
    expect(mid).toBeLessThan(160);
  });
});

describe("lane packing", () => {
  it("keeps non-overlapping spans on one lane", () => {
    const r = packLanes([
      { id: "a", x0: 0, x1: 50 },
      { id: "b", x0: 60, x1: 100 },
    ]);
    expect(r.count).toBe(1);
  });
  it("stacks overlaps and reuses freed lanes", () => {
    const r = packLanes([
      { id: "a", x0: 0, x1: 100 },
      { id: "b", x0: 10, x1: 50 },
      { id: "c", x0: 60, x1: 120 },
      { id: "d", x0: 20, x1: 30 },
    ]);
    expect(r.lanes.get("a")).toBe(0);
    expect(r.lanes.get("b")).toBe(1);
    expect(r.lanes.get("d")).toBe(2);
    expect(r.lanes.get("c")).toBe(1);
    expect(r.count).toBe(3);
  });
  it("lays out the seed so no two labels in a lane collide", () => {
    const today = d("2026-10-14");
    const v = bands(seedMilestones(), today);
    const { placed, lanes } = layoutBand(v.sofar, v.daily);
    expect(placed).toHaveLength(9);
    expect(lanes).toBeGreaterThanOrEqual(4); // four milestones land on 14 Oct
    const sameDay = placed.filter((p) => p.m.start === "2026-10-14").map((p) => p.lane);
    expect(new Set(sameDay).size).toBe(4);
    // Same-lane neighbours: the next mark starts after the previous label ends.
    for (let lane = 0; lane < lanes; lane++) {
      const row = placed.filter((p) => p.lane === lane).sort((a, b) => a.x0 - b.x0);
      for (let i = 1; i < row.length; i++) {
        const prev = row[i - 1];
        expect(row[i].x0 - 7).toBeGreaterThanOrEqual(prev.x0 + 7 + 6 + labelWidth(prev.m.title));
      }
    }
  });
});

describe("bands", () => {
  it("splits the seed into so far and road ahead", () => {
    const v = bands(seedMilestones(), d("2026-10-14"));
    expect(v.sofar.every((m) => m.status === "done")).toBe(true);
    expect(v.ahead.map((m) => m.id)).toContain("seed-10mw");
    expect(v.ahead.every((m) => m.status === "proposed")).toBe(true);
    expect(v.daily.from).toBe(d("2026-10-07"));
    expect(v.daily.to).toBe(d("2026-10-16"));
  });
  it("stretches the road ahead for milestones beyond 2028", () => {
    const extra: Milestone = { id: "x", title: "Later", start: "2029-05-01", status: "planned" };
    const v = bands([...seedMilestones(), extra], d("2026-10-14"));
    expect(v.quarterly.ticks.at(-1)!.sub).toBe("2029");
  });
  it("seed has no dollar figures", () => {
    expect(JSON.stringify(seedMilestones())).not.toMatch(/\$|Reshore|ExoBuild/);
  });
});

describe("normalisation", () => {
  it("cleans a milestone, swapping reversed ranges and defaulting status", () => {
    const m = normaliseMilestone({ id: "a", title: "  T ", start: "2027-06-30", end: "2027-01-01", status: "bogus", note: "" });
    expect(m).toEqual({ id: "a", title: "T", start: "2027-01-01", end: "2027-06-30", status: "planned" });
  });
  it("drops an end equal to start and rejects missing title or start", () => {
    expect(normaliseMilestone({ id: "a", title: "T", start: "2027-01-01", end: "2027-01-01", status: "done" })?.end).toBeUndefined();
    expect(normaliseMilestone({ title: "", start: "2027-01-01" })).toBeNull();
    expect(normaliseMilestone({ title: "T", start: "soon" })).toBeNull();
    expect(normaliseMilestone(null)).toBeNull();
  });
  it("rejects foreign blobs and dedupes ids", () => {
    expect(normaliseDoc(undefined)).toBeNull();
    expect(normaliseDoc({ v: 2, milestones: [] })).toBeNull();
    expect(normaliseDoc({ v: 1 })).toBeNull();
    const doc = normaliseDoc({
      v: 1,
      milestones: [
        { id: "a", title: "One", start: "2027-01-01", status: "done" },
        { id: "a", title: "Two", start: "2027-02-01", status: "done" },
        { id: "b", title: "", start: "2027-02-01" },
      ],
    })!;
    expect(doc.milestones).toHaveLength(2);
    expect(doc.milestones[0].id).toBe("a");
    expect(doc.milestones[1].id).not.toBe("a");
  });
  it("sorts by start then end", () => {
    const s = sortMilestones(seedMilestones());
    expect(s[0].start).toBe("2026-10-08");
    expect(s.at(-1)!.id).toBe("seed-10mw");
    for (let i = 1; i < s.length; i++) expect(d(s[i].start)).toBeGreaterThanOrEqual(d(s[i - 1].start));
    expect(DAY).toBe(86_400_000);
  });
});
