import { describe, expect, it } from "vitest";
import { railOf } from "../../pages/entity/lifecycle";
import type { HistoryItem } from "../data/types";
import { commissioningsAsOf, historyAsOf, instantsBetween, itemStatusOf, linkAsOf, statusAsOf, traceAsOf, unitAsOf } from "./asOf";
import { effectiveAt, windowOf } from "./engine";
import { heroCommissioning, heroHistory, heroInstall, heroLink, heroLots, heroTrace } from "./heroEvents";
import { parseReplayParams, replayParamsFor } from "./params";
import { lotsAsOf } from "./ReplayLots";

const t = (iso: string) => Date.parse(iso);
const H = heroHistory();
const ROWS = { installs: [heroInstall], commissionings: [heroCommissioning], links: [heroLink] };
const CREATED = "2026-10-14T12:00:00Z";

const unit = (iso: string) => {
  const at = t(iso);
  return unitAsOf(statusAsOf(H, at, CREATED), ROWS, H, at);
};

/** The rail exactly as LifecycleRail feeds it, as of `iso`. */
function rail(iso: string) {
  const at = t(iso);
  const u = unit(iso);
  const nodes = traceAsOf(heroTrace.nodes, at);
  const lotAt = nodes.map((n) => n.valid_from).sort()[0] ?? null;
  const stages = railOf({
    status: statusAsOf(H, at, CREATED), items: historyAsOf(H, at), lotAt, builtAt: null,
    openInstall: u.inputs.openInstall, commissioning: u.inputs.commissioning, operating: u.state === "operating",
  });
  return Object.fromEntries(stages.map((s) => [s.id, `${s.state}${s.current ? "*" : ""}`]));
}

describe("as-of reconstruction (the hero's real sequence)", () => {
  it("status pill: the latest status row by then, planned before the first, none before the serial existed", () => {
    expect(statusAsOf(H, t("2026-10-14T11:00:00Z"), CREATED)).toBeNull();
    expect(statusAsOf(H, t("2026-10-14T12:30:00Z"), CREATED)).toBe("planned");
    expect(statusAsOf(H, t("2026-10-14T13:00:00Z"), CREATED)).toBe("in_build");
    expect(statusAsOf(H, t("2026-10-15T06:57:59Z"), CREATED)).toBe("built");
    expect(statusAsOf(H, t("2026-10-15T06:58:00Z"), CREATED)).toBe("tested");
    expect(statusAsOf(H, t("2026-10-15T07:30:00Z"), CREATED)).toBe("shipped");
    expect(statusAsOf(H, t("2026-10-15T10:19:24Z"), CREATED)).toBe("installed");
  });

  it("derived state: installed → commissioning → operating only once install, completion, EMS-ONLINE and the link all exist", () => {
    expect(unit("2026-10-15T07:30:00Z")).toMatchObject({ state: "shipped", online: false, inputs: { openInstall: null, commissioning: null, link: null } });
    expect(unit("2026-10-15T10:19:24Z").state).toBe("installed");
    expect(unit("2026-10-15T12:39:40Z").state).toBe("commissioning");
    // Linked and three items passed, but EMS-ONLINE and completion are still to come.
    const before = unit("2026-10-15T12:40:25Z");
    expect(before).toMatchObject({ state: "commissioning", online: false });
    expect(before.inputs.link?.active).toBe(true);
    expect(unit("2026-10-15T12:40:26Z")).toMatchObject({ state: "operating", online: true });
  });

  it("history rows and the timeline: only rows at or before the instant", () => {
    const at = historyAsOf(H, t("2026-10-15T07:30:00Z"));
    expect(at.map((h) => h.kind)).toContain("shipped");
    expect(at.some((h) => h.kind === "site_install")).toBe(false);
    expect(at[0].at).toBe("2026-10-15T07:30:00Z");
  });

  it("the rail: stages done only when their evidence is", () => {
    // Build under way with no lot yet reads as a procure gap (railOf's own rule).
    expect(rail("2026-10-14T13:00:00Z")).toMatchObject({ procure: "gap", build: "active*", ship: "todo" });
    expect(rail("2026-10-14T13:20:00Z")).toMatchObject({ procure: "done", build: "active*" });
    expect(rail("2026-10-15T06:58:00Z")).toMatchObject({ procure: "done", build: "done", ship: "todo*", deploy: "todo" });
    expect(rail("2026-10-15T07:30:00Z")).toMatchObject({ ship: "done", deploy: "todo*", commission: "todo" });
    expect(rail("2026-10-15T10:19:24Z")).toMatchObject({ deploy: "done", commission: "todo*", operate: "todo" });
    expect(rail("2026-10-15T12:39:50Z")).toMatchObject({ commission: "active*", operate: "todo" });
    expect(rail("2026-10-15T12:40:26Z")).toMatchObject({ commission: "done", operate: "done*" });
  });

  it("built from: lots appear as they are consumed; a later removal still shows as in place", () => {
    expect(traceAsOf(heroTrace.nodes, t("2026-10-14T13:09:59Z"))).toHaveLength(0);
    expect(traceAsOf(heroTrace.nodes, t("2026-10-14T13:15:00Z")).map((n) => n.code)).toEqual(["QRS1-E280-6894-00A2", "QRS1-E280-6894-00B7"]);
    expect(traceAsOf(heroTrace.nodes, t("2026-10-14T13:20:00Z"))).toHaveLength(3);
    const removed = [{ ...heroTrace.nodes[0], valid_to: "2026-10-16T00:00:00Z" }];
    expect(traceAsOf(removed, t("2026-10-15T00:00:00Z"))[0].valid_to).toBeNull();
  });

  it("commissioning: opened by then, checklist counted from item times / rows, complete only once completed", () => {
    expect(commissioningsAsOf([heroCommissioning], H, t("2026-10-15T12:39:39Z"))).toEqual([]);
    const count = (iso: string) => {
      const [c] = commissioningsAsOf([heroCommissioning], H, t(iso));
      return `${c.status} ${c.checklist.filter((i) => i.status === "pass").length}/${c.checklist.length}`;
    };
    expect(count("2026-10-15T12:39:40Z")).toBe("open 0/4");
    expect(count("2026-10-15T12:40:00Z")).toBe("open 2/4");
    expect(count("2026-10-15T12:40:10Z")).toBe("open 3/4");
    expect(count("2026-10-15T12:40:26Z")).toBe("complete 4/4");
    // A mirror row without item times falls back to the history rows.
    const bare = { ...heroCommissioning, checklist: heroCommissioning.checklist.map((i) => ({ ...i, at: null })) };
    const [c] = commissioningsAsOf([bare], H, t("2026-10-15T12:40:00Z"));
    expect(c.checklist.map((i) => i.status)).toEqual(["pass", "pass", "pending", "pending"]);
    expect(itemStatusOf("GPS-FIX failed")).toBe("fail");
    expect(itemStatusOf("Opened")).toBeNull();
  });

  it("EMS link: made by then and not deactivated by then", () => {
    expect(linkAsOf(heroLink, H, t("2026-10-15T12:40:09Z"))).toBeNull();
    expect(linkAsOf(heroLink, H, t("2026-10-15T12:40:10Z"))?.active).toBe(true);
    const off: HistoryItem = { ...H[0], at: "2026-10-15T13:00:00Z", kind: "ems_link_updated", title: "EMS link deactivated", ref: { kind: "ems_link", id: heroLink.id, code: "x", title: "x" } };
    expect(linkAsOf(heroLink, [off, ...H], t("2026-10-15T13:00:00Z"))?.active).toBe(false);
    expect(linkAsOf(heroLink, [off, ...H], t("2026-10-15T12:59:59Z"))?.active).toBe(true);
  });

  it("lots: shown from when each was received, consumed once its edge exists", () => {
    const lotOf = (id: string) => heroLots.find((l) => l.id === id) ?? null;
    expect(lotsAsOf(heroTrace.nodes, lotOf, t("2026-10-14T09:00:00Z"))).toEqual([]);
    expect(lotsAsOf(heroTrace.nodes, lotOf, t("2026-10-14T09:06:00Z")).map((r) => r.code)).toEqual(["QRS1-E280-6894-00A2", "QRS1-E280-6894-00B7"]);
    const later = lotsAsOf(heroTrace.nodes, lotOf, t("2026-10-14T13:15:00Z"));
    expect(later.map((r) => !!r.consumedAt)).toEqual([true, true, false]);
  });
});

