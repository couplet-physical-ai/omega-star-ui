import { describe, expect, it } from "vitest";
import {
  actionLabel,
  actionRequest,
  actionsFor,
  ageWords,
  boardName,
  buildCards,
  dueWords,
  buildLanes,
  filterCards,
  fmtAge,
  moveAction,
  names,
  NO_FILTER,
  siteIsSim,
  siteName,
  siteStatusWords,
  summarise,
  type OpsCard,
  type OpsInput,
} from "./board";
import { fixtureInput } from "./testInput";
import type { LinkRow } from "./tuesday";
import { ada, at, DAY, fault, installed, item, link, ncr, NOW, site } from "./testRows";

const input = (p: Partial<OpsInput> = {}): OpsInput => ({
  sites: [site("s1", "SITE-A"), site("s2", "SITE-B")],
  faults: [],
  ncrs: [],
  installed: [],
  commissionings: [],
  links: [],
  people: [ada],
  agents: [],
  ...p,
});
const ME = { email: "ada@exowatt.com", personId: "p-ada" };
const cards = (p: Partial<OpsInput> = {}) => buildCards(input(p), ME, NOW);
const byKey = (cs: OpsCard[], key: string) => cs.find((c) => c.key === key)!;

describe("buildCards", () => {
  it("puts faults, NCRs and Tuesday items in their status columns", () => {
    const cs = cards({
      faults: [fault("a"), fault("b", { status: "acknowledged" }), fault("c", { status: "closed", closed_at: at(-2) })],
      ncrs: [ncr("n1", { status: "review" }), ncr("n2", { status: "dispositioned" })],
      links: [link("l1", "site", "s1", item(1)), link("l2", "site", "s1", item(2, { status: "blocked" })), link("l3", "site", "s1", item(3, { status: "done" }))],
    });
    const col = Object.fromEntries(cs.map((c) => [c.key, c.column]));
    expect(col).toMatchObject({
      "fault:a": "new", "fault:b": "in_work", "fault:c": "done",
      "ncr:n1": "in_work", "ncr:n2": "in_work",
      "tuesday:s1:node:1": "planned", "tuesday:s1:node:2": "in_work", "tuesday:s1:node:3": "done",
    });
  });

  it("drops work closed more than 30 days ago", () => {
    const cs = cards({ faults: [fault("old", { status: "closed", closed_at: at(-31) }), fault("new", { status: "closed", closed_at: at(-29) })] });
    expect(cs.map((c) => c.id)).toEqual(["new"]);
  });

  it("rolls Tuesday links up to the site through installs, serials, faults and NCRs", () => {
    const cs = cards({
      faults: [fault("f1", { site_id: "s2" })],
      ncrs: [ncr("n1", { site_id: "s1" })],
      installed: [installed("ser-1", "s1", at(-5)), installed("ser-1", "s2")],
      links: [
        link("l1", "serial", "ser-1", item(1)),
        link("l2", "fault", "f1", item(2)),
        link("l3", "ncr", "n1", item(3)),
        link("l4", "installed_asset", "ia-ser-1-s1", item(4)),
        link("l5", "lot", "lot-1", item(5)),
      ],
    });
    const sites = Object.fromEntries(cs.filter((c) => c.kind === "tuesday").map((c) => [c.id, c.siteId]));
    // the current install (s2) wins over the ended one
    expect(sites).toEqual({ "node:1": "s2", "node:2": "s2", "node:3": "s1", "node:4": "s1", "node:5": null });
  });

  it("shows one card per Tuesday item and site, and skips inactive, hidden and deleted links", () => {
    const it1 = item(1);
    const cs = cards({
      ncrs: [ncr("n1")],
      links: [
        link("l1", "site", "s1", it1),
        link("l2", "ncr", "n1", it1),
        link("l3", "site", "s1", item(2), { active: false }),
        link("l4", "site", "s1", item(3, { state: "hidden" })),
        link("l5", "site", "s1", item(4, { state: "deleted" })),
      ],
    });
    const t = cs.filter((c) => c.kind === "tuesday");
    expect(t).toHaveLength(1);
    expect(t[0].tuesday!.links.map((l) => l.id)).toEqual(["l1", "l2"]);
  });

  it("marks mine, overdue, owner names and open targets", () => {
    const cs = cards({
      faults: [fault("f1", { person_id: "p-ada" })],
      links: [link("l1", "site", "s1", item(1, { owner_email: "ADA@exowatt.com", end_date: "2026-10-10" })), link("l2", "site", "s1", item(2, { owner_email: "bob@exowatt.com", end_date: "2026-10-20" }))],
    });
    const t1 = byKey(cs, "tuesday:s1:node:1");
    expect([t1.mine, t1.overdue, t1.owner, t1.due]).toEqual([true, true, "Ada Lovelace", "2026-10-10"]);
    expect(t1.open).toEqual({ kind: "app", params: { url: "https://tuesday.test/s/x/nodes/1" } });
    const t2 = byKey(cs, "tuesday:s1:node:2");
    expect([t2.mine, t2.overdue, t2.owner]).toEqual([false, false, "bob"]);
    const f = byKey(cs, "fault:f1");
    expect([f.mine, f.owner, f.ageDays]).toEqual([true, "Ada Lovelace", 3]);
    expect(f.open).toEqual({ kind: "os.entity", params: { type: "fault", id: "f1" } });
  });
});

