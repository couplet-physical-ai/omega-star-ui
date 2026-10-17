import { describe, expect, it } from "vitest";
import { MOCK_ACTORS, MockServer } from "../../omega/changewatch/__tests__/mockServer";
import type { ChangeActor, ChangeEvent } from "../../omega/changewatch/types";
import { filtersFromParams, filtersToParams } from "./Filters";
import {
  agoWords, Feed, facetsOf, filterEvents, flatten, groupEvents, hourLabel, distinctText, isHuman, isSim, NO_FILTERS, sentenceOf, sharedUnitNames, pulseOf, pulseText, rateOf, ROW_H, rowAt, scenarioOf, shortAgo,
  visibleRange, type ViewFilters,
} from "./model";
import { OlderPages, serverFilters } from "./older";

const T0 = Date.parse("2026-10-16T08:00:00Z");

function ev(seq: number, p: Partial<ChangeEvent> & { ms?: number } = {}): ChangeEvent {
  const { ms = seq * 100, ...rest } = p;
  return {
    seq, id: `a${seq}`, at: new Date(T0 + ms).toISOString(), recorded_at: new Date(T0 + ms).toISOString(), op: "edit", action: "serial.updated",
    entity_type: "serial", entity_id: "s1", label: "P3-000241", summary: `change ${seq}`, changes: [], actor: MOCK_ACTORS.felipe,
    scenario: null, link: { type: "serial", id: "s1" }, ...rest,
  };
}

const desc = (es: ChangeEvent[]) => [...es].sort((a, b) => b.seq - a.seq);
const f = (p: Partial<ViewFilters>): ViewFilters => ({ ...NO_FILTERS, ...p });

describe("Feed", () => {
  it("keeps changes newest first, deduped by seq, and capped", () => {
    const feed = new Feed(5, () => T0);
    feed.add([ev(3), ev(1), ev(2)], { backfill: true });
    feed.add([ev(2), ev(4)]);
    feed.add([ev(0)], { backfill: true });
    expect(feed.snapshot().events.map((e) => e.seq)).toEqual([4, 3, 2, 1, 0]);
    feed.add([ev(5), ev(6)]);
    expect(feed.snapshot().events.map((e) => e.seq)).toEqual([6, 5, 4, 3, 2]);
    expect(feed.snapshot().arrived.has(6)).toBe(true);
    expect(feed.snapshot().arrived.has(3)).toBe(false); // backfill doesn't flash
  });

  it("pause holds live changes and counts them; resume lets them in", () => {
    const feed = new Feed();
    let renders = 0;
    feed.subscribe(() => renders++);
    feed.add([ev(1)]);
    feed.pause();
    feed.add([ev(2), ev(3)]);
    feed.add([ev(3)]);
    expect(feed.snapshot()).toMatchObject({ paused: true, buffered: 2 });
    expect(feed.snapshot().events.map((e) => e.seq)).toEqual([1]);
    feed.resume();
    expect(feed.snapshot()).toMatchObject({ paused: false, buffered: 0 });
    expect(feed.snapshot().events.map((e) => e.seq)).toEqual([3, 2, 1]);
    expect(renders).toBeGreaterThanOrEqual(4);
    const a = feed.snapshot();
    expect(feed.snapshot()).toBe(a); // stable between changes (useSyncExternalStore)
  });

  it("a reset marks a gap sized by the missing seqs, shown above the last change before it", () => {
    const feed = new Feed();
    feed.add([ev(1), ev(2), ev(3)], { backfill: true });
    feed.markGap();
    feed.add([ev(9), ev(10)], { backfill: true });
    expect([...feed.snapshot().gaps]).toEqual([[3, 5]]);
    const flat = flatten(groupEvents(feed.snapshot().events, 0), new Set(), feed.snapshot().gaps);
    expect(flat.rows.map((r) => (r.kind === "gap" ? `gap:${r.missing}` : r.kind === "event" ? r.ev.seq : "c"))).toEqual([10, 9, "gap:5", 3, 2, 1]);
    // A backfill that reaches back to the break leaves no gap.
    const joined = new Feed();
    joined.add([ev(1)], { backfill: true });
    joined.markGap();
    joined.add([ev(2)], { backfill: true });
    expect(joined.snapshot().gaps.size).toBe(0);
  });

  it("holds 20,000 changes and merges a late page in order", () => {
    const feed = new Feed();
    feed.add(Array.from({ length: 10_000 }, (_, i) => ev(i * 2 + 2)), { backfill: true });
    feed.add(Array.from({ length: 10_000 }, (_, i) => ev(i * 2 + 1)), { backfill: true });
    const s = feed.snapshot().events.map((e) => e.seq);
    expect(s.length).toBe(20_000);
    expect(s[0]).toBe(20_000);
    expect(s.every((v, i) => i === 0 || v < s[i - 1])).toBe(true);
  });
});

