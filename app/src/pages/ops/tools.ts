// Page tools for the O&M board (kind "ops.board"): list, add, move and update cards in a tab's
// stored board. Same data and seed fallback as OpsBoard.tsx (the sample board until cleared).

import { store } from "../../omega/store";
import { agentApi } from "../../shell/agent/api";
import type { Tab } from "../../omega/types";
import { parseDay } from "../deploy/timeline";
import { TAB_ARG, type PageTool, type ToolContext } from "../tools";
import {
  groupByStatus,
  isOverdue,
  isRobotName,
  moveCard,
  newId,
  normalise,
  removeCard,
  seedBoard,
  storeKey,
  STATUSES,
  STATUS_LABEL,
  summarise,
  todayISO,
  upsertCard,
  type AssigneeKind,
  type BoardData,
  type OpsCard,
  type Status,
} from "./board";
import { LIVE_LABEL, actionTo, boardSource, explainLive, fetchLive, filterLive, notifyLive, omegastarCall, omegastarHost, runAction, toLiveCards, type Call, type LiveCard } from "./live";

// TAB_ARG note: pages/tools.ts imports this module before its own `export const TAB_ARG` runs
// (an import cycle), so reading TAB_ARG while this module evaluates throws a TDZ ReferenceError.
// The schemas read it through a getter, when they are listed.
const KIND = "ops.board";
const kinds = [KIND];

const COLUMN_ARG = { type: "string", enum: STATUSES };
const KIND_ARG = { type: "string", enum: ["human", "robot"], description: "human or robot (default: robot when the assignee is a known robot, e.g. DEXI-5 (Jev), Go2)." };
const CARD_FIELDS = {
  site: { type: "string", description: "Site name, e.g. Sample site A or Austin HQ." },
  due: { type: "string", description: 'Due date "YYYY-MM-DD", or "" for none.' },
  assignee: { type: "string", description: "A person or robot name." },
  assigneeKind: KIND_ARG,
  recurrence: { type: "string", description: 'Free text, e.g. "every 2 weeks"; "" for none.' },
  hours: { type: ["number", "null"], minimum: 0, description: "Estimated hours of work; null for none." },
};

async function readTab(ctx: ToolContext, tab: unknown): Promise<Tab> {
  const t = await ctx.findTab(KIND, optStr(tab, "tab"));
  if (!t) throw new Error(`No O&M board tab is open; open one with omega_open_page {"kind": "${KIND}"}`);
  return t;
}

async function load(tabId: string): Promise<BoardData> {
  await store.sync();
  return normalise(await store.get(storeKey(tabId))) ?? seedBoard();
}

async function save(tabId: string, data: BoardData) {
  await store.set(storeKey(tabId), data, { origin: "tool" });
}

function optStr(v: unknown, name: string): string | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string") throw new Error(`${name} must be a string`);
  return v;
}

function column(v: unknown, name = "column"): Status | undefined {
  if (v === undefined || v === null) return undefined;
  if (!STATUSES.includes(v as Status)) throw new Error(`${name} must be one of ${STATUSES.join(", ")}`);
  return v as Status;
}

function due(v: unknown): string | undefined {
  const s = optStr(v, "due")?.trim();
  if (s === undefined || s === "") return s;
  if (parseDay(s) === null) throw new Error(`due must be a date "YYYY-MM-DD" or "" (got ${JSON.stringify(s)})`);
  return s;
}

function hours(v: unknown): number | null | undefined {
  if (v === undefined) return undefined;
  if (v === null) return null;
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0) throw new Error("hours must be a number ≥ 0 (or null for none)");
  return v;
}

function assigneeKind(v: unknown): AssigneeKind | undefined {
  if (v === undefined || v === null) return undefined;
  if (v !== "human" && v !== "robot") throw new Error("assigneeKind must be human or robot");
  return v;
}

function index(v: unknown): number | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "number" || !Number.isInteger(v) || v < 0) throw new Error("index must be a whole number ≥ 0");
  return v;
}

