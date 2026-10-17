// Record search for the palette and the record finder: instant local hits from the mirror
// (codes, titles, serial numbers), merged with the server's /search and, for anything that
// looks like a code or a scanned barcode, /resolve's exact answer.

import { useEffect, useMemo, useState } from "react";
import { mirror, useOsStatus, useQuery, type MirrorType, type Row } from "../../omega/data";
import { displayName, isTestAccount, unitName } from "../../ui/human";
import { mirroredTitle, recordTitle, titleContext } from "./frame/title";
import { unitsNumbered } from "./journey/data";
import { describe, ENTITIES, entityTypeOf, type EntityType } from "./kinds";
import { unitLabeller } from "./parts";

export interface RecordHit {
  type: EntityType;
  id: string;
  code: string;
  title: string;
  status: string | null;
  /** Higher first. Exact resolves are 10 000; local hits use the palette's 0–1050 scale. */
  score: number;
  source: "exact" | "local" | "server";
  /** Where it is or what it belongs to ("in Simulated P3 line"), when the title alone repeats. */
  context?: string;
}

/** The mirrored types search covers (installed assets and commissionings are reached via their site). */
const SEARCHED: EntityType[] = ["part", "part_revision", "lot", "site", "ncr", "fault", "work_order", "location", "person"];

interface Doc {
  type: EntityType;
  id: string;
  code: string;
  title: string;
  status: string | null;
  context?: string;
  /** Lower-cased code, title and extra words (supplier lot, serial numbers, email). */
  hay: string;
  codeLc: string;
}

/** Extra words a record is found by (never "null" for a missing value). */
const extra = (type: EntityType, r: Record<string, unknown>): string[] => {
  const words = (...v: unknown[]) => v.filter((x): x is string | number => (typeof x === "string" && !!x) || typeof x === "number").map(String);
  if (type === "lot") return words(r.supplier_lot, r.supplier);
  if (type === "person") return words(r.email);
  if (type === "part") return words(r.description);
  return [];
};

/** A location's parent ("in Simulated P3 line"): seven "Rack slot B8L" rows differ only there. */
function contextOf(type: EntityType, r: Record<string, unknown>): string | undefined {
  if (type !== "location") return undefined;
  const p = mirror.row("locations", typeof r.parent_id === "string" ? r.parent_id : null) as { name?: string; code?: string } | null;
  return p ? `in ${p.name || p.code}` : undefined;
}

function docsOf(type: EntityType): Doc[] {
  const t = ENTITIES[type].mirror as MirrorType;
  return mirror.rows(t).map((row: Row) => {
    const d = describe(type, row);
    const r = row as unknown as Record<string, unknown>;
    // The human title (part name, "kit for P3 #0088") leads; the old title words stay searchable.
    const human = recordTitle(type, row, {}, titleContext(type, row));
    const title = human && human !== d.code ? human : d.title;
    const context = contextOf(type, r);
    const hay = [d.code, title, d.title, context ?? "", ...extra(type, r)].join(" ").toLowerCase();
    return { type, id: row.id, code: d.code, title, status: d.status, context, hay, codeLc: d.code.toLowerCase() };
  });
}

/** Per-type docs, rebuilt lazily when that type's mirror version moves. */
const cache = new Map<EntityType, { v: number; docs: Doc[] }>();
function docs(type: EntityType): Doc[] {
  const t = ENTITIES[type].mirror as MirrorType;
  const v = mirror.version(t);
  const hit = cache.get(type);
  if (hit && hit.v === v && v > 0) return hit.docs;
  const fresh = { v, docs: docsOf(type) };
  cache.set(type, fresh);
  return fresh.docs;
}

/** A code match beats a word match beats a match inside a word. */
function rank(d: Doc, q: string): number {
  if (d.codeLc === q) return 1050;
  if (d.codeLc.startsWith(q)) return 1000 - (d.codeLc.length - q.length);
  const at = d.hay.indexOf(q);
  if (at < 0) return 0;
  const word = at === 0 || /[\s\-_/·]/.test(d.hay[at - 1]);
  return (word ? 800 : 600) - Math.min(at, 200);
}

/** Up to `limit` mirror records matching every word of `query`. */
export function searchLocal(query: string, limit = 12): RecordHit[] {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (!words.length || words.join("").length < 2) return [];
  const out: RecordHit[] = [];
  for (const type of SEARCHED)
    for (const d of docs(type)) {
      let s = 0;
      for (const w of words) {
        const r = rank(d, w);
        if (!r) {
          s = 0;
          break;
        }
        s += r;
      }
      if (s) out.push({ type, id: d.id, code: d.code, title: d.title, status: d.status, context: d.context, score: s / words.length, source: "local" });
    }
  return out.sort((a, b) => b.score - a.score || a.code.localeCompare(b.code)).slice(0, limit);
}

/** Forget the local index (tests). */
export const resetSearchIndex = () => cache.clear();

interface ServerHit {
  kind: string;
  id: string;
  code: string;
  title: string;
  score?: number;
}
interface Resolve {
  outcome: "exact" | "ambiguous" | "none";
  entity?: ServerHit;
  candidates?: ServerHit[];
}

