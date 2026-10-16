// One change on screen: op chip, the record (icon + label), the summary and a compact diff, who did
// it, the scenario, and a ticking time. Burst groups show a count and expand into child rows.

import { memo, type CSSProperties, type MouseEvent } from "react";
import { ArrowRight, Bot, ChevronRight, Clapperboard, Dot, FlaskConical, Minus, Pencil, Plus, Server, Sparkles, type LucideIcon } from "lucide-react";
import { mirror } from "../../omega/data";
import type { ActorKind, ChangeActor, ChangeEvent, ChangeOp, FieldChange } from "../../omega/changewatch/types";
import { toneOf } from "../entity/kinds";
import { typeDef } from "./entities";
import { exactTime, offsetLabel, type FlatRow } from "./model";

// ---------- small parts ----------

const OPS: Record<ChangeOp, { label: string; icon: LucideIcon }> = {
  add: { label: "Add", icon: Plus },
  edit: { label: "Edit", icon: Pencil },
  remove: { label: "Remove", icon: Minus },
  event: { label: "Event", icon: Dot },
};

export function OpChip({ op, small }: { op: ChangeOp; small?: boolean }) {
  const { label, icon: I } = OPS[op];
  return (
    <span className={`cw-op cw-op-${op}${small ? " sm" : ""}`} title={label}>
      <I aria-hidden strokeWidth={op === "event" ? 5 : 2.4} />
      {!small && <span>{label}</span>}
    </span>
  );
}

const fmt = (v: unknown): string => {
  if (v === null || v === undefined || v === "") return "∅";
  if (typeof v === "string") return v.replace(/_/g, " ");
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return JSON.stringify(v);
};

const STATUSY = /status|state|stage|disposition|result|severity/;

export function Change({ c }: { c: FieldChange }) {
  const to = fmt(c.to);
  const tone = STATUSY.test(c.field) && typeof c.to === "string" ? toneOf(c.to) : "";
  const hasFrom = "from" in c && c.from !== undefined;
  return (
    <span className="cw-chg" title={`${c.field}: ${fmt(c.from)} → ${to}`}>
      <span className="f">{c.field.replace(/_/g, " ")}</span>
      {hasFrom && <span className="from">{fmt(c.from)}</span>}
      {hasFrom && <ArrowRight className="arr" aria-label="to" />}
      <span className={"to" + (tone ? ` tone-${tone}` : "")}>{to}</span>
    </span>
  );
}

export function Diff({ changes, max = 2 }: { changes: FieldChange[]; max?: number }) {
  if (!changes.length) return null;
  return (
    <span className="cw-diff">
      {changes.slice(0, max).map((c, i) => (
        <Change key={i} c={c} />
      ))}
      {changes.length > max && <span className="cw-more">+{changes.length - max}</span>}
    </span>
  );
}

const KIND_ICON: Record<Exclude<ActorKind, "person">, LucideIcon> = { agent: Bot, sim: FlaskConical, llm: Sparkles, system: Server };
const KIND_WORD: Record<ActorKind, string> = { person: "Person", agent: "Agent", sim: "Simulation", llm: "Model", system: "Omegastar" };

const hue = (s: string) => {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h % 360;
};

const local = (email: string | null) => (email ? email.split("@")[0] : "");

