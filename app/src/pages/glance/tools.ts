// Page tools for Home (exodyne.glance, once "At a glance"): the same summary the page draws, from the
// same REST reads (./data.ts): where every P3 is in its lifecycle, which workstreams write to
// Omegastar now, and what needs someone.

import { data } from "../../omega/data";
import type { PageTool } from "../toolTypes";
import { attention, feedStats, lifecycleSentence, loadGlance, needsSentence, simLine, stageCounts, units } from "./data";
import { dataCall } from "../../ui/dataCall";
import { omegastarCall } from "../../omega/osRest";

export const glanceTools: PageTool[] = [
  {
    name: "glance_summary",
    description:
      "Home (the page once called At a glance), as a summary: {lifecycle (one sentence), needs (one sentence), stages (P3 units per lifecycle stage), units [{serial, site, slot, stage, simulated}], feeds (which workstreams wrote to Omegastar lately: active / idle / quiet), attention (open faults, runs needing a spec, …), sim}. Read-only, live from Omegastar.",
    inputSchema: { type: "object", properties: { units: { type: "boolean", description: "Include the unit list (default true)." } }, additionalProperties: false },
    acts: false,
    kinds: ["exodyne.glance"],
    async run(args) {
      const st = await data.status();
      const now = Date.now();
      // The signed-in session the page reads through (omega.data); with none, the desktop's own key, as the
      // page itself falls back (R4a-29), so a key-only desktop agent still gets the summary it got before.
      let snap;
      if (st.signedIn) snap = await loadGlance(dataCall({ page: "Home" }), now);
      else {
        try {
          snap = await loadGlance(omegastarCall, now);
        } catch {
          throw new Error("Not signed in to Omegastar: sign in from Settings › Account first (omegastar_sign_in).");
        }
      }
      const us = units(snap);
      const attn = attention(snap, us, now);
      return {
        lifecycle: lifecycleSentence(us),
        needs: needsSentence(attn.length),
        stages: stageCounts(us),
        units: args.units === false ? undefined : us,
        feeds: feedStats(snap, now),
        attention: attn,
        sim: simLine(snap, us),
      };
    },
  },
];
