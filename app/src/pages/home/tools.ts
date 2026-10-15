// Page tools for a space's goals (the Overview page, kind "space.home"). Goals belong to the
// space, not to a tab: SpaceHome.tsx keeps them at "space.home/<space id>", seeded from the
// catalog's goals for that space until someone edits them. So these tools take a space and
// work whether or not its Overview is open.

import { catalog } from "../../omega";
import { store } from "../../omega/store";
import type { Space } from "../../omega/types";
import type { PageTool, ToolContext } from "../tools";
import { addGoal, catalogSpace, editGoal, normalizeGoals, progress, removeGoal, seedGoals, type GoalsDoc } from "./home";

const KIND = "space.home";
const kinds = [KIND];

/** Where SpaceHome keeps a space's goals. */
export const goalsKey = (spaceId: string) => `${KIND}/${spaceId}`;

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

async function load(spaceId: string): Promise<GoalsDoc> {
  await store.sync();
  return normalizeGoals(await store.get(goalsKey(spaceId))) ?? seedGoals(catalogSpace(catalog, spaceId)?.goals ?? []);
}

const save = (spaceId: string, d: GoalsDoc) => store.set(goalsKey(spaceId), d, { origin: "tool" });

const result = (sp: Space, d: GoalsDoc) => ({ space: sp.id, name: sp.name, progress: progress(d) });

const ARGS = { space: SPACE_ARG, tab: TAB_FOR_SPACE };

export const homeTools: PageTool[] = [
  {
    name: "goals_list",
    description:
      "Lists a space's goals (shown on its Overview page): {space, name, progress: {done, total}, goals: [{id, text, done}]}. " +
      "Goals belong to the space, not a tab, so this works whether or not the Overview is open.",
    inputSchema: { type: "object", properties: { ...ARGS }, additionalProperties: false },
    acts: false,
    kinds,
    async run(args, ctx) {
      const sp = await resolveSpace(ctx, args);
      const d = await load(sp.id);
      return { ...result(sp, d), goals: d.goals };
    },
  },
  {
    name: "goals_add",
    description: "Adds a goal (not done) to a space's goals. Returns {space, name, progress, goal: {id, text, done}}.",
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
      const d = addGoal(await load(sp.id), text);
      await save(sp.id, d);
      return { ...result(sp, d), goal: d.goals[d.goals.length - 1] };
    },
  },
  {
    name: "goals_set",
    description:
      "Changes one of a space's goals: text renames it, done: true/false marks it done or not, remove: true deletes it. " +
      "Returns {space, name, progress, goal} (or {…, removed} after remove).",
    inputSchema: {
      type: "object",
      properties: {
        ...ARGS,
        id: { type: "string", description: "The goal id (from goals_list)." },
        text: { type: "string", description: "The new wording." },
        done: { type: "boolean", description: "Whether it's done." },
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
      const text = optStr(args.text, "text");
      if (text !== undefined && !text.trim()) throw new Error("text can't be empty (use remove: true to delete the goal)");
      if (args.done !== undefined && typeof args.done !== "boolean") throw new Error("done must be true or false");
      const remove = args.remove === true;
      if (!remove && text === undefined && args.done === undefined) throw new Error("give text, done or remove: true");
      const sp = await resolveSpace(ctx, args);
      let d = await load(sp.id);
      const prev = d.goals.find((g) => g.id === id);
      if (!prev) throw new Error(`no goal ${id} in ${sp.id} (see goals_list)`);
      if (remove) {
        d = removeGoal(d, id);
        await save(sp.id, d);
        return { ...result(sp, d), removed: prev };
      }
      if (text !== undefined) d = editGoal(d, id, text);
      if (typeof args.done === "boolean") d = { v: 1, goals: d.goals.map((g) => (g.id === id ? { ...g, done: args.done as boolean } : g)) };
      await save(sp.id, d);
      return { ...result(sp, d), goal: d.goals.find((g) => g.id === id) };
    },
  },
];
