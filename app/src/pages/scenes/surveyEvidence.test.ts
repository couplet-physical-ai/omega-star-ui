import { describe, expect, it } from "vitest";
import type { QueryParams } from "../../omega/data";
import { discoverSurvey, parseSurveyDocument, parseSurveyLidarDocument, SURVEY_LIDAR_KIND } from "./surveyEvidence";
import { SITE, surveyBlob, surveyDocs, uuid } from "./testScenes";

const bodyOf = (doc = surveyDocs[0]) => JSON.parse(doc.body);
const withBody = (changes: (body: ReturnType<typeof bodyOf>) => void, doc = surveyDocs[0]) => {
  const body = bodyOf(doc);
  changes(body);
  return { ...doc, body: JSON.stringify(body) };
};
const lidarDoc = () => {
  const doc = withBody((b) => {
    b.artifact.sensor_kind = "lidar";
    b.artifact.content_type = "text/csv";
    b.artifact.path = "bundle/artifacts/robot-0/lidar.csv";
    b.artifact.sha256 = "e".repeat(64);
    b.artifact.size_bytes = 1024;
  });
  return { ...doc, id: uuid(909), blob_id: uuid(809), kind: SURVEY_LIDAR_KIND };
};
const blobFor = (doc: { blob_id: string; body: string }) => {
  const artifact = bodyOf(doc as typeof surveyDocs[0]).artifact;
  return { id: doc.blob_id, kind: "blob", sha256: artifact.sha256, size_bytes: artifact.size_bytes, content_type: artifact.content_type };
};

function fakeList(videos: unknown[], lidars: unknown[], blob = (path: string): unknown => {
  const doc = path.endsWith(lidarDoc().blob_id) ? lidarDoc() : surveyDocs[0];
  return blobFor(doc);
}) {
  return async (path: string) => path === "/documents"
    ? { items: [...videos, ...lidars], next_cursor: null }
    : blob(path);
}

