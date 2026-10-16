// Page tools for the deployment timeline (kind "deploy.timeline"), on live Omegastar data:
// list each site's recorded facts and Tuesday plans, and plan, change or unlink Tuesday items.

import { uuidv7 } from "../../omega/data";
import { TAB_ARG, type PageTool, type ToolContext } from "../toolTypes";
import { tuesdayPatch } from "../ops/board";
import { findSite, oneOf, optDay, optStr, readInput, requireTuesdayWrites, send, tuesdayStatus } from "../ops/toolkit";
import { tuesdayWritable, type TuesdayStatus } from "../ops/tuesday";
import { buildMarks, fmtDay, localDay, siteRows, type Mark, type MarkState } from "./timeline";

const KIND = "deploy.timeline";
const kinds = [KIND];
const STATES: MarkState[] = ["done", "active", "failed", "planned", "overdue"];
const TUESDAY_STATUSES: TuesdayStatus[] = ["not_started", "in_progress", "blocked", "done"];
const MARK_ID = { type: "string", description: 'A planned mark id from timeline_list ("planned:<site>:node:<n>").' };

function markOut(m: Mark) {
  return {
    id: m.id, type: m.type, kind: m.plan ? "planned" : "recorded", title: m.title, start: fmtDay(m.start), end: m.end === null ? null : fmtDay(m.end),
    state: m.state, status: m.status, owner: m.owner, open: m.open,
  };
}

const matches = (m: Mark, q: string) => !q || [m.title, m.status, m.owner ?? ""].some((s) => s.toLowerCase().includes(q));

async function live() {
  const input = await readInput();
  const today = localDay();
  return { input, today, built: buildMarks(input, today) };
}

/** A planned mark (Tuesday item at a site), the only kind the tools can change. */
async function findPlanned(id: unknown): Promise<Mark> {
  if (typeof id !== "string" || !id) throw new Error("id is required (a planned mark id from timeline_list)");
  const { built } = await live();
  const m = built.marks.find((x) => x.id === id);
  if (!m) throw new Error(`no mark ${id} (see timeline_list)`);
  if (!m.item) throw new Error(`${id} is recorded in Omegastar (a ${m.type}); only planned Tuesday items change here`);
  return m;
}

