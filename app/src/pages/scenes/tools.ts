// Page tools for the scene review (exodyne.scenes): the evidence manifest the page shows (the
// beats, the acceptance checklist, the main chain's readback). Read-only.

import type { PageTool } from "../toolTypes";
import { loadEvidence, scopedUnits } from "./evidence";

export const scenesTools: PageTool[] = [
  {
    name: "scenes_evidence",
    description:
      "The scene review's evidence: {beats (the scenes in order), checklist rows (owner, status, scope, summary), counts (done, in progress), acceptance (when, from where, warning), canvasReadback, mainChain (ok, pulled at, audit head, units by slot), mainReadback}. Read-only.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    acts: false,
    kinds: ["exodyne.scenes"],
    async run() {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 15_000);
      try {
        const e = await loadEvidence(ctl.signal);
        return {
          beats: e.beats, checklist: e.rows, counts: e.counts, acceptance: { at: e.acceptance_at, source: e.acceptance_source },
          canvasReadback: e.canvas_readback,
          mainChain: { ok: e.main_chain.ok ?? null, pulledAt: e.main_chain.pulled_at ?? null, auditHead: e.main_chain.audit_head ?? null, units: scopedUnits(e.main_chain.units) },
          mainReadback: e.main_readback ?? null,
        };
      } finally {
        clearTimeout(t);
      }
    },
  },
];
