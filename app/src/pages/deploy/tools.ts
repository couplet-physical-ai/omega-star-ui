// Page tools for the deployment timeline (kind "deploy.timeline"): list, add, update and
// delete milestones in a tab's stored doc. Same data and seed fallback as TimelinePage.tsx.

import { store } from "../../omega/store";
import type { Tab } from "../../omega/types";
import { TAB_ARG, type PageTool, type ToolContext } from "../tools";
import {
  normaliseDoc,
  normaliseMilestone,
  parseDay,
  seedDoc,
  sortMilestones,
  storeKey,
  STATUSES,
  type Milestone,
  type Status,
} from "./timeline";

// TAB_ARG note: pages/tools.ts imports this module before its own `export const TAB_ARG` runs
// (an import cycle), so reading TAB_ARG while this module evaluates throws a TDZ ReferenceError.
// The schemas read it through a getter, when they are listed.
const KIND = "deploy.timeline";
const kinds = [KIND];

const STATUS_ARG = { type: "string", enum: STATUSES };
const DATE = (what: string) => ({ type: "string", description: `${what}, "YYYY-MM-DD".` });

async function readTab(ctx: ToolContext, tab: unknown): Promise<Tab> {
  const t = await ctx.findTab(KIND, optStr(tab, "tab"));
  if (!t) throw new Error(`No Deployment timeline tab is open; open one with omega_open_page {"kind": "${KIND}"}`);
  return t;
}

async function load(tabId: string): Promise<Milestone[]> {
  await store.sync();
  return (normaliseDoc(await store.get(storeKey(tabId))) ?? seedDoc()).milestones;
}

async function save(tabId: string, milestones: Milestone[]) {
  await store.set(storeKey(tabId), { v: 1, milestones }, { origin: "tool" });
}

function optStr(v: unknown, name: string): string | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string") throw new Error(`${name} must be a string`);
  return v;
}

function status(v: unknown): Status | undefined {
  if (v === undefined || v === null) return undefined;
  if (!STATUSES.includes(v as Status)) throw new Error(`status must be one of ${STATUSES.join(", ")}`);
  return v as Status;
}

/** The page's checks (TimelinePage commit), then normalisation. */
function validated(m: Partial<Milestone>): Milestone {
  if (!m.title?.trim()) throw new Error("title is required");
  const s = parseDay(m.start);
  if (s === null) throw new Error(`start must be a date "YYYY-MM-DD" (got ${JSON.stringify(m.start ?? null)})`);
  if (m.end) {
    const e = parseDay(m.end);
    if (e === null) throw new Error(`end must be a date "YYYY-MM-DD" or "" (got ${JSON.stringify(m.end)})`);
    if (e < s) throw new Error("end is before start");
  }
  const out = normaliseMilestone(m);
  if (!out) throw new Error("that milestone is not valid");
  return out;
}

function find(ms: Milestone[], id: unknown): Milestone {
  if (typeof id !== "string" || !id) throw new Error("id is required (a milestone id from timeline_list)");
  const m = ms.find((x) => x.id === id);
  if (!m) throw new Error(`no milestone ${id} (see timeline_list)`);
  return m;
}

