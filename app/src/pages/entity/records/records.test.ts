import { describe, expect, it } from "vitest";
import { endWord, nextRunStep, parseRunCode, runPlace, stageOf } from "./cable";
import { summarizeJson } from "./json";
import { groupDocs, rowTitle } from "./documents";
import { byDay, dayLabel, isTheirs, ownedWords, runRows, type WorkItem } from "./people";
import { deletion, reasonText } from "./Deleted";
import {
  bodyKind, comparePositions, docGroup, docKindWord, docTitle, noSimTail, parseCsv, pathWords, positionWords, siteLede, siteTitle, splitCsvLine, splitDescription, unitsLine,
} from "./text";
import { lowerName } from "./who";

describe("names", () => {
  it("drops sim tails once", () => {
    expect(noSimTail("Austin Lighthouse - Nucleus (sim)")).toBe("Austin Lighthouse - Nucleus");
    expect(noSimTail("Marfa West candidate parcel (simulated site prep)")).toBe("Marfa West candidate parcel");
    expect(noSimTail("Run-on: a flow path draining 8.4 ha crosses the field (simulated site prep)")).toBe("Run-on: a flow path draining 8.4 ha crosses the field");
  });
  it("names sites for people", () => {
    expect(siteTitle("Simulated deployment (mideast-deployment-sim/X04R1)")).toBe("Middle East deployment site");
    expect(siteTitle("Austin Lighthouse - Nucleus (sim)")).toBe("Austin Lighthouse – Nucleus");
    expect(siteTitle("Omega live demo site (sim)")).toBe("Omega Star live demo site");
    expect(siteTitle("P3 QR commissioning bench (sim)")).toBe("P3 QR commissioning bench");
  });
  it("keeps proper names capitalised in a sentence", () => {
    expect(lowerName("Site prep simulation")).toBe("site prep simulation");
    expect(lowerName("Middle East deployment simulation")).toBe("Middle East deployment simulation");
    expect(lowerName("Omega Star live demo")).toBe("Omega Star live demo");
  });
});

describe("producer descriptions", () => {
  it("splits the scenario and the caveat out", () => {
    const t = splitDescription("D8 flow routing on the 3DEP DEM: a run-on path drains 8.4 ha across the field. Scenario site-prep-sim/X04R1. Planning estimate; criteria are assumptions pending civil/geotech.");
    expect(t.body).toBe("D8 flow routing on the 3DEP DEM: a run-on path drains 8.4 ha across the field.");
    expect(t.scenario).toBe("site-prep-sim/X04R1");
    expect(t.caveat).toBe("Planning estimate; criteria are assumptions pending civil/geotech.");
  });
  it("leaves plain text alone", () => {
    const t = splitDescription("The Fresnel lens cracked in the field after 7 days.");
    expect(t).toEqual({ body: "The Fresnel lens cracked in the field after 7 days.", scenario: null, caveat: null });
  });
});

