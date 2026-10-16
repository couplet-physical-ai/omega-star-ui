// Page tools for At a glance (exodyne.glance): the same summary the page draws, from the same
// REST reads (./data.ts): where every P3 is in its lifecycle, which workstreams write to
// Omegastar now, and what needs someone.

import { data } from "../../omega/data";
import type { PageTool } from "../toolTypes";
import { attention, feedStats, lifecycleSentence, loadGlance, simLine, stageCounts, units } from "./data";

export const glanceTools: PageTool[] = [
  {
    name: "glance_summary",
    description:
      "At a glance, as the page shows it: {lifecycle (one sentence), stages (P3 units per lifecycle stage), units [{serial, site, slot, stage, simulated}], feeds (which workstreams wrote to Omegastar lately: active / idle / quiet), attention (open faults, runs needing a spec, …), sim}. Read-only, live from Omegastar.",
    inputSchema: { type: "object", properties: { units: { type: "boolean", description: "Include the unit list (default true)." } }, additionalProperties: false },
    acts: false,
    kinds: ["exodyne.glance"],
    async run(args) {
      const st = await data.status();
      if (!st.signedIn) throw new Error("Not signed in to Omegastar: sign in from Settings › Account first (omegastar_sign_in).");
      const now = Date.now();
      const snap = await loadGlance(undefined, now);
      const us = units(snap);
      return {
        lifecycle: lifecycleSentence(us),
        stages: stageCounts(us),
        units: args.units === false ? undefined : us,
        feeds: feedStats(snap, now),
        attention: attention(snap, us, now),
        sim: simLine(snap, us),
      };
    },
  },
];
