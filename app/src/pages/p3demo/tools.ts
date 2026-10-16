// Page tools for the P3 commissioning demo (deploy.demo): read a demo session, start one, and
// take the steps the presenter's buttons take (scan a unit's QR, advance a unit one stage, reset),
// through the same Omegastar endpoints (/p3-demo/sessions…) the page uses.

import { data, uuidv7 } from "../../omega/data";
import { TAB_ARG, type PageTool, type ToolContext } from "../toolTypes";
import { SESSION_PATH } from "./receipts";
import type { DemoSession, Stage } from "./session";

const KIND = "deploy.demo";
const STAGES: Stage[] = ["planned", "registered", "enrolled", "online", "commissioned"];

async function signedIn() {
  const st = await data.status();
  if (!st.signedIn) throw new Error("Not signed in to Omegastar: sign in from Settings › Account first (omegastar_sign_in).");
}

/** The session id: given, else the demo tab's params.session. */
async function sessionId(ctx: ToolContext, args: Record<string, unknown>): Promise<string> {
  if (typeof args.session === "string" && args.session.trim()) return args.session.trim();
  const t = await ctx.findTab(KIND, typeof args.tab === "string" && args.tab ? args.tab : undefined);
  const id = t?.page.params?.session;
  if (!id) throw new Error("give session (a demo session id), or open the demo tab on one (p3demo_start)");
  return id;
}

const brief = (s: DemoSession) => ({
  id: s.id, title: s.title, site: s.siteCode, scenario: s.scenario, generation: s.generation, revision: s.revision, updatedAt: s.updatedAt,
  units: s.units.map((u) => ({ serial: u.serial, slot: u.slot, qr: u.qr, stage: u.stage, checklist: u.checklist })),
  events: s.events.slice(-20).map((e) => ({ at: e.at, serial: e.serial ?? null, type: e.type, title: e.title, message: e.message })),
});

export const p3demoTools: PageTool[] = [
  {
    name: "p3demo_session",
    description: "A P3 demo session as its dashboard shows it: units (serial, slot, QR, stage: planned → registered → enrolled → online → commissioned, checklist) and the latest events. session: its id, or the demo tab's.",
    inputSchema: { type: "object", properties: { session: { type: "string" }, tab: TAB_ARG }, additionalProperties: false },
    acts: false,
    kinds: [KIND],
    async run(args, ctx) {
      await signedIn();
      const id = await sessionId(ctx, args);
      const r = await data.query<{ session: DemoSession }>(`${SESSION_PATH}/${encodeURIComponent(id)}`, undefined, { networkOnly: true });
      return brief(r.session);
    },
  },
  {
    name: "p3demo_start",
    description: "Start a new P3 demo session (the page's Start) and show it in a demo tab (unless open: false). Returns the session.",
    inputSchema: { type: "object", properties: { open: { type: "boolean" }, tab: TAB_ARG }, additionalProperties: false },
    acts: true,
    kinds: [KIND],
    async run(args, ctx) {
      await signedIn();
      const r = await data.write<{ session: DemoSession }>("POST", SESSION_PATH, {}, { idempotencyKey: uuidv7(), agent: ctx.caller?.name });
      let tab: string | null = null;
      if (args.open !== false) {
        const t = await ctx.ensureTab(KIND, typeof args.tab === "string" && args.tab ? args.tab : undefined, { show: true });
        const { omega } = await import("../../omega");
        await omega.call("tab_update", { id: t.id, params: { session: r.session.id } });
        tab = t.id;
      }
      return { tab, ...brief(r.session) };
    },
  },
  {
    name: "p3demo_act",
    description:
      "One presenter step in a demo session: scan {qr} (a unit's QR, as the camera does), advance {serial, expectedStage} (move that unit on from the stage it is at now), or reset (start the session over; only when asked). Returns the session after it.",
    inputSchema: {
      type: "object",
      properties: {
        session: { type: "string" },
        tab: TAB_ARG,
        action: { type: "string", enum: ["scan", "advance", "reset"] },
        qr: { type: "string", description: "scan: the QR text." },
        serial: { type: "string", description: "advance: the unit." },
        expectedStage: { type: "string", enum: STAGES, description: "advance: the stage it is at now (p3demo_session)." },
      },
      required: ["action"],
      additionalProperties: false,
    },
    acts: true,
    kinds: [KIND],
    async run(args, ctx) {
      let action: Record<string, unknown>;
      if (args.action === "scan") {
        if (typeof args.qr !== "string" || !args.qr.trim()) throw new Error("scan needs qr");
        action = { type: "scan", qr: args.qr.trim() };
      } else if (args.action === "advance") {
        if (typeof args.serial !== "string" || !args.serial) throw new Error("advance needs serial");
        if (!STAGES.includes(args.expectedStage as Stage)) throw new Error(`advance needs expectedStage: one of ${STAGES.join(", ")}`);
        action = { type: "advance", serial: args.serial, expectedStage: args.expectedStage };
      } else if (args.action === "reset") action = { type: "reset" };
      else throw new Error("action is scan, advance or reset");
      await signedIn();
      const id = await sessionId(ctx, args);
      const r = await data.write<{ session: DemoSession }>("POST", `${SESSION_PATH}/${encodeURIComponent(id)}/actions`, action, { idempotencyKey: uuidv7(), agent: ctx.caller?.name });
      return brief(r.session);
    },
  },
];
