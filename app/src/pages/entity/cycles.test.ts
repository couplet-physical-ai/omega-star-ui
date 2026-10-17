import { describe, expect, it } from "vitest";
import type { HistoryItem } from "../../omega/data";
import { dedupeStatus, groupCycles, groupLabel, liveOf, rowsShown, spanText, type CycleGroup, type TimelineEntry } from "./cycles";
import { heroHistory, HERO } from "./testHistory";

const h = (kind: string, at: string, title = kind, ref: [string, string] = ["serial", HERO]): HistoryItem => ({
  at, kind, title, key_id: `${kind}:${at}:${title}:${ref[1]}`, ref: { kind: ref[0], id: ref[1], code: "", title: "" },
});
const groups = (entries: TimelineEntry[]) => entries.flatMap((e) => (e.type === "group" ? [e.g] : []));
const shape = (entries: TimelineEntry[]) => entries.map((e) => (e.type === "row" ? e.h.kind : `[${e.g.items.length}]`));

describe("duplicate status rows", () => {
  it("keeps one of two identical status rows within a second, and nothing else", () => {
    const a = h("status", "2026-10-14T12:00:00Z", "Status -> installed");
    const twin = { ...a, key_id: "other" };
    const near = { ...a, key_id: "near", at: "2026-10-14T11:59:59.400Z" };
    const later = { ...a, key_id: "later", at: "2026-10-14T11:59:50Z" };
    const other = h("status", "2026-10-14T12:00:00Z", "Status -> shipped");
    const between = h("site_install", "2026-10-14T12:00:00Z");
    expect(dedupeStatus([a, twin, near])).toEqual([a]);
    expect(dedupeStatus([a, between, twin])).toEqual([a, between]);
    expect(dedupeStatus([a, other, later])).toEqual([a, other, later]);
    const clean = [a, other];
    expect(dedupeStatus(clean)).toBe(clean);
    expect(dedupeStatus([h("step", a.at), h("step", a.at)])).toHaveLength(2);
  });
});

describe("commissioning cycles", () => {
  const hero = dedupeStatus(heroHistory());

  it("the live cycle is the newest commissioning and the newest provisioning not retired", () => {
    expect(liveOf(hero)).toMatchObject({ commissioning: "c35", provisioning: "p35" });
    const retiredFirst = [h("qr_retired", "2026-10-15T10:00:00Z", "", ["provisioning", "p2"]), h("qr_scan", "2026-10-15T09:00:00Z", "", ["provisioning", "p2"]), h("qr_scan", "2026-10-15T08:00:00Z", "", ["provisioning", "p1"])];
    expect(liveOf(retiredFirst).provisioning).toBe("p1");
    expect(liveOf(retiredFirst.slice(0, 2)).provisioning).toBe("p2");
    expect(liveOf([h("step", "2026-10-15T10:00:00Z")])).toEqual({ commissioning: null, provisioning: null, from: null });
  });

  it("folds the hero's 34 earlier cycles into one soak group between the live cycle and the build story", () => {
    const entries = groupCycles(hero, liveOf(hero));
    expect(shape(entries)).toEqual([
      "commissioning_completed", "ems_online", "commission_item", "commission_item", "commission_item", "commissioning_created", "ems_link_updated", "ems_enroll", "qr_scan", "qr_planned",
      "[374]",
      "status", "site_install", "status", "shipped", "status", "measurement", "step", "step", "consume", "consume",
    ]);
    const [g] = groups(entries);
    expect(g).toMatchObject({ cycles: 34, provisionings: 34, soak: true, newest: g.items[0].at, oldest: g.items[373].at });
    expect(groupLabel(g)).toBe("34 earlier commissioning runs (soak test)");
    expect(rowsShown(entries)).toBe(20);
  });

  it("merges a run across pages: the group keeps its key and grows as older pages load", () => {
    const pages = [100, 300, hero.length].map((n) => {
      const items = hero.slice(0, n);
      return groupCycles(items, liveOf(items));
    });
    const [first, second, all] = pages.map((p) => groups(p));
    expect([first.length, second.length, all.length]).toEqual([1, 1, 1]);
    expect(first[0].key).toBe(all[0].key);
    expect(second[0].key).toBe(all[0].key);
    expect([first[0].items.length, second[0].items.length, all[0].items.length]).toEqual([90, 290, 374]);
    expect(pages[0].at(-1)?.type).toBe("group");
    expect(groupLabel(first[0], true)).toBe("9+ earlier commissioning runs (soak test)");
  });

  it("a lone earlier row stays a row; a story row splits runs; a slow recommission is no soak", () => {
    const c = (kind: string, at: string, id: string) => h(kind, at, kind, ["commissioning", id]);
    const items = [
      c("commissioning_completed", "2026-10-15T10:00:00Z", "c3"),
      c("commission_item", "2026-10-15T09:00:00Z", "c2"),
      h("status", "2026-10-14T09:00:00Z", "Status -> installed"),
      c("commissioning_completed", "2026-09-10T09:00:00Z", "c1"),
      c("commissioning_created", "2026-09-01T09:00:00Z", "c1"),
      h("ems_link_created", "2026-08-30T09:00:00Z", "ems_link_created", ["ems_link", "l1"]),
    ];
    const entries = groupCycles(items, liveOf(items));
    expect(shape(entries)).toEqual(["commissioning_completed", "commission_item", "status", "[3]"]);
    const [g] = groups(entries);
    expect(g).toMatchObject({ cycles: 1, soak: false });
    expect(groupLabel(g)).toBe("1 earlier commissioning run");
    const prov: CycleGroup = { ...g, cycles: 0, provisionings: 2 };
    expect(groupLabel(prov)).toBe("2 earlier QR label cycles");
  });

  it("writes a run's time span compactly", () => {
    const sameDay = spanText("2026-10-15T08:12:00Z", "2026-10-15T08:40:00Z");
    expect(sameDay).toContain("–");
    expect(sameDay).not.toContain(" – ");
    expect(spanText("2026-10-01T08:12:00Z", "2026-10-15T08:40:00Z")).toContain(" – ");
    expect(spanText("nope", "2026-10-15T08:40:00Z")).toBe("");
  });
});
