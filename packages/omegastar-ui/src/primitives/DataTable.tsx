// A native <table> with sortable headers (aria-sort), loading / empty / error rows, row click, checkbox
// selection, and keyboard rows: ↑/↓/Home/End move, Enter opens, Space selects (one row in the Tab order).
import { useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode, type RefObject } from "react";
import { Button, Glyph } from "./Button";
import { cx } from "./util";

export interface Column<T> {
  id: string;
  title: ReactNode;
  /** The value sorting compares, and the cell text when there is no `render`. */
  value?(row: T): unknown;
  render?(row: T): ReactNode;
  /** Default: sortable when `value` is given. */
  sortable?: boolean;
  align?: "start" | "end" | "center";
  width?: string;
}

export interface SortState {
  id: string;
  dir: "asc" | "desc";
}

export interface DataTableProps<T> {
  columns: readonly Column<T>[];
  rows: readonly T[];
  rowKey(row: T): string;
  /** Names the table (a visually hidden caption). */
  label: string;
  loading?: boolean;
  error?: ReactNode;
  onRetry?(): void;
  empty?: ReactNode;
  onRowClick?(row: T): void;
  /** Words a row for its checkbox ("Select PR-12"). */
  rowLabel?(row: T): string;
  selected?: ReadonlySet<string>;
  onSelectedChange?(next: Set<string>): void;
  /** Controlled sort; leave both unset to sort internally. */
  sort?: SortState | null;
  onSortChange?(sort: SortState | null): void;
  /** Under the table: paging controls, counts. */
  footer?: ReactNode;
  className?: string;
}

function compare(a: unknown, b: unknown): number {
  if (a === b) return 0;
  if (a === null || a === undefined || a === "") return 1;
  if (b === null || b === undefined || b === "") return -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });
}

export function sortRows<T>(rows: readonly T[], columns: readonly Column<T>[], sort: SortState | null): readonly T[] {
  const col = sort && columns.find((c) => c.id === sort.id);
  if (!sort || !col?.value) return rows;
  const sign = sort.dir === "asc" ? 1 : -1;
  return [...rows].sort((x, y) => sign * compare(col.value!(x), col.value!(y)));
}

const nextSort = (cur: SortState | null, id: string): SortState | null =>
  cur?.id !== id ? { id, dir: "asc" } : cur.dir === "asc" ? { id, dir: "desc" } : null;

const cellText = (v: unknown): ReactNode => (v === null || v === undefined || v === "" ? "—" : typeof v === "object" ? JSON.stringify(v) : String(v));

const isControl = (t: EventTarget) => t instanceof Element && !!t.closest("input, button, a, select, textarea, label");

function Header<T>({ col, sort, onSort }: { col: Column<T>; sort: SortState | null; onSort(id: string): void }) {
  const sortable = col.sortable ?? !!col.value;
  const dir = sort?.id === col.id ? sort.dir : null;
  return (
    <th scope="col" aria-sort={dir ? (dir === "asc" ? "ascending" : "descending") : undefined} style={{ width: col.width, textAlign: col.align }}>
      {sortable ? (
        <button type="button" className={cx("osui-th-sort", dir && "is-sorted")} onClick={() => onSort(col.id)}>
          {col.title}
          <Glyph name={dir === "asc" ? "up" : dir === "desc" ? "down" : "sort"} />
        </button>
      ) : (
        col.title
      )}
    </th>
  );
}

function StateRow({ span, children, alert }: { span: number; children: ReactNode; alert?: boolean }) {
  return (
    <tr className="osui-state-row">
      <td colSpan={span} role={alert ? "alert" : "status"}>
        {children}
      </td>
    </tr>
  );
}

function useSort<T>(p: DataTableProps<T>) {
  const [own, setOwn] = useState<SortState | null>(null);
  const controlled = p.sort !== undefined || !!p.onSortChange;
  const sort = controlled ? (p.sort ?? null) : own;
  const onSort = (id: string) => {
    const next = nextSort(sort, id);
    if (controlled) p.onSortChange?.(next);
    else setOwn(next);
  };
  return { sort, onSort };
}

