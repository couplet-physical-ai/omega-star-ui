// The picker's data: GET /journeys (top-level P3s with where each is, true counts per status, keyset
// paging). A server without that route gets the same rows assembled from /parts and /serials (P3 parts
// only, so sub-units never show), with counts marked "at least" when a list was cut short.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { data, OsError, type Page, type Part, type Serial } from "../../../omega/data";
import { isSimulated } from "../../../ui/human";
import type { Journey, JourneyUnitPage, JourneyUnitRow, LooseUnit } from "./types";

export type SimFilter = "" | "hide" | "only";
export interface UnitFilter {
  status: string;
  q: string;
  sim: SimFilter;
}

export interface Units {
  rows: JourneyUnitRow[];
  counts: Record<string, number>;
  total: number;
  more: boolean;
  /** Counts are lower bounds (an older server; a list was longer than one read). */
  approx: boolean;
  loading: boolean;
  error: unknown;
  loadMore(): void;
  retry(): void;
}

export const PAGE = 25;
const OPTS = { maxAgeMs: 5000 };
/** This server has no /journeys (learned once per window). */
let legacy = false;

const isPage = (d: unknown): d is JourneyUnitPage => !!d && Array.isArray((d as JourneyUnitPage).items) && Array.isArray((d as JourneyUnitPage).counts);

/** One page from the server; null when the route doesn't exist here. */
export async function journeysPage(f: UnitFilter, cursor: string | null, limit = PAGE): Promise<JourneyUnitPage | null> {
  if (legacy) return null;
  try {
    const d = await data.query<JourneyUnitPage>("/journeys", { status: f.status || undefined, q: f.q.trim() || undefined, sim: f.sim || undefined, limit, cursor: cursor ?? undefined }, OPTS);
    if (isPage(d)) return d;
  } catch (e) {
    if (!(e instanceof OsError && e.status === 404)) throw e;
  }
  legacy = true;
  return null;
}

// ---------- the older-server fallback ----------

const P3_PART = (p: Pick<Part, "part_number" | "name" | "attrs">) =>
  p.attrs?.unit_kind === "p3" || /(^|-)P3(-UNIT)?$/i.test(p.part_number) || /^P3 (unit|assembly)/i.test(p.name);

async function all<T>(path: string, q: Record<string, string | number>, pages = 5): Promise<{ items: T[]; cut: boolean }> {
  const items: T[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < pages; i++) {
    const page: Page<T> = await data.query<Page<T>>(path, { ...q, limit: 200, cursor: cursor ?? undefined }, OPTS);
    items.push(...page.items);
    cursor = page.next_cursor;
    if (!cursor) return { items, cut: false };
  }
  return { items, cut: true };
}

/** Every top-level P3 from /parts + /serials (P3 parts are never fitted into another unit). */
export async function legacyUnits(): Promise<{ rows: JourneyUnitRow[]; cut: boolean }> {
  const parts = (await all<Part>("/parts", {})).items.filter(P3_PART);
  const lists = await Promise.all(parts.map((p) => all<Serial>("/serials", { part_id: p.id })));
  const rows = lists.flatMap((l, i) =>
    l.items.map((s): JourneyUnitRow => {
      const p = parts[i];
      const scenario = (s.attrs?.scenario ?? p.attrs?.scenario ?? null) as string | null;
      return {
        serial_id: s.id, serial_no: s.serial_no, part_number: p.part_number, part_name: p.name, status: s.status,
        journey_status: s.status === "shipped" ? "in_transit" : s.status, simulated: isSimulated(s) || isSimulated(p), scenario,
        site_id: null, site_code: null, site_name: null, slot_code: null, place: null, last_at: s.updated_at,
      };
    }),
  );
  return { rows: rows.sort((a, b) => (a.serial_id < b.serial_id ? 1 : -1)), cut: lists.some((l) => l.cut) };
}

let legacyCache: Promise<{ rows: JourneyUnitRow[]; cut: boolean }> | null = null;
const legacyOnce = () => (legacyCache ??= legacyUnits().catch((e) => ((legacyCache = null), Promise.reject(e))));

