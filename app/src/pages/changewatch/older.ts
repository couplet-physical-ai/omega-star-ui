// Changes older than the live window, fetched a page at a time (GET /changewatch?before=) for each set of
// server filters, so "Load older" reaches all of history and a People filter finds people's changes even
// when the newest few hundred were all simulations. The page shows the window plus these, deduped by seq.

import { data } from "../../omega/data";
import { listQuery, parsePage, type ActorKind, type ChangeEvent, type ChangeFilters, type ChangePage } from "../../omega/changewatch/types";
import type { ViewFilters } from "./model";
import { AREA_TYPES } from "./area";

export const PAGE = 200;
/** Older changes kept per filter set (the oldest beyond this are dropped). */
export const OLDER_CAP = 20_000;

export interface OlderState {
  /** Newest first; every one was older than the window when it came. */
  items: readonly ChangeEvent[];
  /** The next page's `before`, or null before the first page. */
  cursor: number | null;
  /** The server has more below `cursor`. */
  more: boolean;
  loading: boolean;
  error: string | null;
  pages: number;
}

export const NO_OLDER: OlderState = { items: [], cursor: null, more: true, loading: false, error: null, pages: 0 };

export type FetchPage = (q: Record<string, string | number>) => Promise<ChangePage>;

/** Omegastar's history, one page. */
export const fetchPage: FetchPage = async (q) => parsePage(await data.query("/changewatch", q, { networkOnly: true }));

const EVERYONE: readonly ActorKind[] = ["person", "agent", "sim", "llm", "system"];

function actorKinds(f: ViewFilters): ActorKind[] | null {
  const kinds = new Set<ActorKind>(f.actors.size ? f.actors : EVERYONE);
  // People's changes include an app or AI agent acting for them (isHuman); the rest is filtered here, exactly.
  if (f.who === "humans") for (const k of EVERYONE) if (k !== "person" && k !== "llm" && k !== "agent") kinds.delete(k);
  if (f.who === "agents") kinds.delete("person");
  if (f.who === "sims") for (const k of EVERYONE) if (k !== "sim") kinds.delete(k);
  if (f.hideSims) kinds.delete("sim");
  return kinds.size < EVERYONE.length ? EVERYONE.filter((k) => kinds.has(k)) : null;
}

/** What the server can filter (it narrows the pages); everything is filtered again here, exactly. */
export function serverFilters(f: ViewFilters): ChangeFilters {
  const out: ChangeFilters = {};
  // An area is its record types (a picked type outside the area matches nothing, so the area wins).
  const area = f.area ? AREA_TYPES[f.area] : null;
  const types = area ? (f.types.size ? [...f.types].filter((t) => area.includes(t)) : [...area]) : [...f.types];
  if (types.length) out.entity_type = types.sort();
  else if (area) out.entity_type = [...area].sort();
  if (f.ops.size) out.op = [...f.ops].sort();
  const kinds = actorKinds(f);
  if (kinds?.length) out.actor_kind = kinds;
  // The server matches one substring: the longest word (the rest, and the scenario, are checked here).
  const words = f.q.trim().split(/\s+/).filter(Boolean).sort((a, b) => b.length - a.length);
  const q = words[0] ?? f.scenario ?? "";
  if (q) out.q = q;
  return out;
}

export const keyOf = (f: ChangeFilters) => JSON.stringify(f);

export class OlderPages {
  private by = new Map<string, OlderState>();
  private subs = new Set<() => void>();
  private v = 0;

  constructor(private fetch: FetchPage = fetchPage) {}

  subscribe = (fn: () => void) => {
    this.subs.add(fn);
    return () => void this.subs.delete(fn);
  };

  version = () => this.v;

  /** One page as asked (the gap filler uses `after`). */
  page(q: Record<string, string | number>): Promise<ChangePage> {
    return this.fetch(q);
  }

  get(key: string): OlderState {
    return this.by.get(key) ?? NO_OLDER;
  }

  private set(key: string, st: OlderState) {
    this.by.set(key, st);
    this.v++;
    for (const f of this.subs) f();
  }

  /** One more page below min(`from`, the last cursor) for these filters; resolves to how many came. */
  async load(filters: ChangeFilters, from: number | null): Promise<number> {
    const key = keyOf(filters);
    const st = this.get(key);
    if (st.loading || (!st.more && st.cursor !== null)) return 0;
    const before = st.cursor === null ? from : from === null ? st.cursor : Math.min(st.cursor, from);
    this.set(key, { ...st, loading: true, error: null });
    try {
      const page = await this.fetch(listQuery({ ...filters, before, limit: PAGE }));
      const now = this.get(key);
      const seen = new Set(now.items.map((e) => e.seq));
      const fresh = page.items.filter((e) => !seen.has(e.seq) && (before === null || e.seq < before)).sort((a, b) => b.seq - a.seq);
      const low = fresh.length ? fresh[fresh.length - 1].seq : before;
      const cursor = page.cursor ?? low ?? null;
      const items = [...now.items, ...fresh].slice(0, OLDER_CAP);
      this.set(key, { items, cursor, more: page.more && cursor !== null && cursor > 0, loading: false, error: null, pages: now.pages + 1 });
      return fresh.length;
    } catch (e) {
      this.set(key, { ...this.get(key), loading: false, error: e instanceof Error ? e.message : String(e) });
      return 0;
    }
  }
}
