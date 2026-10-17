// Building blocks of entity pages: the nav context (open another os.entity tab), chips that
// open entities, titled sections, compact reference tables and the key-field list.

import { createContext, useContext, useState, type ReactNode } from "react";
import type { PageRef } from "../../omega";
import { mirror, useQuery, type Row } from "../../omega/data";
import { displayZone } from "../../omega/replay/clock";
import { cellTime, displayName, explainCode, isFuture, middle, Status, unitName } from "../../ui/human";
import { mirroredTitle } from "./frame/title";
import { describe, ENTITIES, type EntityType } from "./kinds";
import { useEntity } from "./useEntity";

export type OpenEntity = (type: EntityType, id: string) => void;
/** `openUnit`: the serial's live EMS view (deploy.unit); `openTransit`: a shipment on deploy.transit. */
export const EntityNav = createContext<{
  open: OpenEntity;
  openUrl(url: string, title?: string): void;
  openUnit?(serialId: string): void;
  openTransit?(shipmentId: string): void;
  /** Any page as a child tab (a type module's nextStep). */
  openPage?(page: PageRef): void;
}>({ open: () => {}, openUrl: () => {} });
export const useEntityNav = () => useContext(EntityNav);

export function KindIcon({ type, size = 14 }: { type: EntityType; size?: number }) {
  const I = ENTITIES[type].icon;
  return <I size={size} strokeWidth={1.75} aria-hidden />;
}

/** A status in the glossary's words and tone (the kit's Status); `entity` picks the record type's labels. */
export function StatusPill({ status, label, entity }: { status: string | null | undefined; label?: string; entity?: string }) {
  if (!status) return null;
  return <Status entity={entity ?? null} value={status} label={label} />;
}

/** Long codes keep their distinguishing tail in chips ("X04R1-…-0058-00A4"); the full code is in the tooltip. */
export const chipCode = (code: string, max = 24) => (code.length > max && !/\s/.test(code) ? middle(code, max) : code);

/** Parts and locations read by name; their codes go to the tooltip (and a muted sub for parts). */
function nameFirst(type: EntityType, row: Row | null): { label: string; sub?: string; code: string } | null {
  const r = row as { name?: string; code?: string; part_number?: string } | null;
  if (!r?.name) return null;
  const name = displayName(r.name) || r.name;
  if (type === "location") return { label: name, code: r.code ?? "" };
  if (type === "part") return { label: name, code: r.part_number ?? "" };
  if (type === "site" || type === "person") return { label: name, code: r.code ?? "" };
  return null;
}

/**
 * A clickable reference to another entity; its label comes from the mirror or one cached GET. Parts,
 * locations, sites and people show their name (`code` = also show the part number as a muted sub).
 */
/**
 * A label as people read it: a unit's serial number as "P3 #0001" (with its run when `distinct`), a name
 * without its "(sim)" tail (the badge says that once); other codes as they are.
 */
export function chipLabel(type: EntityType, label: string, distinct = false): string {
  if (type === "serial" && explainCode(label)?.kind === "serial") return unitName(label, { distinct });
  return /\s/.test(label) ? displayName(label) || label : label;
}

/** Unit names for a list: plain "P3 #0001" unless two units would read the same, then each with its run. */
export function unitLabeller(codes: readonly (string | null | undefined)[]): (code: string | null | undefined) => string {
  const plain = codes.filter((c): c is string => !!c).map((c) => unitName(c));
  const distinct = new Set(plain).size < plain.length;
  return (c) => (c ? unitName(c, { distinct }) : "");
}

