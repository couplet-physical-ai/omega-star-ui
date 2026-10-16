import { describe, expect, it } from "vitest";
import { parseSurveyDocument } from "./surveyEvidence";
import { usageAt, usageEvents } from "./surveyUsage";
import { SITE, surveyDocs } from "./testScenes";

function video() {
  return parseSurveyDocument(surveyDocs[0], SITE)!;
}
function modified(edit: (events: Record<string, unknown>[]) => void) {
  const artifact = video();
  const events = structuredClone(artifact.modeledResourceUsage) as Record<string, unknown>[];
  edit(events);
  return { ...artifact, modeledResourceUsage: events };
}

describe("recorded modeled usage (never a live fleet status)", () => {
  it("shows only this video's resource, run and source site in playback seconds", () => {
    const artifact = video(), events = usageEvents(artifact);
    expect(events).toHaveLength(3);
    expect(events.map((e) => [e.state, e.timeSeconds, e.sequence])).toEqual([
      ["available", 0, 0], ["in_use", 0, 1], ["released", 112.5, 2],
    ]);
    expect(events.every((e) => e.resourceId === "dexi-5-sim" && e.sourceRunId === artifact.runId
      && e.sourceSiteId === artifact.sourceSiteId && e.classification === "simulated" && e.modeled)).toBe(true);
    expect(usageAt(artifact, -1)).toBeNull();
    expect(usageAt(artifact, 0)).toBe("in_use");
    expect(usageAt(artifact, 100)).toBe("in_use");
    expect(usageAt(artifact, 112.5)).toBe("released");
    expect(usageAt(artifact, 113)).toBe("released");
    expect(usageAt(artifact, Infinity)).toBeNull();
  });

  it("orders simultaneous events by sequence, not incoming document order", () => {
    const artifact = modified((events) => events.reverse());
    expect(usageEvents(artifact).map((e) => e.state)).toEqual(["available", "in_use", "released"]);
    expect(usageAt(artifact, 0)).toBe("in_use");
  });

  it("never accepts modeled events for another resource, run or source site", () => {
    for (const key of ["resource_id", "run_id", "site_id"]) {
      const artifact = modified((events) => {
        for (const event of events) if (event.resource_id === "dexi-5-sim") event[key] = "another";
      });
      expect(usageEvents(artifact)).toEqual([]);
      expect(usageAt(artifact, 0)).toBeNull();
    }
    // Even if an event's run is correct, a different target site is not its source-site binding.
    expect(usageEvents({ ...video(), sourceSiteId: "different" })).toEqual([]);
  });

  it("refuses corrupt simulated/model/time/sequence/state instead of inventing a status", () => {
    const edits: Array<(event: Record<string, unknown>) => void> = [
      (e) => { e.modeled = false; }, (e) => { e.classification = "physical"; },
      (e) => { e.state = "flying"; }, (e) => { e.occurred_at = "never"; },
      (e) => { e.occurred_at = "2026-02-31T12:00:00Z"; },
      (e) => { e.sequence = Infinity; }, (e) => { e.sequence = 1.5; },
      (e) => { e.id = "bad-hash"; },
    ];
    for (const edit of edits) {
      const artifact = modified((events) => edit(events[1]));
      expect(usageEvents(artifact)).toEqual([]);
      expect(usageAt(artifact, 5)).toBeNull();
    }
    expect(usageEvents({ ...video(), provenance: "real_world" })).toEqual([]);
    expect(usageEvents({ ...video(), classification: "actual" })).toEqual([]);
  });

  it("rejects repeated or out-of-order sequences across timestamps", () => {
    const duplicate = modified((events) => { events[1].sequence = 0; });
    const reversed = modified((events) => { events[2].sequence = 0; events[0].sequence = 3; });
    expect(usageEvents(duplicate)).toEqual([]);
    expect(usageEvents(reversed)).toEqual([]);
  });
});
