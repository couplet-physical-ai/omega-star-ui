// The human layer's components: Code, Status, SimBadge, Lede, Who, When, Empty, Section, Term, Facts,
// EntityTitle and EventLine. Compact, keyboard-reachable, both themes (styles/human.css, h-* classes).

import { ArrowRight, Bot, Check, ChevronRight, Copy, FlaskConical, Inbox, Settings2, type LucideIcon } from "lucide-react";
import { useEffect, useId, useState, type ReactNode } from "react";
import { useNow } from "../../omega/replay/clock";
import { explainCode, type CodeInfo } from "./codes";
import { eventSentence, type EventInput } from "./events";
import { describeActor, isSimulated, scenarioName, scenarioOf, when, type ActorInput } from "./format";
import { codeOf, humanTitle, type TitleContext } from "./titles";
import { Tip } from "./Tip";
import { fieldWord, SIM_KEYS, statusWord, term as termOf, valueText, type Tier, type Tone } from "./vocab";

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

// ---------- Code ----------

export interface CodeProps {
  /** The identifier itself (copied on click). */
  value: string;
  /** Show the short human name instead of the code (the code stays in the tooltip and the copy). */
  short?: boolean;
  /** Override the tooltip's explanation (else explainCode's). */
  explain?: ReactNode;
  /** No copy-on-click (inside another button or link). */
  noCopy?: boolean;
  /** Long codes keep their distinguishing tail: "X04R1-…-005E-00A1" (the full code is in the tooltip). */
  truncate?: "middle";
  /** Show the whole code, wrapping onto more lines in a narrow cell (instead of one line cut with "…"). */
  wrap?: boolean;
  className?: string;
}

/** `data-*` attributes passed through to a kit element (replay / present hooks, test ids). */
export type DataAttrs = { [key: `data-${string}`]: string | undefined };

/** "X04R1-E280-6894-005E-00A1" → "X04R1-…-005E-00A1": the first and last two dash parts. */
export function middle(code: string, max = 18): string {
  if (code.length <= max) return code;
  const parts = code.split("-");
  if (parts.length >= 5) {
    const dashed = `${parts[0]}-…-${parts.slice(-2).join("-")}`;
    if (dashed.length <= max + 6) return dashed;
  }
  // A long hash tail or one huge part: keep the head and the last few characters.
  const keep = Math.floor((max - 1) / 2);
  return `${code.slice(0, keep)}…${code.slice(-keep)}`;
}

/** An identifier as a small mono chip: click copies it, hover / focus explains it. */
export function Code({ value, short, explain, noCopy, truncate, wrap, className }: CodeProps) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(false), 1400);
    return () => window.clearTimeout(t);
  }, [copied]);
  if (!value) return null;
  const info = explainCode(value);
  const text = short && info ? info.short : truncate === "middle" ? middle(value) : value;
  const showFull = text !== value;
  const tip = (
    <>
      {(explain ?? info?.explain) && <span className="h-tip-text">{explain ?? info?.explain}</span>}
      {(showFull || !noCopy) && (
        <span className="h-tip-meta">
          {showFull && <span className="h-tip-code">{value}</span>}
          {!noCopy && <span>{copied ? "Copied" : "Click to copy"}</span>}
        </span>
      )}
    </>
  );
  if (noCopy) {
    return (
      <Tip content={tip}>
        <span className={cx("h-code", short && "short", wrap && "wrap", className)} tabIndex={0}>
          {text}
        </span>
      </Tip>
    );
  }
  const copy = (e: React.MouseEvent) => {
    e.stopPropagation();
    void navigator.clipboard?.writeText(value).then(() => setCopied(true), () => {});
  };
  const Icon = copied ? Check : Copy;
  return (
    <Tip content={tip}>
      <button type="button" className={cx("h-code", short && "short", wrap && "wrap", copied && "copied", className)} onClick={copy} aria-label={`${text}. Copy ${value}`}>
        <span className="h-code-text">{text}</span>
        <Icon className="h-code-icon" size={11} aria-hidden />
        <span className="h-sr" aria-live="polite">{copied ? "Copied" : ""}</span>
      </button>
    </Tip>
  );
}

// ---------- Status ----------

export interface StatusProps {
  /** Record type or enum family: "lot", "serial", "ncr_severity", "stock_move"… */
  entity?: string | null;
  value: string | null | undefined;
  /** When the value isn't the `status` column: "severity", "disposition", "source_status"… */
  field?: string;
  /** Override the label / tone (e.g. a computed state). */
  label?: string;
  tone?: Tone;
  className?: string;
  /** `data-*` attributes on the pill itself (`{ "data-present": "status" }`). */
  attrs?: DataAttrs;
}