export function EntityChip({ type, id, label, sub, code, title, distinct }: { type: EntityType; id: string | null | undefined; label?: string; sub?: string; code?: boolean; title?: string; distinct?: boolean }) {
  const nav = useEntityNav();
  if (!id) return <span className="muted">—</span>;
  const kind = ENTITIES[type].label.toLowerCase();
  const text = label ? chipCode(chipLabel(type, label, distinct)) : null;
  return (
    <button type="button" className="ent-chip" onClick={() => nav.open(type, id)} title={title ?? (label && text !== label ? `${label} · open ${kind}` : `Open ${kind}`)} aria-label={label ? `Open ${kind} ${label}` : undefined}>
      <KindIcon type={type} size={13} />
      {text ? <span className="ent-chip-code">{text}</span> : <ChipLabel type={type} id={id} withCode={code} distinct={distinct} />}
      {sub && <span className="ent-chip-sub">{sub}</span>}
    </button>
  );
}

function ChipLabel({ type, id, withCode, distinct }: { type: EntityType; id: string; withCode?: boolean; distinct?: boolean }) {
  const { row } = useEntity(type, id);
  const n = nameFirst(type, row);
  if (n) {
    return (
      <>
        <span className="ent-chip-code" title={n.code || undefined}>{n.label}</span>
        {withCode && n.code && n.code !== n.label && <span className="ent-chip-sub mono">{chipCode(n.code, 22)}</span>}
      </>
    );
  }
  const d = describe(type, row);
  const code = d.code || `${ENTITIES[type].label} ${id.slice(-5)}`;
  // Mirrored records read by their title ("Build of P3 #0001", "Frame + brackets kit for P3 #0006"); the code goes to the tooltip.
  const titled = TITLED.has(type) ? mirroredTitle(type, id) : null;
  if (titled) return <span className="ent-chip-code" title={code}>{titled}</span>;
  // A unit reads by its name ("P3 #0094"), the serial number on hover, in every table's Unit column.
  const unit = type === "serial" && d.code ? chipLabel("serial", d.code, distinct) : null;
  if (unit && unit !== d.code) return <span className="ent-chip-code" title={d.code}>{unit}</span>;
  return <span className="ent-chip-code" title={code.length > 24 ? code : undefined}>{chipCode(code)}</span>;
}

const TITLED = new Set<EntityType>(["work_order", "lot", "part_revision", "commissioning", "installed_asset"]);

/** A location's or part's name from the mirror ("" when not mirrored). */
export const nameIn = (table: "locations" | "parts", id: string | null | undefined) => (mirror.row(table, id ?? null) as { name?: string } | null)?.name ?? "";

/** A serial's chip label without fetching when the caller already knows the number. */
export const SerialChip = ({ id, no }: { id: string | null; no?: string | null }) => <EntityChip type="serial" id={id} label={no ?? undefined} />;

/** Section id for `params.section` deep links: "Built into" → "built-into". */
export const sectionId = (title: string) => title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** A titled card; `id` (default from the title) is the `section` deep-link target; `sub` is a one-line summary. */
export function Section({ title, count, children, aside, id, sub, countLabel }: { title: string; count?: number | string; children: ReactNode; aside?: ReactNode; id?: string; sub?: ReactNode; countLabel?: string }) {
  const sid = id ?? sectionId(title);
  return (
    <section className="ent-section" id={`ent-${sid}`} data-section={sid} aria-labelledby={`ent-${sid}-h`}>
      <header>
        <h2 id={`ent-${sid}-h`}>{title}</h2>
        {count !== undefined && <span className="ent-count" aria-label={countLabel ?? `(${count})`}>{typeof count === "number" ? count.toLocaleString() : count}</span>}
        <span className="spacer" />
        {aside}
      </header>
      {sub && <p className="ent-sub">{sub}</p>}
      {children}
    </section>
  );
}

export interface Col<T> {
  label: string;
  cell(r: T): ReactNode;
  num?: boolean;
  /** A plain value for this column: when every row has the same one, the column hides and a note says it once. */
  same?(r: T): string;
}

const LIMIT = 200;
const FIRST = 10;

/**
 * A compact table of related rows: the first 10 with "Show all n", no scroller of its own, a column
 * whose `same` value is shared by every row folded into one line ("All from simulated inbound truck").
 */
