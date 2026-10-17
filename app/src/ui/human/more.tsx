// Kit v2 components the audits asked for across pages: Problem (errors in people's words), MoreDetails,
// clickable table rows, LivePill, Named, SimNotice, Segmented, InlineConfirm, IconButton, FileCard, Qty,
// Capped. Compact, keyboard-reachable, both themes (styles/human.css, h-* classes).

import {
  ArrowLeftRight, Barcode, Bot, Box, Boxes, Building2, Cable, Check, ChevronRight, ClipboardCheck, Copy as CopyIcon, File as FileIcon, FileText, Flag, FlaskConical, Gauge, GitBranch,
  ListChecks, MapPin, Package, PenTool, PlugZap, RefreshCw, ScanLine, SearchX, Server, ShieldAlert, ShoppingCart, Target, TriangleAlert, Truck, Info as InfoIcon, OctagonAlert, User, Wrench, type LucideIcon,
} from "lucide-react";
import { useEffect, useId, useRef, useState, type HTMLAttributes, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useNow } from "../../omega/replay/clock";
import { Code, ErrorNote } from "./components";
import { initialsOf, plural, scenarioName, when } from "./format";
import { bytes, errorText, fileKind, stockText, type ErrorAction } from "./helpers";
import { Tip } from "./Tip";

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

// ---------- Problem ----------

export interface ProblemProps {
  /** Whatever was thrown or returned (ConnectError, TypeError, string). */
  error: unknown;
  /** What was being loaded, for the not-found sentence: "this lot". */
  what?: string;
  /** True when the failed call was a write (changes the 403 advice). */
  writing?: boolean;
  onRetry?(): void;
  onSignIn?(): void;
  onSearch?(): void;
  /** Override the title (keep errorText's fix and detail). */
  title?: ReactNode;
  className?: string;
}

const ACTION_LABEL: Record<Exclude<ErrorAction, null>, string> = { retry: "Retry", "sign-in": "Sign in", settings: "Open settings", search: "Search", wait: "Retry" };

/**
 * An error card in people's words: `errorText` picks the title, the fix and the one button; the status,
 * code and raw message sit behind "Details". Server hints written for agents never show. Null for no error.
 */
export function Problem({ error, what, writing, onRetry, onSignIn, onSearch, title, className }: ProblemProps) {
  if (error === null || error === undefined || error === false) return null;
  const w = errorText(error, { what, writing });
  const run = w.action === "sign-in" ? onSignIn : w.action === "search" ? onSearch : onRetry;
  const action = w.action && run ? <button type="button" className="btn" onClick={run}>{ACTION_LABEL[w.action]}</button> : onRetry && w.kind !== "forbidden" ? <button type="button" className="btn" onClick={onRetry}>Retry</button> : null;
  return (
    <ErrorNote title={title ?? w.title} action={action} detail={w.detail || undefined} className={className}>
      {w.fix}
    </ErrorNote>
  );
}

// ---------- MoreDetails ----------

/**
 * "More details ›": a disclosure for raw IDs, internal fields and producer notes. Closed by default;
 * native <details>, so it works with the keyboard and find-in-page.
 */
export function MoreDetails({ children, label = "More details", open, onOpenChange, className }: { children: ReactNode; label?: ReactNode; open?: boolean; onOpenChange?(open: boolean): void; className?: string }) {
  if (children === null || children === undefined || children === false) return null;
  return (
    <details className={cx("h-more h-details", className)} open={open} onToggle={onOpenChange ? (e) => onOpenChange((e.currentTarget as HTMLDetailsElement).open) : undefined}>
      <summary>
        <ChevronRight size={13} aria-hidden className="h-more-chev" />
        {label}
      </summary>
      <div className="h-details-body">{children}</div>
    </details>
  );
}

// ---------- clickable rows ----------

const INTERACTIVE = "a, button, input, select, textarea, label, summary, [role=button], [role=link], [contenteditable=true]";

