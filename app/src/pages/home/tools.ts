// Page tools for a space's goals (the Dashboard's Plan, kind "space.home"). Goals belong to the space
// and live in Omegastar (workspace.space_goals): these tools read the mirror and write through
// omega.data, so they work whether or not the Dashboard is open, and every client sees the change.

import { data, mirror, uuidv7, type Person, type SpaceGoal } from "../../omega/data";
import type { Space } from "../../omega/types";
import type { PageTool, ToolContext } from "../tools";
import { goalsOf, nextPosition, personName, progress } from "./home";

const KIND = "space.home";
const kinds = [KIND];

const SPACE_ARG = {
  type: "string",
  description: "A space id (or name) from omega_session, e.g. deployment. Default: the space you're looking at.",
};
const TAB_FOR_SPACE = {
  type: "string",
  description: "Instead of space: a tab id (t-…) from omega_session; its space's goals are used.",
};

function optStr(v: unknown, name: string): string | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string") throw new Error(`${name} must be a string`);
  return v;
}

/** The space from `space` (id or name), else from `tab`, else the active space. */
async function resolveSpace(ctx: ToolContext, args: Record<string, unknown>): Promise<Space> {
  const s = await ctx.session();
  const want = optStr(args.space, "space")?.trim();
  const tab = optStr(args.tab, "tab")?.trim();
  const list = () => s.spaces.map((x) => `${x.id} (${x.name})`).join(", ");
  if (want) {
    const sp = s.spaces.find((x) => x.id === want) ?? s.spaces.find((x) => x.name.toLowerCase() === want.toLowerCase());
    if (!sp) throw new Error(`no space ${JSON.stringify(want)}; spaces: ${list()}`);
    return sp;
  }
  if (tab) {
    if (!s.tabsById[tab]) throw new Error(`no tab ${tab} (see omega_session)`);
    const sp = s.spaces.find((x) => x.tabs.includes(tab) || x.pinned.includes(tab));
    if (!sp) throw new Error(`tab ${tab} isn't in any space`);
    return sp;
  }
  const sp = s.spaces.find((x) => x.id === s.activeSpace) ?? s.spaces[0];
  if (!sp) throw new Error("there are no spaces");
  return sp;
}

/** Signed in, with the first mirror loaded: goals are read from it. */
async function ready() {
  const st = await data.status();
  if (!st.signedIn) throw new Error("Not signed in to Omegastar: goals live there. Sign in from Settings › Account first.");
  await mirror.ready();
}

const goalsIn = (spaceId: string) => goalsOf(mirror.rows("space_goals") as unknown as SpaceGoal[], spaceId);
const people = () => new Map((mirror.rows("people") as unknown as Person[]).map((p) => [p.id, p]));

/** A goal as tools show it: `text` and `done` as before, plus its owner and due date. */
function view(g: SpaceGoal, who = people()) {
  return { id: g.id, text: g.title, done: g.status === "done", owner: personName(who, g.owner_person_id), due_on: g.due_on };
}

const result = (sp: Space) => ({ space: sp.id, name: sp.name, progress: progress(goalsIn(sp.id)) });

/** Sends a write as the calling agent, its row shown in the mirror until the server answers. */
async function send<T>(ctx: ToolContext, method: "POST" | "PATCH" | "DELETE", path: string, body: unknown, local: Parameters<typeof mirror.local>[0]) {
  const pending = mirror.local(local);
  try {
    const out = await data.write<T>(method, path, body, { agent: ctx.caller?.name, idempotencyKey: uuidv7() });
    pending.done();
    return out;
  } catch (e) {
    pending.undo();
    throw e;
  }
}

/** An owner by email (people in Omegastar, synced from Bingo); "" clears. */
function ownerId(v: unknown): string | null | undefined {
  const email = optStr(v, "owner")?.trim().toLowerCase();
  if (email === undefined) return undefined;
  if (!email) return null;
  const p = (mirror.rows("people") as unknown as Person[]).find((x) => x.email.toLowerCase() === email);
  if (!p) throw new Error(`no person ${JSON.stringify(email)} in Omegastar (people come from Bingo)`);
  return p.id;
}

function dueOn(v: unknown): string | null | undefined {
  const s = optStr(v, "due_on")?.trim();
  if (s === undefined) return undefined;
  if (!s) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s))) throw new Error(`due_on must be "YYYY-MM-DD" (got ${JSON.stringify(s)})`);
  return s;
}

interface GoalChange {
  title?: string;
  status?: SpaceGoal["status"];
  owner_person_id?: string | null;
  due_on?: string | null;
}

