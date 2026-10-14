import { describe, expect, it } from "vitest";
import {
  addDays,
  columnIndexOf,
  daysUntil,
  dueState,
  filterCards,
  groupByStatus,
  isOverdue,
  moveCard,
  normalise,
  removeCard,
  seedBoard,
  seedCards,
  stepStatus,
  storeKey,
  summarise,
  upsertCard,
} from "./board";
import type { OpsCard } from "./board";

const TODAY = "2026-10-14";
const card = (id: string, status: OpsCard["status"], extra: Partial<OpsCard> = {}): OpsCard => ({
  id,
  title: id,
  site: "S",
  due: TODAY,
  assignee: "Field tech A",
  assigneeKind: "human",
  status,
  ...extra,
});

describe("dates", () => {
  it("adds days across month ends and counts days", () => {
    expect(addDays("2026-10-30", 3)).toBe("2026-11-02");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(daysUntil("2026-10-16", TODAY)).toBe(2);
    expect(daysUntil("2026-10-10", TODAY)).toBe(-4);
  });

  it("flags overdue only when before today and not done", () => {
    expect(isOverdue(card("a", "planned", { due: "2026-10-13" }), TODAY)).toBe(true);
    expect(isOverdue(card("a", "planned", { due: TODAY }), TODAY)).toBe(false);
    expect(isOverdue(card("a", "done", { due: "2026-10-01" }), TODAY)).toBe(false);
    expect(isOverdue(card("a", "planned", { due: "" }), TODAY)).toBe(false);
    expect(dueState(card("a", "planned", { due: "2026-10-15" }), TODAY)).toBe("soon");
    expect(dueState(card("a", "planned", { due: "2026-10-30" }), TODAY)).toBe("ok");
    expect(dueState(card("a", "planned", { due: "" }), TODAY)).toBe("none");
  });
});

describe("seed", () => {
  it("is clearly sample data spread across every column", () => {
    const b = seedBoard(TODAY);
    expect(b.v).toBe(1);
    expect(b.sample).toBe(true);
    expect(b.cards.length).toBeGreaterThanOrEqual(10);
    expect(b.cards.length).toBeLessThanOrEqual(14);
    const g = groupByStatus(b.cards);
    for (const s of ["planned", "scheduled", "in_progress", "done"] as const) expect(g[s].length).toBeGreaterThan(0);
    for (const c of b.cards) expect(["Sample site A", "Sample site B", "Austin HQ"]).toContain(c.site);
    expect(b.cards.some((c) => c.assigneeKind === "robot")).toBe(true);
    expect(b.cards.some((c) => c.assigneeKind === "human")).toBe(true);
    expect(b.cards.some((c) => isOverdue(c, TODAY))).toBe(true);
    expect(new Set(b.cards.map((c) => c.id)).size).toBe(b.cards.length);
  });

  it("marks DEXI-5 and Go2 as robots", () => {
    const cs = seedCards(TODAY);
    expect(cs.filter((c) => /DEXI-5|Go2/.test(c.assignee)).every((c) => c.assigneeKind === "robot")).toBe(true);
  });

  it("keys the store by tab", () => {
    expect(storeKey("t-1")).toBe("ops.board/t-1");
  });
});

