// One change on screen, as a sentence: what happened (the kit's eventSentence, which reads the server's
// facts), a context line (record kind, the status move as pills, other changed fields, test data), who
// did it in words, and when. The record's code lives in the details (whole, with Copy): a half code in a
// row is neither readable nor copyable (R1 #43). Bursts show "9 changes" and expand.

import { createContext, memo, useContext, type CSSProperties, type MouseEvent } from "react";
import { ArrowRight, ArrowUpRight, ChevronRight, Minus, Plus } from "lucide-react";
import { changeText, SimBadge, Status, when, Who } from "../../ui/human";
import type { ChangeEvent, FieldChange } from "../../omega/changewatch/types";
import { typeDef } from "./entities";
import { distinctText, isSim, isTestData, offsetLabel, scenarioOf, sentenceOf, whoOf, type FlatRow, type Group } from "./model";

/** Unit names more than one unit in the feed shares; rows add the run after them (R5 F9). Set by the page. */
export const SharedNames = createContext<ReadonlySet<string>>(new Set());

// ---------- small parts ----------

/** The record kind's icon; new records get a small +, removals a − (and a red tile). */
export function KindTile({ type, op, small }: { type: string; op?: string; small?: boolean }) {
  const { icon: I, label } = typeDef(type);
  const mark = op === "add" ? <Plus aria-hidden /> : op === "remove" ? <Minus aria-hidden /> : null;
  return (
    <span className={`cw-tile${small ? " sm" : ""}${op === "remove" ? " gone" : ""}`} title={label} aria-hidden>
      <I />
      {mark && <span className={`cw-mark ${op}`}>{mark}</span>}
    </span>
  );
}

const STATUSY = /^(status|state|stage|disposition|result|severity)$/;
const isStatus = (c: FieldChange) => STATUSY.test(c.field) && typeof c.to === "string";

/** A status move as two pills ("Received → Used in a build"); null when the change isn't a status. */
export function StatusMove({ entity, c }: { entity: string; c: FieldChange }) {
  if (!isStatus(c) || typeof c.to !== "string") return null;
  return (
    <span className="cw-move">
      {typeof c.from === "string" && c.from && <Status entity={entity} value={c.from} field={c.field} />}
      {typeof c.from === "string" && c.from && <ArrowRight className="arr" aria-label="to" />}
      <Status entity={entity} value={c.to} field={c.field} />
    </span>
  );
}

/** One changed field in words: "Quantity received 1 → 2". */
export function ChangeWords({ entity, c }: { entity: string; c: FieldChange }) {
  const t = changeText(entity, c);
  const hasFrom = c.from !== undefined;
  const from = t.from || "not set";
  const to = t.to || "not set";
  return (
    <span className="cw-chg" title={`${t.label}: ${hasFrom ? `${from} → ` : ""}${to}`}>
      <span className="f">{t.label}</span>
      {hasFrom && <span className="from">{from}</span>}
      {hasFrom && <ArrowRight className="arr" aria-label="to" />}
      <span className="to">{to}</span>
    </span>
  );
}

/** Status first, then the rest; notes and sim bookkeeping are left to the details. */
export function orderChanges(changes: readonly FieldChange[]): FieldChange[] {
  const rank = (c: FieldChange) => (STATUSY.test(c.field) ? 0 : /qty|quantity|location|place/.test(c.field) ? 1 : /^(note|notes|attrs|meta)$/.test(c.field) ? 3 : 2);
  return [...changes].sort((a, b) => rank(a) - rank(b));
}

function Changes({ e, max = 2 }: { e: ChangeEvent; max?: number }) {
  const list = orderChanges(e.changes).filter((c) => !/^(note|notes)$/.test(c.field));
  if (!list.length) return null;
  return (
    <span className="cw-diff">
      {list.slice(0, max).map((c, i) => (isStatus(c) ? <StatusMove key={i} entity={e.entity_type} c={c} /> : <ChangeWords key={i} entity={e.entity_type} c={c} />))}
      {list.length > max && <span className="cw-more">+{list.length - max} more</span>}
    </span>
  );
}