describe("burst groups", () => {
  it("one actor on one record within 60 s of each other is one group, even with others in between", () => {
    const sim: ChangeActor = MOCK_ACTORS.qrSim;
    const cx = { actor: sim, entity_id: "cx1", link: { type: "commissioning" as const, id: "cx1" } };
    const es = desc([
      ev(1, { ms: 0, ...cx }),
      ev(2, { ms: 300, ...cx }),
      ev(3, { ms: 400 }), // Felipe on s1, in between
      ev(4, { ms: 40_000, ...cx }),
      ev(5, { ms: 95_000, ...cx }), // chained: 55 s after #4
      ev(6, { ms: 200_000, ...cx }), // 105 s later: a new burst
      ev(7, { ms: 200_100, ...cx, actor: MOCK_ACTORS.claude }), // another actor
    ]);
    const gs = groupEvents(es);
    expect(gs.map((g) => g.events.map((e) => e.seq))).toEqual([[7], [6], [5, 4, 2, 1], [3]]);
    expect(gs[2].key).toBe("g1"); // keyed by its oldest change: stable while the burst grows
    const grown = groupEvents(desc([...es, ev(8, { ms: 210_000, ...cx })]));
    expect(grown.find((g) => g.events.some((e) => e.seq === 8))!.key).toBe("g6");
  });

  it("a machine's check-ins fold into one row while its report holds; a new report starts another", () => {
    const hb = (seq: number, m: number, summary: string) => ev(seq, { ms: m * 60_000, action: "machine.heartbeat", op: "event", entity_type: "machine", entity_id: "m1", link: null, summary, actor: MOCK_ACTORS.omegastar });
    const es = desc([hb(1, 0, "Online"), hb(2, 5, "Online"), hb(3, 30, "Online"), hb(4, 31, "Offline"), hb(5, 40, "Offline"), ev(6, { ms: 41 * 60_000 })]);
    const gs = groupEvents(es);
    expect(gs.map((g) => g.events.map((e) => e.seq))).toEqual([[6], [5, 4], [3, 2, 1]]);
    expect(gs[1].routine).toBe(true);
  });

  it("changes linking to the same record group even when their own rows differ (step → serial)", () => {
    const es = desc([1, 2, 3].map((i) => ev(i, { entity_type: "step_execution", entity_id: `st${i}`, link: { type: "serial", id: "s9" } })));
    expect(groupEvents(es).map((g) => g.events.length)).toEqual([3]);
  });

  it("expanded groups list their other changes as child rows; offsets follow row heights", () => {
    const es = desc([ev(1), ev(2), ev(3), ev(4, { entity_id: "s2", link: { type: "serial", id: "s2" } })]);
    const gs = groupEvents(es);
    const closed = flatten(gs, new Set());
    expect(closed.rows.map((r) => r.kind)).toEqual(["event", "event"]);
    const open = flatten(gs, new Set([gs[1].key]));
    const sep = flatten(gs, new Set(), { now: T0 + 60_000, more: true });
    expect(sep.rows.map((r) => r.kind)).toEqual(["sep", "event", "event", "more"]);
    expect(open.rows.map((r) => r.kind)).toEqual(["event", "event", "child", "child"]);
    expect(open.offsets).toEqual([0, ROW_H.event, ROW_H.event * 2, ROW_H.event * 2 + ROW_H.child, ROW_H.event * 2 + ROW_H.child * 2]);
    const last = open.rows[3];
    expect(last.kind === "child" && last.last).toBe(true);
  });
});