/**
 * Top-level P3 units whose number is `n` ("0088" → X04R1-P3-SIM-0088, LIVE2-P3-SIM-0088 …): the Finder's
 * name search ("P3 #0088"). Serial search on the server matches code prefixes only; /journeys matches inside.
 */
export async function unitsNumbered(n: string, limit = 8): Promise<JourneyUnitRow[]> {
  const f: UnitFilter = { status: "", q: n, sim: "" };
  const page = await journeysPage(f, null, 50);
  const rows = page ? page.items : filterRows((await legacyOnce()).rows, f).rows;
  const tail = new RegExp(`(?:^|\\D)0*${Number(n)}$`);
  return rows.filter((r) => tail.test(r.serial_no)).slice(0, limit);
}

/**
 * A unit that hasn't started its build can still have parts built for it: the lens panels of
 * LIVE4-P3-SIM-0001 exist (LIVE4-P3-SIM-0001-LENS-1…3) before anything is fitted. One /serials read per
 * unfilled BOM line, kept to serial numbers under this unit's.
 */
export async function looseUnits(j: Pick<Journey, "serial_no" | "bom">): Promise<LooseUnit[]> {
  const lines = (j.bom ?? []).filter((l): l is typeof l & { part_id: string } => l.parent_serial_no === j.serial_no && !l.fills?.length && !!l.part_id);
  const prefix = `${j.serial_no}-`;
  const lists = await Promise.all(lines.map((l) => all<Serial>("/serials", { part_id: l.part_id }, 2).then((r) => r.items.map((s) => ({ s, l })))));
  return lists.flat()
    // Only parts with work done: a sub-unit that is itself still planned isn't built.
    .filter(({ s }) => s.serial_no.startsWith(prefix) && s.status !== "planned")
    .map(({ s, l }) => ({ serial_id: s.id, serial_no: s.serial_no, status: s.status, part_id: l.part_id, part_name: l.part_name }))
    .sort((a, b) => a.serial_no.localeCompare(b.serial_no, "en", { numeric: true }));
}

