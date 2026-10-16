// Page tools for the O&M board (kind "ops.board"), on live Omegastar data: list the site lanes,
// plan Tuesday work for a site, and move or update faults, NCRs and linked Tuesday items.

import { uuidv7, type Fault, type LocalChange, type Ncr, type Site } from "../../omega/data";
import { TAB_ARG, type PageTool, type ToolContext } from "../toolTypes";
import {
  actionRequest,
  actionsFor,
  buildCards,
  buildLanes,
  COLUMNS,
  DISPOSITIONS,
  filterCards,
  moveAction,
  NO_FILTER,
  summarise,
  tuesdayPatch,
  type Column,
  type Filter,
  type Lane,
  type OpsCard,
  type WriteReq,
} from "./board";
import { findSite, me, oneOf, optDay, optStr, readInput, requireTuesdayWrites, send, tuesdayStatus } from "./toolkit";
import { tuesdayWritable, type SiteItem, type TuesdayStatus } from "./tuesday";

const KIND = "ops.board";
const kinds = [KIND];
const TUESDAY_STATUSES: TuesdayStatus[] = ["not_started", "in_progress", "blocked", "done"];
const COLUMN_ARG = { type: "string", enum: COLUMNS };
const CARD_ID = { type: "string", description: 'A card id from ops_list: a fault or NCR id, or a Tuesday item as "node:4211".' };

function cardOut(c: OpsCard, writable: boolean) {
  return {
    id: c.id, kind: c.kind, ref: c.ref, title: c.title, status: c.status, column: c.column, severity: c.severity,
    age_days: c.ageDays, owner: c.owner, mine: c.mine, due: c.due, overdue: c.overdue, open: c.open, actions: actionsFor(c, writable),
  };
}

function laneOut(l: Lane, writable: boolean, limit: number) {
  const s = l.site;
  const columns = Object.fromEntries(COLUMNS.map((c) => [c, l.columns[c].slice(0, limit).map((x) => cardOut(x, writable))]));
  const counts = Object.fromEntries(COLUMNS.map((c) => [c, l.columns[c].length]));
  return { site: s && { id: s.id, code: s.code, name: s.name, status: s.status }, open: l.open, overdue: l.overdue, worst: l.worst, counts, columns };
}

function siteFilter(sites: readonly Site[], v: unknown): string {
  if (v === undefined || v === null || v === "all") return "all";
  return v === "none" ? "none" : findSite(sites, v).id;
}

async function liveCards() {
  const input = await readInput();
  return { input, cards: buildCards(input, await me(), Date.now()) };
}

/** The card(s) with this id; Tuesday items at several sites merge into one with every link. */
function findCard(cards: OpsCard[], id: unknown): OpsCard {
  if (typeof id !== "string" || !id) throw new Error("id is required (a card id from ops_list)");
  const hits = cards.filter((c) => c.id === id);
  if (!hits.length) throw new Error(`no card ${id} on the board (see ops_list)`);
  if (hits.length === 1 || !hits[0].tuesday) return hits[0];
  const links = hits.flatMap((c) => c.tuesday!.links);
  return { ...hits[0], tuesday: { ...hits[0].tuesday, links } };
}

async function act(req: WriteReq, ctx: ToolContext, card: OpsCard) {
  if (card.kind === "tuesday") await requireTuesdayWrites();
  const result = await send(req, ctx);
  return { ok: true, card: { id: card.id, kind: card.kind, ref: card.ref }, result };
}

function patchOf(args: Record<string, unknown>, fields: readonly string[]) {
  const out: Record<string, unknown> = {};
  for (const f of fields) if (args[f] !== undefined) out[f] = args[f];
  return out;
}

const ENTITY_FIELDS = ["title", "severity", "description"] as const;