/** "1 change", "3 changes", "2 build histories". */
const plural = (n: number, one: string, many = /[^aeiou]y$/.test(one) ? `${one.slice(0, -1)}ies` : /(s|x|ch|sh)$/.test(one) ? `${one}es` : `${one}s`) =>
  `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** "9 changes in 40 s: 5 stock moves, 1 scan" / "23 check-ins since 17:22". */
export function groupLine(g: Group): string {
  const n = g.events.length;
  const first = Date.parse(g.events[n - 1].at);
  const last = Date.parse(g.events[0].at);
  if (g.routine) return `${plural(n, "check-in")} since ${new Date(first).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
  const span = Math.max(0, Math.round((last - first) / 1000));
  const kinds = new Map<string, number>();
  for (const e of g.events) kinds.set(e.entity_type, (kinds.get(e.entity_type) ?? 0) + 1);
  const parts = [...kinds].sort((a, b) => b[1] - a[1]).map(([t, k]) => plural(k, typeDef(t).label.toLowerCase()));
  return `${plural(n, "change")} in ${span < 60 ? `${span} s` : `${Math.round(span / 60)} min`}${kinds.size > 1 ? `: ${parts.slice(0, 3).join(", ")}` : ""}`;
}

/** The row's accessible name: the sentence, who, when. */
export function rowName(e: ChangeEvent, now: number, extra = "", text = sentenceOf(e).text): string {
  return `${text}${extra}, ${whoOf(e).text}, ${when(e.at, { now }).rel}`;
}

// ---------- rows ----------

export interface RowProps {
  row: FlatRow;
  top: number;
  height: number;
  selected: boolean;
  /** When this window got the row's change live (ms epoch), while it still flashes. */
  flash: number | null;
  now: number;
  /** A minute-granular clock for the time column (rows re-render once a minute, not every second). */
  tick: number;
  canOpen: boolean;
  onClick(row: FlatRow, e: MouseEvent): void;
  onOpen(row: FlatRow): void;
  onToggle(key: string): void;
  onGap(row: FlatRow): void;
}

const FLASH_MS = 2400;

function placed(top: number, h: number, flash: number | null): CSSProperties {
  const s: CSSProperties = { transform: `translateY(${top}px)`, height: h };
  if (flash !== null) (s as Record<string, string>)["--flash-delay"] = `-${Math.min(FLASH_MS, Math.max(0, Date.now() - flash))}ms`;
  return s;
}

function Meta({ e, now }: { e: ChangeEvent; now: number }) {
  const w = when(e.at, { now });
  const sim = isSim(e);
  return (
    <span className="cw-meta">
      <span className="cw-who-col">
        <span className="cw-who-l1">
          <Who actor={e.actor} compact />
          {sim && whoOf(e).kind !== "sim" && <SimBadge compact scenario={scenarioOf(e)} />}
        </span>
        {whoOf(e).via && <span className="cw-via">{whoOf(e).via}</span>}
      </span>
      <time className="cw-time" dateTime={w.iso} title={w.abs}>
        {w.rel}
      </time>
    </span>
  );
}

function OpenButton({ row, onOpen, label }: { row: FlatRow; onOpen(row: FlatRow): void; label: string }) {
  return (
    <button
      type="button"
      className="cw-open"
      tabIndex={-1}
      aria-label={label}
      title={`${label} (Enter)`}
      onClick={(ev) => {
        ev.stopPropagation();
        onOpen(row);
      }}
    >
      <ArrowUpRight aria-hidden />
    </button>
  );
}

function EventRowView({ row, top, height, selected, flash, tick, canOpen, onClick, onOpen, onToggle }: RowProps) {
  const shared = useContext(SharedNames);
  if (row.kind !== "event") return null;
  const e = row.ev;
  const g = row.group;
  const n = g.events.length;
  const text = distinctText(e, shared);
  const def = typeDef(e.entity_type);
  const count = n > 1 ? (g.routine ? plural(n, "check-in") : plural(n, "change")) : "";
  const cls = `cw-row ev${selected ? " sel" : ""}${flash !== null ? " flash" : ""}${row.expanded ? " open" : ""}`;
  return (
    <div
      className={cls}
      style={placed(top, height, flash)}
      id={`cw-row-${row.key}`}
      role="option"
      aria-selected={selected}
      aria-expanded={n > 1 ? row.expanded : undefined}
      aria-label={rowName(e, tick, count ? ` (${count})` : "", text)}
      data-key={row.key}
      data-seq={e.seq}
      onClick={(ev) => onClick(row, ev)}
      onDoubleClick={() => onOpen(row)}
    >
      <span className="cw-chev">
        {n > 1 && (
          <button
            type="button"
            className="cw-chev-btn"
            tabIndex={-1}
            aria-label={row.expanded ? "Collapse" : `Show all ${n}`}
            aria-expanded={row.expanded}
            onClick={(ev) => {
              ev.stopPropagation();
              onToggle(row.key);
            }}
          >
            <ChevronRight />
          </button>
        )}
      </span>
      <KindTile type={e.entity_type} op={e.op} />
      <span className="cw-main">
        <span className="l1">
          <span className="cw-sent" title={text}>
            {text}
          </span>
          {count && <span className="cw-count">{count}</span>}
        </span>
        <span className="l2">
          <span className="cw-type">{def.label}</span>
          {n > 1 ? <span className="cw-group">{groupLine(g)}</span> : <Changes e={e} />}
          {isTestData(e) && <span className="cw-test" title="Written by a ChangeWatch load test, not real work">Test data</span>}
        </span>
      </span>
      <Meta e={e} now={tick} />
      <span className="cw-open-col">{canOpen && <OpenButton row={row} onOpen={onOpen} label={`Open ${def.label.toLowerCase()}`} />}</span>
    </div>
  );
}