/** A status pill: sentence-case label in its tone, what it means on hover / focus. */
export function Status({ entity, value, field, label, tone, className, attrs }: StatusProps) {
  if (!value && !label) return null;
  const w = statusWord(entity, value ?? "", field);
  const t = tone ?? w.tone;
  const pill = (
    <span {...attrs} className={cx("pill h-status", t !== "neutral" && t, className)} tabIndex={w.meaning ? 0 : undefined}>
      <span className="h-dot" aria-hidden />
      {label ?? w.label}
    </span>
  );
  return w.meaning ? <Tip content={w.meaning}>{pill}</Tip> : pill;
}

// ---------- SimBadge ----------

/** "Simulated": shown once per record (next to the title) instead of simulated/classification/scenario rows. */
export function SimBadge({ scenario, compact, className }: { scenario?: string | null; compact?: boolean; className?: string }) {
  const name = scenario ? scenarioName(scenario) : "";
  const tip = `Made-up data${name ? ` from the ${name}` : " from a simulation"}. Not real hardware.`;
  return (
    <Tip content={tip}>
      <span className={cx("h-sim", compact && "compact", className)} tabIndex={0} aria-label={compact ? `Simulated. ${tip}` : undefined}>
        <FlaskConical size={12} aria-hidden />
        {!compact && "Simulated"}
      </span>
    </Tip>
  );
}

// ---------- Lede ----------

/** One plain sentence under the title: what this is and what state it's in. */
export function Lede({ children, className }: { children: ReactNode; className?: string }) {
  return children ? <p className={cx("h-lede", className)}>{children}</p> : null;
}

// ---------- Who ----------

const ICONS: Record<string, LucideIcon> = { agent: Bot, llm: Bot, sim: FlaskConical, app: Bot, service: Settings2, system: Settings2 };

/** "Puranjay Prashanth · via manufacturing simulation", with initials (people) or an icon (agents, system). */
export function Who({ actor, compact, className }: { actor: ActorInput | null | undefined; compact?: boolean; className?: string }) {
  const a = describeActor(actor);
  const Icon = a.initials ? null : ICONS[a.kind] ?? Bot;
  return (
    <span className={cx("h-who", compact && "compact", className)} title={a.title}>
      <span className={cx("h-avatar", !a.initials && "icon", a.kind === "sim" && "sim")} aria-hidden>
        {a.initials || (Icon && <Icon size={11} />)}
      </span>
      <span className="h-who-name">{a.primary}</span>
      {a.via && !compact && <span className="h-who-via">{a.via}</span>}
    </span>
  );
}

// ---------- When ----------

/**
 * "2 h ago" / "Yesterday 14:05", the full date on hover; counts from the as-of instant on replayed pages.
 * `sim`: the time came from a simulation; a future one says so instead of reading like a promise.
 */
export function When({ ts, className, prefix, sim, future }: { ts: string | number | Date | null | undefined; className?: string; prefix?: string; sim?: boolean; /** "warn": a recorded fact dated after now gets a warning mark and says so (sim clocks run ahead). */ future?: "warn" }) {
  const now = useNow();
  const [, tick] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => tick((n) => n + 1), 60_000);
    return () => window.clearInterval(t);
  }, []);
  const w = when(ts, { now });
  if (!w.rel) return null;
  const ahead = Date.parse(w.iso) > now + 60_000;
  const simFuture = sim && ahead;
  const warn = future === "warn" && ahead;
  const title = warn ? `${w.abs} · dated in the future: a simulation clock or a wrong date` : simFuture ? `${w.abs} · a simulated time, in the future` : w.abs;
  return (
    <time className={cx("h-when", simFuture && "sim-future", warn && "future-warn", className)} dateTime={w.iso} title={title}>
      {prefix ? `${prefix} ${w.rel.replace(/^(Today|Yesterday|Tomorrow)\b/, (m) => m.toLowerCase())}` : w.rel}
      {warn && <span className="h-when-flag"> · future date</span>}
    </time>
  );
}

// ---------- Empty ----------