describe("replay params and clock", () => {
  it("parses the query; replay params follow the record the URL names", () => {
    const p = parseReplayParams(new URLSearchParams("replay=1&from=2026-10-15T06:00:00Z&to=2026-10-15T08:00:00Z&dwell=900&autoplay=0&present=1&focus=pill,rail&theme=dark"))!;
    expect(p).toMatchObject({ replay: true, from: "2026-10-15T06:00:00.000Z", dwell: 900, autoplay: false, present: true, focus: ["pill", "rail"], theme: "dark" });
    expect(parseReplayParams(new URLSearchParams("view=x"))).toBeNull();
    expect(replayParamsFor("serial", "x", { asOf: "2026-10-15T07:30:00Z" })?.asOf).toBe("2026-10-15T07:30:00.000Z");
  });

  it("steps between real instants; the render instant is the newest event by the clock", () => {
    const all = H.map((h) => h.at);
    const steps = instantsBetween(all, t("2026-10-15T06:00:00Z"), t("2026-10-15T08:00:00Z"));
    expect(steps).toEqual(["2026-10-15T06:05:00.000Z", "2026-10-15T06:58:00.000Z", "2026-10-15T07:30:00.000Z"]);
    const ms = instantsBetween(all, -Infinity, Infinity).map(Date.parse);
    expect(effectiveAt(ms, t("2026-10-15T07:00:00Z"))).toBe(t("2026-10-15T06:58:00Z"));
    const p = parseReplayParams(new URLSearchParams("replay=1&steps=2026-10-15T07:30:00Z,2026-10-15T06:58:00Z"))!;
    expect(windowOf(p, null, 0)).toEqual({ start: t("2026-10-15T06:58:00Z"), end: t("2026-10-15T07:30:00Z") });
  });
});