/**
 * Props for a table row that opens something when clicked anywhere. Keyboard users get the real link or
 * button in the row's first cell (`RowLink`); this only adds the mouse target, the hover and the selected
 * state. Clicks on other controls in the row, and drags that select text, don't open it.
 *   <tr {...rowLinkProps(() => open(row), { selected: row.id === sel })}><td><RowLink onOpen={() => open(row)}>{name}</RowLink></td>…</tr>
 */
export function rowLinkProps(open: (e: MouseEvent<HTMLElement>) => void, opts: { selected?: boolean; className?: string } = {}): HTMLAttributes<HTMLElement> & { "data-selected"?: "true" } {
  return {
    className: cx("h-row-link", opts.selected && "is-selected", opts.className),
    "data-selected": opts.selected ? "true" : undefined,
    onClick: (e: MouseEvent<HTMLElement>) => {
      const t = e.target as Element | null;
      if (t?.closest?.(INTERACTIVE) && t.closest(INTERACTIVE) !== e.currentTarget) return;
      if (typeof window !== "undefined" && String(window.getSelection?.() ?? "").length > 0) return;
      open(e);
    },
  };
}

/** The keyboard target of a clickable row: a real link (`href`) or button, styled as the row's name. */
export function RowLink({ children, onOpen, href, current, className }: { children: ReactNode; onOpen?(e: MouseEvent<HTMLElement>): void; href?: string; current?: boolean; className?: string }) {
  const cls = cx("h-row-link-main", className);
  const click = (e: MouseEvent<HTMLElement>) => {
    e.stopPropagation();
    if (href && onOpen && !e.metaKey && !e.ctrlKey && !e.shiftKey) e.preventDefault();
    onOpen?.(e);
  };
  if (href) return <a className={cls} href={href} onClick={click} aria-current={current ? "true" : undefined}>{children}</a>;
  return <button type="button" className={cls} onClick={click} aria-current={current ? "true" : undefined}>{children}</button>;
}

// ---------- LivePill ----------

/**
 * Where the data on screen came from and when: "Live · 14:05", "Updating…", "Couldn't update · showing 14:05".
 * `at` is the last successful load. Click (when `onRefresh`) reloads.
 */
export function LivePill({ at, loading, error, onRefresh, label = "Live", className, streaming, paused, offline }: {
  at: string | number | Date | null | undefined; loading?: boolean; error?: unknown; onRefresh?(): void; label?: string; className?: string;
  /** (v4) Pushed updates (a live sheet, ChangeWatch): "Live" without a time while connected; `at` is the last update. */
  streaming?: boolean;
  /** (v4) Updates paused by the person (ChangeWatch's Pause stays its own button): "Paused · 3 min ago", grey dot. */
  paused?: boolean;
  /** (v4) The connection is down: "Offline · updated 3 min ago", grey dot. */
  offline?: boolean;
}) {
  const now = useNow();
  const w = when(at, { now });
  const failed = error !== null && error !== undefined && error !== false;
  const rel = w.rel.replace(/^(Today|Yesterday)\b/, (m) => m.toLowerCase());
  const text = offline ? `Offline${rel ? ` · updated ${rel}` : ""}` : paused ? `Paused${rel ? ` · ${rel}` : ""}` : loading ? "Updating…" : failed ? (w.rel ? `Couldn't update · showing ${w.rel.toLowerCase()}` : "Couldn't load") : rel && !streaming ? `${label} · ${rel}` : label;
  const tip = offline ? `Not connected, so this isn't updating${w.abs ? `; the data is from ${w.abs}` : ""}.`
    : paused ? `Updates are paused${w.abs ? `; the data is from ${w.abs}` : ""}.`
    : failed ? `The last update failed${w.abs ? `; the data is from ${w.abs}` : ""}.${onRefresh ? " Click to retry." : ""}`
    : streaming ? `Updates as Omega Star changes${w.abs ? `; last change ${w.abs}` : ""}.`
    : w.abs ? `Loaded ${w.abs}.${onRefresh ? " Click to refresh." : ""}` : "Not loaded yet.";
  const cls = cx("h-live", offline || paused ? "off" : failed ? "bad" : loading ? "busy" : "ok", className);
  const body = (
    <>
      <span className="h-live-dot" aria-hidden />
      <span>{text}</span>
      {onRefresh && <RefreshCw size={11} aria-hidden className="h-live-icon" />}
    </>
  );
  return (
    <Tip content={tip}>
      {onRefresh ? (
        <button type="button" className={cls} onClick={onRefresh} disabled={loading} aria-live="polite">{body}</button>
      ) : (
        <span className={cls} tabIndex={0} aria-live="polite">{body}</span>
      )}
    </Tip>
  );
}

