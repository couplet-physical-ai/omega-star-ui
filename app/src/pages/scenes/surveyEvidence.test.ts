import { describe, expect, it } from "vitest";
import { discoverSurvey, parseSurveyDocument } from "./surveyEvidence";
import { SITE, surveyBlob, surveyDocs, uuid } from "./testScenes";

describe("survey recordings on a site", () => {
  it("reads each camera from its document, without pinned ids", () => {
    const video = parseSurveyDocument(surveyDocs[0], SITE)!;
    expect(video).toMatchObject({ documentId: surveyDocs[0].id, blobId: surveyDocs[0].blob_id, label: "dexi-5-sim camera",
      path: "bundle/artifacts/robot-0/video.mp4", runId: "SURVEY-SIM3-ISAAC-20261015T213105Z", provenance: "recorded_simulation" });
    expect(video.limitations.length).toBeGreaterThan(3);
    expect(parseSurveyDocument(surveyDocs[0], uuid(5))).toBeNull();
    expect(parseSurveyDocument({ ...surveyDocs[0], kind: "survey-artifact" }, SITE)).toBeNull();
    expect(parseSurveyDocument({ ...surveyDocs[0], body: "{}" }, SITE)).toBeNull();
  });

  it("lists the site's survey-video documents and refuses a blob that differs from the declared hash", async () => {
    const calls: unknown[][] = [];
    const query = async (path: string, q?: unknown) => {
      calls.push([path, q]);
      if (path === "/documents") return { items: surveyDocs, next_cursor: null };
      return path.endsWith(surveyDocs[0].blob_id) ? surveyBlob(0) : { ...surveyBlob(1), sha256: "0".repeat(64) };
    };
    const found = await discoverSurvey(SITE, new AbortController().signal, query);
    expect(found.videos.map((v) => v.label)).toEqual(["dexi-5-sim camera"]);
    expect(found.refused).toBe(1);
    expect(calls[0]).toEqual(["/documents", { kind: "survey-video", entity_type: "site", entity_id: SITE, limit: 100 }]);
  });
});