export function RefTable<T extends Row>({ rows, cols, empty, caption, first = FIRST }: { rows: readonly T[]; cols: Col<T>[]; empty: string; caption?: string; first?: number }) {
  const [all, setAll] = useState(false);
  if (!rows.length) return <p className="ent-empty">{empty}</p>;
  // A column every row leaves empty (`same` → "") just goes; one every row shares says so once.
  const blank = cols.filter((c) => c.same && rows.every((r) => c.same!(r) === ""));
  const constant = rows.length > 1 ? cols.filter((c) => c.same && !blank.includes(c) && rows.every((r) => c.same!(r) === c.same!(rows[0]))) : [];
  const shown = cols.filter((c) => !constant.includes(c) && !blank.includes(c));
  const max = all ? LIMIT : first;
  return (
    <div className="ent-table-wrap">
      {constant.length > 0 && <p className="ent-same">{constant.map((c) => `${c.label}: ${c.same!(rows[0])}`).join(" · ")} (all rows)</p>}
      <table className="table ent-table">
        {caption && <caption className="h-sr">{caption}</caption>}
        <thead>
          <tr>{shown.map((c) => <th key={c.label} scope="col" className={c.num ? "num" : undefined}>{c.label}</th>)}</tr>
        </thead>
        <tbody>
          {rows.slice(0, max).map((r) => (
            <tr key={r.id}>{shown.map((c) => <td key={c.label} data-label={c.label} className={c.num ? "num" : undefined}>{c.cell(r)}</td>)}</tr>
          ))}
        </tbody>
      </table>
      {rows.length > first && (
        <div className="ent-more">
          {!all ? (
            <button type="button" className="btn ghost ent-more-btn" onClick={() => setAll(true)}>Show all {rows.length.toLocaleString()}</button>
          ) : (
            <>
              {rows.length > LIMIT && <span>Showing {LIMIT} of {rows.length.toLocaleString()}</span>}
              <button type="button" className="btn ghost ent-more-btn" onClick={() => setAll(false)}>Show fewer</button>
            </>
          )}
        </div>
      )}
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
export function QueryTable<T extends Row>({ path, params, cols, empty, types, sort }: { path: string; params?: Record<string, string | number>; cols: Col<T>[]; empty: string; types?: string[]; sort?(a: T, b: T): number }) {
  const q = useQuery<{ items: T[] }>(path, params, { types });
  if (!q.data && q.loading) return <div className="ent-loading" aria-busy="true" />;
  if (!q.data && q.error) return <p className="ent-empty bad" title={q.error.message}>Couldn't load this list. Check your connection and open the record again.</p>;
  const rows = q.data?.items ?? [];
  return <RefTable rows={sort ? [...rows].sort(sort) : rows} cols={cols} empty={empty} />;
}

const dateFmt: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", year: "numeric" };

/** "Oct 14, 2026", or with the time the kit's way (24-hour, the year only when it isn't this one): "Oct 14, 15:42". */
export function when(iso: unknown, withTime = false): string {
  if (typeof iso !== "string" || !iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return withTime ? cellTime(iso, { zone: displayZone() }) : d.toLocaleString("en-US", { ...dateFmt, timeZone: displayZone() });
}

/** A date for a table cell: "Oct 16" this year, "Oct 16, 2025" before; the full time on hover. Never wraps. */
export function DateCell({ iso }: { iso: string | null | undefined }) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return <>{iso}</>;
  const zone = displayZone();
  const thisYear = d.toLocaleString("en-US", { year: "numeric", timeZone: zone }) === new Date().toLocaleString("en-US", { year: "numeric", timeZone: zone });
  const text = d.toLocaleString([], { month: "short", day: "numeric", ...(thisYear ? {} : { year: "numeric" }), timeZone: zone });
  // Sim clocks run ahead: a date after now is modelled time, not something that has happened yet.
  const ahead = isFuture(iso);
  return (
    <time className={ahead ? "ent-when ent-future" : "ent-when"} dateTime={iso} title={ahead ? `${when(iso, true)} · a future date (simulated time)` : when(iso, true)}>
      {text}
    </time>
  );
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