/** An empty state: what's missing in a few words, and the one thing to do about it. */
export function Empty({ title, children, action, icon: Icon = Inbox, compact, className }: { title: ReactNode; children?: ReactNode; action?: ReactNode; icon?: LucideIcon; compact?: boolean; className?: string }) {
  return (
    <div className={cx("h-empty", compact && "compact", className)} role="status">
      <Icon size={compact ? 14 : 18} aria-hidden className="h-empty-icon" />
      <div className="h-empty-text">
        <div className="h-empty-title">{title}</div>
        {children && <div className="h-empty-body">{children}</div>}
      </div>
      {action && <div className="h-empty-action">{action}</div>}
    </div>
  );
}

// ---------- ErrorNote ----------

/**
 * An error in people's words: what happened, what to do (one action), and the technical detail
 * (status, code, raw message) behind a "Details" disclosure. role=alert.
 */
export function ErrorNote({ title, children, action, detail, className }: { title: ReactNode; children?: ReactNode; action?: ReactNode; detail?: ReactNode; className?: string }) {
  return (
    <div className={cx("h-error", className)} role="alert">
      <div className="h-error-main">
        <div className="h-error-title">{title}</div>
        {children && <div className="h-error-body">{children}</div>}
        {detail && (
          <details className="h-error-detail">
            <summary>Details</summary>
            <div className="h-error-raw">{detail}</div>
          </details>
        )}
      </div>
      {action && <div className="h-error-action">{action}</div>}
    </div>
  );
}

// ---------- NextStep ----------

/** "What do I do next": one sentence and the button that takes you there (read-only pages link to where the action lives). */
export function NextStep({ children, action, onClick, more, className }: { children: ReactNode; action?: ReactNode; onClick?(): void; /** Secondary links after the one button ("Open in ChangeWatch"). */ more?: ReactNode; className?: string }) {
  return (
    <div className={cx("h-next", !!(action || more) && "has-acts", className)}>
      <ArrowRight size={14} aria-hidden className="h-next-icon" />
      {/* Text and actions wrap as one block: on narrow panes the actions drop under the text, never squeeze it. */}
      <div className="h-next-body">
        <div className="h-next-text">{children}</div>
        {(action || more) && (
          <div className="h-next-acts">
            {action && (onClick ? <button type="button" className="btn" onClick={onClick}>{action}</button> : <div className="h-next-action">{action}</div>)}
            {more && <div className="h-next-more">{more}</div>}
          </div>
        )}
      </div>
    </div>
  );
}

// ---------- Section ----------

export interface SectionProps {
  title: ReactNode;
  count?: number | null;
  /** Buttons / links on the right of the heading. */
  action?: ReactNode;
  /** For deep links and aria-labelledby. */
  id?: string;
  children?: ReactNode;
  className?: string;
  /** No card chrome (inside another card). */
  plain?: boolean;
}

/** A titled block: heading + count + action, then its content. Always named by its heading (a findable region). */
export function Section({ title, count, action, id, children, className, plain }: SectionProps) {
  const auto = useId();
  const hid = id ? `${id}-h` : `h-sec${auto.replace(/:/g, "")}`;
  return (
    <section className={cx("h-section", plain && "plain", className)} id={id} aria-labelledby={hid}>
      <header className="h-section-head">
        <h2 id={hid} className="h-section-title">
          {title}
          {typeof count === "number" && <span className="h-count" aria-label={`(${count})`}>{count.toLocaleString("en-US")}</span>}
        </h2>
        {action && <div className="h-section-action">{action}</div>}
      </header>
      {children}
    </section>
  );
}

// ---------- Term ----------

/** A word a newcomer won't know, dotted-underlined; its definition on hover / focus. Unknown terms render plain. */
export function Term({ name, children, def }: { name: string; children?: ReactNode; def?: ReactNode }) {
  const t = termOf(name);
  const d = def ?? t?.def;
  const text = children ?? t?.term ?? name;
  if (!d) return <>{text}</>;
  return (
    <Tip content={<><strong>{t?.term ?? name}</strong> {d}</>}>
      <span className="h-term" tabIndex={0}>
        {text}
      </span>
    </Tip>
  );
}

// ---------- Facts ----------

export interface Fact {
  /** The field key (for its label, tier and hint); optional when `label` is given. */
  key?: string;
  label?: ReactNode;
  /** What to show; null / "" / [] hide the row. Primitives format through valueText. */
  value: ReactNode;
  tier?: Tier;
  /** Hover text for the label. */
  hint?: string;
  /** Span the whole row (long text). */
  wide?: boolean;
}