export const timelineTools: PageTool[] = [
  {
    name: "timeline_list",
    description:
      "Lists the deployment timeline from live Omegastar data, one row per site: recorded facts (commissionings with start/complete, installs, EMS go-live) " +
      "and planned Tuesday items that track the site (hollow on the page). Returns {today, tuesday: {enabled, writable}, sites: [{site, overdue, marks: " +
      "[{id, type, kind recorded|planned, title, start, end, state, status, owner, open}]}], undated: [Tuesday items with no date]}. Dates are \"YYYY-MM-DD\"; end is inclusive.",
    inputSchema: {
      type: "object",
      properties: {
        tab: TAB_ARG,
        site: { type: "string", description: "Only this site (id, code or name)." },
        kind: { type: "string", enum: ["recorded", "planned"], description: "Only recorded facts or only planned items." },
        state: { type: "string", enum: STATES, description: "Only marks in this state." },
        search: { type: "string", description: "Text to look for in title, status or owner." },
      },
      additionalProperties: false,
    },
    acts: false,
    kinds,
    async run(args) {
      const { input, today, built } = await live();
      const only = args.site === undefined ? null : findSite(input.sites, args.site).id;
      const kind = oneOf(args.kind, "kind", ["recorded", "planned"] as const);
      const state = oneOf(args.state, "state", STATES);
      const q = (optStr(args.search, "search") ?? "").trim().toLowerCase();
      const keep = (m: Mark) => (!kind || m.plan === (kind === "planned")) && (!state || m.state === state) && matches(m, q);
      const rows = siteRows(input.sites, built.marks.filter(keep)).filter((r) => !only || r.site.id === only);
      const t = await tuesdayStatus();
      return {
        today: fmtDay(today),
        tuesday: { enabled: !!t?.enabled, writable: tuesdayWritable(t) },
        sites: rows.map((r) => ({ site: { id: r.site.id, code: r.site.code, name: r.site.name, status: r.site.status }, overdue: r.overdue, marks: r.marks.map(markOut) })),
        undated: built.undated.map((u) => ({ site_id: u.siteId, title: u.item.title, status: u.item.status, url: u.item.url })),
      };
    },
  },
  {
    name: "timeline_add",
    description:
      "Plans a deployment milestone for a site: creates a Tuesday item as the signed-in person, linked to the site (relation tracks), due on `date`. " +
      "Needs Tuesday writes enabled on the server (delegated mode). Returns the link with its item.",
    inputSchema: {
      type: "object",
      properties: {
        tab: TAB_ARG,
        site: { type: "string", description: "The site (id, code or name)." },
        title: { type: "string", description: "The milestone, e.g. Mechanical completion." },
        date: { type: "string", description: 'Due date "YYYY-MM-DD".' },
        status: { type: "string", enum: TUESDAY_STATUSES, description: "Default not_started." },
        owner_email: { type: "string", description: "Owner's email (default: you)." },
        group_id: { type: "integer", description: "Tuesday group to file it in (default: the server's)." },
        description: { type: "string" },
      },
      required: ["site", "title", "date"],
      additionalProperties: false,
    },
    acts: true,
    kinds,
    async run(args, ctx: ToolContext) {
      const title = optStr(args.title, "title")?.trim();
      if (!title) throw new Error("title is required");
      const date = optDay(args.date, "date");
      if (!date) throw new Error('date is required ("YYYY-MM-DD")');
      const { input } = await live();
      const site = findSite(input.sites, args.site);
      await requireTuesdayWrites();
      const extra = Object.fromEntries(["owner_email", "group_id", "description"].filter((k) => args[k] !== undefined).map((k) => [k, args[k]]));
      const body = { id: uuidv7(), title, end_date: date, status: oneOf(args.status, "status", TUESDAY_STATUSES), ...extra };
      return send({ method: "POST", path: `/sites/${site.id}/tuesday-item`, body }, ctx);
    },
  },
  {
    name: "timeline_update",
    description:
      "Changes a planned milestone (a Tuesday item on the timeline) as the signed-in person: date (its due date), status or owner_email. " +
      "Recorded facts (commissionings, installs, EMS links) cannot change here. Returns the Tuesday item.",
    inputSchema: {
      type: "object",
      properties: {
        tab: TAB_ARG,
        id: MARK_ID,
        date: { type: "string", description: 'New due date "YYYY-MM-DD".' },
        status: { type: "string", enum: TUESDAY_STATUSES },
        owner_email: { type: "string" },
      },
      required: ["id"],
      additionalProperties: false,
    },
    acts: true,
    kinds,
    async run(args, ctx) {
      const m = await findPlanned(args.id);
      const date = optDay(args.date, "date");
      if (date === null) throw new Error("date cannot be cleared from Omegastar; give a date or clear it in Tuesday");
      const status = oneOf(args.status, "status", TUESDAY_STATUSES);
      const owner = optStr(args.owner_email, "owner_email");
      const patch = { ...(date && { end_date: date }), ...(status && { status }), ...(owner !== undefined && { owner_email: owner }) };
      if (!Object.keys(patch).length) throw new Error("nothing to change: give date, status or owner_email");
      await requireTuesdayWrites();
      return send(tuesdayPatch(m.item!, patch), ctx);
    },
  },
  {
    name: "timeline_delete",
    description:
      "Takes a planned milestone off this site's timeline by unlinking its Tuesday item from the site's records (PATCH /tuesday-links/{id} active: false). " +
      "The Tuesday item itself stays in Tuesday. Returns {unlinked: <link ids>}.",
    inputSchema: {
      type: "object",
      properties: { tab: TAB_ARG, id: MARK_ID },
      required: ["id"],
      additionalProperties: false,
    },
    acts: true,
    kinds,
    async run(args, ctx) {
      const m = await findPlanned(args.id);
      const links = m.item!.links;
      for (const l of links) {
        await send({ method: "PATCH", path: `/tuesday-links/${l.id}`, body: { active: false }, optimistic: [{ type: "tuesday_links", remove: l.id }] }, ctx);
      }
      return { unlinked: links.map((l) => l.id), title: m.title };
    },
  },
];