/** A person's name from the mirror (people), else their email's local part prettified. */
export function personName(a: ChangeActor): string {
  const row = a.person_id ? (mirror.row("people", a.person_id) as { name?: string } | null) : null;
  if (row?.name) return row.name;
  const l = local(a.name) || a.name;
  return l.split(/[._-]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(" ") || a.name;
}

const initialsOf = (name: string) => {
  const w = name.trim().split(/\s+/).filter(Boolean);
  return ((w[0]?.[0] ?? "?") + (w.length > 1 ? w[w.length - 1][0] : "")).toUpperCase();
};

export interface Me {
  email: string | null;
  picture: string | null;
}

export function ActorBadge({ a, me, compact }: { a: ChangeActor; me?: Me | null; compact?: boolean }) {
  const kindWord = KIND_WORD[a.kind];
  if (a.kind === "person") {
    const name = personName(a);
    const pic = me?.picture && me.email && me.email.toLowerCase() === a.name.toLowerCase() ? me.picture : null;
    const style = { "--h": hue(a.name) } as CSSProperties;
    return (
      <span className="cw-actor person" title={`${name} · ${a.name}`}>
        {pic ? <img className="cw-face" src={pic} alt="" draggable={false} /> : <span className="cw-face" style={style} aria-hidden>{initialsOf(name)}</span>}
        {!compact && <span className="n">{name}</span>}
      </span>
    );
  }
  const I = KIND_ICON[a.kind];
  const behalf = a.on_behalf_of ? personName({ ...a, kind: "person", name: a.on_behalf_of, person_id: a.person_id }) : null;
  return (
    <span className={`cw-actor ${a.kind}`} title={`${kindWord}: ${a.name}${a.on_behalf_of ? ` for ${a.on_behalf_of}` : ""}`}>
      <span className="cw-kind" aria-hidden>
        <I />
      </span>
      {!compact && (
        <span className="n">
          {a.name}
          {behalf && <span className="for"> for {behalf.split(" ")[0]}</span>}
        </span>
      )}
    </span>
  );
}

export function scenarioHue(s: string) {
  return hue(s);
}

export function ScenarioTag({ s, onPick }: { s: string; onPick?(s: string): void }) {
  const style = { "--h": hue(s) } as CSSProperties;
  const click = (e: MouseEvent) => {
    e.stopPropagation();
    onPick?.(s);
  };
  return (
    <button type="button" className="cw-scn" style={style} title={`Scenario ${s} · show only this`} onClick={click} tabIndex={-1}>
      <Clapperboard aria-hidden />
      <span>{s}</span>
    </button>
  );
}

export function EntityIcon({ type }: { type: string }) {
  const { icon: I, label } = typeDef(type);
  return (
    <span className="cw-ent-ico" title={label} aria-hidden>
      <I />
    </span>
  );
}

/** Codes (P3-000241, LOT-2026-1003, CX SITE-ALPINE/S-04) set in mono; names and titles don't. */
const isCode = (s: string) => !/[a-z]/.test(s) && /[0-9-]/.test(s);

const shortId = (id: string) => (id.length > 12 ? id.slice(-8) : id);

// ---------- rows ----------

export interface RowProps {
  row: FlatRow;
  top: number;
  selected: boolean;
  /** When this window got the row's change live (ms epoch), while it still flashes. */
  flash: number | null;
  ago: string;
  me: Me | null;
  onClick(row: FlatRow, e: MouseEvent): void;
  onToggle(key: string): void;
  onScenario(s: string): void;
}

const FLASH_MS = 2400;

function flashStyle(top: number, h: number, flash: number | null): CSSProperties {
  const s: CSSProperties = { transform: `translateY(${top}px)`, height: h };
  if (flash !== null) (s as Record<string, string>)["--flash-delay"] = `-${Math.min(FLASH_MS, Math.max(0, Date.now() - flash))}ms`;
  return s;
}

function EventRowView({ row, top, selected, flash, ago, me, onClick, onToggle, onScenario }: RowProps) {
  if (row.kind !== "event") return null;
  const e = row.ev;
  const n = row.group.events.length;
  const def = typeDef(e.entity_type);
  const label = e.label || `${def.label} ${shortId(e.entity_id)}`;
  const cls = `cw-row ev${selected ? " sel" : ""}${flash !== null ? " flash" : ""}${row.expanded ? " open" : ""}`;
  return (
    <div className={cls} style={flashStyle(top, 58, flash)} role="option" aria-selected={selected} data-key={row.key} data-seq={e.seq} onClick={(ev) => onClick(row, ev)}>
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
      <OpChip op={e.op} />
      <EntityIcon type={e.entity_type} />
      <span className="cw-main">
        <span className="l1">
          <span className={`cw-label${isCode(label) ? " mono" : ""}`}>{label}</span>
          <span className="cw-sum">{e.summary || e.action}</span>
          {n > 1 && (
            <span className="cw-count" title={`${n} changes by the same actor to this record within 2 s of each other`}>
              ×{n}
            </span>
          )}
        </span>
        <span className="l2">
          <span className="cw-type">{def.label}</span>
          <Diff changes={e.changes} />
          {!e.changes.length && <span className="cw-action mono">{e.action}</span>}
        </span>
      </span>
      <span className="cw-scn-col">{e.scenario && <ScenarioTag s={e.scenario} onPick={onScenario} />}</span>
      <ActorBadge a={e.actor} me={me} />
      <time className="cw-time" dateTime={e.at} title={exactTime(e.at)}>
        {ago}
      </time>
    </div>
  );
}

function ChildRowView({ row, top, selected, flash, me, onClick }: RowProps) {
  if (row.kind !== "child") return null;
  const e = row.ev;
  const head = row.group.events[0];
  return (
    <div className={`cw-row child${selected ? " sel" : ""}${row.last ? " last" : ""}${flash !== null ? " flash" : ""}`} style={flashStyle(top, 40, flash)} role="option" aria-selected={selected} data-key={row.key} data-seq={e.seq} onClick={(ev) => onClick(row, ev)}>
      <span className="cw-rail" aria-hidden />
      <OpChip op={e.op} small />
      <span className="cw-main one">
        <span className="cw-sum">{e.summary || e.action}</span>
        <Diff changes={e.changes} max={3} />
      </span>
      <ActorBadge a={e.actor} me={me} compact />
      <time className="cw-time" dateTime={e.at} title={exactTime(e.at)}>
        {offsetLabel(head, e)}
      </time>
    </div>
  );
}

function GapRowView({ row, top }: RowProps) {
  if (row.kind !== "gap") return null;
  return (
    <div className="cw-row gap" style={{ transform: `translateY(${top}px)`, height: 34 }} role="separator">
      <span>{row.missing ? `${row.missing.toLocaleString()} change${row.missing === 1 ? "" : "s"} landed while this tab was too far behind; they're not shown` : "Reconnected from scratch: older changes below may not continue"}</span>
    </div>
  );
}

function RowView(p: RowProps) {
  if (p.row.kind === "event") return <EventRowView {...p} />;
  if (p.row.kind === "child") return <ChildRowView {...p} />;
  return <GapRowView {...p} />;
}

const same = (a: RowProps, b: RowProps) => {
  if (a.top !== b.top || a.selected !== b.selected || a.flash !== b.flash || a.ago !== b.ago || a.me !== b.me) return false;
  const x = a.row;
  const y = b.row;
  if (x.kind !== y.kind || x.key !== y.key) return false;
  if (x.kind === "event" && y.kind === "event") return x.ev === y.ev && x.expanded === y.expanded && x.group.events.length === y.group.events.length;
  if (x.kind === "child" && y.kind === "child") return x.ev === y.ev && x.last === y.last;
  return x.kind === "gap" && y.kind === "gap" && x.missing === y.missing;
};

export const Row = memo(RowView, same);

export { FLASH_MS };

/** When the row's change arrived live (ms epoch) while it still flashes at `now`, else null. */
export function flashOf(row: FlatRow, arrived: ReadonlyMap<number, number>, now: number): number | null {
  if (row.kind === "gap") return null;
  const t = arrived.get(row.ev.seq);
  return t !== undefined && now - t < FLASH_MS ? t : null;
}

export type { ChangeEvent };