describe("people, provenance and words", () => {
  it("credits the agent that recorded a fault, and the person it was for", () => {
    const sim = { id: "a1", name: "p3-site-prep-sim", kind: "sim" as const, owner_person_id: null, meta: {}, created_at: at(-1), updated_at: at(-1) };
    const cs = cards({ agents: [sim], faults: [fault("f1", { person_id: "p-ada", agent_id: "a1" }), fault("f2")] });
    expect(byKey(cs, "fault:f1").reporter).toEqual({ kind: "agent", agentKind: "sim", name: "p3-site-prep-sim", onBehalfOf: "Ada Lovelace" });
    expect(byKey(cs, "fault:f1").sim).toBe(true);
    expect(byKey(cs, "fault:f2").reporter).toMatchObject({ name: "Site EMS" });
    expect(byKey(cs, "fault:f2").sim).toBe(false);
  });

  it("says what a Tuesday task tracks and drops the board prefix", () => {
    // The fault by its own title, the same name as its card and record (R5 F17); the code's words only when it has no title.
    const title = "Run-on: a flow path draining 8.4 ha crosses the field";
    const cs = cards({ faults: [fault("f1", { code: "X04R1-SP-DRAIN-01", title })], links: [link("l1", "fault", "f1", item(1, { board: "[I] Exowatt Foundry" }))] });
    const t = cs.find((c) => c.kind === "tuesday")!;
    expect([t.tracks, t.board]).toEqual([`Tracks fault ${title}`, "Exowatt Foundry"]);
    const untitled = cards({ faults: [fault("f2", { code: "X04R1-SP-DRAIN-01", title: "" })], links: [link("l2", "fault", "f2", item(2))] }).find((c) => c.kind === "tuesday")!;
    expect(untitled.tracks).toBe("Tracks fault Drain 1 (site prep)");
    expect(boardName("Site O&M")).toBe("Site O&M");
  });

  it("names sites without their sim tail and spots simulated ones", () => {
    const marfa = { ...site("s9", "X04R1-SITE-SIM-MARFAW-01"), name: "Marfa West candidate parcel (simulated site prep)" };
    expect([siteName(marfa), siteIsSim(marfa), siteIsSim(site("s1", "SITE-A"))]).toEqual(["Marfa West candidate parcel", true, false]);
    // The kit's names and status words, the same as Sites and the Overview (R5 F2, R3 P2 16).
    expect(siteName({ code: "X04R1-SITE-SIM-MIDEAST-01", name: "Simulated deployment (mideast-deployment-sim/X04R1)" })).toBe("Middle East deployment site");
    expect([siteStatusWords("planned"), siteStatusWords("operating")]).toEqual(["Planned", "Operating"]);
  });

  it("spells out ages, due dates and the close verbs", () => {
    expect([ageWords(NOW - 30 * 60_000, NOW), ageWords(NOW - 24 * 3_600_000, NOW), ageWords(NOW - 4 * DAY, NOW)]).toEqual(["Opened just now", "Open 24 h", "Open 4 days"]);
    expect(["2026-10-15", "2026-10-16", "2026-10-14", "2026-10-12", "2026-10-24"].map((d) => dueWords(d, "2026-10-15"))).toEqual(["Due today", "Due tomorrow", "Overdue 1 day", "Overdue 3 days", "Due Oct 24"]);
    const [f, n] = cards({ faults: [fault("f1")], ncrs: [ncr("n1", { status: "dispositioned", disposition: "use_as_is" })] }).filter((c) => c.kind !== "tuesday");
    expect([actionLabel(f, "close"), actionLabel(n, "close"), n.statusLabel]).toEqual(["Close fault…", "Close NCR…", "Decision: Accept as is"]);
  });
});

