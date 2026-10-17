// Page tool for ChangeWatch (changewatch): from an open tab, what it holds, filtered like the page;
// with no tab open it asks Omegastar (GET /api/v1/changewatch) directly.

import { data } from "../../omega/data";
import { ACTOR_KINDS, CHANGE_OPS, listQuery, parsePage, type ActorKind, type ChangeEvent, type ChangeOp } from "../../omega/changewatch/types";
import { TAB_ARG, type PageTool, type ToolContext } from "../toolTypes";
import { matches, type ViewFilters, type Who } from "./model";
import { sessionFor } from "./session";

const strs = (v: unknown): string[] => (Array.isArray(v) ? v : typeof v === "string" && v ? v.split(",") : []).map(String).map((s) => s.trim()).filter(Boolean);
const pick = <T extends string>(v: unknown, ok: readonly T[]) => strs(v).filter((s): s is T => (ok as readonly string[]).includes(s));
const int = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.floor(v) : typeof v === "string" && /^\d+$/.test(v) ? Number(v) : null);

interface Args {
  ops: ChangeOp[];
  types: string[];
  actors: ActorKind[];
  who: Who;
  scenario: string | null;
  q: string;
  limit: number;
  after: number | null;
  before: number | null;
}

function parseArgs(a: Record<string, unknown>): Args {
  const who = a.who === "humans" || a.who === "sims" ? a.who : "all";
  const limit = Math.max(1, Math.min(500, int(a.limit) ?? 50));
  return {
    ops: pick(a.op, CHANGE_OPS),
    types: strs(a.entity_type),
    actors: pick(a.actor_kind, ACTOR_KINDS),
    who,
    scenario: typeof a.scenario === "string" && a.scenario ? a.scenario : null,
    q: typeof a.q === "string" ? a.q : "",
    limit,
    after: int(a.after),
    before: int(a.before),
  };
}

/** One change, as an agent wants it (no nulls it doesn't need). */
export function brief(e: ChangeEvent) {
  return {
    seq: e.seq,
    at: e.at,
    op: e.op,
    action: e.action,
    entity_type: e.entity_type,
    entity_id: e.entity_id,
    label: e.label,
    summary: e.summary,
    changes: e.changes.length ? e.changes : undefined,
    facts: e.facts,
    actor: { kind: e.actor.kind, name: e.actor.name, ...(e.actor.on_behalf_of ? { on_behalf_of: e.actor.on_behalf_of } : {}) },
    scenario: e.scenario ?? undefined,
    open: e.link ? { kind: "os.entity", type: e.link.type, id: e.link.id } : undefined,
  };
}

function fromTab(tabId: string, a: Args) {
  const s = sessionFor(tabId);
  if (!s) return null;
  const f: ViewFilters = { ops: new Set(a.ops), types: new Set(a.types), actors: new Set(a.actors), who: a.who, scenario: a.scenario, q: a.q, hideSims: false };
  const held = s.feed.snapshot();
  const st = s.state();
  const pool = held.events.filter((e) => (a.after === null || e.seq > a.after) && (a.before === null || e.seq < a.before) && matches(e, f));
  const items = a.after !== null ? pool.slice(-a.limit).reverse() : pool.slice(0, a.limit);
  return {
    source: "the open ChangeWatch tab",
    tab: tabId,
    connection: st.status,
    head: st.head,
    held: held.events.length,
    paused: held.paused,
    waiting: held.buffered,
    more: pool.length > items.length,
    items: items.map(brief),
  };
}

async function fromServer(a: Args) {
  const st = await data.status();
  if (!st.signedIn) throw new Error("Not signed in to Omegastar: sign in from Settings › Account first (omegastar_sign_in).");
  // The server filters what it can; who and scenario are filtered here.
  const local = a.who !== "all" || a.scenario !== null;
  const q = listQuery({ op: a.ops, entity_type: a.types, actor_kind: a.actors, q: a.q, after: a.after, before: a.before, limit: local ? 500 : a.limit });
  let raw: unknown;
  try {
    raw = await data.query("/changewatch", q, { networkOnly: true });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/\b404\b|not[ _]found/i.test(msg)) throw new Error("This Omegastar has no ChangeWatch feed yet (GET /api/v1/changewatch answered 404).");
    throw e;
  }
  const page = parsePage(raw);
  const f: ViewFilters = { ops: new Set(), types: new Set(), actors: new Set(), who: a.who, scenario: a.scenario, q: "", hideSims: false };
  const items = (local ? page.items.filter((e) => matches(e, f)) : page.items).slice(0, a.limit);
  if (a.after !== null) items.sort((x, y) => y.seq - x.seq);
  return { source: "Omegastar (GET /api/v1/changewatch)", head: page.head, more: page.more || items.length < page.items.length, items: items.map(brief) };
}

export const changewatchTools: PageTool[] = [
  {
    name: "changewatch_list",
    description:
      "ChangeWatch's feed: recent changes of state across Omegastar (adds, edits, removals, events), newest first: {source, head, more, items [{seq, at, op, action, entity_type, entity_id, label, summary, changes [{field, from, to}], facts {qty, unit, from_label, to_label, value, pass, result, scan_kind, location_label, device, child_label} (when the server names them), actor {kind person|agent|sim|llm|system, name, on_behalf_of}, scenario, open {kind:'os.entity', type, id}}]}. Reads an open ChangeWatch tab (what it holds), else Omegastar. Filters: op, entity_type, actor_kind (lists), who (humans | sims: a sim actor or any scenario), scenario, q (words in label/summary/action/actor/fields), after / before (seq), limit (default 50, ≤ 500). Read-only.",
    inputSchema: {
      type: "object",
      properties: {
        tab: TAB_ARG,
        op: { type: "array", items: { type: "string", enum: [...CHANGE_OPS] }, description: "Only these kinds of change." },
        entity_type: { type: "array", items: { type: "string" }, description: "Only these record types (serial, lot, work_order, commissioning, installed_asset, ems_link, stock_move, site, …)." },
        actor_kind: { type: "array", items: { type: "string", enum: [...ACTOR_KINDS] }, description: "Only changes by these kinds of actor." },
        who: { type: "string", enum: ["all", "humans", "sims"], description: "humans: people only; sims: sim actors or anything a scenario wrote." },
        scenario: { type: "string", description: "Only changes this scenario wrote (e.g. omega-demo/QRSIM-0003)." },
        q: { type: "string", description: "Words that must all appear (label, summary, action, actor, changed fields)." },
        after: { type: "integer", description: "Only changes with seq above this (what's new since)." },
        before: { type: "integer", description: "Only changes with seq below this (older pages)." },
        limit: { type: "integer", minimum: 1, maximum: 500, description: "Default 50." },
      },
      additionalProperties: false,
    },
    acts: false,
    kinds: ["changewatch"],
    async run(args, ctx: ToolContext) {
      const a = parseArgs(args);
      const tab = await ctx.findTab("changewatch", typeof args.tab === "string" ? args.tab : undefined);
      const held = tab ? fromTab(tab.id, a) : null;
      return held ?? fromServer(a);
    },
  },
];
