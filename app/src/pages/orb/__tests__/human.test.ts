// The plan, errors and events in plain sentences, from real orb output (fixtures/).

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parseEvents, parsePlanText, summarize } from "../events";
import { addressLabel, appliedText, applySummary, countPills, detailText, diagText, eventLine, exportsSummary, planGroups, seamLine, worldStatsText } from "../human";

const fx = (f: string) => readFileSync(resolve(__dirname, "../fixtures", f), "utf8");

describe("the plan in sentences", () => {
  const plan = parsePlanText(fx("plan-changes.txt"));

  it("puts removals first and names them, then changes with units", () => {
    const g = planGroups(plan);
    expect(g.map((x) => `${x.verb} ${x.heading}`)).toEqual(["Remove 1 tracked item", "Change 3 things"]);
    expect(g[0].rows[0].text).toBe("calf-L-0043");
    expect(g[1].rows.map((r) => r.text)).toEqual([
      "Go2 hip — inertia",
      "Go2 — links; mass 15.02 → 15.07 kg",
      'Austin office — address "Austin, TX" → "Austin, Texas"; fixtures',
    ]);
  });

  it("shows only the counts that aren't zero", () => {
    expect(countPills(plan).map((p) => p.text)).toEqual(["Removes 1", "Changes 3"]);
  });

  it("says what Apply will do, naming what it removes, and where the exports go", () => {
    expect(applySummary(plan)).toBe("Changes 3 things and removes 1 tracked item: calf-L-0043.");
    expect(exportsSummary(plan, "")).toBe("Writes MuJoCo and Isaac Sim exports to build/.");
    expect(seamLine(plan.seams[0])).toEqual({ label: "MuJoCo", dir: "build/mujoco/", notes: ["leaves out the go2 final assembly process (MuJoCo has no processes)"] });
    expect(seamLine(plan.seams[1]).notes).toEqual(["includes the go2 final assembly process"]);
  });

  it("keeps digits a change needs, and units on bare quantities", () => {
    expect(detailText({ key: "mass", from: "15.0001", to: "15.0004" })).toBe("mass 15.0001 → 15.0004 kg");
    expect(detailText({ key: "length", to: "2.5" })).toBe("length 2.5 m");
    expect(detailText({ key: "inertial" })).toBe("inertia");
  });
});

describe("errors and runs in sentences", () => {
  it("reads a unit error as a person would say it", () => {
    expect(diagText({ message: "unit mismatch: cannot + mass and length", location: { file: "parts.orb", line: 86, col: 26 } })).toBe("parts.orb, line 86: can't add a mass to a length.");
    expect(diagText({ message: "unit mismatch: cannot - mass and length" })).toBe("Can't subtract a length from a mass.");
  });

  it("says how an apply went and what each step did", () => {
    const ev = parseEvents(fx("apply-changes.jsonl"));
    const run = summarize(ev, 0);
    expect(appliedText(run)).toMatch(/^Applied · \d+(\.\d)? s · twin updated \(3 changed, 1 removed\)$/);
    expect(eventLine(ev.find((e) => e.event === "artifact")!)).toBe("0.34 s · export mujoco · wrote 17 files (build/mujoco/scene.xml) in 0.3 s");
  });

  it("names world objects and counts them with the right plural", () => {
    expect(addressLabel("site.austin_office.zone.lab_bench")).toBe("Zone · lab bench");
    expect(addressLabel("item.calf-L-0043")).toBe("Tracked item · calf-L-0043");
    expect(worldStatsText({ sites: 1, zones: 3, fixtures: 4, items: 1, placeholders: 0 })).toBe("1 site · 3 zones · 4 fixtures · 1 item");
  });
});