describe("lanes, filters and summary", () => {
  it("keeps healthy sites, adds a No site lane, and sorts worst first", () => {
    const cs = cards({ faults: [fault("a", { site_id: "s2", severity: "critical" }), fault("b", { site_id: null })], sites: [site("s1", "SITE-A"), site("s2", "SITE-B"), site("s3", "SITE-C")] });
    const lanes = buildLanes(cs, input({ sites: [site("s1", "SITE-A"), site("s2", "SITE-B"), site("s3", "SITE-C")] }).sites);
    expect(lanes.map((l) => [l.id, l.open, l.worst])).toEqual([
      ["s2", 1, "critical"],
      ["none", 1, "minor"],
      ["s1", 0, null],
      ["s3", 0, null],
    ]);
    expect(buildLanes(cs, input().sites, "s1").map((l) => l.id)).toEqual(["s1"]);
  });

  it("orders columns: worst then oldest; planned by due date", () => {
    const cs = cards({
      faults: [fault("young", { occurred_at: at(-1) }), fault("old", { occurred_at: at(-9) }), fault("crit", { severity: "critical", occurred_at: at(0) })],
      links: [link("l1", "site", "s1", item(1, { end_date: "2026-11-01" })), link("l2", "site", "s1", item(2, { end_date: "2026-10-20" })), link("l3", "site", "s1", item(3))],
    });
    const [l] = buildLanes(cs, input().sites, "s1");
    expect(l.columns.new.map((c) => c.id)).toEqual(["crit", "old", "young"]);
    expect(l.columns.planned.map((c) => c.id)).toEqual(["node:2", "node:1", "node:3"]);
  });

  it("filters by kind, severity, mine, site and text", () => {
    const cs = cards({
      faults: [fault("a", { severity: "critical" }), fault("b", { severity: "minor", person_id: "p-ada" }), fault("c", { site_id: null })],
      ncrs: [ncr("n1", { severity: "major" })],
      links: [link("l1", "site", "s1", item(1, { title: "Lens cleaning" }))],
    });
    const ids = (f: Partial<typeof NO_FILTER>) => filterCards(cs, { ...NO_FILTER, ...f }).map((c) => c.id).sort();
    expect(ids({ kind: "ncr" })).toEqual(["n1"]);
    expect(ids({ severity: "major" })).toEqual(["a", "n1"]);
    expect(ids({ severity: "critical" })).toEqual(["a"]);
    expect(ids({ mine: true })).toEqual(["b"]);
    expect(ids({ site: "none" })).toEqual(["c"]);
    expect(ids({ search: "lens" })).toEqual(["node:1"]);
  });

  it("summarises open work", () => {
    const cs = cards({
      faults: [fault("a", { severity: "critical" }), fault("b", { status: "closed", closed_at: at(-1) })],
      ncrs: [ncr("n1")],
      links: [link("l1", "site", "s1", item(1, { end_date: "2026-10-01" }))],
    });
    expect(summarise(cs)).toEqual({ faults: 1, ncrs: 1, planned: 1, overdue: 1, critical: 1 });
  });

  it("builds one lane per site from a two-site dataset", () => {
    const s = fixtureInput(NOW);
    const lanes = buildLanes(buildCards(s, ME, NOW), s.sites);
    expect(lanes).toHaveLength(2);
    expect(lanes.every((l) => l.open > 0)).toBe(true);
  });
});