/** The change goals_set asks for, checked; throws on nonsense. */
function goalChange(args: Record<string, unknown>): GoalChange | "remove" {
  const text = optStr(args.text, "text");
  if (text !== undefined && !text.trim()) throw new Error("text can't be empty (use remove: true to delete the goal)");
  if (args.done !== undefined && typeof args.done !== "boolean") throw new Error("done must be true or false");
  if (args.remove === true) return "remove";
  const change: GoalChange = {};
  if (text !== undefined) change.title = text.trim();
  if (typeof args.done === "boolean") change.status = args.done ? "done" : "open";
  const owner = ownerId(args.owner);
  if (owner !== undefined) change.owner_person_id = owner;
  const due = dueOn(args.due_on);
  if (due !== undefined) change.due_on = due;
  if (Object.keys(change).length === 0) throw new Error("give text, done, owner, due_on or remove: true");
  return change;
}

const ARGS = { space: SPACE_ARG, tab: TAB_FOR_SPACE };

export const homeTools: PageTool[] = [
  {
    name: "goals_list",
    description:
      "Lists a space's goals (shown in its Dashboard's Plan) from Omegastar: {space, name, progress: {done, total}, " +
      "goals: [{id, text, done, owner, due_on}]}. Goals belong to the space and are shared by everyone, so this works " +
      "whether or not the Dashboard is open. Needs Omegastar sign-in.",
    inputSchema: { type: "object", properties: { ...ARGS }, additionalProperties: false },
    acts: false,
    kinds,
    async run(args, ctx) {
      const sp = await resolveSpace(ctx, args);
      await ready();
      const who = people();
      return { ...result(sp), goals: goalsIn(sp.id).map((g) => view(g, who)) };
    },
  },
  {
    name: "goals_add",
    description:
      "Adds a goal (not done) to a space's goals in Omegastar, after the last one. Returns {space, name, progress, " +
      "goal: {id, text, done, owner, due_on}}.",
    inputSchema: {
      type: "object",
      properties: { ...ARGS, text: { type: "string", description: "The goal, one line." } },
      required: ["text"],
      additionalProperties: false,
    },
    acts: true,
    kinds,
    async run(args, ctx) {
      const text = optStr(args.text, "text")?.trim();
      if (!text) throw new Error("text is required");
      const sp = await resolveSpace(ctx, args);
      await ready();
      const now = new Date().toISOString();
      const row: SpaceGoal = {
        id: uuidv7(), space_id: sp.id, title: text, status: "open", owner_person_id: null, due_on: null,
        position: nextPosition(goalsIn(sp.id)), created_at: now, updated_at: now,
      };
      const body = { id: row.id, space_id: sp.id, title: text, position: row.position };
      const saved = await send<SpaceGoal>(ctx, "POST", "/space-goals", body, [{ type: "space_goals", row }]);
      return { ...result(sp), goal: view(saved ?? row) };
    },
  },
  {
    name: "goals_set",
    description:
      "Changes one of a space's goals in Omegastar: text renames it, done: true/false marks it done or not, owner " +
      "(an email; \"\" clears) and due_on (YYYY-MM-DD; \"\" clears) set those, remove: true deletes it. " +
      "Returns {space, name, progress, goal} (or {…, removed} after remove).",
    inputSchema: {
      type: "object",
      properties: {
        ...ARGS,
        id: { type: "string", description: "The goal id (from goals_list)." },
        text: { type: "string", description: "The new wording." },
        done: { type: "boolean", description: "Whether it's done." },
        owner: { type: "string", description: "The owner's email (a person in Omegastar); \"\" clears." },
        due_on: { type: "string", description: "Due date YYYY-MM-DD; \"\" clears." },
        remove: { type: "boolean", description: "true to delete the goal." },
      },
      required: ["id"],
      additionalProperties: false,
    },
    acts: true,
    kinds,
    async run(args, ctx) {
      const id = optStr(args.id, "id");
      if (!id) throw new Error("id is required (a goal id from goals_list)");
      const sp = await resolveSpace(ctx, args);
      await ready();
      const change = goalChange(args);
      const prev = goalsIn(sp.id).find((g) => g.id === id);
      if (!prev) throw new Error(`no goal ${id} in ${sp.id} (see goals_list)`);
      const path = `/space-goals/${encodeURIComponent(id)}`;
      if (change === "remove") {
        await send(ctx, "DELETE", path, undefined, [{ type: "space_goals", remove: id }]);
        return { ...result(sp), removed: view(prev) };
      }
      const row = { ...prev, ...change, updated_at: new Date().toISOString() };
      const saved = await send<SpaceGoal>(ctx, "PATCH", path, change, [{ type: "space_goals", row }]);
      return { ...result(sp), goal: view(saved ?? row) };
    },
  },
];