describe("moveCard", () => {
  const base = [card("a", "planned"), card("b", "planned"), card("c", "scheduled"), card("d", "scheduled")];
  const col = (cs: OpsCard[], s: OpsCard["status"]) => cs.filter((c) => c.status === s).map((c) => c.id);

  it("moves to the end of another column by default", () => {
    const out = moveCard(base, "a", "scheduled");
    expect(col(out, "planned")).toEqual(["b"]);
    expect(col(out, "scheduled")).toEqual(["c", "d", "a"]);
    expect(base[0].status).toBe("planned"); // pure
  });

  it("inserts at an index within the target column", () => {
    expect(col(moveCard(base, "a", "scheduled", 0), "scheduled")).toEqual(["a", "c", "d"]);
    expect(col(moveCard(base, "a", "scheduled", 1), "scheduled")).toEqual(["c", "a", "d"]);
    expect(col(moveCard(base, "a", "scheduled", 99), "scheduled")).toEqual(["c", "d", "a"]);
  });

  it("reorders within a column and fills an empty column", () => {
    expect(col(moveCard(base, "d", "scheduled", 0), "scheduled")).toEqual(["d", "c"]);
    expect(col(moveCard(base, "b", "planned", 0), "planned")).toEqual(["b", "a"]);
    expect(col(moveCard(base, "c", "done"), "done")).toEqual(["c"]);
  });

  it("ignores unknown ids", () => {
    expect(moveCard(base, "zz", "done")).toBe(base);
  });

  it("finds a drop-before index excluding the moving card", () => {
    expect(columnIndexOf(base, "scheduled", "d", "a")).toBe(1);
    expect(columnIndexOf(base, "planned", "b", "a")).toBe(0);
    expect(columnIndexOf(base, "planned", "zz")).toBeUndefined();
  });

  it("steps between neighbouring statuses", () => {
    expect(stepStatus("planned", -1)).toBeNull();
    expect(stepStatus("planned", 1)).toBe("scheduled");
    expect(stepStatus("done", 1)).toBeNull();
  });
});

describe("edit helpers", () => {
  it("upserts, re-columns on status change, and removes", () => {
    const base = [card("a", "planned"), card("b", "done")];
    expect(upsertCard(base, card("n", "planned")).map((c) => c.id)).toEqual(["a", "b", "n"]);
    const moved = upsertCard(base, { ...base[0], title: "renamed", status: "done" });
    expect(moved.filter((c) => c.status === "done").map((c) => c.title)).toEqual(["b", "renamed"]);
    expect(removeCard(base, "a").map((c) => c.id)).toEqual(["b"]);
  });
});

describe("filterCards and summarise", () => {
  const cs = [
    card("a", "planned", { site: "X", assigneeKind: "robot", hours: 2, due: "2026-10-01" }),
    card("b", "planned", { site: "Y", hours: 3 }),
    card("c", "done", { site: "X", hours: 5 }),
  ];
  it("filters by site and assignee type", () => {
    expect(filterCards(cs, { site: "X", who: "all" }).map((c) => c.id)).toEqual(["a", "c"]);
    expect(filterCards(cs, { site: "all", who: "robot" }).map((c) => c.id)).toEqual(["a"]);
    expect(filterCards(cs, { site: "X", who: "human" }).map((c) => c.id)).toEqual(["c"]);
    expect(filterCards(cs, { site: "all", who: "all" })).toHaveLength(3);
  });
  it("summarises open work", () => {
    expect(summarise(cs, TODAY)).toEqual({ open: 2, overdue: 1, robotHours: 2, humanHours: 3 });
  });
});

describe("normalise", () => {
  it("rejects non-boards", () => {
    expect(normalise(undefined)).toBeNull();
    expect(normalise({ v: 2, cards: [] })).toBeNull();
    expect(normalise({ v: 1 })).toBeNull();
  });
  it("repairs and drops bad cards", () => {
    const out = normalise({
      v: 1,
      sample: false,
      cards: [
        { id: "a", title: "Hive lens cleaning", status: "weird", assignee: "Go2", due: "soon", hours: "2.5" },
        { id: "a", title: "Dup id", status: "done" },
        { title: "" },
        null,
      ],
    })!;
    expect(out.sample).toBe(false);
    expect(out.cards).toHaveLength(2);
    expect(out.cards[0]).toMatchObject({ status: "planned", assigneeKind: "robot", due: "", hours: 2.5, site: "" });
    expect(out.cards[1].id).not.toBe("a");
  });
  it("round-trips the seed", () => {
    const b = seedBoard(TODAY);
    expect(normalise(JSON.parse(JSON.stringify(b)))).toEqual(b);
  });
});
