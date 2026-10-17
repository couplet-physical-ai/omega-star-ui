// Page tools for a P3's journey (mfg.journey): raw parts to operating at the site, as the page
// reads it (GET /serials/{serial}/journey), and opening the page on one serial.

import { data } from "../../omega/data";
import { omega } from "../../omega";
import { TAB_ARG, type PageTool } from "../toolTypes";
import { isJourney, type Journey } from "./Journey";

const KIND = "mfg.journey";
const SERIAL = { type: "string", description: "The P3's serial number (e.g. X04R1-P3-SIM-0007, P3-QRSIM-0001) or serial id; record_search finds one." };

function serialArg(v: unknown): string {
  if (typeof v !== "string" || !v.trim()) throw new Error("serial is required (a serial number or id; record_search finds one)");
  return v.trim();
}

export const journeyTools: PageTool[] = [
  {
    name: "journey_get",
    description:
      "One P3's journey (the Journey page): {serial_no, part, status, journey_status, stages (the nine-stage rail), units, steps, materials, status_changes, moves, bom, people, tests, deployment, timeline, in_transit, simulated, scenario, sim_clock}. sim_clock true means times are the simulation's clock; a status change or timeline event with clock \"recorded\" is dated when Omega Star stored it (older servers omit these). Read-only.",
    inputSchema: { type: "object", properties: { serial: SERIAL }, required: ["serial"], additionalProperties: false },
    acts: false,
    kinds: [KIND],
    async run(args) {
      const serial = serialArg(args.serial);
      const st = await data.status();
      if (!st.signedIn) throw new Error("Not signed in to Omegastar: sign in from Settings › Account first (omegastar_sign_in).");
      const j = await data.query<Journey>(`/serials/${encodeURIComponent(serial)}/journey`, undefined, { maxAgeMs: 5000 });
      if (!isJourney(j)) throw new Error("this Omegastar server has no journey for that serial (no /serials/{id}/journey answer)");
      return j;
    },
  },
  {
    name: "journey_open",
    description: "Show a P3's journey: the Journey tab given (or one in the space) switches to that serial, else a new one opens. Returns {tab}.",
    inputSchema: {
      type: "object",
      properties: { serial: SERIAL, tab: TAB_ARG, space: { type: "string", description: "The space for a new tab (default: the active one)." } },
      required: ["serial"],
      additionalProperties: false,
    },
    acts: true,
    kinds: [KIND],
    async run(args, ctx) {
      const serial = serialArg(args.serial);
      const t = await ctx.findTab(KIND, typeof args.tab === "string" && args.tab ? args.tab : undefined);
      if (t) {
        await omega.call("tab_update", { id: t.id, params: { serial } });
        await omega.call("tab_select", { id: t.id });
        return { tab: t.id, created: false };
      }
      const s = await ctx.session();
      const tab = await ctx.open({ kind: KIND, params: { serial } }, { space: typeof args.space === "string" && args.space ? args.space : s.activeSpace, activate: true });
      return { tab: tab.id, created: true };
    },
  },
];