describe("documents", () => {
  it("cleans titles", () => {
    expect(docTitle("p3-cable-schedule@1 X04R1-SITE-SIM-MIDEAST-01 (sha256:5b74ca17530bb0346d0bba0e83dbdf18, simulated)")).toBe("Cable schedule");
    expect(docTitle("Sim 4 · trenches, terraform and cables (integrated run) (simulated, sha256:a44d87895eb4e1f3) [scenario mideast-deployment-sim/X04R1]")).toBe("Sim 4 · trenches, terraform and cables (integrated run)");
    expect(docTitle("X04R1 recorded simulation survey: bundle/artifacts/robot-0/video.mp4 (SURVEY-SIM3-ISAAC-20261015T213105Z)")).toBe("Robot 0 video (MP4)");
    expect(docTitle("SIM-BOL-X04R1-P3-SIM-0006 manifest (simulated)")).toBe("Shipping manifest · P3 #0006");
    expect(docTitle("X04R1-SIM-BOL-LV0023 manifest (simulated)")).toBe("Shipping manifest · LV0023");
    expect(docTitle("Site prep Before: NAIP 2022 orthophoto with the field outline (X04R1-SITE-SIM-MARFAW-01, rev 60a669f40576)")).toBe("Site prep Before: NAIP 2022 orthophoto with the field outline");
    expect(docTitle("Site prep report: Marfa West candidate parcel (X04R1-SITE-SIM-MARFAW-01, rev 60a669f40576)", "Marfa West candidate parcel")).toBe("Site prep report");
  });
  it("says what a file path is", () => {
    expect(pathWords("bundle/artifacts/robot-1/poses.csv")).toBe("Robot 1 poses (CSV)");
    expect(pathWords("receipt.json")).toBe("Receipt (JSON)");
  });
  it("groups and names kinds", () => {
    expect(docGroup({ kind: "survey-video" })).toBe("Site survey");
    expect(docGroup({ title: "X04R1-SIM-BOL-LV0001 manifest (simulated)" })).toBe("Shipping papers");
    expect(docGroup({ title: "p3-logistics-plan@1 X04R1-SITE-SIM-MIDEAST-01" })).toBe("Plans and schedules");
    expect(docGroup({ title: "Site prep Overview: field placement" })).toBe("Site prep");
    expect(docGroup({ title: "Something else" })).toBe("Other");
    expect(docKindWord({ kind: "bol" })).toBe("Bill of lading");
    expect(docKindWord({ title: "Simulated build run report X04R1-P3-SIM-0020" })).toBe("Run log");
    expect(docKindWord({})).toBe("");
  });
  it("lists a group without its own prefix, newest first", () => {
    expect(rowTitle({ id: "a", title: "Site prep Before: existing ground (X04R1-SITE-SIM-MARFAW-01, rev 60a669f40576)" }, "Site prep", "Marfa West candidate parcel")).toBe("Before: existing ground");
    const g = groupDocs([
      { id: "1", title: "Site prep A", created_at: "2026-10-15T10:00:00Z" },
      { id: "2", kind: "survey-video", created_at: "2026-10-15T09:00:00Z" },
      { id: "3", title: "Site prep B", created_at: "2026-10-15T11:00:00Z" },
    ]);
    expect(g.map((x) => [x.group, x.docs.map((d) => d.id)])).toEqual([["Site prep", ["3", "1"]], ["Site survey", ["2"]]]);
  });
  it("knows a body by its content", () => {
    expect(bodyKind("")).toBe("empty");
    expect(bodyKind('{"a":1}')).toBe("json");
    expect(bodyKind("{not json")).toBe("text");
    expect(bodyKind("part,qty\nPCU,1\nTES,2")).toBe("csv");
    expect(bodyKind("# Manifest\n\n| Part | Qty |\n|---|---|\n| PCU | 1 |")).toBe("markdown");
    expect(bodyKind("Simulated manifest for six units.")).toBe("text");
  });
  it("reads CSV with quotes", () => {
    expect(splitCsvLine('a,"b, c",d')).toEqual(["a", "b, c", "d"]);
    expect(splitCsvLine('"say ""hi""",2')).toEqual(['say "hi"', "2"]);
    expect(parseCsv("x,y\n1,2\n3,4", 1)).toEqual({ head: ["x", "y"], rows: [["1", "2"]], total: 2 });
  });
  it("summarises JSON without storage keys", () => {
    const fmt = { time: (s: string) => `T(${s.slice(0, 10)})`, bytes: (n: number) => `${n}B` };
    const s = summarizeJson({
      schema: "exodyne.sim-run-evidence/1", classification: "simulated", scenario: "mideast-deployment-sim/X04R1",
      run: { title: "Sim 5 · P3 workcell deployment", generated_at: "2026-10-16T12:48:07Z", id: "sim5" },
      entities: [{ type: "site", id: "01a201a0-1c80-7357-8f71-9ba7554ee99d", code: "X" }, { type: "site", id: "nope" }],
      media: [{ blob_id: "01a1453f-743c-7c5e-9a3c-055642a7cff5", filename: "run.mp4", content_type: "video/mp4", size_bytes: 10, sha256: "abc", label: "Run" }],
      limitations: ["No physics."],
    }, fmt)!;
    expect(s.title).toBe("Sim 5 · P3 workcell deployment");
    expect(s.facts).toEqual([["Scenario", "Middle East deployment simulation, run X04R1"], ["Run · generated", "T(2026-10-16)"]]);
    expect(s.entities).toEqual([{ type: "site", id: "01a201a0-1c80-7357-8f71-9ba7554ee99d", code: "X" }]);
    expect(s.files).toEqual([{ blobId: "01a1453f-743c-7c5e-9a3c-055642a7cff5", name: "run.mp4", label: "Run", contentType: "video/mp4", size: 10 }]);
    expect(s.limits).toEqual(["No physics."]);
    expect(summarizeJson([1, 2], fmt)).toBeNull();
  });
});

describe("sites", () => {
  it("says positions in words and sorts them", () => {
    expect(positionWords("B00-R0-C1")).toBe("Block 00 · Row 0 · Unit 1");
    expect(positionWords("SLOT-A")).toBe("SLOT-A");
    expect(["B00-R0-C10", "B00-R0-C2", "X", "B00-R1-C0"].sort(comparePositions)).toEqual(["B00-R0-C2", "B00-R0-C10", "B00-R1-C0", "X"]);
  });
  it("writes the lede from counts", () => {
    const base = { status: "constructing", simulated: true, scenario: "mideast-deployment-sim/X04R1", positions: 6, installed: 6, commissioned: 6, openFaults: 0 };
    expect(siteLede(base)).toBe("Simulated build-out: 6 of 6 P3 units installed and commissioned, no open faults.");
    expect(siteLede({ ...base, status: "planned", scenario: "site-prep-sim/X04R1", positions: 0, installed: 0, commissioned: 0, openFaults: 3 }))
      .toBe("Candidate parcel being assessed by the site prep simulation: 3 open findings, nothing installed.");
    expect(siteLede({ ...base, simulated: false, scenario: null, openFaults: 1 })).toBe("Under construction: 6 of 6 P3 units installed and commissioned, 1 open fault.");
    expect(unitsLine({ positions: 0, installed: 12, commissioned: 4 })).toBe("12 P3 units installed, 4 commissioned");
    expect(unitsLine({ positions: 6, installed: 2, commissioned: 0 })).toBe("2 of 6 P3 units installed, none commissioned yet");
  });
});