export interface FactsProps {
  facts: readonly (Fact | null | false | undefined)[];
  /** Record type, for labels / tiers / enum words. */
  entity?: string | null;
  /** At most this many above the fold (default 6). */
  max?: number;
  /** Fill the fold with secondary facts when core ones are fewer than `max`. */
  fill?: boolean;
  /** Show internal-tier facts in More details (off: they are dropped). */
  showInternal?: boolean;
  /** Controlled "More details" (for a tab param). */
  open?: boolean;
  onOpenChange?(open: boolean): void;
  moreLabel?: string;
  className?: string;
}

const isEmpty = (v: ReactNode) => v === null || v === undefined || v === "" || v === false || (Array.isArray(v) && v.length === 0);
const RANK: Record<Tier, number> = { core: 0, secondary: 1, details: 2, internal: 3 };

function renderValue(f: Fact, entity?: string | null): ReactNode {
  const v = f.value;
  if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
    const t = valueText(f.key ?? "", v, entity);
    if (!t.text) return null;
    if (t.code) return <Code value={t.text} />;
    if (f.key === "status" || t.tone) return <Status entity={entity} value={String(v)} field={f.key} />;
    return t.title ? <span title={t.title}>{t.text}</span> : t.text;
  }
  return v;
}

/** Labelled facts: empty ones hidden, core first (≤ max), the rest behind "More details". */
export function Facts({ facts, entity, max = 6, fill, showInternal, open, onOpenChange, moreLabel = "More details", className }: FactsProps) {
  const rows = facts
    .filter((f): f is Fact => !!f)
    .map((f) => {
      const w = f.key ? fieldWord(f.key, entity) : null;
      const tier = f.tier ?? w?.tier ?? "secondary";
      return { ...f, tier, label: f.label ?? w?.label ?? "", hint: f.hint ?? w?.hint, node: renderValue(f, entity) };
    })
    .filter((f) => !isEmpty(f.node) && (showInternal || f.tier !== "internal"));
  const sorted = rows.map((r, i) => ({ r, i })).sort((a, b) => RANK[a.r.tier] - RANK[b.r.tier] || a.i - b.i).map((x) => x.r);
  const foldable = sorted.filter((r) => r.tier === "core" || (fill && r.tier === "secondary"));
  const top = foldable.slice(0, max);
  const rest = sorted.filter((r) => !top.includes(r));
  if (!top.length && !rest.length) return null;
  const list = (items: typeof rows) => (
    <dl className="h-facts-grid">
      {items.map((r, i) => (
        <div key={(r.key ?? "") + i} className={cx("h-fact", r.wide && "wide")}>
          <dt>{r.hint ? <Term name="" def={r.hint}>{r.label}</Term> : r.label}</dt>
          <dd>{r.node}</dd>
        </div>
      ))}
    </dl>
  );
  return (
    <div className={cx("h-facts", className)}>
      {top.length > 0 && list(top)}
      {rest.length > 0 && (
        <details
          className="h-more"
          open={open}
          onToggle={(e) => onOpenChange?.((e.currentTarget as HTMLDetailsElement).open)}
        >
          <summary>
            <ChevronRight size={13} aria-hidden className="h-more-chev" />
            {top.length ? moreLabel : "Details"} <span className="h-count">{rest.length}</span>
          </summary>
          {list(rest)}
        </details>
      )}
    </div>
  );
}

/** A record's own fields (and its attrs) as Facts: sim keys dropped, ids left for the caller to render as links. */
export function factsFrom(row: Record<string, unknown> | null | undefined, opts: { skip?: readonly string[]; render?: Record<string, ReactNode> } = {}): Fact[] {
  if (!row) return [];
  const skip = new Set(["id", "created_at", "updated_at", "attrs", "meta", ...(opts.skip ?? [])]);
  const out: Fact[] = [];
  const push = (k: string, v: unknown) => {
    if (skip.has(k) || SIM_KEYS.has(k)) return;
    const r = opts.render?.[k];
    if (r !== undefined) out.push({ key: k, value: r });
    else if (v === null || typeof v !== "object" || Array.isArray(v)) out.push({ key: k, value: Array.isArray(v) ? v.join(", ") : (v as string | number | boolean | null) });
  };
  for (const [k, v] of Object.entries(row)) push(k, v);
  const attrs = (row.attrs ?? row.meta) as Record<string, unknown> | undefined;
  if (attrs && typeof attrs === "object") for (const [k, v] of Object.entries(attrs)) if (!(k in row)) push(k, v);
  const keep = (k: string) => !(opts.skip ?? []).includes(k);
  if (keep("created_at")) out.push({ key: "created_at", value: row.created_at as string });
  if (keep("updated_at")) out.push({ key: "updated_at", value: row.updated_at as string });
  if (keep("id")) out.push({ key: "id", value: row.id as string, tier: "details" });
  return out;
}