describe("actions", () => {
  const cs = cards({
    faults: [fault("f1"), fault("f2", { status: "acknowledged" }), fault("f3", { status: "closed", closed_at: at(-1) })],
    ncrs: [ncr("n1"), ncr("n2", { status: "dispositioned", disposition: "rework" })],
    links: [link("l1", "site", "s1", item(1)), link("l2", "fault", "f1", item(1)), link("l3", "site", "s1", item(9, { kind: "task" }))],
  });
  const c = (k: string) => byKey(cs, k);

  it("offers only what the server can do", () => {
    expect(actionsFor(c("fault:f1"), false)).toEqual(["ack", "close"]);
    expect(actionsFor(c("fault:f2"), false)).toEqual(["close"]);
    expect(actionsFor(c("fault:f3"), false)).toEqual([]);
    expect(actionsFor(c("ncr:n1"), false)).toEqual(["disposition"]);
    expect(actionsFor(c("ncr:n2"), false)).toEqual(["close"]);
    expect(actionsFor(c("tuesday:s1:node:1"), false)).toEqual([]);
    expect(actionsFor(c("tuesday:s1:node:1"), true)).toEqual(["start", "finish"]);
    expect(actionsFor(c("tuesday:s1:task:9"), true)).toEqual([]);
  });

  it("builds the write and its optimistic rows", () => {
    const ack = actionRequest(c("fault:f1"), "ack", {}, "2026-10-15T12:00:00Z");
    expect(ack).toMatchObject({ method: "POST", path: "/faults/f1/acknowledge" });
    expect(ack.optimistic[0]).toMatchObject({ type: "faults", row: { id: "f1", status: "acknowledged", acknowledged_at: "2026-10-15T12:00:00Z" } });

    expect(() => actionRequest(c("ncr:n1"), "disposition")).toThrow(/disposition must be/);
    const disp = actionRequest(c("ncr:n1"), "disposition", { disposition: "scrap", note: "cracked" });
    expect(disp).toMatchObject({ path: "/ncrs/n1/disposition", body: { disposition: "scrap", note: "cracked" } });
    expect(disp.optimistic[0]).toMatchObject({ row: { status: "dispositioned", disposition: "scrap" } });

    const done = actionRequest(c("tuesday:s1:node:1"), "finish");
    expect(done).toMatchObject({ method: "PATCH", path: "/tuesday/items/node/1", body: { status: "done" } });
    // both links to item 1 at this site update together
    expect(done.optimistic.map((o) => ("row" in o ? (o.row as unknown as LinkRow).snapshot.status : null))).toEqual(["done", "done"]);
    expect(() => actionRequest(c("fault:f1"), "finish")).toThrow(/does not apply/);
  });

  it("maps column moves to actions", () => {
    expect(moveAction(c("fault:f1"), "in_work")).toBe("ack");
    expect(moveAction(c("fault:f1"), "planned")).toBeNull();
    expect(moveAction(c("ncr:n2"), "done")).toBe("close");
    expect(moveAction(c("tuesday:s1:node:1"), "in_work")).toBe("start");
  });

  it("formats ages", () => {
    expect(fmtAge(NOW - 30 * 60_000, NOW)).toBe("just now");
    expect(fmtAge(NOW - 5 * 3_600_000, NOW)).toBe("5h");
    expect(fmtAge(NOW - 3 * DAY, NOW)).toBe("3d");
  });

  it("names people with no display name by their email", () => {
    const n = names([{ ...ada, name: "" }], []);
    expect([n.person(ada.id), n.email("ADA@exowatt.com"), n.email("x@y.z"), n.person(null)]).toEqual(["ada", "ada", "x", null]);
  });
});
