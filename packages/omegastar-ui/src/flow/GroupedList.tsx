// Grouped, collapsed rows: the list shape for processes and lifetimes. Groups are closed by default
// except the ones flagged open / attention; closed groups don't render their rows (500 rows stay cheap).

import { ArrowUpRight, ChevronRight } from "lucide-react";
import { useId, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { Badge, MixBadges, shownMix, Sim, type Mix, type Tone } from "./Badge";
import { cx, fmtCount, useOpenMap } from "./util";

// ---------- Row ----------

export interface RowProps {
  /** The human name. Codes / ids go in `hint` (hover) or the record, never here. */
  title: ReactNode;
  /** One status badge. */
  badge?: ReactNode;
  /** One key fact, muted, on the right ("Received 2 h ago", "6 of 9 stations"). */
  fact?: ReactNode;
  /** Marks a simulated row with the flask (only when the page mixes real and simulated rows). */
  sim?: boolean;
  /** Hover text: the code / id / EPC. */
  hint?: string;
  onOpen?(e: MouseEvent<HTMLElement>): void;
  href?: string;
  selected?: boolean;
  /** Opens outside Omega Star (a Tuesday item, another app): ↗ instead of the chevron, and says so to screen readers. */
  external?: boolean;
  /** ≤ 2 small row actions (`btn ghost` buttons), shown on hover / focus; kept outside the row's own button. */
  actions?: ReactNode;
  /** Keep `actions` always visible, in the row (an invite's Accept / Decline: the actions are the point). */
  showActions?: boolean;
  /** A finished / read / hidden row: title in the quiet ink. Pair with a badge that says why. */
  dim?: boolean;
  className?: string;
}

/** One line: title · badge · fact · chevron. A button (or link) when it opens something. */
export function Row({ actions, showActions, ...props }: RowProps) {
  if (!actions) return <RowMain {...props} />;
  return (
    <div className={cx("f-row-wrap", props.selected && "is-selected", showActions && "show-actions")}>
      <RowMain {...props} />
      <span className="f-row-actions">{actions}</span>
    </div>
  );
}

function RowMain({ title, badge, fact, sim, hint, onOpen, href, selected, external, dim, className }: Omit<RowProps, "actions" | "showActions">) {
  const opens = !!(onOpen || href);
  const inner = (
    <>
      <span className="f-row-title">
        {title}
        {external && opens && <span className="sr-only"> (opens outside Omega Star)</span>}
      </span>
      {sim && <Sim compact plain />}
      {badge && <span className="f-row-badge">{badge}</span>}
      {fact !== undefined && fact !== null && fact !== "" && <span className="f-row-fact">{fact}</span>}
      {opens && (external ? <ArrowUpRight className="f-row-chev" size={14} aria-hidden /> : <ChevronRight className="f-row-chev" size={14} aria-hidden />)}
    </>
  );
  const cls = cx("f-row", (onOpen || href) && "is-link", selected && "is-selected", dim && "is-dim", className);
  if (href) {
    const click = (e: MouseEvent<HTMLElement>) => {
      if (onOpen && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
        e.preventDefault();
        onOpen(e);
      }
    };
    return <a className={cls} href={href} title={hint} onClick={click} aria-current={selected ? "true" : undefined}>{inner}</a>;
  }
  if (onOpen) return <button type="button" className={cls} title={hint} onClick={onOpen} aria-current={selected ? "true" : undefined}>{inner}</button>;
  return <div className={cls} title={hint}>{inner}</div>;
}

// ---------- Group ----------

export interface GroupProps {
  label: ReactNode;
  /** The count badge (default: the number of rows given, when `rows` is used). */
  count?: number | null;
  /** One status badge for the group itself ("Operating", "Marked Planned"); use `plain` badges (it sits in a button). */
  badge?: ReactNode;
  /** One small action beside the header (outside its button): a `btn ghost` ("PO progress"). */
  action?: ReactNode;
  /** Status-mix badges: "3 late", "1 on hold" (zeros hidden, worst first, ≤3). */
  mix?: readonly Mix[];
  /** One key fact on the right of the header ("Arrives Oct 21"). */
  fact?: ReactNode;
  /** Draws the header in the attention tone and opens it by default. */
  attention?: boolean;
  open?: boolean;
  onOpenChange?(open: boolean): void;
  /** Uncontrolled starting state (default: `attention`). */
  defaultOpen?: boolean;
  children?: ReactNode;
  /** Heading level for the header (default 3). */
  level?: 2 | 3 | 4;
  className?: string;
}

/** A collapsible group: header = chevron · label · count · mix badges · fact. ←/→ close / open it. */
export function Group({ label, count, badge, action, mix, fact, attention, open, onOpenChange, defaultOpen, children, level = 3, className }: GroupProps) {
  const [own, setOwn] = useState(defaultOpen ?? !!attention);
  const isOpen = open ?? own;
  const id = useId();
  const set = (v: boolean) => {
    if (open === undefined) setOwn(v);
    onOpenChange?.(v);
  };
  const key = (e: KeyboardEvent) => {
    if (e.key === "ArrowRight" && !isOpen) {
      e.preventDefault();
      set(true);
    } else if (e.key === "ArrowLeft" && isOpen) {
      e.preventDefault();
      set(false);
    }
  };
  const head = <GroupHead label={label} count={count} badge={badge} mix={mix} fact={fact} open={isOpen} controls={`${id}-b`} onToggle={() => set(!isOpen)} onKeyDown={key} level={level} />;
  return (
    <div className={cx("f-group", isOpen && "is-open", attention && "is-attention", className)}>
      {action ? (
        <div className="f-group-top">
          {head}
          <span className="f-group-action">{action}</span>
        </div>
      ) : (
        head
      )}
      {isOpen && (
        <div id={`${id}-b`} className="f-group-body">
          {children}
        </div>
      )}
    </div>
  );
}

// ---------- GroupedList ----------

export interface ListRow extends RowProps {
  key: string;
}

export interface GroupDef {
  key: string;
  label: ReactNode;
  rows: readonly ListRow[];
  /** Default: rows.length. */
  count?: number;
  /** One status badge for the group itself (`plain`). */
  badge?: ReactNode;
  /** One small action beside the header, outside its button (`btn ghost`). */
  action?: ReactNode;
  /** Free content shown when the group is open, after its rows (a timeline, a site body). Rendered only when open. */
  content?: ReactNode;
  mix?: readonly Mix[];
  fact?: ReactNode;
  /** Opens by default and draws in the attention tone. */
  attention?: boolean;
  /** Opens by default. */
  open?: boolean;
  /** Tone of the count badge (default neutral). */
  tone?: Tone;
}

export interface GroupedListProps {
  groups: readonly GroupDef[];
  /** Remember which groups the person opened (localStorage key; one per page kind). */
  persistKey?: string;
  /** Rows shown per open group before "Show all N" (default 50). */
  rowCap?: number;
  /** Hide groups with no rows (default true). */
  hideEmpty?: boolean;
  /** One short line when there are no rows at all. */
  empty?: ReactNode;
  /** Names the list for screen readers. */
  label?: string;
  /** Called when a group opens / closes. */
  onToggle?(key: string, open: boolean): void;
  /** Groups shown before "Show all N groups" (attention groups always show). Default: all. */
  groupCap?: number;
  /** No card border / radius / shadow: the list fills a pane that already has its own frame (a split view). */
  flush?: boolean;
  className?: string;
}

function GroupRows({ rows, cap }: { rows: readonly ListRow[]; cap: number }) {
  const [all, setAll] = useState(false);
  const over = rows.length > cap + 5;
  const shown = all || !over ? rows : rows.slice(0, cap);
  return (
    <>
      <ul className="f-rows">
        {shown.map(({ key, ...r }) => (
          <li key={key}>
            <Row {...r} />
          </li>
        ))}
      </ul>
      {over && (
        <button type="button" className="btn ghost f-rows-more" aria-expanded={all} onClick={() => setAll((v) => !v)}>
          {all ? "Show fewer" : `Show all ${fmtCount(rows.length)}`}
        </button>
      )}
    </>
  );
}

/** Groups of one-line rows, collapsed except attention / open ones; open state optionally remembered. */
export function GroupedList({ groups, persistKey, rowCap = 50, hideEmpty = true, empty, label, onToggle, groupCap, flush, className }: GroupedListProps) {
  const [allGroups, setAllGroups] = useState(false);
  const byKey = new Map(groups.map((g) => [g.key, g]));
  const { isOpen, set } = useOpenMap(persistKey, (k) => {
    const g = byKey.get(k);
    return !!(g && (g.open || g.attention));
  });
  const nonEmpty = hideEmpty ? groups.filter((g) => g.rows.length > 0 || (g.count ?? 0) > 0 || !!g.content) : groups;
  if (!nonEmpty.length) return empty ? <div className="f-empty" role="status">{empty}</div> : null;
  const capped = !allGroups && groupCap !== undefined && nonEmpty.length > groupCap + 2;
  const shown = capped ? nonEmpty.filter((g, i) => i < groupCap || g.attention) : nonEmpty;
  return (
    <div className={cx("f-glist", flush && "is-flush", className)} role={label ? "region" : undefined} aria-label={label} onKeyDown={listKeys}>
      {shown.map((g) => (
        <Group
          key={g.key}
          label={g.label}
          count={g.count ?? g.rows.length}
          badge={g.badge}
          action={g.action}
          mix={g.mix}
          fact={g.fact}
          attention={g.attention}
          open={isOpen(g.key)}
          onOpenChange={(v) => {
            set(g.key, v);
            onToggle?.(g.key, v);
          }}
        >
          {g.rows.length ? <GroupRows rows={g.rows} cap={rowCap} /> : null}
          {g.content}
        </Group>
      ))}
      {capped && (
        <button type="button" className="btn ghost f-groups-more" onClick={() => setAllGroups(true)}>
          Show all {fmtCount(nonEmpty.length)} groups
        </button>
      )}
    </div>
  );
}

const NAV = ".f-group-head, a.f-row, button.f-row";

/** ↑ / ↓ move between group headers and rows, Home / End to the ends, ← on a row goes to its group header. */
function listKeys(e: KeyboardEvent<HTMLElement>) {
  const t = e.target as HTMLElement;
  if (!t.matches?.(NAV)) return;
  const items = [...e.currentTarget.querySelectorAll<HTMLElement>(NAV)];
  const i = items.indexOf(t);
  let next: HTMLElement | null | undefined = null;
  if (e.key === "ArrowDown") next = items[i + 1];
  else if (e.key === "ArrowUp") next = items[i - 1];
  else if (e.key === "Home") next = items[0];
  else if (e.key === "End") next = items[items.length - 1];
  else if (e.key === "ArrowLeft" && t.classList.contains("f-row")) next = t.closest(".f-group")?.querySelector<HTMLElement>(".f-group-head");
  if (!next) return;
  e.preventDefault();
  next.focus();
}

/** The container for hand-built `Group`s (same look as GroupedList): `<Groups label="Sites">{…}</Groups>`. */
export function Groups({ label, children, flush, className }: { label?: string; children?: ReactNode; /** No card frame (inside a pane). */ flush?: boolean; className?: string }) {
  return (
    <div className={cx("f-glist", flush && "is-flush", className)} role={label ? "region" : undefined} aria-label={label} onKeyDown={listKeys}>
      {children}
    </div>
  );
}

/** Rows without groups (a Section's "Inside", a short plain list): same one-line rows, flush with the Section text. */
export function Rows({ rows, rowCap = 50, label, className }: { rows: readonly ListRow[]; rowCap?: number; label?: string; className?: string }) {
  if (!rows.length) return null;
  return (
    <div className={cx("f-plainrows", className)} role={label ? "region" : undefined} aria-label={label} onKeyDown={listKeys}>
      <GroupRows rows={rows} cap={rowCap} />
    </div>
  );
}

/**
 * A group header on its own, for a list that renders rows itself (a virtual list's day rows): the same look and
 * semantics as `Group`'s header. The caller owns open state and `controls` (the id of the body it shows).
 */
export function GroupHead({ label, count, badge, mix, fact, open, controls, onToggle, onKeyDown, level = 3, className }: {
  label: ReactNode;
  count?: number | null;
  badge?: ReactNode;
  mix?: readonly Mix[];
  fact?: ReactNode;
  open: boolean;
  controls?: string;
  onToggle(): void;
  onKeyDown?(e: KeyboardEvent<HTMLButtonElement>): void;
  level?: 2 | 3 | 4;
  className?: string;
}) {
  const H = `h${level}` as "h3";
  // One mix badge that covers every row ("6 not online yet") already says the count: it alone, not "6 · 6 …".
  const shown = shownMix(mix);
  const covered = typeof count === "number" && shown.length === 1 && shown[0].count === count;
  return (
    <H className={cx("f-group-h", open && "is-open", className)}>
      <button type="button" className="f-group-head" aria-expanded={open} aria-controls={controls} onClick={onToggle} onKeyDown={onKeyDown}>
        <ChevronRight className="f-group-chev" size={14} aria-hidden />
        <span className="f-group-label">{label}</span>
        {typeof count === "number" && !covered && <Badge count={count} className="f-group-count" />}
        {badge && <span className="f-group-badge">{badge}</span>}
        <MixBadges mix={mix} />
        {fact !== undefined && fact !== null && fact !== "" && <span className="f-group-fact">{fact}</span>}
      </button>
    </H>
  );
}
