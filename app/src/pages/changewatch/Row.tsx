// One change on screen as one line: the record kind's small icon, the sentence (the kit's eventSentence,
// which reads the server's facts), a count when it's a burst, who did it and when. Status moves and
// field diffs live in the details panel. A run ("Dodo warehouse simulation moved 36 kits") and a day
// ("Yesterday · 1,204 changes") are rows that expand.

import { createContext, memo, useContext, type CSSProperties, type MouseEvent } from "react";
import { ArrowRight, ArrowUpRight, ChevronRight, FlaskConical, Minus, Plus } from "lucide-react";
import { changeText, kindWord, Status, when, Who } from "../../ui/human";
import type { ChangeEvent, FieldChange } from "../../omega/changewatch/types";
import { typeDef } from "./entities";
import { AREA_NAME, areaOf } from "./area";
import { distinctText, isHuman, isSim, isTestData, ms, offsetLabel, rowTime, scenarioOf, sentenceOf, whoOf, type FlatRow, type Group, type Run } from "./model";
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

/** "1 change", "3 changes", "2 build histories". */
export const plural = (n: number, one: string, many = /[^aeiou]y$/.test(one) ? `${one.slice(0, -1)}ies` : /(s|x|ch|sh)$/.test(one) ? `${one}es` : `${one}s`) =>
  `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

const clock = (t: number) => new Date(t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

/** "9 changes in 40 s: 5 stock moves, 1 scan" / "23 check-ins since 17:22": the count chip's hover. */
export function groupLine(g: Group): string {
  const n = g.events.length;
  const first = ms(g.events[n - 1]);
  const last = ms(g.events[0]);
  if (g.routine) return `${plural(n, "check-in")} since ${clock(first)}`;
  const span = Math.max(0, Math.round((last - first) / 1000));
  const kinds = new Map<string, number>();
  for (const e of g.events) kinds.set(e.entity_type, (kinds.get(e.entity_type) ?? 0) + 1);
  const parts = [...kinds].sort((a, b) => b[1] - a[1]).map(([t, k]) => plural(k, typeDef(t).label.toLowerCase()));
  return `${plural(n, "change")} in ${span < 60 ? `${span} s` : `${Math.round(span / 60)} min`}${kinds.size > 1 ? `: ${parts.slice(0, 3).join(", ")}` : ""}`;
}

/** A run's words: the sentence and its chip ("+35 more stock moves"), or for check-ins "12 machines checked in" · "192 check-ins". */
export function runWords(r: Run, shared: ReadonlySet<string>): { text: string; chip: string; hint: string } {
  const head = r.groups[0].events[0];
  const oldest = Math.min(...r.groups.map((g) => ms(g.events[g.events.length - 1])));
  const who = whoOf(head).primary;
  const span = `between ${clock(oldest)} and ${clock(ms(head))}`;
  if (r.groups[0].routine) {
    const machines = new Set(r.groups.map((g) => g.events[0].entity_id)).size;
    return { text: `${plural(machines, "machine")} checked in`, chip: plural(r.size, "check-in"), hint: `${plural(r.size, "check-in")} from ${plural(machines, "machine")}, ${span}` };
  }
  const noun = (kindWord(head.entity_type).label || "change").toLowerCase();
  const more = r.size - 1;
  const text = sentenceOf(head).text;
  if (r.groups.every((g) => sentenceOf(g.events[0]).text === text))
    return { text: distinctText(head, shared), chip: `${r.size.toLocaleString("en-US")} times`, hint: `${who}, ${plural(r.size, "time")} ${span}` };
  return {
    text: distinctText(head, shared),
    chip: `+${more.toLocaleString("en-US")} more`,
    hint: `${who}: ${plural(r.size, noun)} like this one, ${span}`,
  };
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

/** The small mark a simulated change gets when its actor's name doesn't already say so. */
function SimMark({ e }: { e: ChangeEvent }) {
  if (isTestData(e)) return <span className="cw-test" title="Written by a load test, not real work">Test</span>;
  if (!isSim(e) || whoOf(e).kind === "sim") return null;
  const scn = scenarioOf(e);
  return (
    <span className="cw-sim" title={scn ? `Simulated · ${scn}` : "Simulated"} aria-label="Simulated">
      <FlaskConical aria-hidden />
    </span>
  );
}

/**
 * A sim's name in a row: by the area it writes to when its own name doesn't say it's a simulation
 * ("Live demo" writing build steps → "Manufacturing sim"); the full name is the hover and the details.
 * Null: the actor's own name says it (a person, an agent, "Dodo warehouse simulation").
 */
export function rowActorName(e: ChangeEvent): string | null {
  const who = whoOf(e);
  if (who.kind !== "sim" || /\bsim/i.test(who.primary)) return null;
  const area = areaOf(e);
  return area && area !== "dodo" ? `${AREA_NAME[area]} sim` : null;
}

/** The sentence already starts with who did it ("Dodo warehouse simulation checked in"): the name isn't said twice. */
export const saysWho = (e: ChangeEvent, text: string) => {
  const name = whoOf(e).primary;
  return !rowActorName(e) && !!name && text.startsWith(name);
};

/** Who and when, right-aligned and muted. `said`: the sentence names them, so only the avatar (name on hover). */
function Meta({ e, now, said = false }: { e: ChangeEvent; now: number; said?: boolean }) {
  const w = when(e.at, { now });
  const who = whoOf(e);
  const sim = rowActorName(e);
  return (
    <>
      <span className={said ? "cw-who is-said" : "cw-who"} title={said || sim || who.via ? `${who.primary}${who.via ? ` · ${who.via}` : ""}` : undefined}>
        {sim ? (
          <span className="h-who compact">
            <span className="h-avatar icon sim" aria-hidden>
              <FlaskConical size={11} />
            </span>
            <span className="h-who-name">{sim}</span>
          </span>
        ) : (
          <Who actor={e.actor} compact />
        )}
      </span>
      <time className="cw-time" dateTime={w.iso} title={w.abs}>
        {rowTime(Math.min(now, ms(e)), now)}
      </time>
    </>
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

function Chevron({ open, label, onToggle }: { open: boolean; label: string; onToggle(): void }) {
  return (
    <button
      type="button"
      className="cw-chev-btn"
      tabIndex={-1}
      aria-label={open ? "Collapse" : label}
      aria-expanded={open}
      onClick={(ev) => {
        ev.stopPropagation();
        onToggle();
      }}
    >
      <ChevronRight />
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
  const cls = `cw-row ev${row.depth ? " in" : ""}${isHuman(e) ? "" : " auto"}${selected ? " sel" : ""}${flash !== null ? " flash" : ""}${row.expanded ? " open" : ""}`;
  return (
    <div
      className={cls}
      style={placed(top, height, flash)}
      id={`cw-row-${row.key}`}
      role="option"
      aria-selected={selected}
      aria-expanded={n > 1 ? row.expanded : undefined}
      aria-level={row.depth ? 2 : undefined}
      aria-label={rowName(e, tick, count ? ` (${count})` : "", text)}
      data-key={row.key}
      data-seq={e.seq}
      onClick={(ev) => onClick(row, ev)}
      onDoubleClick={() => onOpen(row)}
    >
      <span className="cw-chev">{n > 1 && <Chevron open={row.expanded} label={`Show all ${n}`} onToggle={() => onToggle(row.key)} />}</span>
      <KindTile type={e.entity_type} op={e.op} />
      <span className="cw-main">
        <span className="cw-sent" title={text}>
          {text}
        </span>
        {count && (
          <span className="cw-count" title={groupLine(g)}>
            {count}
          </span>
        )}
        <SimMark e={e} />
      </span>
      <Meta e={e} now={tick} said={saysWho(e, text)} />
      <span className="cw-open-col">{canOpen && <OpenButton row={row} onOpen={onOpen} label={`Open ${def.label.toLowerCase()}`} />}</span>
    </div>
  );
}

function RunRowView({ row, top, height, selected, flash, tick, onClick, onToggle }: RowProps) {
  const shared = useContext(SharedNames);
  if (row.kind !== "run") return null;
  const e = row.ev;
  const w = runWords(row.run, shared);
  return (
    <div
      className={`cw-row run${isHuman(e) ? "" : " auto"}${selected ? " sel" : ""}${flash !== null ? " flash" : ""}${row.expanded ? " open" : ""}`}
      style={placed(top, height, flash)}
      id={`cw-row-${row.key}`}
      role="option"
      aria-selected={selected}
      aria-expanded={row.expanded}
      aria-label={rowName(e, tick, ` (${w.chip})`, w.text)}
      data-key={row.key}
      data-run={row.run.size}
      onClick={(ev) => onClick(row, ev)}
    >
      <span className="cw-chev">
        <Chevron open={row.expanded} label={`Show all ${row.run.groups.length}`} onToggle={() => onToggle(row.key)} />
      </span>
      <KindTile type={e.entity_type} />
      <span className="cw-main">
        <span className="cw-sent" title={w.text}>
          {w.text}
        </span>
        <span className="cw-count" title={w.hint}>
          {w.chip}
        </span>
        <SimMark e={e} />
      </span>
      <Meta e={e} now={tick} said={saysWho(e, w.text)} />
      <span className="cw-open-col" />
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
      className={`cw-row child${row.depth > 1 ? " in" : ""}${selected ? " sel" : ""}${row.last ? " last" : ""}${flash !== null ? " flash" : ""}`}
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
      <span className="cw-main">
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

function DayRowView({ row, top, height, selected, onClick }: RowProps) {
  if (row.kind !== "day") return null;
  const count = plural(row.count, "change");
  return (
    <div
      className={`cw-row day${row.open ? " open" : ""}${selected ? " sel" : ""}`}
      style={{ transform: `translateY(${top}px)`, height }}
      id={`cw-row-${row.key}`}
      role="option"
      aria-selected={selected}
      aria-expanded={row.open}
      aria-label={`${row.label}, ${count}`}
      data-key={row.key}
      data-day={row.label}
      onClick={(ev) => onClick(row, ev)}
    >
      <ChevronRight className="cw-day-chev" aria-hidden />
      <span className="cw-day-label">{row.label}</span>
      <span className="cw-day-count">{count}</span>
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

function RowView(p: RowProps) {
  switch (p.row.kind) {
    case "event":
      return <EventRowView {...p} />;
    case "child":
      return <ChildRowView {...p} />;
    case "run":
      return <RunRowView {...p} />;
    case "day":
      return <DayRowView {...p} />;
    default:
      return <GapRowView {...p} />;
  }
}

const same = (a: RowProps, b: RowProps) => {
  if (a.top !== b.top || a.height !== b.height || a.selected !== b.selected || a.flash !== b.flash || a.tick !== b.tick || a.canOpen !== b.canOpen) return false;
  if (a.onClick !== b.onClick || a.onOpen !== b.onOpen || a.onGap !== b.onGap || a.onToggle !== b.onToggle) return false;
  const x = a.row;
  const y = b.row;
  if (x.kind !== y.kind || x.key !== y.key) return false;
  if (x.kind === "event" && y.kind === "event") return x.ev === y.ev && x.expanded === y.expanded && x.group.events.length === y.group.events.length && x.depth === y.depth;
  if (x.kind === "child" && y.kind === "child") return x.ev === y.ev && x.last === y.last;
  if (x.kind === "run" && y.kind === "run") return x.ev === y.ev && x.expanded === y.expanded && x.run.size === y.run.size;
  if (x.kind === "day" && y.kind === "day") return x.label === y.label && x.count === y.count && x.open === y.open;
  return x.kind === "gap" && y.kind === "gap" && x.missing === y.missing;
};

export const Row = memo(RowView, same);

export { FLASH_MS };

/** When the row's change arrived live (ms epoch) while it still flashes at `now`, else null. */
export function flashOf(row: FlatRow, arrived: ReadonlyMap<number, number>, now: number): number | null {
  if (row.kind !== "event" && row.kind !== "child" && row.kind !== "run") return null;
  const t = arrived.get(row.ev.seq);
  return t !== undefined && now - t < FLASH_MS ? t : null;
}

export type { ChangeEvent };
