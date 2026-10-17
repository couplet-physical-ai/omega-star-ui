// Page tools for Deployment › Unit (deploy.unit): one P3 across Omegastar and its site EMS
// controller, read as the page reads it (./data.ts). The page is read-only; so is this.

import { data } from "../../omega/data";
import type { PageTool } from "../toolTypes";
import { emsCall, loadUnitRecord, omegastarCall, osCall, pollLive } from "./data";

export const unitTools: PageTool[] = [
  {
    name: "unit_get",
    description:
      "One P3 unit (the Unit page) by serial, slot (fl: a functional location id) or controller (system + ems site): its Omegastar record (serial, part, site, slot, commissioning, EMS links, simulated) and, unless live: false, what its site EMS controller says now (status, metrics, diagnostics, site policy, recent commands). Never sends a command.",
    inputSchema: {
      type: "object",
      properties: {
        serial: { type: "string", description: "Serial number or id." },
        fl: { type: "string", description: "A functional location (slot) id." },
        system: { type: "string", description: "The controller's system id (p3-…)." },
        ems: { type: "string", description: "The site EMS that runs system." },
        live: { type: "boolean", description: "Also poll the controller (default true)." },
      },
      additionalProperties: false,
    },
    acts: false,
    kinds: ["deploy.unit"],
    async run(args) {
      const str = (k: string) => (typeof args[k] === "string" && (args[k] as string).trim() ? (args[k] as string).trim() : undefined);
      const ref = { serial: str("serial"), fl: str("fl"), system: str("system"), ems: str("ems") };
      if (!ref.serial && !ref.fl && !(ref.system && ref.ems)) throw new Error("give serial, fl, or system with ems");
      const st = await data.status();
      // The signed-in session the page reads through; with none, the desktop's own key (omegastarCall), as
      // glance_summary does (R4a-29), so a key-only desktop agent still gets the unit it got before.
      let rec;
      if (st.signedIn) rec = await loadUnitRecord(osCall, emsCall, ref);
      else {
        try {
          rec = await loadUnitRecord(omegastarCall, emsCall, ref);
        } catch {
          throw new Error("Not signed in to Omegastar: sign in from Settings › Account first (omegastar_sign_in).");
        }
      }
      if (!rec) throw new Error("no such unit in Omegastar (or on a reachable site EMS)");
      const { agents, ...record } = rec;
      let live: unknown = null;
      if (args.live !== false && rec.ems?.reachable) live = await pollLive(emsCall, rec.ems).catch((e) => ({ error: e instanceof Error ? e.message : String(e) }));
      return { ...record, agents: Object.fromEntries(agents), live };
    },
  },
];
