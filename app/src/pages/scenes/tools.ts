// Page tools for the scene review (exodyne.scenes): the scenes Omegastar holds as scene-evidence
// documents, with their recorded clips and linked records. Read-only.

import type { PageTool } from "../toolTypes";
import { loadScenes } from "./evidence";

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
];
