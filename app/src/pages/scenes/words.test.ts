import { describe, expect, it } from "vitest";
import { explainCode } from "../../ui/human";
import { parseSurveyDocument } from "./surveyEvidence";
import { SITE, surveyDocs } from "./testScenes";
import { runStory } from "./VehicleUsage";
import { surveyTitle } from "./NativeSurvey";
import { captureWords, clipCaption, clock, madeWith, plainTitle, robotName, runLength, sceneWords, SCENE_WORDS } from "./words";

describe("scenes in words", () => {
  it("names every production scene slug and prefers the document's own summary", () => {
    expect(Object.keys(SCENE_WORDS)).toHaveLength(12);
    expect(sceneWords({ id: "orb", title: "Orb source → world graph" }).title).toBe("From site plan to 3D twin");
    expect(sceneWords({ id: "orb", title: "x", summary: "Ours." }).lede).toBe("Ours.");
    expect(sceneWords({ id: "new", title: "OmegaStar event → readback · v2" })).toEqual({ title: "Omega Star event, then readback: v2", lede: "", related: undefined });
    expect(plainTitle("Grade → trench → cable")).toBe("Grade, then trench, then cable");
  });

  it("says a pipeline caption for a newcomer (R4a-27) and leaves plain ones alone", () => {
    expect(clipCaption("The site's Orb description compiled to MuJoCo (twin of the D5 module set)")).toBe("The site layout turned into a 3D twin");
    expect(clipCaption("The carrier lowers the power block onto its six pile caps")).toBe("The carrier lowers the power block onto its six pile caps");
  });

  it("says how a clip was made and names robots", () => {
    expect(madeWith({ classification: "recorded_simulation", source: { renderer: "Isaac Sim 5.1 RTX" } })).toBe("Rendered in Isaac Sim");
    expect(madeWith({ classification: "recorded_screen_capture", source: { renderer: "Project EMU" } })).toBe("Screen recording of Project EMU");
    expect(madeWith({ classification: "recorded_simulation", source: {} })).toBe("Simulation recording");
    expect([robotName("dexi-5-sim"), robotName("go2-sim (simulated)", "ground-robot"), robotName("robot 1 (simulated)", "drone")])
      .toEqual([explainCode("X04R1-VEH-DEXI-5")?.short, explainCode("X04R1-VEH-GO2")?.short, "Robot 1 drone"]);
  });

  it("writes times people read", () => {
    expect([runLength(112.5), runLength(42), runLength(0.4), runLength(120)]).toEqual(["1 min 52 s", "42 s", "under 1 s", "2 min"]);
    expect(clock(112.5)).toBe("1:52");
    expect(captureWords("2026-10-15T22:37:02.000Z", "2026-10-15T22:38:54.500Z")).toMatch(/^Oct 1[56], \d\d:\d\d–\d\d:\d\d \(1 min 52 s\)$/);
    expect(surveyTitle("Middle East deployment")).toBe("Survey of the Middle East deployment site");
    expect(surveyTitle("X04R1-SITE-SIM-MIDEAST-01")).toBe("Survey of X04R1-SITE-SIM-MIDEAST-01");
  });

  it("tells the recorded run as one line, Released read as Available", () => {
    expect(runStory(parseSurveyDocument(surveyDocs[0], SITE)!)).toBe("In use 0:00–1:52, then available");
  });
});