describe("survey recordings on a site", () => {
  it("preserves video playback fields and exposes site-bound native source metadata", () => {
    const video = parseSurveyDocument(surveyDocs[0], SITE)!;
    expect(video).toMatchObject({ documentId: surveyDocs[0].id, blobId: surveyDocs[0].blob_id,
      label: "dexi-5-sim camera", path: "bundle/artifacts/robot-0/video.mp4", robotId: "dexi-5-sim",
      runId: "SURVEY-SIM3-ISAAC-20261015T213105Z", provenance: "recorded_simulation",
      classification: "simulated", sourceSiteId: "SITE-SIM-IS-DEPLOYMENT-LIVE-b971092",
      targetSiteId: SITE, receiptSha256: "b6ceb6ba7522801c73667e576bee60468daf0738094157c2e0f42677939b15d8",
      capturedAt: "2026-10-15T22:37:02.000Z", captureEndedAt: "2026-10-15T22:38:54.500Z",
      sensorKind: "video", frame: { id: "site_field", units: "m", transformStatus: "declared_simulation" } });
    expect(video.limitations.length).toBeGreaterThan(3);
    expect(video.modeledResourceUsage).toHaveLength(6);
    expect(parseSurveyLidarDocument(surveyDocs[0], SITE)).toBeNull();
  });

  it("accepts a site-bound LiDAR CSV and refuses invalid site/schema/sensor/artifact declarations", () => {
    const lidar = lidarDoc();
    expect(parseSurveyLidarDocument(lidar, SITE)).toMatchObject({ sensorKind: "lidar", contentType: "text/csv",
      label: "dexi-5-sim LiDAR", path: "bundle/artifacts/robot-0/lidar.csv", size: 1024 });
    expect(parseSurveyDocument(lidar, SITE)).toBeNull();
    expect(parseSurveyDocument(surveyDocs[0], uuid(5))).toBeNull();
    expect(parseSurveyDocument({ ...surveyDocs[0], entity_id: uuid(5) }, SITE)).toBeNull();
    expect(parseSurveyDocument({ ...surveyDocs[0], schema: "wrong" }, SITE)).toBeNull();
    expect(parseSurveyDocument({ ...surveyDocs[0], id: "bad-uuid" }, SITE)).toBeNull();
    expect(parseSurveyDocument({ ...surveyDocs[0], blob_id: "bad-uuid" }, SITE)).toBeNull();
    expect(parseSurveyDocument({ ...surveyDocs[0], kind: "survey-artifact" }, SITE)).toBeNull();
    expect(parseSurveyDocument({ ...surveyDocs[0], body: "{}" }, SITE)).toBeNull();
    expect(parseSurveyDocument(withBody((b) => { b.schema = "wrong"; }), SITE)).toBeNull();
    expect(parseSurveyDocument(withBody((b) => { b.target.site_id = uuid(5); }), SITE)).toBeNull();
    expect(parseSurveyDocument(withBody((b) => { b.artifact.sha256 = "no hash"; }), SITE)).toBeNull();
    expect(parseSurveyDocument(withBody((b) => { b.artifact.size_bytes = 64 * 1024 * 1024 + 1; }), SITE)).toBeNull();
    expect(parseSurveyDocument(withBody((b) => { b.artifact.size_bytes = 1.5; }), SITE)).toBeNull();
    expect(parseSurveyDocument(withBody((b) => { b.artifact.content_type = "text/csv"; }), SITE)).toBeNull();
    expect(parseSurveyDocument(withBody((b) => { b.artifact.sensor_kind = "lidar"; }), SITE)).toBeNull();
    expect(parseSurveyLidarDocument(withBody((b) => { b.artifact.path = "../lidar.csv"; }, lidar), SITE)).toBeNull();
    expect(parseSurveyDocument(withBody((b) => { b.source.capture_ended_at = "not-a-date"; }), SITE)).toBeNull();
    expect(parseSurveyDocument(withBody((b) => { b.source.capture_started_at = "2026-02-31T12:00:00Z"; }), SITE)).toBeNull();
    expect(parseSurveyDocument(withBody((b) => { b.source.receipt_sha256 = "invalid"; }), SITE)).toBeNull();
    const future = parseSurveyDocument(withBody((b) => {
      delete b.source.modeled_resource_usage;
      delete b.source.receipt_sha256;
    }), SITE);
    expect(future).toMatchObject({ modeledResourceUsage: [] });
    expect(future?.receiptSha256).toBeUndefined();
  });

  it("discovers the actual generic publication envelope without kind/schema fields", async () => {
    const legacy = [surveyDocs[0], lidarDoc()].map(({ kind: _kind, schema: _schema, ...doc }) => doc);
    const unrelated = { id: uuid(123), title: "site note", body: "Unrelated note", entity_type: "site", entity_id: SITE };
    const poses = withBody((b) => { b.artifact.sensor_kind = "poses"; });
    const { kind: _kind, schema: _schema, ...poseEnvelope } = poses;
    const found = await discoverSurvey(SITE, new AbortController().signal, async (path, query) => {
      if (path === "/documents") {
        expect(query).not.toHaveProperty("kind");
        return { items: [unrelated, { ...poseEnvelope, id: uuid(124) }, ...legacy], next_cursor: null };
      }
      return blobFor(legacy.find((doc) => path.endsWith(doc.blob_id))!);
    });
    expect(found).toMatchObject({ refused: 0, truncated: false });
    expect(found.videos).toHaveLength(1);
    expect(found.lidars).toHaveLength(1);
    expect(parseSurveyDocument({ ...legacy[0], kind: null, schema: null }, SITE)).not.toBeNull();
    expect(parseSurveyDocument({ ...legacy[0], schema: "wrong" }, SITE)).toBeNull();
    expect(parseSurveyLidarDocument({ ...legacy[1], kind: "survey-video" }, SITE)).toBeNull();
    expect(parseSurveyDocument({ ...legacy[0], body: "{}" }, SITE)).toBeNull();
  });

  it("reads Omegastar's indexed survey-artifact kind for LiDAR and still skips poses", async () => {
    const lidar = { ...lidarDoc(), kind: "survey-artifact" };
    const poses = { ...withBody((b) => { b.artifact.sensor_kind = "poses"; }), id: uuid(125), kind: "survey-artifact" };
    const found = await discoverSurvey(SITE, new AbortController().signal, async (path) => path === "/documents"
      ? { items: [surveyDocs[0], poses, lidar], next_cursor: null }
      : blobFor(path.endsWith(lidar.blob_id) ? lidar : surveyDocs[0]));
    expect(found).toMatchObject({ refused: 0, truncated: false });
    expect(found.videos).toHaveLength(1);
    expect(found.lidars.map((l) => l.documentId)).toEqual([lidar.id]);
    expect(parseSurveyDocument({ ...surveyDocs[0], kind: "survey-artifact" }, SITE)).toBeNull();
  });

  it("sorts capture chronology ahead of arbitrary run labels and ties by document id", async () => {
    const late = { ...withBody((b) => {
      b.source.source_run_id = "A-older-lexicographically";
      b.source.capture_started_at = "2026-10-15T23:00:00Z";
      b.source.capture_ended_at = "2026-10-15T23:01:00Z";
    }), id: uuid(888) };
    const found = await discoverSurvey(SITE, new AbortController().signal,
      fakeList([surveyDocs[0], late], [], () => blobFor(surveyDocs[0])));
    expect(found.videos.map((v) => v.documentId)).toEqual([late.id, surveyDocs[0].id]);
    const tied = { ...surveyDocs[0], id: uuid(901) };
    const sameCapture = await discoverSurvey(SITE, new AbortController().signal,
      fakeList([surveyDocs[0], tied], [], () => blobFor(surveyDocs[0])));
    expect(sameCapture.videos.map((v) => v.documentId)).toEqual([tied.id, surveyDocs[0].id]);
  });

  it("lists the site without relying on a kind filter and validates blob id/hash/size/MIME/kind", async () => {
    const lidar = lidarDoc(), calls: unknown[][] = [];
    const query = async (path: string, q?: QueryParams) => {
      calls.push([path, q]);
      if (path === "/documents") return { items: [...surveyDocs, lidar], next_cursor: null };
      if (path.endsWith(surveyDocs[1].blob_id)) return { ...surveyBlob(1), sha256: "0".repeat(64) };
      return path.endsWith(lidar.blob_id) ? blobFor(lidar) : surveyBlob(0);
    };
    const found = await discoverSurvey(SITE, new AbortController().signal, query);
    expect(found).toMatchObject({ refused: 1, truncated: false });
    expect(found.videos.map((v) => v.label)).toEqual(["dexi-5-sim camera"]);
    expect(found.lidars.map((l) => l.label)).toEqual(["dexi-5-sim LiDAR"]);
    expect(calls.filter(([path]) => path === "/documents")).toEqual([
      ["/documents", { entity_type: "site", entity_id: SITE, limit: 100 }],
    ]);
    for (const change of [{ id: uuid(4) }, { sha256: "0".repeat(64) }, { size_bytes: 1025 },
      { content_type: "video/mp4" }, { kind: "record" }]) {
      const bad = await discoverSurvey(SITE, new AbortController().signal,
        fakeList([], [lidar], () => ({ ...blobFor(lidar), ...change })));
      expect(bad).toMatchObject({ lidars: [], refused: 1 });
    }
  });

  it("walks site cursors, stops cycles and reports truncation after ten pages", async () => {
    const lidar = lidarDoc(), seen: unknown[] = [];
    const paged = async (path: string, q?: QueryParams) => {
      if (path !== "/documents") return blobFor(path.endsWith(lidar.blob_id) ? lidar : surveyDocs[0]);
      seen.push(q?.cursor);
      if (!q?.cursor) return { items: [], next_cursor: "site-next" };
      return { items: [lidar, surveyDocs[0]], next_cursor: null };
    };
    const found = await discoverSurvey(SITE, new AbortController().signal, paged);
    expect(found).toMatchObject({ refused: 0, truncated: false });
    expect(found.videos).toHaveLength(1);
    expect(found.lidars).toHaveLength(1);
    expect(seen).toEqual([undefined, "site-next"]);
    let pages = 0;
    const cycle = await discoverSurvey(SITE, new AbortController().signal, async (path) => {
      if (path !== "/documents") return blobFor(surveyDocs[0]);
      pages++;
      return { items: [surveyDocs[0]], next_cursor: "again" };
    });
    expect(cycle.truncated).toBe(true);
    expect(cycle.videos).toHaveLength(1);
    expect(cycle.refused).toBe(0);
    expect(pages).toBe(2);
    let capped = 0;
    const limited = await discoverSurvey(SITE, new AbortController().signal, async () => {
      capped++;
      return { items: [], next_cursor: `cursor-${capped}` };
    });
    expect(limited.truncated).toBe(true);
    expect(capped).toBe(10);
  });

  it("rejects malformed pagination and surfaces missing blob requests rather than a partial list", async () => {
    const signal = new AbortController().signal;
    await expect(discoverSurvey(SITE, signal, async () => ({ items: surveyDocs }))).rejects.toThrow("cursor");
    await expect(discoverSurvey(SITE, signal, async () => ({ items: null, next_cursor: null }))).rejects.toThrow("malformed");
    await expect(discoverSurvey(SITE, signal, fakeList([surveyDocs[0]], [], () => {
      throw new Error("blob missing");
    }))).rejects.toThrow("blob missing");
    expect(await discoverSurvey(SITE, signal, fakeList([surveyDocs[0]], [], () => null))).toMatchObject({ refused: 1, videos: [] });
  });

  it("honors abort before, during and after asynchronous discovery", async () => {
    const ctl = new AbortController();
    ctl.abort();
    let calls = 0;
    await expect(discoverSurvey(SITE, ctl.signal, async () => { calls++; return {}; })).rejects.toMatchObject({ name: "AbortError" });
    expect(calls).toBe(0);
    const during = new AbortController();
    await expect(discoverSurvey(SITE, during.signal, async () => {
      during.abort();
      return { items: surveyDocs, next_cursor: null };
    })).rejects.toMatchObject({ name: "AbortError" });
  });
});
