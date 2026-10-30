// os.stat (one number from an endpoint or a collection) and os.list (records as a short, optionally grouped
// list) — CONTRACT §6.4. Collections aggregate the first page the host loads (up to `limit` rows).
import { useCollection, useEndpoint } from "@exowatt/omegastar-sdk";
import { useMemo, type ReactNode } from "react";
import { ErrorLine, KpiTiles, type Tone } from "../../ui/flow";
import { formatValue, humanize, type Format } from "./fields";
import { useNodeProps, type SectionProps } from "./types";

type Row = Record<string, unknown>;

interface Source {
  api: string;
  endpoint?: string;
  collection?: string;
  params?: Record<string, unknown>;
}

interface Rows {
  rows: Row[];
  /** A scalar the endpoint answered with (a number, or an object's fields). */
  scalar: unknown;
  more: boolean;
  loading: boolean;
  error: unknown;
  refresh(): void;
}

const MAX = 200;

function fromEndpoint(data: unknown): { rows: Row[]; scalar: unknown } {
  if (Array.isArray(data)) return { rows: data as Row[], scalar: null };
  if (data && typeof data === "object" && Array.isArray((data as { items?: unknown }).items)) return { rows: (data as { items: Row[] }).items, scalar: null };
  return { rows: [], scalar: data };
}

type RowsProps = { s: Source; limit: number; children(r: Rows): ReactNode };

function EndpointRows({ s, children }: RowsProps) {
  const e = useEndpoint<unknown>(s.api, s.endpoint!, s.params);
  return children({ ...fromEndpoint(e.data), more: false, loading: e.loading, error: e.error, refresh: e.refresh });
}

function CollectionRows({ s, limit, children }: RowsProps) {
  const c = useCollection<Row>(s.api, s.collection!, useMemo(() => ({ limit }), [limit]));
  return children({ rows: c.items, scalar: null, more: c.more, loading: c.loading, error: c.error, refresh: c.refresh });
}

/** The endpoint's or the collection's rows (each its own component: the hooks differ). */
function WithRows(p: RowsProps) {
  if (p.s.endpoint) return <EndpointRows {...p} />;
  if (p.s.collection) return <CollectionRows {...p} />;
  return <ErrorLine>Set an endpoint or a collection.</ErrorLine>;
}

const AGG = {
  count: (v: number[]) => v.length,
  sum: (v: number[]) => v.reduce((a, b) => a + b, 0),
  min: (v: number[]) => (v.length ? Math.min(...v) : null),
  max: (v: number[]) => (v.length ? Math.max(...v) : null),
};

export function aggregate(r: Pick<Rows, "rows" | "scalar">, field: string | undefined, agg: keyof typeof AGG = "count"): number | null {
  if (typeof r.scalar === "number") return r.scalar;
  if (r.scalar && typeof r.scalar === "object" && field) {
    const v = (r.scalar as Row)[field];
    return typeof v === "number" ? v : null;
  }
  if (agg === "count") return r.rows.length;
  const nums = r.rows.map((x) => Number(field ? x[field] : NaN)).filter(Number.isFinite);
  return AGG[agg](nums);
}

interface StatProps extends Source {
  field?: string;
  agg?: keyof typeof AGG;
  label: string;
  format?: Format;
  tone?: Tone;
}

export function OsStat(props: SectionProps) {
  const p = useNodeProps<StatProps>(props);
  return <WithRows s={p} limit={MAX}>{(r) => <Stat p={p} r={r} />}</WithRows>;
}

function Stat({ p, r }: { p: StatProps; r: Rows }) {
  if (r.error) return <ErrorLine error={r.error} what={p.label} onRetry={r.refresh} />;
  const n = r.loading && !r.rows.length && r.scalar === null ? null : aggregate(r, p.field, p.agg);
  const text = n === null ? null : `${formatValue(n, undefined, p.format ?? "number")}${r.more && (p.agg ?? "count") === "count" ? "+" : ""}`;
  return <KpiTiles label={p.label} items={[{ label: p.label, value: text, tone: p.tone }]} />;
}

interface ListProps extends Source {
  titleField: string;
  subtitleField?: string;
  groupBy?: string;
  limit?: number;
}

function groups(rows: Row[], by?: string): [string, Row[]][] {
  if (!by) return [["", rows]];
  const out = new Map<string, Row[]>();
  for (const r of rows) {
    const k = r[by] === null || r[by] === undefined ? "—" : String(r[by]);
    out.set(k, [...(out.get(k) ?? []), r]);
  }
  return [...out];
}

function Items({ rows, p }: { rows: Row[]; p: ListProps }) {
  return (
    <ul className="nc-list">
      {rows.map((r, i) => (
        <li key={String(r.id ?? i)} className="nc-list-item">
          <span className="nc-list-title">{formatValue(r[p.titleField])}</span>
          {p.subtitleField && <span className="nc-list-sub">{formatValue(r[p.subtitleField])}</span>}
        </li>
      ))}
    </ul>
  );
}

export function OsList(props: SectionProps) {
  const p = useNodeProps<ListProps>(props);
  const limit = Math.max(1, Math.min(Math.trunc(p.limit ?? 20), MAX));
  return <WithRows s={p} limit={limit}>{(r) => <List p={p} r={r} limit={limit} />}</WithRows>;
}

function List({ p, r, limit }: { p: ListProps; r: Rows; limit: number }) {
  if (r.error) return <ErrorLine error={r.error} what="this list" onRetry={r.refresh} />;
  if (r.loading && !r.rows.length) return <p className="muted" role="status">Loading…</p>;
  const rows = r.rows.slice(0, limit);
  if (!rows.length) return <p className="muted">Nothing here yet.</p>;
  return (
    <div className="nc-list-wrap">
      {groups(rows, p.groupBy).map(([k, items]) => (
        <section key={k} aria-label={k ? humanize(k) : undefined}>
          {k && <h3 className="nc-list-group">{humanize(k)}</h3>}
          <Items rows={items} p={p} />
        </section>
      ))}
    </div>
  );
}
