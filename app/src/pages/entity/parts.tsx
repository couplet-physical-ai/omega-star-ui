// Building blocks of entity pages: the nav context (open another os.entity tab), chips that
// open entities, titled sections, compact reference tables and the key-field list.

import { ChevronRight } from "lucide-react";
import { createContext, useContext, useEffect, useState, type ReactNode, type Ref } from "react";
import type { PageRef } from "../../omega";
import { mirror, useQuery, type Row } from "../../omega/data";
import { displayZone } from "../../omega/replay/clock";
import { Rows } from "../../ui/flow";
import { cellTime, displayName, explainCode, isFuture, middle, Status, unitName } from "../../ui/human";
import { mirroredTitle } from "./frame/title";
import { siteTitle } from "./records/text";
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
  // A site reads as its page does ("Middle East deployment site"), every chip the same.
  if (type === "site") return { label: siteTitle(r.name) || name, code: r.code ?? "" };
  if (type === "person") return { label: name, code: r.code ?? "" };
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
  void code;
  const kind = ENTITIES[type].label.toLowerCase();
  const text = label ? chipCode(chipLabel(type, label, distinct)) : null;
  return (
    <button type="button" className="ent-chip" onClick={() => nav.open(type, id)} title={title ?? (label && text !== label ? `${label} · open ${kind}` : `Open ${kind}`)} aria-label={label ? `Open ${kind} ${label}` : undefined}>
      <KindIcon type={type} size={13} />
      {text ? <span className="ent-chip-code">{text}</span> : <ChipLabel type={type} id={id} distinct={distinct} />}
      {sub && <span className="ent-chip-sub">{sub}</span>}
    </button>
  );
}

function ChipLabel({ type, id, distinct }: { type: EntityType; id: string; withCode?: boolean; distinct?: boolean }) {
  const { row } = useEntity(type, id);
  const n = nameFirst(type, row);
  if (n) {
    return (
      <>
        {/* The code is the hover's (DESIGN §1.4: codes on hover only), never a second line. */}
        <span className="ent-chip-code" title={n.code || undefined}>{n.label}</span>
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

/**
 * How the page's sections start (DESIGN §1.7: collapsed): `openAll` while replaying or presenting (a film shows
 * every card), `target` = the `?section=` deep link, which opens itself.
 */
export const FoldContext = createContext<{ openAll: boolean; target?: string | null }>({ openAll: false });
export const useFold = () => useContext(FoldContext);

export interface SectionProps {
  title: string;
  /** Shown as a small count chip after the title (never part of the section's name). */
  count?: number | string;
  children?: ReactNode;
  /** Buttons on the right of the heading row; always visible, outside the toggle. */
  aside?: ReactNode;
  id?: string;
  /** A one-line summary under the heading, inside the open section. */
  sub?: ReactNode;
  countLabel?: string;
  /** ≤ 2 small badges after the count ("1 failed"): why it is worth opening. */
  badges?: ReactNode;
  /** Open on first render (attention: an open NCR, a failed check). Default closed. */
  defaultOpen?: boolean;
  /** Controlled: forces the state. */
  open?: boolean;
  /** Opens the section each time this turns truthy or changes (a lifetime stage picked for the history). */
  openWhen?: unknown;
  onOpenChange?(open: boolean): void;
  className?: string;
  /** Replay / present card name (omega/replay/dom.ts). */
  card?: string;
  sectionRef?: Ref<HTMLElement>;
  /** false: a plain titled block, always open (no chevron). */
  collapsible?: boolean;
}

/**
 * A collapsible titled section (the flow kit's look, the entity page's hooks): title + count + ≤ 2 badges in a
 * toggle, actions beside it. Closed sections don't render their content. `id` (default from the title) is the
 * `section` deep-link target; the region is named by the title alone.
 */
const hasContent = (n: ReactNode): boolean => (Array.isArray(n) ? n.some(hasContent) : n !== null && n !== undefined && n !== false && n !== "");

export function Section({ title, count, children, aside, id, sub, countLabel, badges, defaultOpen = false, open, openWhen, onOpenChange, className, card, sectionRef, collapsible = true }: SectionProps) {
  const sid = id ?? sectionId(title);
  const fold = useFold();
  const targeted = fold.target === sid;
  const [own, setOwn] = useState<boolean | null>(null);
  // A deep link to this section opens it, even when the page is already showing.
  useEffect(() => {
    if (targeted) setOwn(true);
  }, [targeted]);
  useEffect(() => {
    if (openWhen) setOwn(true);
  }, [openWhen]);
  const isOpen = !collapsible || (open ?? own ?? (fold.openAll || targeted || defaultOpen));
  const set = (v: boolean) => {
    setOwn(v);
    onOpenChange?.(v);
  };
  const hid = `ent-${sid}-h`;
  const bid = `ent-${sid}-b`;
  const head = (
    <>
      {collapsible && <ChevronRight className="ent-fold-chev" size={14} aria-hidden />}
      <span className="ent-fold-title" id={hid}>{title}</span>
      {count !== undefined && count !== "" && <span className="ent-count" aria-label={countLabel ?? `(${count})`}>{typeof count === "number" ? count.toLocaleString() : count}</span>}
      {badges && <span className="ent-fold-badges">{badges}</span>}
    </>
  );
  return (
    <section
      ref={sectionRef}
      className={["ent-section ent-fold", isOpen && "is-open", !collapsible && "static", className].filter(Boolean).join(" ")}
      id={`ent-${sid}`} data-section={sid} data-present-card={card} aria-labelledby={hid}
    >
      <div className="ent-fold-row">
        <h2 className="ent-fold-h">
          {collapsible ? (
            <button type="button" className="ent-fold-btn" aria-expanded={isOpen} aria-controls={bid} onClick={() => set(!isOpen)}>{head}</button>
          ) : (
            <span className="ent-fold-btn">{head}</span>
          )}
        </h2>
        {aside && <div className="ent-fold-aside">{aside}</div>}
      </div>
      {/* A static header with nothing under it (Wiring "80 · None pulled") has no empty body under it either. */}
      {isOpen && (collapsible || sub || hasContent(children)) && (
        <div className="ent-fold-body" id={bid}>
          {sub && <p className="ent-sub">{sub}</p>}
          {children}
        </div>
      )}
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

/** One related record as a line: its name · one badge · one fact; the code on hover; opens the record. */
export interface RecordRow {
  key: string;
  type: EntityType;
  id: string | null | undefined;
  title: ReactNode;
  badge?: ReactNode;
  fact?: ReactNode;
  hint?: string;
  dim?: boolean;
}

/** Related records as the kit's one-line rows (DESIGN §1.4), the first ten then "Show all N". */
export function RecordRows({ rows, label, first = FIRST }: { rows: readonly RecordRow[]; label?: string; first?: number }) {
  const nav = useEntityNav();
  const [all, setAll] = useState(false);
  if (!rows.length) return null;
  const shown = all ? rows.slice(0, LIMIT) : rows.slice(0, first);
  return (
    <>
      <Rows
        label={label}
        rowCap={LIMIT}
        rows={shown.map((r) => ({ key: r.key, title: r.title, badge: r.badge, fact: r.fact, hint: r.hint, dim: r.dim, onOpen: r.id ? () => nav.open(r.type, r.id as string) : undefined }))}
      />
      {rows.length > first && (
        <div className="ent-more">
          <button type="button" className="btn ghost ent-more-btn" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${rows.length.toLocaleString()}`}</button>
        </div>
      )}
    </>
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