export const timelineTools: PageTool[] = [
  {
    name: "timeline_list",
    description:
      "Lists the deployment timeline's milestones, sorted by date: {tab, count, milestones: [{id, title, start, end?, status, owner?, note?}]}. " +
      'Dates are "YYYY-MM-DD"; end is inclusive and only present for ranges. Filter by status and/or a case-insensitive search over title, owner and note.',
    inputSchema: {
      type: "object",
      properties: {
        get tab() { return TAB_ARG; }, // lazy: see TAB_ARG note above
        status: { ...STATUS_ARG, description: "Only milestones with this status." },
        search: { type: "string", description: "Text to look for in title, owner or note." },
      },
      additionalProperties: false,
    },
    acts: false,
    kinds,
    async run(args, ctx) {
      const t = await readTab(ctx, args.tab);
      const st = status(args.status);
      const q = optStr(args.search, "search")?.trim().toLowerCase();
      let ms = sortMilestones(await load(t.id));
      if (st) ms = ms.filter((m) => m.status === st);
      if (q) ms = ms.filter((m) => [m.title, m.owner, m.note].some((s) => s?.toLowerCase().includes(q)));
      return { tab: t.id, count: ms.length, milestones: ms };
    },
  },
  {
    name: "timeline_add",
    description:
      'Adds a milestone to the deployment timeline and returns {tab, milestone} with its new id. start is "YYYY-MM-DD"; give end (inclusive, not before start) only for a range. ' +
      "status defaults to planned.",
    inputSchema: {
      type: "object",
      properties: {
        get tab() { return TAB_ARG; }, // lazy: see TAB_ARG note above
        title: { type: "string", description: "What the milestone is." },
        start: DATE("The day (or first day of a range)"),
        end: DATE("Last day of a range (inclusive); omit for a single day"),
        status: { ...STATUS_ARG, description: "done, planned (default) or proposed." },
        owner: { type: "string", description: "Who owns it." },
        note: { type: "string", description: "A short note." },
      },
      required: ["title", "start"],
      additionalProperties: false,
    },
    acts: true,
    kinds,
    async run(args, ctx) {
      const t = await ctx.ensureTab(KIND, optStr(args.tab, "tab"));
      const ms = await load(t.id);
      const m = validated({
        title: optStr(args.title, "title"),
        start: optStr(args.start, "start"),
        end: optStr(args.end, "end"),
        status: status(args.status) ?? "planned",
        owner: optStr(args.owner, "owner"),
        note: optStr(args.note, "note"),
      });
      await save(t.id, [...ms, m]);
      return { tab: t.id, milestone: m };
    },
  },
  {
    name: "timeline_update",
    description:
      "Changes fields of one milestone (only the ones given) and returns {tab, milestone}. " +
      'Dates are "YYYY-MM-DD"; pass end: "" to make it a single day, owner: "" or note: "" to clear them.',
    inputSchema: {
      type: "object",
      properties: {
        get tab() { return TAB_ARG; }, // lazy: see TAB_ARG note above
        id: { type: "string", description: "The milestone id (from timeline_list)." },
        title: { type: "string" },
        start: DATE("New start day"),
        end: DATE('New last day of the range (inclusive), or "" for none'),
        status: STATUS_ARG,
        owner: { type: "string" },
        note: { type: "string" },
      },
      required: ["id"],
      additionalProperties: false,
    },
    acts: true,
    kinds,
    async run(args, ctx) {
      const t = await ctx.ensureTab(KIND, optStr(args.tab, "tab"));
      const ms = await load(t.id);
      const prev = find(ms, args.id);
      const patch: Partial<Milestone> = {};
      for (const k of ["title", "start", "end", "owner", "note"] as const) {
        const v = optStr(args[k], k);
        if (v !== undefined) patch[k] = v;
      }
      const st = status(args.status);
      if (st) patch.status = st;
      const m = validated({ ...prev, ...patch, id: prev.id });
      await save(
        t.id,
        ms.map((x) => (x.id === prev.id ? m : x)),
      );
      return { tab: t.id, milestone: m };
    },
  },
  {
    name: "timeline_delete",
    description: "Deletes one milestone from the deployment timeline. Returns {tab, deleted: <the milestone>, count: milestones left}.",
    inputSchema: {
      type: "object",
      properties: {
        get tab() { return TAB_ARG; }, // lazy: see TAB_ARG note above
        id: { type: "string", description: "The milestone id (from timeline_list)." },
      },
      required: ["id"],
      additionalProperties: false,
    },
    acts: true,
    kinds,
    async run(args, ctx) {
      const t = await ctx.ensureTab(KIND, optStr(args.tab, "tab"));
      const ms = await load(t.id);
      const m = find(ms, args.id);
      const next = ms.filter((x) => x.id !== m.id);
      await save(t.id, next);
      return { tab: t.id, deleted: m, count: next.length };
    },
  },
];