describe("filters", () => {
  const es = desc([
    ev(1, { op: "add", entity_type: "lot", label: "LOT-2026-1003", actor: MOCK_ACTORS.sam }),
    ev(2, { actor: MOCK_ACTORS.qrSim, scenario: "omega-demo/QRSIM-0003", changes: [{ field: "status", from: "installed", to: "commissioning" }] }),
    ev(3, { op: "remove", entity_type: "installed_asset", actor: MOCK_ACTORS.priya }),
    ev(4, { op: "event", entity_type: "measurement", actor: MOCK_ACTORS.claude, scenario: "orb-cut/line-2" }),
    ev(5, { actor: MOCK_ACTORS.omegastar, summary: "Tuesday status refreshed" }),
  ]);
  const ids = (v: ViewFilters) => filterEvents(es, v).map((e) => e.seq);

  it("op, record type, actor kind, people vs sims, scenario", () => {
    expect(ids(NO_FILTERS)).toEqual([5, 4, 3, 2, 1]);
    expect(ids(f({ ops: new Set(["add", "remove"]) }))).toEqual([3, 1]);
    expect(ids(f({ types: new Set(["lot", "measurement"]) }))).toEqual([4, 1]);
    expect(ids(f({ actors: new Set(["agent", "system"]) }))).toEqual([5, 4]);
    expect(ids(f({ who: "humans" }))).toEqual([3, 1]);
    expect(ids(f({ who: "agents" }))).toEqual([5, 4, 2]); // anything not a person
    expect(ids(f({ who: "sims" }))).toEqual([4, 2]); // a sim actor, or anything a scenario wrote
    expect(ids(f({ hideSims: true }))).toEqual([5, 3, 1]);
    expect(ids(f({ scenario: "omega-demo/QRSIM-0003" }))).toEqual([2]);
    expect(ids(f({ who: "humans", ops: new Set(["add"]) }))).toEqual([1]);
  });

  it("search: every word, anywhere (label, summary, actor, the diff's fields and values)", () => {
    expect(ids(f({ q: "lot-2026" }))).toEqual([1]);
    expect(ids(f({ q: "commissioning status" }))).toEqual([2]);
    expect(ids(f({ q: "priya" }))).toEqual([3]);
    expect(ids(f({ q: "tuesday refreshed" }))).toEqual([5]);
    expect(ids(f({ q: "tuesday nope" }))).toEqual([]);
    expect(ids(f({ q: "   " }))).toEqual([5, 4, 3, 2, 1]);
  });

  it("facets count what's held; filters round-trip through tab params", () => {
    const fc = facetsOf(es);
    expect(fc.ops).toEqual({ add: 1, edit: 2, remove: 1, event: 1 });
    expect(fc.humans).toBe(2);
    expect(fc.agents).toBe(3);
    expect(fc.sims).toBe(2);
    expect(fc.scenarios.map(([s]) => s).sort()).toEqual(["omega-demo/QRSIM-0003", "orb-cut/line-2"]);
    const v = f({ ops: new Set(["edit", "add"]), types: new Set(["serial"]), actors: new Set(["sim"]), who: "sims", scenario: "x/y", q: "p3", hideSims: true });
    expect(filtersFromParams(filtersToParams(v))).toEqual(v);
    expect(filtersFromParams({ op: "add,bogus", who: "robots" })).toEqual(f({ ops: new Set(["add"]) }));
    expect(filtersFromParams({}, true).hideSims).toBe(true); // the last choice, when the tab never said
    expect(filtersFromParams({ hide: "" }, true).hideSims).toBe(false);
    expect(filtersFromParams({ entity: "lot:01a05bfb-7000-7501-b900-b60ed23d7b4e" }).q).toBe("01a05bfb-7000-7501-b900-b60ed23d7b4e");
  });
});