// ---------- Named ----------

/** A record's name first, its code as a muted chip after it ("Wiring harness  X04R1-…-005E-00A1"). No name → the chip alone. */
export function Named({ name, code, truncate = "middle", className }: { name?: ReactNode; code?: string | null; truncate?: "middle" | false; className?: string }) {
  if (!name && !code) return null;
  return (
    <span className={cx("h-named", className)}>
      {name && <span className="h-named-name">{name}</span>}
      {code && <Code value={code} truncate={truncate || undefined} className="h-named-code" />}
    </span>
  );
}

// ---------- SimNotice ----------

/**
 * One line above a list that mixes made-up and real rows: "28 of 40 are simulated" with a Hide / Show
 * toggle (the page filters). Nothing when there are no simulated rows.
 */
export function SimNotice({ count, total, hidden, onToggle, noun = "row", scenario, note, className }: { count: number; total?: number; hidden?: boolean; onToggle?(hide: boolean): void; noun?: string; /** Names the source when all rows come from one simulation. */ scenario?: string | null; /** Your own sentence instead of the counted one ("Findings on this page come from simulation runs. The robots are real machines."). */ note?: ReactNode; className?: string }) {
  if (!count) return null;
  const all = total !== undefined && count >= total;
  const from = scenario ? `the ${scenarioName(scenario)}` : "simulations";
  const text = note ?? (all ? `All of these ${plural(noun)} are made-up data from ${from}.` : `${count}${total !== undefined ? ` of ${total}` : ""} ${count === 1 && total === undefined ? noun : plural(noun)} ${count === 1 && total === undefined ? "is" : "are"} simulated${hidden ? " and hidden" : ""}.`);
  return (
    <div className={cx("h-simnote", className)} role="note">
      <FlaskConical size={13} aria-hidden />
      <span className="h-simnote-text">{text}</span>
      {onToggle && !all && (
        <button type="button" className="btn ghost h-simnote-btn" aria-pressed={!!hidden} onClick={() => onToggle(!hidden)}>
          {hidden ? "Show simulated" : "Hide simulated"}
        </button>
      )}
    </div>
  );
}

// ---------- Segmented ----------

export interface SegmentOption<V extends string> {
  value: V;
  label: ReactNode;
  count?: number;
  /** Tooltip / accessible description. */
  hint?: string;
}

/**
 * A row of toggle buttons (aria-pressed) for filters and views. Options with `count: 0` hide unless
 * selected (`keepZero` keeps them, dimmed). `label` names the group for screen readers.
 */
export function Segmented<V extends string>({ options, value, onChange, label, keepZero, size, className }: { options: readonly SegmentOption<V>[]; value: V; onChange(v: V): void; label: string; keepZero?: boolean; size?: "sm"; className?: string }) {
  const shown = options.filter((o) => keepZero || o.count !== 0 || o.value === value);
  return (
    <div className={cx("h-seg", size === "sm" && "sm", className)} role="group" aria-label={label}>
      {shown.map((o) => (
        <button key={o.value} type="button" className={cx("h-seg-btn", o.count === 0 && "zero")} aria-pressed={o.value === value} title={o.hint} onClick={() => onChange(o.value)}>
          {o.label}
          {typeof o.count === "number" && <span className="h-seg-n">{o.count.toLocaleString("en-US")}</span>}
        </button>
      ))}
    </div>
  );
}