function ChildRowView({ row, top, height, selected, flash, tick, canOpen, onClick, onOpen }: RowProps) {
  const shared = useContext(SharedNames);
  if (row.kind !== "child") return null;
  const e = row.ev;
  const head = row.group.events[0];
  const off = offsetLabel(head, e);
  const text = distinctText(e, shared);
  return (
    <div
      className={`cw-row child${selected ? " sel" : ""}${row.last ? " last" : ""}${flash !== null ? " flash" : ""}`}
      style={placed(top, height, flash)}
      id={`cw-row-${row.key}`}
      role="option"
      aria-selected={selected}
      aria-label={`${text}, ${off}`}
      data-key={row.key}
      data-seq={e.seq}
      onClick={(ev) => onClick(row, ev)}
      onDoubleClick={() => onOpen(row)}
    >
      <span className="cw-rail" aria-hidden />
      <KindTile type={e.entity_type} op={e.op} small />
      <span className="cw-main one">
        <span className="cw-sent" title={text}>
          {text}
        </span>
      </span>
      <time className="cw-time cw-off" dateTime={when(e.at, { now: tick }).iso} title={when(e.at, { now: tick }).abs}>
        {off}
      </time>
      <span className="cw-open-col">{canOpen && <OpenButton row={row} onOpen={onOpen} label="Open record" />}</span>
    </div>
  );
}

function GapRowView({ row, top, height, onGap }: RowProps) {
  if (row.kind !== "gap") return null;
  const n = row.missing;
  return (
    <div className="cw-row gap" style={{ transform: `translateY(${top}px)`, height }} role="separator">
      <span>{n ? `${plural(n, "change")} missed while this tab was offline` : "Reconnected · the changes below are from before the break"}</span>
      {n ? (
        <button type="button" className="cw-link" onClick={() => onGap(row)}>
          Load them
        </button>
      ) : null}
    </div>
  );
}

function SepRowView({ row, top, height }: RowProps) {
  if (row.kind !== "sep") return null;
  return (
    <div className="cw-row sep" style={{ transform: `translateY(${top}px)`, height }} role="presentation">
      <span>{row.label}</span>
    </div>
  );
}

function RowView(p: RowProps) {
  if (p.row.kind === "event") return <EventRowView {...p} />;
  if (p.row.kind === "child") return <ChildRowView {...p} />;
  if (p.row.kind === "sep") return <SepRowView {...p} />;
  return <GapRowView {...p} />;
}

const same = (a: RowProps, b: RowProps) => {
  if (a.top !== b.top || a.height !== b.height || a.selected !== b.selected || a.flash !== b.flash || a.tick !== b.tick || a.canOpen !== b.canOpen) return false;
  if (a.onClick !== b.onClick || a.onOpen !== b.onOpen || a.onGap !== b.onGap) return false;
  const x = a.row;
  const y = b.row;
  if (x.kind !== y.kind || x.key !== y.key) return false;
  if (x.kind === "event" && y.kind === "event") return x.ev === y.ev && x.expanded === y.expanded && x.group.events.length === y.group.events.length;
  if (x.kind === "child" && y.kind === "child") return x.ev === y.ev && x.last === y.last;
  if (x.kind === "sep" && y.kind === "sep") return x.label === y.label;
  return x.kind === "gap" && y.kind === "gap" && x.missing === y.missing;
};

export const Row = memo(RowView, same);

export { FLASH_MS };

/** When the row's change arrived live (ms epoch) while it still flashes at `now`, else null. */
export function flashOf(row: FlatRow, arrived: ReadonlyMap<number, number>, now: number): number | null {
  if (row.kind !== "event" && row.kind !== "child") return null;
  const t = arrived.get(row.ev.seq);
  return t !== undefined && now - t < FLASH_MS ? t : null;
}

export type { ChangeEvent };
