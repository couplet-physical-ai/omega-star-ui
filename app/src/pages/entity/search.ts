// Record search for the palette and the record finder: instant local hits from the mirror
// (codes, titles, serial numbers), merged with the server's /search and, for anything that
// looks like a code or a scanned barcode, /resolve's exact answer.

import { useEffect, useMemo, useState } from "react";
import { mirror, useOsStatus, useQuery, type MirrorType, type Row } from "../../omega/data";
import { describe, ENTITIES, entityTypeOf, type EntityType } from "./kinds";

export interface RecordHit {
  type: EntityType;
  id: string;
  code: string;
  title: string;
  status: string | null;
  /** Higher first. Exact resolves are 10 000; local hits use the palette's 0–1050 scale. */
  score: number;
  source: "exact" | "local" | "server";
}

/** The mirrored types search covers (installed assets and commissionings are reached via their site). */
const SEARCHED: EntityType[] = ["part", "part_revision", "lot", "site", "ncr", "fault", "work_order", "location", "person"];

interface Doc {
  type: EntityType;
  id: string;
  code: string;
  title: string;
  status: string | null;
  /** Lower-cased code, title and extra words (supplier lot, serial numbers, email). */
  hay: string;
  codeLc: string;
}

const extra = (type: EntityType, r: Record<string, unknown>): string[] => {
  if (type === "lot") return [r.supplier_lot, r.supplier].map(String);
  if (type === "person") return [String(r.email ?? "")];
  if (type === "part") return [String(r.description ?? "")];
  return [];
};

function docsOf(type: EntityType): Doc[] {
  const t = ENTITIES[type].mirror as MirrorType;
  return mirror.rows(t).map((row: Row) => {
    const d = describe(type, row);
    const hay = [d.code, d.title, ...extra(type, row as unknown as Record<string, unknown>)].join(" ").toLowerCase();
    return { type, id: row.id, code: d.code, title: d.title, status: d.status, hay, codeLc: d.code.toLowerCase() };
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
      if (s) out.push({ type, id: d.id, code: d.code, title: d.title, status: d.status, score: s / words.length, source: "local" });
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

function fromServer(h: ServerHit, source: RecordHit["source"], score: number): RecordHit | null {
  const type = entityTypeOf(h.kind);
  return type ? { type, id: h.id, code: h.code, title: h.title, status: null, score, source } : null;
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
  if (resolved?.outcome === "exact" && resolved.entity) add(fromServer(resolved.entity, "exact", 10_000));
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

/** Records for a query: local at once, server after a short pause. Empty until 2+ characters. */
export function useRecordSearch(query: string, limit = 12): RecordSearch {
  const signedIn = useOsStatus().signedIn;
  const q = query.trim();
  const local = useMemo(() => (signedIn ? searchLocal(q, limit) : []), [q, limit, signedIn]);
  const dq = useDebounced(q, 180);
  const on = signedIn && dq.length >= 2;
  const server = useQuery<{ items: ServerHit[] }>("/search", { q: dq, limit }, { enabled: on, types: ["search"], maxAgeMs: 30_000 });
  const resolve = useQuery<Resolve>("/resolve", { q: dq }, { enabled: on && looksLikeCode(dq), types: ["search"], maxAgeMs: 30_000 });
  const settled = dq === q;
  const hits = useMemo(
    () => mergeHits(local, settled ? server.data?.items : undefined, settled ? resolve.data : undefined, limit),
    [local, server.data, resolve.data, settled, limit],
  );
  return { hits, searching: q.length >= 2 && (!settled || server.loading || resolve.loading) };
}