function find(cards: OpsCard[], id: unknown): OpsCard {
  if (typeof id !== "string" || !id) throw new Error("id is required (a card id from ops_list)");
  const c = cards.find((x) => x.id === id);
  if (!c) throw new Error(`no card ${id} (see ops_list)`);
  return c;
}

/** Where a card sits: its column and its position in it. */
function place(cards: OpsCard[], id: string) {
  const c = cards.find((x) => x.id === id)!;
  return { card: c, column: c.status, index: cards.filter((x) => x.status === c.status).findIndex((x) => x.id === id) };
}

// ---------- live (Omegastar) ----------
// With Omegastar in Settings › Connections the board is its faults and work orders (./live.ts):
// ops_list reads them, ops_move runs the lifecycle action a move means, ops_add and ops_update refuse.

/** For tests: the Omegastar call to use, which also makes the board live. */
let liveCallOverride: Call | null = null;
export const setOpsLiveCall = (c: Call | null) => void (liveCallOverride = c);

async function liveSource(): Promise<{ call: Call; server: string } | null> {
  if (liveCallOverride) return { call: liveCallOverride, server: "test" };
  const s = await agentApi.settings().catch(() => null);
  return boardSource(s) === "live" ? { call: omegastarCall, server: omegastarHost(s) } : null;
}

async function liveCards(call: Call): Promise<LiveCard[]> {
  try {
    return toLiveCards(await fetchLive(call));
  } catch (e) {
    const err = explainLive(e);
    throw new Error(`Omegastar: ${err.message} (${err.status ? `${err.status} ` : ""}${err.code})${err.hint ? `. ${err.hint}` : ""}`);
  }
}

const LIVE_REFUSAL =
  "The O&M board is live: its cards are Omegastar's faults and work orders, so they are raised by their producers (the EMS, robots, people) and can only move along their lifecycle with ops_move.";

async function listLive(live: { call: Call; server: string }, args: Record<string, unknown>) {
  const col = column(args.column);
  const site = optStr(args.site, "site")?.trim();
  const cards = filterLive(await liveCards(live.call), { site, search: optStr(args.search, "search") });
  const open = cards.filter((c) => c.column !== "done");
  return {
    source: "omegastar",
    server: live.server,
    summary: { open: open.length, critical: open.filter((c) => c.severity === "critical").length, simulated: open.filter((c) => c.scenario).length },
    columns: STATUSES.filter((s) => !col || s === col).map((s) => ({ column: s, label: LIVE_LABEL[s], cards: cards.filter((c) => c.column === s).map(exportedCard) })),
  };
}

async function moveLive(live: { call: Call; server: string }, id: unknown, to: Status) {
  if (typeof id !== "string" || !id) throw new Error("id is required (a card id from ops_list, e.g. fault:<uuid>)");
  const card = (await liveCards(live.call)).find((c) => c.id === id || c.rawId === id);
  if (!card) throw new Error(`no open card ${id} on the live board (see ops_list)`);
  const action = actionTo(card, to);
  try {
    await runAction(live.call, card, action);
  } catch (e) {
    const err = explainLive(e);
    throw new Error(`Omegastar refused ${action.verb}: ${err.message}${err.hint ? `. ${err.hint}` : ""}`);
  }
  notifyLive();
  return { source: "omegastar", server: live.server, card: card.id, did: action.verb, column: to, label: LIVE_LABEL[to] };
}

const exportedCard = (c: LiveCard) => ({ ...c, columnLabel: LIVE_LABEL[c.column], actions: c.actions.map((a) => ({ verb: a.verb, column: a.to })) });