const looksLikeCode = (q: string) => /^[A-Za-z0-9][A-Za-z0-9._/:-]{2,}$/.test(q);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A server hit in the finder's shape. A title that only repeats the code is dropped; a code that is
 * a UUID (documents) gives way to the title, so no hit is ever labelled by its id.
 */
function fromServer(h: ServerHit, source: RecordHit["source"], score: number): RecordHit | null {
  const type = entityTypeOf(h.kind);
  if (!type) return null;
  const uuid = UUID.test(h.code ?? "");
  const code = uuid ? (h.title || ENTITIES[type].label) : h.code;
  // The server titles units and lots by their code: a unit reads as people say it ("P3 #0088", "Black box ·
  // P3 #0088"), a mirrored record by its title; the code stays the second line.
  const named = h.title === h.code || !h.title ? (type === "serial" ? unitName(h.code, { distinct: true }) : mirroredTitle(type, h.id) ?? "") : h.title;
  const title = uuid || named === h.code ? "" : displayName(named) || named;
  // The mirror knows its status, so an exact or server hit still reads "Unit · Operating".
  const table = ENTITIES[type].mirror;
  const status = table ? describe(type, mirror.row(table as MirrorType, h.id) as Row | null).status : null;
  return { type, id: h.id, code, title, status, score, source };
}

/** Exact first, then local (instant), then server hits not already shown. */
export function mergeHits(local: RecordHit[], server: ServerHit[] | undefined, resolved: Resolve | undefined, limit = 12): RecordHit[] {
  const seen = new Set<string>();
  const out: RecordHit[] = [];
  const add = (h: RecordHit | null) => {
    if (!h || seen.has(`${h.type}:${h.id}`)) return;
    seen.add(`${h.type}:${h.id}`);
    out.push(h);
  };
  if (resolved?.outcome === "exact" && resolved.entity) {
    // The exact answer keeps the local hit's words (title, status, place) when the mirror has it.
    const hit = fromServer(resolved.entity, "exact", 10_000);
    const mine = hit && local.find((l) => l.type === hit.type && l.id === hit.id);
    add(hit && mine ? { ...mine, score: hit.score, source: "exact" } : hit);
  }
  local.forEach(add);
  (server ?? []).forEach((h, i) => add(fromServer(h, "server", 500 - i)));
  return out.slice(0, limit);
}

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export interface RecordSearch {
  hits: RecordHit[];
  /** The server part is still coming. */
  searching: boolean;
}

/** "P3 #0088", "#88", "p3 0088" → "0088": a unit's name searches by its serial number's tail. */
export function unitQuery(q: string): string | null {
  const m = q.trim().match(/^(?:p3\s*)?#\s*(\d{1,4})$|^p3\s+(\d{1,4})$/i);
  const n = m?.[1] ?? m?.[2];
  return n ? n.padStart(4, "0") : null;
}

/** "P3 #0088" → every top-level unit with that number, named as people say it (with its run when they mix). */
function useNamedUnits(n: string | null, on: boolean): RecordHit[] {
  const [hits, setHits] = useState<{ n: string; hits: RecordHit[] } | null>(null);
  useEffect(() => {
    if (!n || !on) return;
    let live = true;
    unitsNumbered(n)
      .then((rows) => {
        if (!live) return;
        const name = unitLabeller(rows.map((r) => r.serial_no));
        setHits({ n, hits: rows.map((r, i) => ({ type: "serial", id: r.serial_id, code: r.serial_no, title: name(r.serial_no), status: r.status, score: 9_000 - i, source: "server" })) });
      })
      .catch(() => live && setHits({ n, hits: [] }));
    return () => {
      live = false;
    };
  }, [n, on]);
  return n && hits?.n === n ? hits.hits : [];
}

/** Records for a query: local at once, server after a short pause. Empty until 2+ characters. */
export function useRecordSearch(query: string, limit = 12): RecordSearch {
  const signedIn = useOsStatus().signedIn;
  const typed = query.trim();
  const unitNo = unitQuery(typed);
  const named = useNamedUnits(unitNo, signedIn);
  const q = unitNo ?? typed;
  const local = useMemo(() => (signedIn ? searchLocal(q, limit) : []), [q, limit, signedIn]);
  const dq = useDebounced(q, 180);
  const on = signedIn && dq.length >= 2;
  const server = useQuery<{ items: ServerHit[] }>("/search", { q: dq, limit }, { enabled: on, types: ["search"], maxAgeMs: 30_000 });
  const resolve = useQuery<Resolve>("/resolve", { q: dq }, { enabled: on && looksLikeCode(dq), types: ["search"], maxAgeMs: 30_000 });
  const settled = dq === q;
  const hits = useMemo(
    // Test accounts ("Zztest Onboardqa", "Webhook Test") never show in a people list; their records still open by link.
    () => mergeHits([...named, ...local], settled ? server.data?.items : undefined, settled ? resolve.data : undefined, limit).filter((h) => h.type !== "person" || !(isTestAccount(h.code) || isTestAccount(h.title))),
    [named, local, server.data, resolve.data, settled, limit],
  );
  return { hits, searching: q.length >= 2 && (!settled || server.loading || resolve.loading) };
}
