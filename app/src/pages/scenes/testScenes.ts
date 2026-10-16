// Test builders: Omegastar list answers for scene-evidence and survey-video documents (test-only).

import fixture from "./surveyEvidence.fixture.json";
import { SCENE_KIND, SCENE_SCHEMA } from "./evidence";
import { SURVEY_KIND } from "./surveyEvidence";

export const SITE = "019a0000-0000-7000-8000-00000000a001";
export const sha = (n: number) => n.toString(16).padStart(64, "0");
export const uuid = (n: number) => `019a0000-0000-7000-8000-${n.toString(16).padStart(12, "0")}`;

export function sceneDoc(n: number, id: string, order: number, opts: { media?: number; site?: boolean } = {}) {
  const media = Array.from({ length: opts.media ?? 1 }, (_, i) => ({
    blob_id: uuid(100 * n + i), sha256: sha(100 * n + i), size_bytes: 1000 + i, content_type: "video/mp4",
    label: `${id} clip ${i + 1}`, classification: "recorded_simulation",
    source: { project: "mideast-deployment", shot: `shot-${i}`, renderer: "Isaac Sim 5.1 RTX", file: `plates/${id}-${i}.mp4` },
  }));
  const entities = opts.site ? [{ type: "site", id: SITE, code: "X04R1-SITE-SIM-MIDEAST-01" }] : [];
  const body = { schema: SCENE_SCHEMA, story: { id: "exodyne-scenes", title: "ExoDyne scenes", source: "Client scene list." },
    scene: { id, title: `Title ${id}`, order }, media, entities };
  return { id: uuid(n), title: `Scene ${order}`, kind: SCENE_KIND, schema: SCENE_SCHEMA, body: JSON.stringify(body),
    blob_id: null, entity_type: opts.site ? "site" : null, entity_id: opts.site ? SITE : null, updated_at: "2026-10-16T08:00:00.123Z" };
}

export const surveyDocs = fixture.map(({ body }, i) => ({
  id: uuid(900 + i), title: `survey ${i}`, kind: SURVEY_KIND, schema: "exowatt.survey-native-document/1",
  body: JSON.stringify({ ...JSON.parse(body), target: { ...JSON.parse(body).target, site_id: SITE } }),
  blob_id: uuid(800 + i), entity_type: "site", entity_id: SITE,
}));

export function surveyBlob(i: number) {
  const artifact = JSON.parse(surveyDocs[i].body).artifact;
  return { id: surveyDocs[i].blob_id, sha256: artifact.sha256, size_bytes: artifact.size_bytes, content_type: "video/mp4", kind: "blob" };
}