/** The journey with its loose parts (planned units only); the journey as it is until they're known. */
export function useWithLoose(j: Journey): Journey {
  const [loose, setLoose] = useState<{ id: string; rows: LooseUnit[] } | null>(null);
  const ask = j.journey_status === "planned" && !!j.bom?.some((l) => l.parent_serial_no === j.serial_no && !l.fills?.length);
  useEffect(() => {
    if (!ask) return;
    let live = true;
    looseUnits(j).then((rows) => live && setLoose({ id: j.serial_id, rows })).catch(() => {});
    return () => {
      live = false;
    };
    // The lookup depends on the unit and its BOM only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ask, j.serial_id, j.bom]);
  return useMemo(() => (ask && loose?.id === j.serial_id && loose.rows.length ? { ...j, loose: loose.rows } : j), [ask, j, loose]);
}

/** Forget what this window learned about the server (tests; a sign-in to another server). */
export function forgetServer() {
  legacy = false;
  legacyCache = null;
}

export function filterRows(rows: readonly JourneyUnitRow[], f: UnitFilter) {
  const q = f.q.trim().toLowerCase();
  const match = rows.filter((r) => (!q || [r.serial_no, r.site_code, r.site_name, r.slot_code].some((x) => x?.toLowerCase().includes(q))) && (f.sim !== "hide" || !r.simulated) && (f.sim !== "only" || r.simulated));
  const counts: Record<string, number> = {};
  for (const r of match) counts[r.journey_status] = (counts[r.journey_status] ?? 0) + 1;
  return { rows: f.status ? match.filter((r) => r.journey_status === f.status) : match, counts, total: match.length };
}

// ---------- the hook ----------

interface State {
  rows: JourneyUnitRow[];
  counts: Record<string, number>;
  total: number;
  cursor: string | null;
  approx: boolean;
  /** Fallback: every matching row; `rows` is the shown slice. */
  pool: JourneyUnitRow[] | null;
}
const EMPTY: State = { rows: [], counts: {}, total: 0, cursor: null, approx: false, pool: null };

/** The picker's list for one filter: first page on change, "Show more" appends. */
export function useUnits(f: UnitFilter): Units {
  const [s, setS] = useState<State>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [nonce, setNonce] = useState(0);
  const run = useRef(0);
  const key = `${f.status}|${f.q.trim()}|${f.sim}`;
  useEffect(() => {
    const id = ++run.current;
    setLoading(true);
    setError(null);
    void (async () => {
      try {
        const page = await journeysPage(f, null);
        if (id !== run.current) return;
        if (page) {
          const counts = Object.fromEntries(page.counts.map((c) => [c.status, c.count]));
          setS({ rows: page.items, counts, total: page.total, cursor: page.next_cursor, approx: false, pool: null });
        } else {
          const { rows, cut } = await legacyOnce();
          if (id !== run.current) return;
          const m = filterRows(rows, f);
          setS({ rows: m.rows.slice(0, PAGE), counts: m.counts, total: m.total, cursor: null, approx: cut, pool: m.rows });
        }
      } catch (e) {
        if (id === run.current) setError(e);
      } finally {
        if (id === run.current) setLoading(false);
      }
    })();
    // f is captured by its key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, nonce]);

  const loadMore = useCallback(() => {
    if (s.pool) return setS((x) => ({ ...x, rows: x.pool!.slice(0, x.rows.length + PAGE) }));
    if (!s.cursor) return;
    const id = run.current;
    setLoading(true);
    journeysPage(f, s.cursor)
      .then((page) => id === run.current && page && setS((x) => ({ ...x, rows: [...x.rows, ...page.items], cursor: page.next_cursor })))
      .catch((e) => id === run.current && setError(e))
      .finally(() => id === run.current && setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.cursor, s.pool, key]);

  const more = s.pool ? s.rows.length < s.pool.length : !!s.cursor;
  return { rows: s.rows, counts: s.counts, total: s.total, more, approx: s.approx, loading, error, loadMore, retry: () => setNonce((n) => n + 1) };
}

// ---------- finding one ----------

export interface Candidate {
  id: string;
  code: string;
}

interface Resolved {
  outcome: "exact" | "ambiguous" | "none" | string;
  entity?: { kind: string; id: string; code: string };
  candidates?: { kind: string; id: string; code: string }[];
}

const SUB_UNIT = /-(BB|LENS-\d+|SA-[A-Z]+)$/;

/** GET /resolve: the exact serial when there is one, else up to `n` top-level serials that look like it. */
/** Trigram similarity (pg_trgm's: words padded, set overlap), 0–1. */
export function similarity(a: string, b: string): number {
  const grams = (s: string) => {
    const out = new Set<string>();
    for (const w of s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)) {
      const p = `  ${w} `;
      for (let i = 0; i + 3 <= p.length; i++) out.add(p.slice(i, i + 3));
    }
    return out;
  };
  const x = grams(a);
  const y = grams(b);
  let both = 0;
  for (const g of x) if (y.has(g)) both++;
  const all = x.size + y.size - both;
  return all ? both / all : 0;
}
/** "Did you mean" only for a near miss: "NOPE-0000" suggests nothing, "P3-QRSIM-001" suggests P3-QRSIM-0001. */
const NEAR = 0.3;

export async function resolveSerial(q: string, n = 3): Promise<{ exact: Candidate | null; candidates: Candidate[] }> {
  const r = await data.query<Resolved>("/resolve", { q: q.trim() }, OPTS);
  const exact = r.outcome === "exact" && r.entity?.kind === "serial" ? { id: r.entity.id, code: r.entity.code } : null;
  const candidates = (r.candidates ?? [])
    .filter((c) => c.kind === "serial" && !SUB_UNIT.test(c.code) && similarity(q.trim(), c.code) >= NEAR)
    .slice(0, n).map((c) => ({ id: c.id, code: c.code }));
  return { exact, candidates };
}