describe("virtual list math", () => {
  it("finds the rows a viewport shows in a 10k list", () => {
    const srv = new MockServer({ historyMinutes: 0 });
    for (let i = 0; i < 10_000; i++) srv.write([{ ...ev(0), entity_id: `x${i}`, link: { type: "serial", id: `x${i}` } }], T0 + i * 3000);
    const events = desc(srv.log);
    const t = performance.now();
    const flat = flatten(groupEvents(events), new Set());
    const took = performance.now() - t;
    expect(flat.rows.length).toBe(10_000);
    expect(took).toBeLessThan(500);
    const [a, b] = visibleRange(flat.offsets, ROW_H.event * 5000 + 10, 800, 6);
    expect(a).toBe(5000 - 6);
    expect(b - a).toBeLessThan(40);
    expect(rowAt(flat.offsets, 0)).toBe(0);
    expect(rowAt(flat.offsets, 1e9)).toBe(9999);
  });

  it("events per minute for the sparkline; short relative times", () => {
    const now = T0 + 30 * 60_000;
    const es = desc([ev(1, { ms: 0 }), ev(2, { ms: 29 * 60_000 + 10 }), ev(3, { ms: 30 * 60_000 - 1000 }), ev(4, { ms: -5 * 60_000 })]);
    const r = rateOf(es, now);
    expect(r.buckets.length).toBe(30);
    expect(r.buckets[29]).toBe(2);
    expect(r.buckets[0]).toBe(1);
    expect(r.perMin).toBe(2);
    expect(shortAgo(new Date(now - 2000).toISOString(), now)).toBe("now");
    expect(shortAgo(new Date(now - 42_000).toISOString(), now)).toBe("42s");
    expect(shortAgo(new Date(now - 4 * 60_000).toISOString(), now)).toBe("4m");
    expect(shortAgo(new Date(now - 3 * 3600_000).toISOString(), now)).toBe("3h");
  });
});

describe("what a change is, for people", () => {
  it("a sim by name is a sim, its name is its scenario; load-test rows are test data", () => {
    const named = ev(1, { actor: { kind: "agent", name: "heartbeat-dodo-sim-3", on_behalf_of: null } as ChangeActor });
    expect(isSim(named)).toBe(true);
    expect(scenarioOf(named)).toBe("dodo-sim");
    expect(scenarioOf(ev(2, { scenario: "omega-demo/QRSIM-0003" }))).toBe("omega-demo/QRSIM-0003");
    expect(isSim(ev(3, { label: "CW-TEST-000123" }))).toBe(true);
    expect(isSim(ev(4))).toBe(false);
  });

  it("the header's sentence: when the last change was, how many lately, mostly by whom", () => {
    const now = T0 + 10 * 60_000;
    const es = desc([ev(1, { ms: 0 }), ev(2, { ms: 9 * 60_000, actor: MOCK_ACTORS.qrSim }), ev(3, { ms: 9.5 * 60_000, actor: MOCK_ACTORS.qrSim }), ev(4, { ms: 9.8 * 60_000 })]);
    const p = pulseOf(es, now);
    expect(p.recent).toBe(3);
    expect(p.people).toBe(2);
    expect(pulseText(p, now)).toMatch(/^Last change 12 s ago · 3 in the last 5 min, mostly /);
    expect(pulseText(pulseOf([], now), now)).toBe("Nothing has changed since this tab opened");
    expect(pulseText(pulseOf(desc([ev(1, { ms: 0 })]), now), now)).toBe("Last change 10 min ago · quiet for the last 5 min");
    expect(agoWords(3 * 86_400_000)).toBe("3 days ago");
  });

  it("hour separators read like a clock", () => {
    const now = new Date(2026, 9, 16, 18, 30).getTime();
    expect(hourLabel(new Date(2026, 9, 16, 17, 5).getTime(), now)).toBe("17:00");
    expect(hourLabel(new Date(2026, 9, 15, 9, 5).getTime(), now)).toBe("Yesterday 09:00");
    expect(hourLabel(new Date(2026, 9, 12, 9, 5).getTime(), now)).toBe("Oct 12 · 09:00");
  });
});

