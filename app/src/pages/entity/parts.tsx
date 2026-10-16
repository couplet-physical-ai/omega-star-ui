// Building blocks of entity pages: the nav context (open another os.entity tab), chips that
// open entities, titled sections, compact reference tables and the key-field list.

import { createContext, useContext, type ReactNode } from "react";
import { useQuery, type Row } from "../../omega/data";
import { displayZone } from "../../omega/replay/clock";
import { describe, ENTITIES, toneOf, words, type EntityType } from "./kinds";
import { useEntity } from "./useEntity";

export type OpenEntity = (type: EntityType, id: string) => void;
/** `openUnit`: the serial's live EMS view (deploy.unit); `openTransit`: a shipment on deploy.transit. */
export const EntityNav = createContext<{
  open: OpenEntity;
  openUrl(url: string, title?: string): void;
  openUnit?(serialId: string): void;
  openTransit?(shipmentId: string): void;
}>({ open: () => {}, openUrl: () => {} });
export const useEntityNav = () => useContext(EntityNav);

export function KindIcon({ type, size = 14 }: { type: EntityType; size?: number }) {
  const I = ENTITIES[type].icon;
  return <I size={size} strokeWidth={1.75} aria-hidden />;
}

export function StatusPill({ status, label }: { status: string | null | undefined; label?: string }) {
  if (!status) return null;
  return <span className={`pill ${toneOf(status)}`}>{label ?? words(status)}</span>;
}

/** A clickable reference to another entity; its label comes from the mirror or one cached GET. */
export function EntityChip({ type, id, label, sub }: { type: EntityType; id: string | null | undefined; label?: string; sub?: string }) {
  const nav = useEntityNav();
  if (!id) return <span className="muted">—</span>;
  return (
    <button type="button" className="ent-chip" onClick={() => nav.open(type, id)} title={`Open ${ENTITIES[type].label.toLowerCase()}`}>
      <KindIcon type={type} size={13} />
      {label ? <span className="ent-chip-code">{label}</span> : <ChipLabel type={type} id={id} />}
      {sub && <span className="ent-chip-sub">{sub}</span>}
    </button>
  );
}

function ChipLabel({ type, id }: { type: EntityType; id: string }) {
  const { row } = useEntity(type, id);
  const d = describe(type, row);
  return <span className="ent-chip-code">{d.code || `${ENTITIES[type].label} ${id.slice(-5)}`}</span>;
}

/** A serial's chip label without fetching when the caller already knows the number. */
export const SerialChip = ({ id, no }: { id: string | null; no?: string | null }) => <EntityChip type="serial" id={id} label={no ?? undefined} />;

export function Section({ title, count, children, aside }: { title: string; count?: number; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="ent-section" aria-label={title}>
      <header>
        <h2>{title}</h2>
        {count !== undefined && <span className="ent-count">{count}</span>}
        <span className="spacer" />
        {aside}
      </header>
      {children}
    </section>
  );
}

export interface Col<T> {
  label: string;
  cell(r: T): ReactNode;
  num?: boolean;
}

const LIMIT = 200;

/** A compact table of related rows (first 200; the count says how many there are). */
export function RefTable<T extends Row>({ rows, cols, empty }: { rows: readonly T[]; cols: Col<T>[]; empty: string }) {
  if (!rows.length) return <p className="ent-empty">{empty}</p>;
  return (
    <div className="ent-table-wrap">
      <table className="table ent-table">
        <thead>
          <tr>{cols.map((c) => <th key={c.label} className={c.num ? "num" : undefined}>{c.label}</th>)}</tr>
        </thead>
        <tbody>
          {rows.slice(0, LIMIT).map((r) => (
            <tr key={r.id}>{cols.map((c) => <td key={c.label} className={c.num ? "num" : undefined}>{c.cell(r)}</td>)}</tr>
          ))}
        </tbody>
      </table>
      {rows.length > LIMIT && <p className="ent-more">Showing {LIMIT} of {rows.length.toLocaleString()}</p>}
    </div>
  );
}

export type Field = [label: string, value: ReactNode];

/** Key facts as a two-column list; empty values show a dash. */
export function Fields({ fields }: { fields: Field[] }) {
  return (
    <dl className="ent-fields">
      {fields.map(([k, v]) => (
        <div key={k} className="ent-field">
          <dt>{k}</dt>
          <dd>{v === null || v === undefined || v === "" ? <span className="muted">—</span> : v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A server list (on demand), shown as a table with the usual empty/loading/error states. */
export function QueryTable<T extends Row>({ path, params, cols, empty, types }: { path: string; params?: Record<string, string | number>; cols: Col<T>[]; empty: string; types?: string[] }) {
  const q = useQuery<{ items: T[] }>(path, params, { types });
  if (!q.data && q.loading) return <div className="ent-loading" aria-busy="true" />;
  if (!q.data && q.error) return <p className="ent-empty bad">Couldn't load: {q.error.message}</p>;
  return <RefTable rows={q.data?.items ?? []} cols={cols} empty={empty} />;
}

const dateFmt: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", year: "numeric" };
const timeFmt: Intl.DateTimeFormatOptions = { ...dateFmt, hour: "2-digit", minute: "2-digit" };

/** "Oct 14, 2026" (or with the time). */
export function when(iso: unknown, withTime = false): string {
  if (typeof iso !== "string" || !iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString([], { ...(withTime ? timeFmt : dateFmt), timeZone: displayZone() });
}

/** "3 h ago", "2 d ago", else the date. */
export function ago(iso: string, now = Date.now()): string {
  const s = Math.round((now - new Date(iso).getTime()) / 1000);
  if (Number.isNaN(s)) return iso;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return s < 7 * 86400 ? `${Math.floor(s / 86400)} d ago` : when(iso);
}

export const qty = (n: unknown) => (typeof n === "number" ? n.toLocaleString([], { maximumFractionDigits: 3 }) : String(n ?? ""));
