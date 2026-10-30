// A virtualized, keyboard-driven table for live Omegastar rows: fixed row height, only the
// visible rows in the DOM (100k rows scroll at 60 fps), sortable headers, optional group rows
// and column groups (a labelled band over neighbouring columns, e.g. InvenTree's).

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { ColumnHeaderChrome } from "../../../platform/customize";
import { useColumns } from "../../../platform/layout/hooks";
import { compareValues } from "./format";
import "./DataTable.css";

export type SortValue = string | number | null;

export interface Column<R> {
  key: string;
  label: string;
  /** A CSS grid track, e.g. "140px" or "minmax(200px, 1fr)". */
  width: string;
  num?: boolean;
  /** The value to sort on; the column is sortable when given. */
  sort?: (r: R) => SortValue;
  cell: (r: R) => ReactNode;
  title?: (r: R) => string | undefined;
  /** Neighbouring columns with the same group share a band labelled with it above the header. */
  group?: string;
  /** Opt-in: the column is dropped when this value is empty (null, "", false) on every row. */
  hideEmpty?: (r: R) => unknown;
}

const present = (v: unknown) => v != null && v !== false && !(typeof v === "string" && !v.trim());

/** The columns to draw: a `hideEmpty` column only when some row has a value for it. */
export function visibleColumns<R>(columns: Column<R>[], rows: readonly R[]): Column<R>[] {
  if (!columns.some((c) => c.hideEmpty)) return columns;
  const out = columns.filter((c) => !c.hideEmpty || rows.some((r) => present(c.hideEmpty!(r))));
  return out.length === columns.length ? columns : out;
}

interface Band {
  group: string | null;
  start: number;
  span: number;
}

/** Runs of neighbouring columns with the same group, for the header's band row. */
function bandsOf<R>(columns: Column<R>[]): Band[] {
  const out: Band[] = [];
  columns.forEach((c, i) => {
    const g = c.group ?? null;
    const last = out[out.length - 1];
    if (last && last.group === g) last.span++;
    else out.push({ group: g, start: i + 1, span: 1 });
  });
  return out;
}

/** A grouped column's class: tinted, the group's first one with a divider. */
function groupClass<R>(columns: Column<R>[], i: number): string {
  const g = columns[i].group;
  if (!g) return "";
  return columns[i - 1]?.group === g ? " lt-gcol" : " lt-gcol lt-gfirst";
}

/** The columns arranged by the layout's column nodes at `address` (order, hidden, header titles); the same array when it changes nothing. */
export function useLayoutColumns<R>(address: string, columns: Column<R>[]): Column<R>[] {
  const defaults = useMemo(() => columns.map((c) => ({ id: c.key, title: c.label, col: c })), [columns]);
  const arranged = useColumns(address, defaults);
  return useMemo(() => {
    const out = arranged.map((d) => (d.title === undefined || d.title === d.col.label ? d.col : { ...d.col, label: d.title }));
    return out.length === columns.length && out.every((c, i) => c === columns[i]) ? columns : out;
  }, [arranged, columns]);
}

export interface SortState {
  key: string;
  dir: 1 | -1;
}

/** Rows sorted by a column (decorate-sort-undecorate; nulls last either way). */
export function sortRows<R>(rows: readonly R[], col: Column<R> | undefined, dir: 1 | -1): R[] {
  const by = col?.sort;
  if (!by) return rows.slice();
  const keyed = rows.map((r) => [by(r), r] as const);
  keyed.sort((x, y) => (x[0] === null || y[0] === null ? compareValues(x[0], y[0]) : compareValues(x[0], y[0]) * dir));
  return keyed.map((k) => k[1]);
}

/** Next sort after a header click: ascending → descending → off. */
export const nextSort = (s: SortState | null, key: string): SortState | null =>
  s?.key !== key ? { key, dir: 1 } : s.dir === 1 ? { key, dir: -1 } : null;