function entityPatch(c: OpsCard, args: Record<string, unknown>): WriteReq | null {
  const body = patchOf(args, ENTITY_FIELDS);
  if (!Object.keys(body).length) return null;
  const optimistic: LocalChange[] = c.fault
    ? [{ type: "faults", row: { ...c.fault, ...body } as Fault }]
    : [{ type: "ncrs", row: { ...c.ncr!, ...body } as Ncr }];
  return { method: "PATCH", path: `/${c.fault ? "faults" : "ncrs"}/${c.id}`, body, optimistic };
}

function tuesdayUpdate(s: SiteItem, args: Record<string, unknown>): WriteReq | null {
  const status = oneOf(args.status, "status", TUESDAY_STATUSES);
  const owner = optStr(args.owner_email, "owner_email");
  const due = optDay(args.due, "due");
  if (due === null) throw new Error("due cannot be cleared from Omegastar; give a date or clear it in Tuesday");
  const patch = { ...(status && { status }), ...(owner !== undefined && { owner_email: owner }), ...(due !== undefined && { end_date: due }) };
  return Object.keys(patch).length ? tuesdayPatch(s, patch) : null;
}

export const opsTools: PageTool[] = [
  {
    name: "ops_list",
    description:
      "Lists the O&M board from live Omegastar data: one lane per site with its open faults, NCRs and the Tuesday items linked to it " +
      "(through the site, its installed assets, serials, commissionings, faults or NCRs), in columns new, in_work, planned, done (last 30 days). " +
      "Returns {today, tuesday: {enabled, writable}, summary, lanes: [{site, open, overdue, worst, counts, columns: {<column>: [{id, kind, ref, title, status, severity, age_days, owner, mine, due, overdue, open, actions}]}}]}. " +
      "Sites with nothing open are listed too (healthy). `open` is the page to open for a card (os.entity or the Tuesday item).",
    inputSchema: {
      type: "object",
      properties: {
        tab: TAB_ARG,
        site: { type: "string", description: 'Only this site (id, code or name), or "none" for cards with no site.' },
        kind: { type: "string", enum: ["fault", "ncr", "tuesday"], description: "Only this kind of card." },
        severity: { type: "string", enum: ["major", "critical"], description: "Only cards at least this severe." },
        column: { ...COLUMN_ARG, description: "Only this column." },
        mine: { type: "boolean", description: "Only Tuesday items I own and faults/NCRs I last updated." },
        search: { type: "string", description: "Text to look for in title, ref, owner or status." },
        limit: { type: "integer", minimum: 1, maximum: 500, description: "Cards per column per site (default 50)." },
      },
      additionalProperties: false,
    },
    acts: false,
    kinds,
    async run(args) {
      const { input, cards } = await liveCards();
      const t = await tuesdayStatus();
      const writable = tuesdayWritable(t);
      const col = oneOf(args.column, "column", COLUMNS);
      const filter: Filter = {
        ...NO_FILTER,
        site: siteFilter(input.sites, args.site),
        kind: oneOf(args.kind, "kind", ["fault", "ncr", "tuesday"] as const) ?? "all",
        severity: oneOf(args.severity, "severity", ["major", "critical"] as const) ?? "all",
        mine: args.mine === true,
        search: optStr(args.search, "search") ?? "",
      };
      const visible = filterCards(cards, filter).filter((c) => !col || c.column === col);
      const lanes = buildLanes(visible, input.sites, filter.site);
      const limit = typeof args.limit === "number" ? args.limit : 50;
      return {
        today: new Date().toISOString().slice(0, 10),
        tuesday: { enabled: !!t?.enabled, writable },
        summary: summarise(visible),
        lanes: lanes.map((l) => laneOut(l, writable, limit)),
      };
    },
  },
  {
    name: "ops_add",
    description:
      "Plans O&M work for a site: creates a Tuesday item as the signed-in person, linked to the site (relation tracks), so it shows in the site's lane and on the deployment timeline. " +
      "Needs Tuesday writes enabled on the server (delegated mode). Returns the link with its item.",
    inputSchema: {
      type: "object",
      properties: {
        tab: TAB_ARG,
        site: { type: "string", description: "The site (id, code or name)." },
        title: { type: "string", description: "The work, e.g. Hive lens cleaning." },
        due: { type: "string", description: 'Due date "YYYY-MM-DD".' },
        owner_email: { type: "string", description: "Owner's email (default: you)." },
        status: { type: "string", enum: TUESDAY_STATUSES, description: "Default not_started." },
        group_id: { type: "integer", description: "Tuesday group to file it in (default: the server's)." },
        description: { type: "string" },
      },
      required: ["site", "title"],
      additionalProperties: false,
    },
    acts: true,
    kinds,
    async run(args, ctx) {
      const title = optStr(args.title, "title")?.trim();
      if (!title) throw new Error("title is required");
      const input = await readInput();
      const site = findSite(input.sites, args.site);
      await requireTuesdayWrites();
      const body = {
        id: uuidv7(),
        title,
        ...patchOf(args, ["owner_email", "group_id", "description"]),
        status: oneOf(args.status, "status", TUESDAY_STATUSES),
        end_date: optDay(args.due, "due") ?? undefined,
      };
      return send({ method: "POST", path: `/sites/${site.id}/tuesday-item`, body }, ctx);
    },
  },
  {
    name: "ops_move",
    description:
      "Moves a card to a column through the real lifecycle: a fault to in_work = acknowledge, to done = close; an NCR to in_work = disposition " +
      "(give disposition: use_as_is, rework, repair, scrap or return_to_vendor, and an optional note), to done = close (once dispositioned); " +
      "a Tuesday item to planned / in_work / done sets its status (needs Tuesday writes). Returns {ok, card, result}.",
    inputSchema: {
      type: "object",
      properties: {
        tab: TAB_ARG,
        id: CARD_ID,
        column: { ...COLUMN_ARG, description: "The column to move it to." },
        disposition: { type: "string", enum: DISPOSITIONS, description: "For an NCR moved to in_work." },
        note: { type: "string", description: "Disposition note." },
      },
      required: ["id", "column"],
      additionalProperties: false,
    },
    acts: true,
    kinds,
    async run(args, ctx) {
      const to = oneOf(args.column, "column", COLUMNS) as Column | undefined;
      if (!to) throw new Error(`column is required: one of ${COLUMNS.join(", ")}`);
      const { cards } = await liveCards();
      const card = findCard(cards, args.id);
      const a = moveAction(card, to);
      if (!a) throw new Error(`a ${card.kind} cannot move to ${to}`);
      const extra = { disposition: optStr(args.disposition, "disposition"), note: optStr(args.note, "note") };
      return act(actionRequest(card, a, extra), ctx, card);
    },
  },
  {
    name: "ops_update",
    description:
      "Changes one card. Faults and NCRs: title, severity, description (PATCH). Tuesday items: status (not_started, in_progress, blocked, done), " +
      'owner_email, due ("YYYY-MM-DD"), as the signed-in person. Returns {ok, card, result}.',
    inputSchema: {
      type: "object",
      properties: {
        tab: TAB_ARG,
        id: CARD_ID,
        title: { type: "string" },
        severity: { type: "string", enum: ["info", "minor", "major", "critical"], description: "Faults: info..critical; NCRs: minor..critical." },
        description: { type: "string" },
        status: { type: "string", enum: TUESDAY_STATUSES, description: "Tuesday items only." },
        owner_email: { type: "string", description: "Tuesday items only." },
        due: { type: "string", description: 'Tuesday items only: "YYYY-MM-DD".' },
      },
      required: ["id"],
      additionalProperties: false,
    },
    acts: true,
    kinds,
    async run(args, ctx) {
      const { cards } = await liveCards();
      const card = findCard(cards, args.id);
      const req = card.tuesday ? tuesdayUpdate(card.tuesday, args) : entityPatch(card, args);
      if (!req) throw new Error(card.tuesday ? "nothing to change: give status, owner_email or due" : "nothing to change: give title, severity or description");
      return act(req, ctx, card);
    },
  },
];