describe("older pages", () => {
  it("the server gets what it can filter; who and hide-sims become actor kinds", () => {
    expect(serverFilters(NO_FILTERS)).toEqual({});
    expect(serverFilters(f({ who: "humans" }))).toEqual({ actor_kind: ["person", "agent", "llm"] });
    expect(serverFilters(f({ who: "agents", hideSims: true }))).toEqual({ actor_kind: ["agent", "llm", "system"] });
    expect(serverFilters(f({ q: "rack a7l", types: new Set(["stock_move"]) }))).toEqual({ entity_type: ["stock_move"], q: "rack" });
  });

  it("pages back from the window until the start of history", async () => {
    const srv = new MockServer({ historyMinutes: 0 });
    for (let i = 0; i < 450; i++) srv.write([{ ...ev(0), entity_id: `x${i}` }], T0 + i * 1000);
    const older = new OlderPages(async (q) => srv.list({ before: q.before as number | undefined, limit: q.limit as number }));
    expect(await older.load({}, 301)).toBe(200);
    const st = older.get("{}");
    expect(st.items[0].seq).toBe(300);
    expect(st.items.at(-1)!.seq).toBe(101);
    expect(await older.load({}, 301)).toBe(100);
    expect(older.get("{}").items.length).toBe(300);
    await older.load({}, 301);
    expect(older.get("{}").more).toBe(false);
  });
});

describe("rows the kit can't word from the kind alone", () => {
  it("says which app, where, in a sentence (R1 #26, R4b F21)", () => {
    const oauth = ev(1, { action: "oauth_client.authorized", entity_type: "oauth_client", op: "event", label: "Omega Star (mac-mini)", summary: "Oauth client authorized" });
    expect(sentenceOf(oauth).text).toBe("Omega Star on mac-mini was allowed to sign in");
    const reg = ev(2, { action: "oauth_client.registered", entity_type: "oauth_client", op: "add", label: "Omega Star (mac-mini)", summary: "Oauth client registered" });
    expect(sentenceOf(reg).text).toBe("Omega Star on mac-mini asked to sign in");
    const app = ev(3, { action: "desktop_app.registered", entity_type: "desktop_app", op: "add", label: "", summary: "Installed Omega Star 0.3.6 on Linux" });
    expect(sentenceOf(app).text).toBe("Installed Omega Star 0.3.6 on Linux");
    const old = ev(4, { action: "desktop_app.registered", entity_type: "desktop_app", op: "add", label: "", summary: "Desktop app registered" });
    expect(sentenceOf(old).text).toBe("Omega Star was installed on a computer");
  });

  it("counts an agent acting for a person as that person's change, never a sim's", () => {
    const forMe = ev(1, { actor: { kind: "llm", name: "Claude", on_behalf_of: "Felipe Arce", person_id: null, agent_id: "a" } as ChangeActor });
    expect(isHuman(forMe)).toBe(true);
    expect(isHuman(ev(2, { actor: { kind: "llm", name: "Claude", on_behalf_of: null, person_id: null, agent_id: "a" } as ChangeActor }))).toBe(false);
    expect(isHuman(ev(3, { actor: { kind: "agent", name: "x", on_behalf_of: "Ada", person_id: null, agent_id: "a" } as ChangeActor, scenario: "dodo-sim/X04R1" }))).toBe(false);
  });
});

describe("same-number units in one feed (R5 F9)", () => {
  it("adds the run after a unit name only when two units in the feed share it", () => {
    const a = ev(1, { label: "LIVE2-P3-SIM-0001" });
    const b = ev(2, { label: "X04R1-P3-SIM-0001" });
    const c = ev(3, { label: "X04R1-P3-SIM-0002" });
    const shared = sharedUnitNames([a, b, c]);
    expect([...shared]).toEqual(["P3 #0001"]);
    expect(distinctText(a, shared)).toContain("P3 #0001 · Live demo 2");
    expect(distinctText(b, shared)).toContain("P3 #0001 · Middle East");
    expect(distinctText(c, shared)).not.toContain("·");
  });
});