export const opsTools: PageTool[] = [
  {
    name: "ops_list",
    description:
      "Lists the O&M board: {tab, today, sample (true while it still holds the made-up sample cards), summary {open, overdue, robotHours, humanHours}, " +
      "columns: [{column, label, cards: [{id, title, site, due, assignee, assigneeKind, status, recurrence?, hours?, overdue?}]}]}. " +
      "Columns in order: planned, scheduled, in_progress, done; card order is the column order. Filter by column, site, assignee or a search over title, site and assignee. " +
      "Live (Omegastar in Settings › Connections): {source: \"omegastar\", summary, columns} where the cards are Omegastar's faults and work orders (id fault:<uuid> or wo:<uuid>, site code, location, source, severity, scenario, openedAt, actions) and the columns mean Open, Acknowledged, In progress and Closed (the last 7 days).",
    inputSchema: {
      type: "object",
      properties: {
        get tab() { return TAB_ARG; }, // lazy: see TAB_ARG note above
        column: { ...COLUMN_ARG, description: "Only this column." },
        site: { type: "string", description: "Only cards at this site (exact name)." },
        assignee: { type: "string", description: "Only cards for this assignee (case-insensitive substring)." },
        search: { type: "string", description: "Text to look for in title, site or assignee." },
      },
      additionalProperties: false,
    },
    acts: false,
    kinds,
    async run(args, ctx) {
      const live = await liveSource();
      if (live) return listLive(live, args);
      const t = await readTab(ctx, args.tab);
      const col = column(args.column);
      const site = optStr(args.site, "site")?.trim();
      const who = optStr(args.assignee, "assignee")?.trim().toLowerCase();
      const q = optStr(args.search, "search")?.trim().toLowerCase();
      const data = await load(t.id);
      const today = todayISO();
      const cards = data.cards.filter(
        (c) =>
          (!site || c.site === site) &&
          (!who || c.assignee.toLowerCase().includes(who)) &&
          (!q || [c.title, c.site, c.assignee].some((s) => s.toLowerCase().includes(q))),
      );
      const g = groupByStatus(cards);
      return {
        tab: t.id,
        today,
        sample: data.sample,
        summary: summarise(cards, today),
        columns: STATUSES.filter((s) => !col || s === col).map((s) => ({
          column: s,
          label: STATUS_LABEL[s],
          cards: g[s].map((c) => (isOverdue(c, today) ? { ...c, overdue: true } : c)),
        })),
      };
    },
  },
  {
    name: "ops_add",
    description:
      "Adds a card (a task) to the O&M board and returns {tab, card, column, index}. column is planned (default), scheduled, in_progress or done; " +
      "index puts it at that position in the column (default: the end).",
    inputSchema: {
      type: "object",
      properties: {
        get tab() { return TAB_ARG; }, // lazy: see TAB_ARG note above
        title: { type: "string", description: "The task, e.g. Hive lens cleaning." },
        column: { ...COLUMN_ARG, description: "Its column (status). Default planned." },
        index: { type: "integer", minimum: 0, description: "Position in the column, 0 = top. Default: the end." },
        ...CARD_FIELDS,
      },
      required: ["title"],
      additionalProperties: false,
    },
    acts: true,
    kinds,
    async run(args, ctx) {
      if (await liveSource()) throw new Error(LIVE_REFUSAL);
      const title = optStr(args.title, "title")?.trim();
      if (!title) throw new Error("title is required");
      const status = column(args.column) ?? "planned";
      const at = index(args.index);
      const d = due(args.due) ?? "";
      const h = hours(args.hours);
      const assignee = optStr(args.assignee, "assignee")?.trim() ?? "";
      const card: OpsCard = {
        id: newId(),
        title,
        site: optStr(args.site, "site")?.trim() ?? "",
        due: d,
        assignee,
        assigneeKind: assigneeKind(args.assigneeKind) ?? (isRobotName(assignee) ? "robot" : "human"),
        status,
      };
      const rec = optStr(args.recurrence, "recurrence")?.trim();
      if (rec) card.recurrence = rec;
      if (typeof h === "number") card.hours = h;
      const t = await ctx.ensureTab(KIND, optStr(args.tab, "tab"));
      const data = await load(t.id);
      const cards = moveCard([...data.cards, card], card.id, status, at);
      await save(t.id, { ...data, cards });
      return { tab: t.id, ...place(cards, card.id) };
    },
  },
  {
    name: "ops_move",
    description:
      "Moves a card to a column (planned, scheduled, in_progress, done), at index in that column (0 = top; default: the end). Returns {tab, card, column, index}. " +
      "Live (Omegastar): a move is the lifecycle action it means, posted to Omegastar: a fault open → scheduled acknowledges it, → done closes it; a work order → in_progress starts it, → done completes it. Other moves are refused.",
    inputSchema: {
      type: "object",
      properties: {
        get tab() { return TAB_ARG; }, // lazy: see TAB_ARG note above
        id: { type: "string", description: "The card id (from ops_list)." },
        column: { ...COLUMN_ARG, description: "The column to move it to." },
        index: { type: "integer", minimum: 0, description: "Position in that column, 0 = top. Default: the end." },
      },
      required: ["id", "column"],
      additionalProperties: false,
    },
    acts: true,
    kinds,
    async run(args, ctx) {
      const to = column(args.column);
      if (!to) throw new Error(`column is required: one of ${STATUSES.join(", ")}`);
      const live = await liveSource();
      if (live) return moveLive(live, args.id, to);
      const at = index(args.index);
      const t = await ctx.ensureTab(KIND, optStr(args.tab, "tab"));
      const data = await load(t.id);
      const c = find(data.cards, args.id);
      const cards = moveCard(data.cards, c.id, to, at);
      await save(t.id, { ...data, cards });
      return { tab: t.id, ...place(cards, c.id) };
    },
  },
  {
    name: "ops_update",
    description:
      'Changes fields of one card (only the ones given) and returns {tab, card, column, index}; a new column moves it to the end of that column. Use due: "", recurrence: "" or hours: null to clear. ' +
      "remove: true deletes the card instead (returns {tab, removed}).",
    inputSchema: {
      type: "object",
      properties: {
        get tab() { return TAB_ARG; }, // lazy: see TAB_ARG note above
        id: { type: "string", description: "The card id (from ops_list)." },
        title: { type: "string" },
        column: { ...COLUMN_ARG, description: "Its new column (status)." },
        ...CARD_FIELDS,
        remove: { type: "boolean", description: "true to delete the card." },
      },
      required: ["id"],
      additionalProperties: false,
    },
    acts: true,
    kinds,
    async run(args, ctx) {
      if (await liveSource()) throw new Error(LIVE_REFUSAL);
      const title = optStr(args.title, "title");
      if (title !== undefined && !title.trim()) throw new Error("title can't be empty (use remove: true to delete the card)");
      const status = column(args.column);
      const d = due(args.due);
      const h = hours(args.hours);
      const kind = assigneeKind(args.assigneeKind);
      const assignee = optStr(args.assignee, "assignee")?.trim();
      const site = optStr(args.site, "site")?.trim();
      const rec = optStr(args.recurrence, "recurrence")?.trim();
      const t = await ctx.ensureTab(KIND, optStr(args.tab, "tab"));
      const data = await load(t.id);
      const prev = find(data.cards, args.id);
      if (args.remove === true) {
        await save(t.id, { ...data, cards: removeCard(data.cards, prev.id) });
        return { tab: t.id, removed: prev };
      }
      const card: OpsCard = { ...prev };
      if (title !== undefined) card.title = title.trim();
      if (site !== undefined) card.site = site;
      if (d !== undefined) card.due = d;
      if (assignee !== undefined) {
        card.assignee = assignee;
        // Like the edit dialog: a robot name flips the kind to robot; otherwise it stays.
        if (isRobotName(assignee)) card.assigneeKind = "robot";
      }
      if (kind) card.assigneeKind = kind;
      if (status) card.status = status;
      if (rec !== undefined) {
        if (rec) card.recurrence = rec;
        else delete card.recurrence;
      }
      if (h === null) delete card.hours;
      else if (h !== undefined) card.hours = h;
      const cards = upsertCard(data.cards, card);
      await save(t.id, { ...data, cards });
      return { tab: t.id, ...place(cards, card.id) };
    },
  },
];
