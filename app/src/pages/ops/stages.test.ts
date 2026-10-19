import { describe, expect, it } from "vitest";
import { NO_FILTER, type OpsCard } from "./board";
import { ago, isClosed, kindCounts, lateWords, needsLook, rowOrder, siteGroups, stageCounts, STAGES, viewCards, viewKind, viewStage } from "./stages";
import { site } from "./testRows";

const card = (p: Partial<OpsCard> & Pick<OpsCard, "key" | "kind" | "status">): OpsCard =>
  ({ id: p.key, ref: p.key, title: p.key, siteId: null, severity: null, statusLabel: p.status, column: "new", openedAt: 0, ageDays: 0, owner: "", mine: false, due: null, overdue: false, open: null, ...p }) as OpsCard;

const f1 = card({ key: "f1", kind: "fault", status: "open", severity: "minor", siteId: "s1", openedAt: 1 });
const f2 = card({ key: "f2", kind: "fault", status: "open", severity: "critical", siteId: "s2", openedAt: 2 });
const f3 = card({ key: "f3", kind: "fault", status: "acknowledged", severity: "major", siteId: "s1" });
const f4 = card({ key: "f4", kind: "fault", status: "closed", severity: "critical", siteId: "s1" });
const t1 = card({ key: "t1", kind: "tuesday", status: "blocked", due: "2026-10-01", siteId: "s3" });
const t2 = card({ key: "t2", kind: "tuesday", status: "not_started", due: "2026-10-01", overdue: true });
const n1 = card({ key: "n1", kind: "ncr", status: "review", severity: "minor" });
const ALL = [f1, f2, f3, f4, t1, t2, n1];

describe("ops stages", () => {
  it("every stage has its own empty line, in words (no stage label in a sentence)", () => {
    for (const k of ["fault", "ncr", "tuesday"] as const) for (const st of STAGES[k]) expect(st.empty).toMatch(/^No [a-zA-Z]/);
    expect(STAGES.fault.find((s) => s.key === "acknowledged")!.empty).toBe("No faults being handled");
  });

  it("kind and stage from params (old kind=all lands on faults; a closed focus opens its stage)", () => {
    expect(viewKind(undefined)).toBe("fault");
    expect(viewKind("all")).toBe("fault");
    expect(viewKind("all", n1)).toBe("ncr");
    expect(viewKind("tuesday", f1)).toBe("tuesday");
    expect(viewStage("fault", "acknowledged")).toBe("acknowledged");
    expect(viewStage("fault", "review")).toBeNull();
    expect(viewStage("fault", undefined, f4)).toBe("closed");
    expect(viewStage("fault", undefined, f1)).toBeNull();
  });

  it("counts each stage with its attention (serious for faults, late / blocked for tasks)", () => {
    expect(stageCounts(ALL, "fault").map((s) => [s.key, s.count, s.attention])).toEqual([["open", 2, 1], ["acknowledged", 1, 1], ["closed", 1, 0]]);
    const t = stageCounts(ALL, "tuesday");
    expect(t.map((s) => [s.key, s.count, s.attention, s.attentionLabel])).toEqual([["not_started", 1, 1, "late"], ["in_progress", 1, 1, "blocked"], ["done", 0, 0, "late"]]);
  });

  it("lists open stages unless a stage is picked; closed only when picked", () => {
    expect(viewCards(ALL, "fault", NO_FILTER, null).map((c) => c.key)).toEqual(["f1", "f2", "f3"]);
    expect(viewCards(ALL, "fault", NO_FILTER, "closed").map((c) => c.key)).toEqual(["f4"]);
    expect(isClosed(f4)).toBe(true);
    expect(kindCounts(ALL, NO_FILTER)).toEqual({ fault: 3, ncr: 1, tuesday: 2 });
  });

  it("needs a look: serious, late or blocked, and open", () => {
    expect([f1, f2, f3, f4, t1, t2, n1].map(needsLook)).toEqual([false, true, true, false, true, true, false]);
  });

  it("groups by site, worst first, no-site last; rows by stage then worst", () => {
    const g = siteGroups([f1, f2, f3, t2], [site("s1", "SITE-A"), site("s2", "SITE-B")]);
    expect(g.map((x) => [x.id, x.attention, x.cards.map((c) => c.key)])).toEqual([
      ["s2", true, ["f2"]],
      ["s1", true, ["f1", "f3"]],
      ["none", true, ["t2"]],
    ]);
    expect(g[2].label).toBe("Not tied to a site");
    expect([f3, f1].sort(rowOrder).map((c) => c.key)).toEqual(["f1", "f3"]);
  });

  it("short words for age and lateness", () => {
    const now = Date.parse("2026-10-15T12:00:00Z");
    expect([ago(null, now), ago(now - 60_000, now), ago(now - 5 * 3_600_000, now), ago(now - 4 * 86_400_000, now)]).toEqual(["", "just now", "5 h ago", "4 d ago"]);
    expect(lateWords("2026-10-12", "2026-10-15")).toBe("3 d late");
    expect(lateWords("2026-10-15", "2026-10-15")).toBe("Late");
  });
});