describe("cable runs", () => {
  it("parses design run codes", () => {
    const r = parseRunCode("run:unit:bx0:by0:r0:c5:Hive-1:power")!;
    expect(r).toEqual({ block: "00", row: 0, col: 5, end: "Hive-1", purpose: "power" });
    expect(runPlace(r)).toBe("Block 00 · Row 0 · Unit 5");
    expect(parseRunCode("B00-R0-C4/PCU")).toBeNull();
    expect(endWord("Hive-1")).toBe("Hive 1");
    expect(endWord("tap")).toBe("trench tap");
  });
  it("knows the next step", () => {
    expect(stageOf("pulled")).toBe(1);
    expect(stageOf("removed")).toBe(-1);
    expect(nextRunStep("planned")?.verb).toBe("Mark it pulled");
    expect(nextRunStep("tested")).toBeNull();
  });
});

describe("people", () => {
  const agent = (id: string, kind: string, created = "2026-10-15T00:00:00Z") => ({ id, name: `${kind}-${id}`, kind, owner_person_id: "p", meta: {}, created_at: created, updated_at: created }) as never;
  it("counts what runs for them", () => {
    expect(ownedWords([{ kind: "sim" }, { kind: "sim" }, { kind: "llm" }] as never)).toBe("2 simulators and 1 AI agent");
    expect(ownedWords([])).toBe("");
  });
  it("joins agents with the tally, idle ones too", () => {
    const rows = runRows([agent("a", "sim"), agent("b", "llm")], {
      person_id: "p", changes: 12, last_at: "2026-10-16T10:00:00Z",
      items: [
        { agent_id: "a", name: "sim-a", kind: "sim", changes: 10, first_at: null, last_at: "2026-10-16T10:00:00Z" },
        { agent_id: null, name: null, kind: null, changes: 2, first_at: null, last_at: "2026-10-16T09:00:00Z" },
      ],
    });
    expect(rows.map((r) => [r.key, r.changes])).toEqual([["a", 10], ["direct", 2], ["b", 0]]);
    expect(runRows([agent("a", "sim")], null)[0].changes).toBeNull();
  });
  it("trusts the server only when it filtered", () => {
    const row = (seq: number, person_id: string | null, agent_id: string | null) => ({ seq, person_id, agent_id }) as never;
    expect(isTheirs([row(5, "p", null), row(4, null, "a")], "p", new Set(["a"]))).toBe(true);
    expect(isTheirs([row(1, "q", null)], "p", new Set())).toBe(false);
    expect(isTheirs([row(1, "p", null), row(2, "p", null)], "p", new Set())).toBe(false);
  });
  it("groups work by day and folds bursts", () => {
    const now = Date.parse("2026-10-16T20:00:00Z");
    const it = (key: string, at: string, name = "sim"): WorkItem => ({ key, at, link: null, event: { action: "x.created", actor: { kind: "sim", name } } });
    expect(dayLabel("2026-10-16T08:00:00Z", now)).toBe("Today");
    expect(dayLabel("2026-10-15T08:00:00Z", now)).toBe("Yesterday");
    const days = byDay([it("1", "2026-10-16T10:05:00Z"), it("2", "2026-10-16T10:01:00Z"), it("3", "2026-10-16T09:00:00Z"), it("4", "2026-10-16T08:59:00Z", "bob"), it("5", "2026-10-14T10:00:00Z")], now);
    expect(days.map((d) => [d.day, d.bursts.map((b) => b.items.map((x) => x.key))])).toEqual([
      ["Today", [["1", "2"], ["3"], ["4"]]],
      [dayLabel("2026-10-14T10:00:00Z", now), [["5"]]],
    ]);
  });
});

describe("deleted records", () => {
  it("finds the delete and words the reason", () => {
    const rows = [
      { seq: 1, action: "ncr.created", occurred_at: "", person_id: null, agent_id: null, payload: null },
      { seq: 2, action: "ncr.deleted", occurred_at: "", person_id: null, agent_id: null, payload: { by: "scripts/prod_cleanup", reason: "created by seed_demo" } },
    ];
    expect(deletion(rows)?.seq).toBe(2);
    expect(deletion(rows.slice(0, 1))).toBeNull();
    expect(reasonText(rows[1].payload)).toBe("it was demo data (created by the demo seed)");
    expect(reasonText({ reason: "duplicate" })).toBe("duplicate");
    expect(reasonText(null)).toBe("");
  });
});
