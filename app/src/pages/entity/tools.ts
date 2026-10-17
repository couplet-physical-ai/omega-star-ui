// Page tools for Omegastar records (kind "os.entity": parts, revisions, serials, lots, sites,
// installed assets, NCRs, faults, work orders, commissionings, locations, people): find one as
// the palette's Records group does, read one as its page does (the mirror, else the server), and
// open its page. Changing records happens on the pages that own them (inventory_*, inbound_*,
// ops_*, timeline_*, tuesday_*); any other read is omegastar_query.

import { data, mirror, type MirrorType, type Row } from "../../omega/data";
import { omega } from "../../omega";
import { TAB_ARG, type PageTool } from "../toolTypes";
import { describe, ENTITIES, ENTITY_TYPES, entityTypeOf, isEntityType, type EntityType } from "./kinds";
import { entityPage, findEntityTab } from "./open";
import { askTop } from "./pinTop";
import { mergeHits, searchLocal } from "./search";

const kinds = ["os.entity"];
const TYPE = { type: "string", enum: [...ENTITY_TYPES], description: "The record's type." };
const ID = { type: "string", description: "The record's id (a UUID, from record_search or omegastar_query)." };

async function signedIn() {
  const st = await data.status();
  if (!st.signedIn) throw new Error("Not signed in to Omegastar: sign in from Settings › Account first (omegastar_sign_in).");
  await mirror.ready();
}

function typeArg(v: unknown): EntityType {
  const t = typeof v === "string" ? entityTypeOf(v) : null;
  if (!t) throw new Error(`type must be one of ${ENTITY_TYPES.join(", ")}`);
  return t;
}

function idArg(v: unknown): string {
  if (typeof v !== "string" || !v.trim()) throw new Error("id is required (from record_search)");
  return v.trim();
}

interface ServerHit {
  kind: string;
  id: string;
  code: string;
  title: string;
}

/** The row: the mirror's when it has it, else GET /{segment}/{id}. */
async function readRecord(type: EntityType, id: string): Promise<{ row: Row; source: "mirror" | "server" }> {
  const def = ENTITIES[type];
  const local = def.mirror ? (mirror.row(def.mirror as MirrorType, id) as Row | null) : null;
  if (local) return { row: local, source: "mirror" };
  return { row: await data.query<Row>(`/${def.segment}/${id}`, undefined, { maxAgeMs: 30_000 }), source: "server" };
}

export const recordTools: PageTool[] = [
  {
    name: "record_search",
    description:
      "Find Omegastar records as ⌘K's Records group does: codes, titles, serial numbers, supplier lots, emails. Local mirror hits at once, merged with the server's /search and, for a code or scanned barcode, /resolve's exact match. " +
      "Returns {hits: [{type, id, code, title, status, source: exact | local | server}]}: title is the human name (part name, \"Frame + brackets kit for P3 #0088\"), empty when it would only repeat the code; status is the raw enum. Open one with record_open, read it with record_get.",
    inputSchema: {
      type: "object",
      properties: {
        q: { type: "string", description: "What to look for (2+ characters)." },
        types: { type: "array", items: { type: "string", enum: [...ENTITY_TYPES] }, description: "Only these types." },
        limit: { type: "integer", minimum: 1, maximum: 50, description: "At most this many (default 12)." },
      },
      required: ["q"],
      additionalProperties: false,
    },
    acts: false,
    kinds,
    async run(args) {
      const q = typeof args.q === "string" ? args.q.trim() : "";
      if (q.length < 2) throw new Error("q needs 2+ characters");
      const limit = Math.max(1, Math.min(50, Number(args.limit) || 12));
      const only = Array.isArray(args.types) ? new Set(args.types.filter(isEntityType)) : null;
      await signedIn();
      const local = searchLocal(q, limit * 2);
      const [server, resolved] = await Promise.all([
        data.query<{ items: ServerHit[] }>("/search", { q, limit }, { maxAgeMs: 30_000 }).catch(() => undefined),
        /^[A-Za-z0-9][A-Za-z0-9._/:-]{2,}$/.test(q)
          ? data.query<{ outcome: "exact" | "ambiguous" | "none"; entity?: ServerHit }>("/resolve", { q }, { maxAgeMs: 30_000 }).catch(() => undefined)
          : Promise.resolve(undefined),
      ]);
      const hits = mergeHits(local, server?.items, resolved, limit * 2)
        .filter((h) => !only || only.has(h.type))
        .slice(0, limit)
        .map(({ type, id, code, title, status, source }) => ({ type, id, code, title, status, source }));
      return { hits, server: server ? "ok" : "unavailable" };
    },
  },
  {
    name: "record_get",
    description:
      "One Omegastar record as its page shows it: {type, id, code, title, status, source: mirror | server, row} (row: every field the server sends). Related rows (a lot's serials, genealogy, a site's assets): omegastar_query.",
    inputSchema: { type: "object", properties: { type: TYPE, id: ID }, required: ["type", "id"], additionalProperties: false },
    acts: false,
    kinds,
    async run(args) {
      const type = typeArg(args.type);
      const id = idArg(args.id);
      await signedIn();
      const { row, source } = await readRecord(type, id);
      return { type, id, ...describe(type, row), source, row };
    },
  },
  {
    name: "record_open",
    description:
      "Open a record's page (an os.entity tab) in a space and show it; a tab of that record already in the space is shown instead (as clicking it in ⌘K does). The page's tab params take section (scroll target: on-hand, built-into, bom, activity…), focus (audit:<seq>, a change to mark in What happened) and, on a part, rev (the revision whose BOM shows); set them with tab_update. Returns {tab, created}.",
    inputSchema: {
      type: "object",
      properties: {
        type: TYPE,
        id: ID,
        space: { type: "string", description: "The space (default: the active one)." },
        title: { type: "string", description: "The tab's title (default: the record's code until the page loads; then its human title)." },
        tab: TAB_ARG,
      },
      required: ["type", "id"],
      additionalProperties: false,
    },
    acts: true,
    kinds,
    async run(args, ctx) {
      const type = typeArg(args.type);
      const id = idArg(args.id);
      const s = await ctx.session();
      const space = typeof args.space === "string" && args.space ? args.space : s.activeSpace;
      if (!s.spaces.some((x) => x.id === space)) throw new Error(`no space ${space} (see omega_session)`);
      const existing = findEntityTab(s, space, type, id);
      if (existing) {
        askTop(existing);
        await omega.call("tab_select", { id: existing });
        return { tab: existing, created: false };
      }
      let title = typeof args.title === "string" && args.title.trim() ? args.title.trim() : undefined;
      if (!title) {
        try {
          const st = await data.status();
          if (st.signedIn) title = describe(type, (await readRecord(type, id)).row).code || undefined;
        } catch {
          /* the page names itself once it loads */
        }
      }
      const tab = await ctx.open(entityPage(type, id), { space, activate: true, title });
      return { tab: tab.id, created: true };
    },
  },
];
