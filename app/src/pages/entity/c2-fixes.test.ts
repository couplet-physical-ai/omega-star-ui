// Wave C2 (records & journey) fixes: the pure helpers behind the reviewed behaviour.

import { afterEach, describe, expect, it } from "vitest";
import type { HistoryItem } from "../../omega/data";
import { captureBootParams, releaseBootParams, replayParamsFor, resetBootParams } from "../../omega/replay/params";
import { humanizeTitle, revWords } from "./frame/title";
import { similarity } from "./journey/data";
import { withEvidence } from "./journey/evidence";
import { partsText } from "./journey/model";
import { finishedAt } from "./lifecycle";
import { siteLede } from "./records/text";
import { foldSame, runName } from "./records/people";
import { unitQuery } from "./search";
import { dedupeSaid } from "./SerialTimeline";
import { measureValue, slotName } from "./serial/words";

const ref = { kind: "serial", id: "s", code: "", title: "" };
const h = (at: string, kind: string, title = kind, code = ""): HistoryItem => ({ at, kind, title, ref: { ...ref, code } });

describe("titles", () => {
  it("a hash revision reads by its first six hex, after the site's name", () => {
    expect(humanizeTitle("X04R1-SITE-SIM-MIDEAST-01 balance-of-system kit (simulated) rev SIM-BOS-368aa5…0d8-0")).toBe("Balance-of-system kit for Middle East 01 site · rev 368aa5");
    expect(revWords("SIM-BOS-368aa53953b489f96d9290cdf92bcd3-0")).toBe("368aa5");
    expect(revWords("SIM-b1e0b763")).toBe("b1e0b7");
    expect(revWords("368aa5…0d8")).toBe("368aa5");
    expect(revWords("A")).toBe("A");
    expect(revWords("2026-10")).toBe("2026-10");
    expect(humanizeTitle("P3 unit rev A")).toBe("P3 unit rev A");
  });
});

describe("search", () => {
  it("a unit's name searches by its number", () => {
    expect(unitQuery("P3 #0088")).toBe("0088");
    expect(unitQuery("#88")).toBe("0088");
    expect(unitQuery("p3 0088")).toBe("0088");
    expect(unitQuery("X04R1-QR")).toBeNull();
  });
  it("did-you-mean only for near misses", () => {
    expect(similarity("NOPE-0000", "P3-QRSIM-0008")).toBeLessThan(0.3);
    expect(similarity("P3-QRSIM-001", "P3-QRSIM-0001")).toBeGreaterThanOrEqual(0.3);
  });
});

describe("journey", () => {
  it("no planned BOM is a neutral fact, not 'not in the BOM'", () => {
    expect(partsText({ expected: 0, filled: 0, missing: 0, extra: 3 })).toBe("3 fitted · no BOM to check against");
    expect(partsText({ expected: 11, filled: 11, missing: 0, extra: 0 })).toBe("11 of 11 fitted");
  });
  it("a reached stage with a date is evidenced; one that needs a record and has none is not", () => {
    expect(withEvidence({ key: "shipped", state: "done", at: "2026-10-15T07:30:00Z" }, {}).evidenced).toBe(true);
    expect(withEvidence({ key: "black_box", state: "done", at: null }, {}).evidenced).toBe(false);
    expect(withEvidence({ key: "installed", state: "todo", at: null }, {}).evidenced).toBe(false);
  });
});

describe("serial words", () => {
  it("one slot name everywhere", () => {
    expect(slotName({ code: "X", name: "Slot 1" })).toBe("Slot 1");
    expect(slotName(null)).toBe("");
    // The run tag in brackets is the site's (already named on the page): "P3 slot 01 (LIVE9 live demo)" → "Slot 1".
    expect(slotName({ code: "LIVE9-P3-SLOT-01", name: "P3 slot 01 (LIVE9 live demo)" })).toBe("Slot 1");
    expect(slotName({ code: "Y", name: "Bay (north)" })).toBe("Bay (north)");
  });
  it("readings the way a datasheet writes them", () => {
    expect(measureValue(1450, "MOhm")).toBe("1,450 MΩ");
    expect(measureValue(96.4, "%")).toBe("96.4%");
    expect(measureValue(0.8, "kPa/10min")).toBe("0.8 kPa per 10\u00a0min");
    expect(measureValue(3, "count")).toBe("3");
  });
});

describe("serial timeline", () => {
  it("one site-EMS fact reads once per moment", () => {
    const rows = [
      h("2026-10-15T12:40:00Z", "ems_online"),
      h("2026-10-15T12:40:00Z", "ems_enroll"),
      h("2026-10-15T12:39:59Z", "commission_item", "Checklist EMS-ENROLL pass", "EMS-ENROLL"),
      h("2026-10-15T12:39:58Z", "ems_linked"),
    ];
    expect(dedupeSaid(rows).map((r) => r.kind)).toEqual(["ems_online", "ems_enroll"]);
  });
  it("the lede, rail and timeline share the moment the build passed final test", () => {
    const rows = [h("2026-10-16T14:17:18Z", "step", "station/ship pass"), h("2026-10-16T14:16:07Z", "status", "Status -> tested"), h("2026-10-16T14:16:06Z", "status", "Status -> built")];
    expect(finishedAt(rows)).toBe("2026-10-16T14:16:07Z");
    expect(finishedAt(rows, "built")).toBe("2026-10-16T14:16:06Z");
    expect(finishedAt([])).toBeNull();
  });
});

describe("replay boot params", () => {
  afterEach(resetBootParams);
  it("belong to the tab the URL opened, and Back to now releases them", () => {
    const id = "01a13f12-e2d0-7596-b3b2-f68047dddffd";
    captureBootParams({ pathname: `/app/e/serial/${id}`, search: "?asOf=2026-10-15T10:59:37Z" });
    expect(replayParamsFor("serial", id, undefined, "tab-1")?.asOf).toBeTruthy();
    expect(replayParamsFor("serial", id, undefined, "tab-2")).toBeNull();
    expect(replayParamsFor("serial", id, undefined, "tab-1")).not.toBeNull();
    releaseBootParams();
    expect(replayParamsFor("serial", id, undefined, "tab-1")).toBeNull();
  });
});

describe("people and sites", () => {
  it("agent slugs read as words; same-named runs fold into one row", () => {
    expect(runName("p41-smoke-agent", "llm")).toBe("P41 smoke agent");
    expect(runName("hg/check", "llm")).toBe("HyperGoose check");
    const row = (key: string, last: string, changes: number) => ({ key, agent: null, name: "Dodo warehouse simulation", kind: "service", changes, last });
    const out = foldSame([row("a", "2026-10-16T09:00:00Z", 4), row("b", "2026-10-16T10:00:00Z", 6), row("c", "2026-10-15T10:00:00Z", 1)]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ n: 3, changes: 11, last: "2026-10-16T10:00:00Z" });
  });
  it("a planned site with installed units says so", () => {
    const c = { status: "planned", simulated: true, scenario: null, positions: 6, installed: 6, commissioned: 1, openFaults: 0 };
    expect(siteLede(c)).toMatch(/^Simulated site still marked planned: 6 of 6/);
    expect(siteLede({ ...c, installed: 0, commissioned: 0 })).toMatch(/^Simulated candidate site/);
  });
});