function useRowKeys<T>(rows: readonly T[], p: DataTableProps<T>, body: RefObject<HTMLTableSectionElement | null>) {
  const [active, setActive] = useState(0);
  const at = Math.min(active, Math.max(rows.length - 1, 0));
  const focusRow = (i: number) => {
    const n = Math.max(0, Math.min(i, rows.length - 1));
    setActive(n);
    body.current?.querySelector<HTMLElement>(`tr[data-row="${n}"]`)?.focus();
  };
  const onKey = (e: KeyboardEvent<HTMLTableRowElement>, i: number) => {
    const moves: Record<string, number> = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: rows.length - 1 };
    if (e.key in moves) {
      e.preventDefault();
      return focusRow(moves[e.key]);
    }
    if (isControl(e.target) && e.target !== e.currentTarget) return;
    if (e.key === "Enter" && p.onRowClick) p.onRowClick(rows[i]);
    else if (e.key === " " && p.onSelectedChange) {
      e.preventDefault();
      toggle(p, p.rowKey(rows[i]));
    }
  };
  return { at, setActive, onKey };
}

function toggle<T>(p: DataTableProps<T>, key: string) {
  const next = new Set(p.selected ?? []);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  p.onSelectedChange?.(next);
}

function SelectAll<T>({ p, rows }: { p: DataTableProps<T>; rows: readonly T[] }) {
  const keys = rows.map(p.rowKey);
  const sel = p.selected ?? new Set<string>();
  const all = keys.length > 0 && keys.every((k) => sel.has(k));
  const some = !all && keys.some((k) => sel.has(k));
  const set = () => p.onSelectedChange?.(all ? new Set() : new Set([...sel, ...keys]));
  return (
    <th scope="col" className="osui-td-check">
      <input type="checkbox" aria-label="Select all rows" checked={all} ref={(el) => void (el && (el.indeterminate = some))} onChange={set} />
    </th>
  );
}

function BodyRows<T>({ p, rows, keys }: { p: DataTableProps<T>; rows: readonly T[]; keys: ReturnType<typeof useRowKeys<T>> }) {
  const selectable = !!p.onSelectedChange;
  const interactive = selectable || !!p.onRowClick;
  return rows.map((row, i) => {
    const key = p.rowKey(row);
    const on = p.selected?.has(key) ?? false;
    const click = (e: MouseEvent) => {
      keys.setActive(i);
      if (!isControl(e.target)) p.onRowClick?.(row);
    };
    return (
      <tr
        key={key}
        data-row={i}
        tabIndex={interactive ? (i === keys.at ? 0 : -1) : undefined}
        className={cx(p.onRowClick && "is-clickable", on && "is-selected")}
        aria-label={p.rowLabel?.(row)}
        onClick={click}
        onKeyDown={interactive ? (e) => keys.onKey(e, i) : undefined}
      >
        {selectable && (
          <td className="osui-td-check">
            <input type="checkbox" tabIndex={-1} aria-label={`Select ${p.rowLabel?.(row) ?? `row ${i + 1}`}`} checked={on} onChange={() => toggle(p, key)} />
          </td>
        )}
        {p.columns.map((c) => (
          <td key={c.id} style={{ textAlign: c.align }}>
            {c.render ? c.render(row) : cellText(c.value?.(row))}
          </td>
        ))}
      </tr>
    );
  });
}

function stateRow<T>(p: DataTableProps<T>, span: number): ReactNode {
  if (p.error) {
    return (
      <StateRow span={span} alert>
        <span className="osui-state-error">{p.error}</span>
        {p.onRetry && <Button size="sm" onClick={p.onRetry}>Retry</Button>}
      </StateRow>
    );
  }
  if (p.loading && !p.rows.length) return <StateRow span={span}>Loading…</StateRow>;
  if (!p.rows.length) return <StateRow span={span}>{p.empty ?? "Nothing here yet"}</StateRow>;
  return null;
}

export function DataTable<T>(p: DataTableProps<T>) {
  const body = useRef<HTMLTableSectionElement>(null);
  const { sort, onSort } = useSort(p);
  const rows = useMemo(() => sortRows(p.rows, p.columns, sort), [p.rows, p.columns, sort]);
  const keys = useRowKeys(rows, p, body);
  const span = p.columns.length + (p.onSelectedChange ? 1 : 0);
  return (
    <div className={cx("osui-table-wrap", p.className)}>
      <table className="osui-table" aria-busy={p.loading || undefined}>
        <caption className="osui-sr-only">{p.label}</caption>
        <thead>
          <tr>
            {p.onSelectedChange && <SelectAll p={p} rows={rows} />}
            {p.columns.map((c) => (
              <Header key={c.id} col={c} sort={sort} onSort={onSort} />
            ))}
          </tr>
        </thead>
        <tbody ref={body}>
          {stateRow(p, span)}
          <BodyRows p={p} rows={rows} keys={keys} />
        </tbody>
      </table>
      {p.footer && <div className="osui-table-foot">{p.footer}</div>}
    </div>
  );
}
