import { describe, expect, it } from "vitest";
import type { Commissioning, HistoryItem, InstalledAsset } from "../../omega/data";
import { itemKey, MILESTONE_KINDS, phaseOf, railItems, railOf, statusOf, type RailInputs } from "./lifecycle";
import { HERO, heroHistory, historyServer } from "./testHistory";

const SERIAL = "01a0e827-8820-798d-a6cc-dea10aac7eb2";
const h = (kind: string, at: string, title = kind): HistoryItem => ({ at, kind, title, ref: { kind: "serial", id: SERIAL, code: "P3", title: "" } });
const install = { id: "a1", site_id: "s1", serial_id: SERIAL, valid_from: "2026-10-14T12:00:00Z", valid_to: null } as InstalledAsset;
const cx = (status: Commissioning["status"]) => ({ id: "c1", serial_id: SERIAL, site_id: "s1", status, checklist: [], completed_at: status === "complete" ? "2026-10-15T10:05:00Z" : null }) as unknown as Commissioning;
const base: RailInputs = { status: null, items: [], lotAt: null, openInstall: null, commissioning: null, operating: false };
const states = (x: Partial<RailInputs>) => railOf({ ...base, ...x }).map((s) => `${s.id}:${s.state}${s.current ? "*" : ""}`);

describe("phases", () => {
  it("files each history kind under its lifecycle phase", () => {
    expect(phaseOf(h("consume", ""))).toBe("procure");
    expect(phaseOf(h("step", ""))).toBe("build");
    expect(phaseOf(h("status", "", "Status -> in_transit"))).toBe("ship");
    expect(phaseOf(h("site_install", ""))).toBe("deploy");
    expect(phaseOf(h("qr_scan", ""))).toBe("commission");
    expect(phaseOf(h("ems_online", "", "EMS marks unit online"))).toBe("operate");
    expect(phaseOf(h("fault", ""))).toBe("quality");
    expect(phaseOf(h("something_new", ""))).toBe("other");
    expect(statusOf(h("status", "", "Status -> shipped"))).toBe("shipped");
    expect(statusOf(h("step", "", "Status -> shipped"))).toBeNull();
  });
});

describe("lifecycle rail", () => {
  it("a new unit is current at procure", () => {
    expect(states({ status: "planned" })).toEqual(["procure:active*", "build:todo", "ship:todo", "deploy:todo", "commission:todo", "operate:todo"]);
  });

  it("a built, shipped, installed unit waits at commission", () => {
    const items = [h("site_install", "2026-10-14T12:00:00Z"), h("status", "2026-10-13T09:00:00Z", "Status -> shipped"), h("step", "2026-10-10T09:00:00Z"), h("consume", "2026-10-09T09:00:00Z")];
    const rail = railOf({ ...base, status: "installed", items, openInstall: install });
    expect(rail.map((s) => s.state)).toEqual(["done", "done", "done", "done", "todo", "todo"]);
    expect(rail.find((s) => s.current)?.id).toBe("commission");
    expect(rail[2].at).toBe("2026-10-13T09:00:00Z");
  });

  it("an open commissioning is under way; stages with no record show as gaps", () => {
    expect(states({ status: "installed", openInstall: install, commissioning: cx("open") })).toEqual([
      "procure:gap", "build:gap", "ship:gap", "deploy:done", "commission:active*", "operate:todo",
    ]);
  });

  it("commissioned but not operating waits at operate; operating holds it", () => {
    const done = { status: "installed", openInstall: install, commissioning: cx("complete"), lotAt: "2026-09-01T00:00:00Z" };
    expect(states(done).slice(3)).toEqual(["deploy:done", "commission:done", "operate:todo*"]);
    const live = railOf({ ...base, ...done, operating: true, items: [h("ems_online", "2026-10-15T10:04:00Z", "EMS marks unit online")] });
    expect(live[5]).toMatchObject({ state: "done", current: true, note: "Online now", at: "2026-10-15T10:04:00Z" });
    expect(live[0]).toMatchObject({ state: "done", at: "2026-09-01T00:00:00Z" });
  });

  it("a server status of operating (PR #21) completes the rail", () => {
    expect(states({ status: "operating" }).at(-1)).toBe("operate:done*");
  });
});

describe("the rail past a soak test (milestones by kinds)", () => {
  const rows = heroHistory();
  const kinds = MILESTONE_KINDS.join(",");
  const firstPage = historyServer(rows)({ limit: 100 }).items;
  const heroInstall = { ...install, serial_id: HERO };
  const heroRail = (items: readonly HistoryItem[]) =>
    railOf({ ...base, status: "installed", items, openInstall: heroInstall, commissioning: cx("complete") }).map((s) => `${s.id}:${s.state}`);

  it("the first page alone is all commissioning cycles: the build story is out of reach", () => {
    expect(firstPage.every((h) => phaseOf(h) === "commission" || phaseOf(h) === "operate")).toBe(true);
    expect(heroRail(railItems(undefined, firstPage))).toEqual(["procure:gap", "build:gap", "ship:gap", "deploy:done", "commission:done", "operate:todo"]);
  });

  it("the milestones answer completes procure, build and ship, joined newest first without duplicates", () => {
    const milestones = historyServer(rows)({ limit: 200, kinds }).items;
    expect(new Set(milestones.map((h) => h.kind))).toEqual(new Set(["commissioning_completed", "ems_online", "status", "site_install", "shipped", "step", "consume"]));
    const items = railItems(milestones, firstPage);
    expect(heroRail(items)).toEqual(["procure:done", "build:done", "ship:done", "deploy:done", "commission:done", "operate:todo"]);
    expect(new Set(items.map(itemKey)).size).toBe(items.length);
    expect(items.every((h, i) => i === 0 || Date.parse(items[i - 1].at) >= Date.parse(h.at))).toBe(true);
    const rail = railOf({ ...base, status: "installed", items, openInstall: heroInstall, operating: true });
    expect(rail[5]).toMatchObject({ state: "done", at: rows[1].at });
    expect(rail[0].at).toBe(rows.at(-1)?.at);
  });

  it("an older server ignores kinds and answers its first page: the rail reads what it did before", () => {
    const ignored = historyServer(rows, false)({ limit: 200, kinds }).items;
    expect(railItems(ignored.slice(0, 100), firstPage)).toBe(firstPage);
    expect(railItems(undefined, firstPage)).toBe(firstPage);
    expect(railItems(ignored.slice(0, 100), [])).toEqual(firstPage);
  });
});