interface Props<R> {
  label: string;
  rows: readonly R[];
  columns: Column<R>[];
  rowKey: (r: R) => string;
  selected?: string | null;
  onSelect?: (r: R) => void;
  /** Double-click or Enter. */
  onOpen?: (r: R) => void;
  rowClass?: (r: R) => string;
  /** A full-width row (e.g. a PO header) instead of cells, when it returns something. */
  groupRow?: (r: R) => ReactNode | null;
  sort?: SortState | null;
  onSort?: (key: string) => void;
  empty?: ReactNode;
  rowHeight?: number;
  minWidth?: number;
  /** The layout address of these columns' parent (`page:…/section:…`): headers get the Customize chrome. */
  layoutAt?: string;
}

const OVERSCAN = 6;

function useViewport(ref: React.RefObject<HTMLDivElement | null>) {
  const [vp, setVp] = useState({ top: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setVp({ top: el.scrollTop, h: el.clientHeight });
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return [vp, setVp] as const;
}

const STEP: Record<string, (i: number, page: number, n: number) => number> = {
  ArrowDown: (i) => i + 1,
  ArrowUp: (i) => i - 1,
  PageDown: (i, p) => i + p,
  PageUp: (i, p) => i - p,
  Home: () => 0,
  End: (_i, _p, n) => n - 1,
};

export function DataTable<R>(props: Props<R>) {
  const all = props.columns;
  const columns = useMemo(() => visibleColumns(all, props.rows), [all, props.rows]);
  const p = columns === all ? props : { ...props, columns };
  const { rows, rowKey } = p;
  const rh = p.rowHeight ?? 34;
  const scroller = useRef<HTMLDivElement>(null);
  const [vp, setVp] = useViewport(scroller);
  const template = columns.map((c) => c.width).join(" ");
  const gcls = columns.some((c) => c.group) ? columns.map((_, i) => groupClass(columns, i)) : null;
  const height = vp.h || 900;
  const first = Math.max(0, Math.floor(vp.top / rh) - OVERSCAN);
  const last = Math.min(rows.length, Math.ceil((vp.top + height) / rh) + OVERSCAN);

  const centred = useRef(false);
  const reveal = useCallback(
    (i: number) => {
      const el = scroller.current;
      if (!el) return;
      const top = i * rh;
      const body = el.clientHeight - rh;
      // A deep-linked selection lands mid-pane, not under the footer; later moves scroll minimally.
      if (!centred.current && el.clientHeight > 0) {
        centred.current = true;
        if (top < el.scrollTop || top + rh > el.scrollTop + body) el.scrollTop = Math.max(0, top - (el.clientHeight - rh) / 2);
        return;
      }
      if (top < el.scrollTop) el.scrollTop = top;
      else if (top + rh > el.scrollTop + body) el.scrollTop = top + rh - body;
    },
    [rh],
  );

  // Keep a selection made elsewhere (a tool, a deep link) on screen.
  const selIndex = p.selected ? rows.findIndex((r) => rowKey(r) === p.selected) : -1;
  useEffect(() => {
    if (selIndex >= 0) reveal(selIndex);
  }, [selIndex, reveal]);

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!rows.length) return;
    if (e.key === "Enter" && selIndex >= 0 && p.onOpen) {
      e.preventDefault();
      return p.onOpen(rows[selIndex]);
    }
    const step = STEP[e.key];
    if (!step || !p.onSelect) return;
    e.preventDefault();
    const page = Math.max(1, Math.floor(height / rh) - 1);
    const n = Math.max(0, Math.min(rows.length - 1, step(selIndex, page, rows.length)));
    p.onSelect(rows[n]);
    reveal(n);
  };

  return (
    <div className="lt-scroller" ref={scroller} onScroll={(e) => setVp({ top: e.currentTarget.scrollTop, h: e.currentTarget.clientHeight })}>
      <div className="lt-table" role="grid" aria-label={p.label} aria-rowcount={rows.length + 1} tabIndex={0} onKeyDown={onKey} style={{ minWidth: p.minWidth }}>
        <Header columns={columns} template={template} sort={p.sort ?? null} onSort={p.onSort} layoutAt={p.layoutAt} />
        {rows.length === 0 ? (
          <div className="lt-empty" style={{ width: scroller.current?.clientWidth || undefined }}>
            {p.empty}
          </div>
        ) : (
          <div className="lt-body" style={{ height: rows.length * rh }}>
            {rows.slice(first, last).map((r, k) => (
              <Row key={rowKey(r)} p={p} r={r} i={first + k} rh={rh} template={template} gcls={gcls} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function Bands({ bands }: { bands: Band[] }) {
  return bands.map((b) => (
    <div key={b.start} aria-hidden className={"lt-band" + (b.group ? " on" : "")} style={{ gridColumn: `${b.start} / span ${b.span}` }}>
      {b.group}
    </div>
  ));
}

interface HeaderProps<R> {
  columns: Column<R>[];
  template: string;
  sort: SortState | null;
  onSort?: (k: string) => void;
  layoutAt?: string;
}

function HeadLabel({ at, k, label }: { at?: string; k: string; label: string }) {
  if (!at) return label;
  return (
    <ColumnHeaderChrome address={`${at}/column:${encodeURIComponent(k)}`} node={{ id: k, kind: "column", title: label }}>
      {label}
    </ColumnHeaderChrome>
  );
}

function Header<R>({ columns, template, sort, onSort, layoutAt }: HeaderProps<R>) {
  const grouped = columns.some((c) => c.group);
  return (
    <div className={"lt-head" + (grouped ? " grouped" : "")} role="row" style={{ gridTemplateColumns: template }}>
      {grouped && <Bands bands={bandsOf(columns)} />}
      {columns.map((c, i) => {
        const on = sort?.key === c.key;
        const can = !!c.sort && !!onSort;
        return (
          <div
            key={c.key}
            role="columnheader"
            aria-sort={on ? (sort!.dir === 1 ? "ascending" : "descending") : "none"}
            aria-description={c.group}
            className={"lt-th" + (c.num ? " num" : "") + (on ? " sorted" : "") + (can ? " can" : "") + groupClass(columns, i)}
            onClick={can ? () => onSort!(c.key) : undefined}
          >
            <HeadLabel at={layoutAt} k={c.key} label={c.label} />
            {on && (sort!.dir === 1 ? <ArrowUp aria-hidden /> : <ArrowDown aria-hidden />)}
          </div>
        );
      })}
    </div>
  );
}

interface RowProps<R> {
  p: Props<R>;
  r: R;
  i: number;
  rh: number;
  template: string;
  gcls: string[] | null;
}

function Row<R>({ p, r, i, rh, template, gcls }: RowProps<R>) {
  const key = p.rowKey(r);
  const sel = p.selected === key;
  const group = p.groupRow?.(r) ?? null;
  const cls = "lt-row" + (group ? " lt-group" : "") + (sel ? " sel" : "") + (p.rowClass ? " " + p.rowClass(r) : "");
  return (
    <div
      role="row"
      aria-rowindex={i + 2}
      aria-selected={sel}
      data-key={key}
      className={cls}
      style={{ top: i * rh, height: rh, gridTemplateColumns: group ? undefined : template }}
      onClick={() => p.onSelect?.(r)}
      onDoubleClick={() => p.onOpen?.(r)}
    >
      {group ?? p.columns.map((c, k) => <Cell key={c.key} c={c} r={r} extra={gcls?.[k]} />)}
    </div>
  );
}

function Cell<R>({ c, r, extra }: { c: Column<R>; r: R; extra?: string }) {
  const cls = (c.num ? "num" : "") + (extra ?? "");
  return (
    <div role="gridcell" className={cls.trim() || undefined} title={c.title?.(r)}>
      {c.cell(r)}
    </div>
  );
}