// ---------- InlineConfirm ----------

/**
 * A destructive action that asks once, in place: "Remove" → "Remove this lot? [Remove] [Cancel]".
 * No modal; Escape or a 6 s pause cancels; focus moves to the confirm button.
 */
export function InlineConfirm({ label, question, confirmLabel, onConfirm, danger = true, busy, disabled, className }: { label: ReactNode; question?: ReactNode; confirmLabel?: ReactNode; onConfirm(): void; danger?: boolean; busy?: boolean; disabled?: boolean; className?: string }) {
  const [asking, setAsking] = useState(false);
  const yes = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!asking) return;
    yes.current?.focus();
    const t = window.setTimeout(() => setAsking(false), 6000);
    return () => window.clearTimeout(t);
  }, [asking]);
  const key = (e: KeyboardEvent) => {
    if (e.key === "Escape") setAsking(false);
  };
  if (!asking) {
    return <button type="button" className={cx("btn", danger && "danger", className)} disabled={disabled || busy} onClick={() => setAsking(true)}>{busy ? "Working…" : label}</button>;
  }
  return (
    <span className={cx("h-confirm", className)} role="group" onKeyDown={key}>
      <span className="h-confirm-q">{question ?? "Are you sure?"}</span>
      <button ref={yes} type="button" className={cx("btn", danger && "danger solid")} onClick={() => { setAsking(false); onConfirm(); }}>{confirmLabel ?? label}</button>
      <button type="button" className="btn ghost" onClick={() => setAsking(false)}>Cancel</button>
    </span>
  );
}

// ---------- IconButton ----------

/** An icon-only button with a real name: aria-label and a tooltip from `label` (never a bare glyph). */
export function IconButton({ icon: Icon, label, onClick, disabled, pressed, size = 15, className }: { icon: LucideIcon; label: string; onClick?(e: MouseEvent<HTMLButtonElement>): void; disabled?: boolean; pressed?: boolean; size?: number; className?: string }) {
  return (
    <Tip content={label}>
      <button type="button" className={cx("btn ghost icon", className)} aria-label={label} aria-pressed={pressed} disabled={disabled} onClick={onClick}>
        <Icon size={size} aria-hidden />
      </button>
    </Tip>
  );
}

// ---------- FileCard ----------

/** A file as people see it: name, "PDF · 1.2 MB", and an Open link. The storage hash stays out of sight. */
export function FileCard({ name, size, contentType, href, meta, className }: { name: string; size?: number | null; contentType?: string | null; href?: string | null; meta?: ReactNode; className?: string }) {
  const kind = fileKind(contentType, name);
  const sub = [kind, bytes(size)].filter(Boolean).join(" · ");
  return (
    <div className={cx("h-file", className)}>
      <FileIcon size={16} aria-hidden className="h-file-icon" />
      <div className="h-file-text">
        <div className="h-file-name" title={name}>{name}</div>
        <div className="h-file-sub">{sub}{meta ? <> · {meta}</> : null}</div>
      </div>
      {href && <a className="btn" href={href} target="_blank" rel="noreferrer">Open</a>}
    </div>
  );
}

// ---------- Qty ----------

/** A stock count: negatives say "Check count" in warning colour, zero says "No stock". */
export function Qty({ n, unit, noun, className }: { n: number | null | undefined; unit?: string; noun?: string; className?: string }) {
  const s = stockText(n, { unit, noun });
  const body = <span className={cx("h-qty", s.check && "check", n === 0 && "zero", className)}>{s.text}</span>;
  return s.check ? <Tip content="The records add up to less than nothing: a move or count is missing. Recount this item.">{<span tabIndex={0} className="h-qty-wrap">{body}</span>}</Tip> : body;
}

