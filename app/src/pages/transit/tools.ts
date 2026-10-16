// Page tools for Transit (deploy.transit): the fleet board and one shipment's tracking, read as the
// page reads them (./data.ts), and showing the page on a shipment. Reads never write to Omegastar.

import { data } from "../../omega/data";
import { omega } from "../../omega";
import { TAB_ARG, type PageTool } from "../toolTypes";
import { loadBoard, loadTracking } from "./data";
import { etaRelative, isSimulated, lateness, methodInfo, STATUS_FILTERS, statusFilterOf, type ShipmentTracking } from "./model";

const KIND = "deploy.transit";
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : "");

async function signedIn() {
  const st = await data.status();
  if (!st.signedIn) throw new Error("Not signed in to Omegastar: sign in from Settings › Account first (omegastar_sign_in).");
}

/** A board row as agents read it: the ETA with its method said in words. */
function brief(t: ShipmentTracking, now: number) {
  return {
    shipment_id: t.shipment.id,
    reference: t.shipment.reference,
    status: t.shipment.status,
    vehicle: { code: t.vehicle_code, name: t.vehicle_name },
    destination: t.destination,
    eta: t.eta.eta,
    eta_relative: etaRelative(t, now),
    eta_method: t.eta.method,
    eta_from: methodInfo(t.eta.method).hint,
    gps_eta: methodInfo(t.eta.method).gps,
    against_plan: lateness(t.eta.late_by_s)?.text ?? null,
    remaining_km: t.eta.remaining_km,
    progress: t.eta.progress,
    last_fix: t.last_fix,
    fix_count: t.fix_count,
    units: t.units.map((u) => u.serial_no),
    scenario: t.shipment.scenario,
    simulated: isSimulated(t.shipment),
  };
}

export const transitTools: PageTool[] = [
  {
    name: "transit_list",
    description:
      "The Transit fleet board: P3 shipments with {reference (BOL), status, vehicle, destination, eta, eta_relative, eta_method, eta_from (how it was found; 'planned' means no usable GPS), against_plan (late/early), remaining_km, progress, last_fix, units, scenario, simulated}. Default status live (planned + in_transit). Read-only.",
    inputSchema: {
      type: "object",
      properties: {
        status: { type: "string", enum: STATUS_FILTERS.map((f) => f.id), description: "live (default: planned + in_transit), in_transit, planned, arrived, cancelled or all." },
        scenario: { type: "string", description: "Only this scenario (e.g. an X04R1 run)." },
        reference: { type: "string", description: "Only this bill of lading." },
      },
      additionalProperties: false,
    },
    acts: false,
    kinds: [KIND],
    async run(args) {
      await signedIn();
      const { rows, truncated } = await loadBoard(statusFilterOf(str(args.status)), str(args.scenario), str(args.reference));
      const now = Date.now();
      return { shipments: rows.map((r) => brief(r, now)), truncated };
    },
  },
  {
    name: "transit_get",
    description:
      "One shipment as the Transit page shows it: shipment, vehicle, destination, last_fix, fix_count, eta {eta, method, remaining_km, total_km, progress, pace_kmh, at_destination, late_by_s}, units and the trail (newest `trail` fixes, oldest first). Read-only.",
    inputSchema: {
      type: "object",
      properties: {
        shipment: { type: "string", description: "The shipment id (transit_list gives it)." },
        trail: { type: "number", description: "How many of the latest fixes to include (default 200, 0 for none, max 5000)." },
      },
      required: ["shipment"],
      additionalProperties: false,
    },
    acts: false,
    kinds: [KIND],
    async run(args) {
      const id = str(args.shipment);
      if (!id) throw new Error("shipment is required (a shipment id; transit_list lists them)");
      await signedIn();
      const n = typeof args.trail === "number" && Number.isFinite(args.trail) ? Math.max(0, Math.min(5000, Math.round(args.trail))) : 200;
      const t = await loadTracking(id, n);
      return { ...t, summary: brief(t, Date.now()) };
    },
  },
  {
    name: "transit_open",
    description: "Show the Transit page: on one shipment when given, else the fleet board. The Transit tab given (or one in the space) switches, else a new one opens. Returns {tab}.",
    inputSchema: {
      type: "object",
      properties: {
        shipment: { type: "string", description: "A shipment id; omit for the fleet board." },
        tab: TAB_ARG,
        space: { type: "string", description: "The space for a new tab (default: the active one)." },
      },
      additionalProperties: false,
    },
    acts: true,
    kinds: [KIND],
    async run(args, ctx) {
      const params = { shipment: str(args.shipment) };
      const t = await ctx.findTab(KIND, str(args.tab) || undefined);
      if (t) {
        await omega.call("tab_update", { id: t.id, params });
        await omega.call("tab_select", { id: t.id });
        return { tab: t.id, created: false };
      }
      const s = await ctx.session();
      const tab = await ctx.open({ kind: KIND, params }, { space: str(args.space) || s.activeSpace, activate: true });
      return { tab: tab.id, created: true };
    },
  },
];
