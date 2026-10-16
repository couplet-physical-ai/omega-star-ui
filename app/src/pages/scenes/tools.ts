// Page tools for the scene review (exodyne.scenes): the scenes Omegastar holds as scene-evidence
// documents, with their recorded clips and linked records. Read-only.

import type { PageTool } from "../toolTypes";
import { loadScenes } from "./evidence";
import { discoverSurvey } from "./surveyEvidence";
import { usageAt, usageEvents } from "./surveyUsage";

export const scenesTools: PageTool[] = [
  {
    name: "scenes_evidence",
    description:
      "The ExoDyne scenes stored in Omegastar (GET /documents?kind=scene-evidence): {scenes: [{id, title, order, documentId, story, clips: [{label, classification, blobId, source}], entities: [{type, id, code}]}]}, in story order. Empty when none are uploaded. Read-only.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    acts: false,
    kinds: ["exodyne.scenes"],
    async run() {
      const scenes = await loadScenes();
      return {
        scenes: scenes.map((s) => ({
          id: s.id, title: s.title, order: s.order, documentId: s.documentId, story: s.story, entities: s.entities,
          clips: s.media.map((m) => ({ label: m.label, classification: m.classification, blobId: m.blobId, source: m.source })),
        })),
      };
    },
  },
  {
    name: "survey_evidence",
    description: "Read a site's recorded survey video/LiDAR metadata and modeled vehicle-use timeline. State is at capture-relative seconds (default 0), NOT live vehicle status. No downloads or vehicle writes; includes refused/partial counts.",
    inputSchema: { type: "object", properties: { site: { type: "string", description: "Site UUID" }, seconds: { type: "number", minimum: 0 } }, required: ["site"], additionalProperties: false },
    acts: false,
    kinds: ["exodyne.scenes", "os.entity"],
    async run(args) {
      if (typeof args.site !== "string") throw new Error("site must be a site UUID");
      const seconds = args.seconds ?? 0;
      if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0) throw new Error("seconds must be finite and non-negative");
      const found = await discoverSurvey(args.site, AbortSignal.timeout(30_000));
      return { site: args.site, seconds, live: false, refused: found.refused, truncated: found.truncated,
        artifacts: [...found.videos, ...found.lidars].map((artifact) => {
          const { modeledResourceUsage: _raw, ...metadata } = artifact;
          return { ...metadata, recordedState: usageAt(artifact, seconds), usage: usageEvents(artifact) };
        }) };
    },
  },
];