// ---------- Capped ----------

/**
 * The first `cap` items with "Show all N" after them (and "Show fewer" when open). `render` draws the
 * visible slice; long lists stay scannable without hiding that there's more.
 */
export function Capped<T>({ items, cap = 8, render, noun = "item", className }: { items: readonly T[]; cap?: number; render(items: readonly T[]): ReactNode; noun?: string; className?: string }) {
  const [open, setOpen] = useState(false);
  const over = items.length > cap + 1;
  const shown = open || !over ? items : items.slice(0, cap);
  return (
    <>
      {render(shown)}
      {over && (
        <button type="button" className={cx("btn ghost h-capped", className)} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          {open ? "Show fewer" : `Show all ${items.length.toLocaleString("en-US")} ${noun === "item" ? "" : `${noun}s`}`.trim()}
        </button>
      )}
    </>
  );
}

// ---------- kindIcon ----------

const KIND_ICONS: Record<string, LucideIcon> = {
  connection: Cable, cable_run: Cable, document: FileText, part: Package, part_revision: GitBranch, serial: Barcode, lot: Boxes, site: Building2,
  installed_asset: PlugZap, ncr: ShieldAlert, fault: TriangleAlert, work_order: Wrench, commissioning: ClipboardCheck, location: MapPin, person: User,
  shipment: Truck, vehicle: Truck, purchase_order: ShoppingCart, purchase_request: ShoppingCart, canvas: PenTool, agent: Bot, blob: FileIcon, scan: ScanLine,
  stock_move: ArrowLeftRight, measurement: Gauge, step_execution: ListChecks, machine: Server, goal: Target, milestone: Flag,
};

/** One icon per record kind (palette, tab, page header and chips agree). Unknown kinds get a generic box. */
export function kindIcon(type: string | null | undefined): LucideIcon {
  return (type && KIND_ICONS[type]) || Box;
}

// ---------- ConfirmDialog ----------

/**
 * The app's confirm dialog (instead of `window.confirm`): a title, one sentence, Cancel + the verb.
 * Modal, focus on Cancel for destructive verbs, Escape and the backdrop cancel. Render it when open.
 */