// ---------- EntityTitle ----------

export interface EntityTitleProps {
  /** The human title: what the thing is ("Frame + brackets kit for P3 #0088"). */
  title: ReactNode;
  /** The record kind ("lot"), shown small above the title. */
  kind?: string;
  kindLabel?: ReactNode;
  /** The record's code, as a small chip after the kind. */
  code?: string | null;
  /** Middle-truncate a long code chip (hash-named revisions, 70+ character codes); the full code stays in the tooltip and copy. */
  codeTruncate?: "middle";
  /** `{ entity, value }` for the Status pill. */
  status?: { entity?: string | null; value: string | null | undefined; field?: string } | null;
  sim?: boolean;
  scenario?: string | null;
  /** An icon tile on the left (e.g. the kind's icon). */
  icon?: ReactNode;
  /** Buttons on the right. */
  actions?: ReactNode;
  /** Under the title: the lede. */
  children?: ReactNode;
  level?: 1 | 2;
  className?: string;
  /** `data-*` attributes on the `<header>` (`{ "data-present": "header" }` for replay / present). */
  headProps?: DataAttrs;
  /** `data-*` attributes on the status pill (`{ "data-present": "status" }`). */
  statusProps?: DataAttrs;
}

/** A record's header: kind · code · status · simulated above a human title, the lede below. */
export function EntityTitle({ title, kind, kindLabel, code, codeTruncate, status, sim, scenario, icon, actions, children, level = 1, className, headProps, statusProps }: EntityTitleProps) {
  const H = level === 1 ? "h1" : "h2";
  const kl = kindLabel ?? (kind ? <Term name={kind}>{kindLabelOf(kind)}</Term> : null);
  return (
    <header {...headProps} className={cx("h-title", className)}>
      {icon && <div className="h-title-icon" aria-hidden>{icon}</div>}
      <div className="h-title-text">
        <div className="h-eyebrow">
          {kl && <span className="h-kind">{kl}</span>}
          {code && <Code value={code} truncate={codeTruncate} />}
          {status && status.value && <Status entity={status.entity ?? kind} value={status.value} field={status.field} attrs={statusProps} />}
          {sim && <SimBadge scenario={scenario} />}
        </div>
        <H className="h-title-h">{title}</H>
        {children}
      </div>
      {actions && <div className="h-title-actions">{actions}</div>}
    </header>
  );
}

/** EntityTitle from a record: the human title, its code, status, and the sim badge, all derived. */
export function RecordTitle({ kind, row, ctx, ...rest }: { kind: string; row: Record<string, unknown> | null | undefined; ctx?: TitleContext } & Omit<EntityTitleProps, "title" | "kind" | "code" | "status" | "sim" | "scenario">) {
  if (!row) return null;
  const status = typeof row.status === "string" ? row.status : null;
  return (
    <EntityTitle
      kind={kind}
      title={humanTitle(kind, row, ctx) || kindLabelOf(kind)}
      code={codeOf(kind, row) || null}
      status={status ? { value: status } : null}
      sim={isSimulated(row)}
      scenario={scenarioOf(row)}
      {...rest}
    />
  );
}

const kindLabelOf = (kind: string) => {
  const t = termOf(kind);
  return t?.term ?? kind.charAt(0).toUpperCase() + kind.slice(1).replace(/_/g, " ");
};

// ---------- EventLine ----------

/**
 * One audit / ChangeWatch event as a line: the sentence, then who and when. `count` > 1 renders a
 * collapsed burst ("… was moved 4 times"); pass `groupBursts(events)[i].events.length`.
 */
export function EventLine({ event, at, count = 1, code = true, actor = true, className }: { event: EventInput; at?: string | number | null; count?: number; code?: boolean; /** false drops the who line, e.g. when `sameActor(previous, event)`. */ actor?: boolean; className?: string }) {
  const s = eventSentence(event);
  return (
    <div className={cx("h-event", className)}>
      <span className="h-event-text">
        {s.text}
        {count > 1 && (count === 2 ? " twice" : ` ${count} times`)}
        {s.isSim && s.who.kind !== "sim" && <SimBadge compact scenario={event.scenario} />}
      </span>
      <span className="h-event-meta">
        {actor && <Who actor={event.actor} />}
        {at != null && <When ts={at} />}
        {code && s.code && <Code value={s.code} />}
      </span>
    </div>
  );
}

/** Re-exported so callers can show a code's short name without the chip. */
export type { CodeInfo };