export function ConfirmDialog({ open, title, children, verb, onConfirm, onCancel, danger, busy }: { open: boolean; title: ReactNode; children?: ReactNode; verb: string; onConfirm(): void; onCancel(): void; danger?: boolean; busy?: boolean }) {
  const box = useRef<HTMLDivElement | null>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const back = document.activeElement as HTMLElement | null;
    box.current?.querySelector<HTMLButtonElement>(danger ? "[data-cancel]" : "[data-verb]")?.focus();
    return () => back?.focus?.();
  }, [open, danger]);
  if (!open) return null;
  const key = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      onCancel();
    }
    if (e.key === "Tab") {
      const els = Array.from(box.current?.querySelectorAll<HTMLElement>("button:not([disabled])") ?? []);
      if (!els.length) return;
      const i = els.indexOf(document.activeElement as HTMLElement);
      const next = e.shiftKey ? (i <= 0 ? els.length - 1 : i - 1) : i === els.length - 1 ? 0 : i + 1;
      e.preventDefault();
      els[next].focus();
    }
  };
  return createPortal(
    <div className="h-dialog-scrim" onMouseDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div ref={box} className="h-dialog" role="alertdialog" aria-modal="true" aria-labelledby={`${id}-t`} aria-describedby={children ? `${id}-d` : undefined} onKeyDown={key}>
        <h2 id={`${id}-t`} className="h-dialog-title">{title}</h2>
        {children && <div id={`${id}-d`} className="h-dialog-body">{children}</div>}
        <div className="h-dialog-actions">
          <button type="button" className="btn" data-cancel onClick={onCancel}>Cancel</button>
          <button type="button" className={cx("btn", danger ? "danger solid" : "primary")} data-verb disabled={busy} onClick={onConfirm}>{busy ? "Working…" : verb}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

// ---------- NoMatches ----------

/** "Nothing matches these filters" with a Clear filters button: the filtered-out case, distinct from no data (`Empty`). */
export function NoMatches({ onClear, what = "Nothing", hidden, className }: { onClear?(): void; what?: string; hidden?: number; className?: string }) {
  return (
    <div className={cx("h-empty compact h-nomatch", className)} role="status">
      <SearchX size={14} aria-hidden className="h-empty-icon" />
      <div className="h-empty-text">
        <div className="h-empty-title">{what} matches these filters</div>
        {typeof hidden === "number" && hidden > 0 && <div className="h-empty-body">{hidden.toLocaleString("en-US")} hidden by the filters.</div>}
      </div>
      {onClear && <div className="h-empty-action"><button type="button" className="btn" onClick={onClear}>Clear filters</button></div>}
    </div>
  );
}

// ---------- NotYet ----------

/** A designed thing with no record yet ("Not pulled", "Not installed"): faint and dashed, never an error or a blank. */
export function NotYet({ children, title, className }: { children: ReactNode; title?: string; className?: string }) {
  return <span className={cx("h-notyet", className)} title={title ?? "Planned in the design; nothing recorded yet."}>{children}</span>;
}

// ---------- SavedNote ----------

/**
 * "Saved · Undo" after a one-click write (close a fault, change a status): stays 6 s, then fades.
 * Render it after the write succeeds; `onUndo` reverses it.
 */
export function SavedNote({ text = "Saved", onUndo, onDone, ms = 6000, className }: { text?: ReactNode; onUndo?(): void; onDone?(): void; ms?: number; className?: string }) {
  const [shown, setShown] = useState(true);
  useEffect(() => {
    const t = window.setTimeout(() => {
      setShown(false);
      onDone?.();
    }, ms);
    return () => window.clearTimeout(t);
  }, [ms, onDone]);
  if (!shown) return null;
  return (
    <span className={cx("h-saved", className)} role="status">
      <Check size={12} aria-hidden />
      {text}
      {onUndo && <button type="button" className="h-saved-undo" onClick={() => { setShown(false); onUndo(); }}>Undo</button>}
    </span>
  );
}

// ---------- Person ----------

/**
 * A person as a line: photo or initials, the name (else the email, once), and title · department under it.
 * Use `Who` for actors on records; this is for member lists, invites and pickers.
 */
export function Person({ name, email, title, department, photo, compact, className }: { name?: string | null; email?: string | null; title?: string | null; department?: string | null; photo?: string | null; compact?: boolean; className?: string }) {
  const shown = (name && name.trim()) || (email && email.trim()) || "Someone";
  const sub = [title, department].filter(Boolean).join(" · ") || (name && email ? email : "");
  return (
    <span className={cx("h-person", compact && "compact", className)} title={name && email ? `${name} · ${email}` : undefined}>
      {photo ? <img className="h-person-photo" src={photo} alt="" /> : <span className="h-avatar" aria-hidden>{initialsOf(shown)}</span>}
      <span className="h-person-text">
        <span className="h-person-name">{shown}</span>
        {sub && !compact && <span className="h-person-sub">{sub}</span>}
      </span>
    </span>
  );
}

// ---------- EmbedState ----------

export type EmbedStatus = "loading" | "refused" | "unreachable" | "http" | "no-address";

/**
 * The states of an embedded app or page (`EmbedPage`, `WebPage`, live frames): loading, refused to be
 * framed, unreachable, an HTTP error, no address. Names the app and offers "Open in its own window".
 */
export function EmbedState({ status, app = "This page", code, onOpen, onRetry, className }: { status: EmbedStatus; app?: string; code?: number; onOpen?(): void; onRetry?(): void; className?: string }) {
  if (status === "loading") return <div className={cx("h-embed", className)} role="status" aria-live="polite"><span className="h-live-dot" aria-hidden /> Loading {app}…</div>;
  const words: Record<Exclude<EmbedStatus, "loading">, [string, string]> = {
    refused: [`${app} can't be shown inside Omega Star`, "It only opens in its own window."],
    unreachable: [`Couldn't reach ${app}`, "Check your connection or VPN, then retry."],
    http: [`${app} answered with an error${code ? ` (${code})` : ""}`, "Retry in a moment, or open it in its own window."],
    "no-address": [`${app} has no address yet`, "Add one in its settings."],
  };
  const [t, line] = words[status];
  return (
    <div className={cx("h-embed", "stopped", className)} role="status">
      <div className="h-empty-title">{t}</div>
      <div className="h-empty-body">{line}</div>
      <div className="h-embed-actions">
        {onOpen && status !== "no-address" && <button type="button" className="btn" onClick={onOpen}>Open in its own window</button>}
        {onRetry && (status === "unreachable" || status === "http") && <button type="button" className="btn ghost" onClick={onRetry}>Retry</button>}
      </div>
    </div>
  );
}

// ---------- CopyButton ----------

/** "Copy link" / "Copy ID": copies `value`, says "Copied" for a moment. `icon` makes it an icon-only button. */
export function CopyButton({ value, label = "Copy", done = "Copied", icon, className }: { value: string; label?: string; done?: string; icon?: boolean; className?: string }) {
  const [ok, setOk] = useState(false);
  useEffect(() => {
    if (!ok) return;
    const t = window.setTimeout(() => setOk(false), 1400);
    return () => window.clearTimeout(t);
  }, [ok]);
  const copy = () => {
    void navigator.clipboard?.writeText(value).then(() => setOk(true), () => setOk(false));
  };
  const Icon = ok ? Check : CopyIcon;
  if (icon) {
    return (
      <Tip content={ok ? done : label}>
        <button type="button" className={cx("btn ghost icon", className)} aria-label={ok ? done : label} onClick={copy}><Icon size={14} aria-hidden /></button>
      </Tip>
    );
  }
  return (
    <button type="button" className={cx("btn", ok && "h-copied", className)} onClick={copy} aria-live="polite">
      <Icon size={14} aria-hidden />
      {ok ? done : label}
    </button>
  );
}

// ---------- NotApplicable ----------

/** "—" for a value that doesn't apply (not a real zero), with the reason on hover. */
export function NotApplicable({ reason = "Doesn't apply here.", className }: { reason?: string; className?: string }) {
  return (
    <Tip content={reason}>
      <span className={cx("h-na", className)} tabIndex={0} aria-label={`Not applicable. ${reason}`}>—</span>
    </Tip>
  );
}

// ---------- Callout ----------

const CALLOUT_ICON = { warn: TriangleAlert, bad: OctagonAlert, info: InfoIcon } as const;

/**
 * A banner that says what is off and what it means: icon + title + one sentence (never colour alone).
 * `tone`: warn (needs a look), bad (wrong / blocked), info. `action` sits on the right.
 *   <Callout tone="warn" title="Stock and status disagree">The lot says used, but 4 are still on the shelf.</Callout>
 */
export function Callout({ title, children, tone = "warn", action, className }: { title: ReactNode; children?: ReactNode; tone?: "warn" | "bad" | "info"; action?: ReactNode; className?: string }) {
  const Icon = CALLOUT_ICON[tone];
  return (
    <div className={cx("h-callout", `tone-${tone}`, className)} role="note">
      <Icon size={16} aria-hidden className="h-callout-icon" />
      <div className="h-callout-main">
        <div className="h-callout-title">{title}</div>
        {children && <div className="h-callout-body">{children}</div>}
      </div>
      {action && <div className="h-callout-action">{action}</div>}
    </div>
  );
}
