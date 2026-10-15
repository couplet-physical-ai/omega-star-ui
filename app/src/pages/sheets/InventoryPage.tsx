// inventory.sheet: parts on hand by location, as a typed table (not free-form cells): search,
// filter, sort, edit On hand inline, import/export .xlsx. Rows are virtualized. Edits persist
// in the page store under "inventory.sheet/<tab id>".

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ArrowDown, ArrowUp, Boxes, Download, RotateCcw, Search, Upload } from "lucide-react";
import { debounce, store } from "../../omega/store";
import { useStoreReload } from "../../omega/storeEvents";
import type { PageProps } from "../types";
import {
  available,
  location,
  mergeRows,
  relTime,
  sampleItems,
  statusOf,
  toRows,
  view,
  WAREHOUSES,
  type Filter,
  type Item,
  type SortKey,
  type Status,
} from "./inventory/data";
import { pickFile, saveFile } from "./workbook/files";
import { readTable, tableToXlsx } from "./workbook/xlsx";
import "./InventoryPage.css";

const ROW_H = 36;

interface Saved {
  version: 1;
  items: Item[];
}

interface Col {
  key: SortKey;
  label: string;
  width: string;
  num?: boolean;
}

const COLS: Col[] = [
  { key: "part", label: "Part no.", width: "150px" },
  { key: "desc", label: "Description", width: "minmax(220px, 1fr)" },
  { key: "location", label: "Location", width: "190px" },
  { key: "onHand", label: "On hand", width: "96px", num: true },
  { key: "reserved", label: "Reserved", width: "88px", num: true },
  { key: "available", label: "Available", width: "92px", num: true },
  { key: "reorder", label: "Reorder pt", width: "92px", num: true },
  { key: "status", label: "Status", width: "84px" },
  { key: "rfidAt", label: "RFID last seen", width: "170px" },
  { key: "source", label: "Source", width: "118px" },
];
const TEMPLATE = COLS.map((c) => c.width).join(" ");

const nf = new Intl.NumberFormat("en-US");
const STATUS_CLASS: Record<Status, string> = { OK: "ok", Low: "warn", Out: "bad" };

export default function InventoryPage({ tab }: PageProps) {
  const key = `inventory.sheet/${tab.id}`;
  const [items, setItems] = useState<Item[] | null>(null);
  const [filter, setFilter] = useState<Filter>({ q: "", warehouse: "", status: "" });
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 } | null>({ key: "status", dir: 1 });
  const [editing, setEditingState] = useState<{ part: string; value: string } | null>(null);
  const editingNow = useRef(editing);
  const setEditing = (e: { part: string; value: string } | null) => {
    editingNow.current = e;
    setEditingState(e);
  };
  const [selected, setSelected] = useState<string | null>(null);
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);

  const save = useMemo(() => debounce((list: Item[]) => void store.set(key, { version: 1, items: list } satisfies Saved).catch(() => {}), 500), [key]);
  useEffect(() => () => save.flush(), [save]);

  // A page tool or another window changed the rows: drop our pending save and read them again.
  const [reload, setReload] = useState(0);
  useStoreReload(key, () => {
    save.cancel?.();
    setReload((n) => n + 1);
  });

  useEffect(() => {
    let live = true;
    store
      .get<Saved>(key)
      .catch(() => undefined)
      .then((s) => live && setItems(s?.version === 1 && Array.isArray(s.items) ? s.items : sampleItems()));
    return () => {
      live = false;
    };
  }, [key, reload]);

  const commitItems = (fn: (prev: Item[]) => Item[]) =>
    setItems((prev) => {
      if (!prev) return prev;
      const next = fn(prev);
      if (next !== prev) save(next);
      return next;
    });

  const flash = (text: string, bad = false) => {
    setNote({ text, bad });
    setTimeout(() => setNote((n) => (n?.text === text ? null : n)), 4000);
  };

  const rows = useMemo(() => (items ? view(items, filter, sort) : []), [items, filter, sort]);
  const counts = useMemo(() => {
    const c = { OK: 0, Low: 0, Out: 0 } as Record<Status, number>;
    for (const it of items ?? []) if (!filter.warehouse || it.warehouse === filter.warehouse) c[statusOf(it)]++;
    return c;
  }, [items, filter.warehouse]);

  // ---------- virtual scroll ----------
  const scrollerRef = useRef<HTMLDivElement>(null);
  const tableRef = useRef<HTMLDivElement>(null);
  const [scroll, setScroll] = useState({ top: 0, h: 0 });
  useLayoutEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const measure = () => setScroll({ top: el.scrollTop, h: el.clientHeight });
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [items === null]);
  const vh = scroll.h || 900;
  const first = Math.max(0, Math.floor(scroll.top / ROW_H) - 5);
  const last = Math.min(rows.length, Math.ceil((scroll.top + vh) / ROW_H) + 5);

  const scrollToRow = (i: number) => {
    const el = scrollerRef.current;
    if (!el) return;
    const top = i * ROW_H;
    const bodyH = el.clientHeight - ROW_H; // minus the sticky header
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + ROW_H > el.scrollTop + bodyH) el.scrollTop = top + ROW_H - bodyH;
  };

  // ---------- editing ----------
  const setOnHand = (part: string, raw: string): boolean => {
    if (!items) return false;
    const n = Number(raw.replace(/,/g, "").trim());
    if (!Number.isFinite(n) || n < 0 || raw.trim() === "") {
      flash("On hand must be a number ≥ 0.", true);
      return false;
    }
    const v = Math.round(n * 1000) / 1000;
    commitItems((list) => list.map((it) => (it.part === part ? (it.onHand === v ? it : { ...it, onHand: v, edited: true }) : it)));
    return true;
  };

  const editRow = (i: number) => {
    const it = rows[i];
    if (!it) return;
    setSelected(it.part);
    setEditing({ part: it.part, value: String(it.onHand) });
    scrollToRow(i);
  };

  const onEditKey = (e: KeyboardEvent<HTMLInputElement>, i: number) => {
    if (!editing) return;
    if (e.key === "Escape") {
      e.preventDefault();
      setEditing(null);
      tableRef.current?.focus({ preventScroll: true });
    } else if (e.key === "Enter" || e.key === "Tab" || e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!setOnHand(editing.part, editing.value)) return;
      const step = e.key === "ArrowUp" || (e.shiftKey && e.key !== "ArrowDown") ? -1 : 1;
      if (i + step >= 0 && i + step < rows.length) editRow(i + step);
      else {
        setEditing(null);
        tableRef.current?.focus({ preventScroll: true });
      }
    }
  };

  const onListKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (editing || !rows.length) return;
    const i = selected ? rows.findIndex((r) => r.part === selected) : -1;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const n = Math.max(0, Math.min(rows.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)));
      setSelected(rows[n].part);
      scrollToRow(n);
    } else if ((e.key === "Enter" || e.key === "F2") && i >= 0) {
      e.preventDefault();
      editRow(i);
    } else if (/^[0-9]$/.test(e.key) && i >= 0) {
      e.preventDefault();
      setEditing({ part: rows[i].part, value: e.key });
    }
  };

  // ---------- files ----------
  const exportXlsx = async () => {
    try {
      const where = await saveFile(
        `Inventory ${new Date().toISOString().slice(0, 10)}.xlsx`,
        tableToXlsx("Inventory", toRows(rows), [130, 280, 130, 130, 80, 70, 70, 70, 90, 50, 60, 140, 110, 120]),
      );
      if (where) flash(`Exported ${rows.length} rows to ${where}`);
    } catch (e) {
      flash(`Couldn't export: ${e instanceof Error ? e.message : String(e)}`, true);
    }
  };

  const importFile = async () => {
    if (!items) return;
    try {
      const f = await pickFile(["xlsx", "xls", "csv"]);
      if (!f) return;
      const res = mergeRows(items, readTable(f.bytes, f.name));
      commitItems(() => res.items);
      flash(`${f.name}: ${res.updated} updated, ${res.added} added.`);
    } catch (e) {
      flash(`Couldn't import: ${e instanceof Error ? e.message : String(e)}`, true);
    }
  };

  const reset = () => {
    commitItems(() => sampleItems());
    setEditing(null);
    flash("Restored the sample data.");
  };

  const toggleSort = (k: SortKey) =>
    setSort((s) => (s?.key === k ? (s.dir === 1 ? { key: k, dir: -1 } : null) : { key: k, dir: 1 }));

  if (!items) return <div className="page inv" />;

  const editedCount = items.filter((it) => it.edited).length;
  const now = Date.now();

  return (
    <div className="page inv">
      <div className="toolbar">
        <Boxes className="inv-icon" aria-hidden />
        <span className="title">Inventory</span>
        <span className="muted inv-sub">Parts on hand by location · NetSuite-shaped</span>
        <div className="spacer" />
        {note ? (
          <span className={"pill" + (note.bad ? " bad" : "")}>{note.text}</span>
        ) : (
          <span className="pill" title="This MVP has no live integration; the rows are generated sample data.">
            Sample data — connect NetSuite
          </span>
        )}
        <button className="btn ghost icon" title="Restore the sample data" aria-label="Restore sample data" onClick={reset}>
          <RotateCcw />
        </button>
        <button className="btn" onClick={importFile} title="Update on hand / reserved / reorder point from an .xlsx or .csv (matched on Part no.)">
          <Upload /> Import
        </button>
        <button className="btn primary" onClick={exportXlsx} title="The rows in this view, as .xlsx">
          <Download /> Export .xlsx
        </button>
      </div>

      <div className="inv-filters">
        <div className="inv-search">
          <Search aria-hidden />
          <input
            className="field"
            type="search"
            placeholder="Search part, description, bin…"
            aria-label="Search inventory"
            value={filter.q}
            onChange={(e) => setFilter({ ...filter, q: e.target.value })}
          />
        </div>
        <select
          className="field"
          aria-label="Location"
          value={filter.warehouse}
          onChange={(e) => setFilter({ ...filter, warehouse: e.target.value })}
        >
          <option value="">All locations</option>
          {WAREHOUSES.map((w) => (
            <option key={w} value={w}>
              {w}
            </option>
          ))}
        </select>
        <div className="inv-chips" role="group" aria-label="Status">
          {(["", "OK", "Low", "Out"] as const).map((s) => (
            <button
              key={s || "all"}
              className={"inv-chip" + (filter.status === s ? " on" : "")}
              aria-pressed={filter.status === s}
              onClick={() => setFilter({ ...filter, status: s })}
            >
              {s ? (
                <>
                  <span className={"inv-dot " + STATUS_CLASS[s]} />
                  {s} <span className="muted">{counts[s]}</span>
                </>
              ) : (
                "All"
              )}
            </button>
          ))}
        </div>
      </div>

      <div className="inv-scroller" ref={scrollerRef} onScroll={(e) => setScroll({ top: e.currentTarget.scrollTop, h: e.currentTarget.clientHeight })}>
        <div className="inv-table" ref={tableRef} role="grid" aria-rowcount={rows.length + 1} tabIndex={0} onKeyDown={onListKey}>
          <div className="inv-head" role="row" style={{ gridTemplateColumns: TEMPLATE }}>
            {COLS.map((c) => (
              <div
                key={c.key}
                role="columnheader"
                aria-sort={sort?.key === c.key ? (sort.dir === 1 ? "ascending" : "descending") : "none"}
                className={"inv-th" + (c.num ? " num" : "") + (sort?.key === c.key ? " sorted" : "")}
                onClick={() => toggleSort(c.key)}
              >
                {c.label}
                {sort?.key === c.key && (sort.dir === 1 ? <ArrowUp /> : <ArrowDown />)}
              </div>
            ))}
          </div>
          {rows.length === 0 ? (
            <div className="empty inv-empty">
              <h2>No parts match</h2>
              <p>Try another search, location or status.</p>
              <button className="btn" onClick={() => setFilter({ q: "", warehouse: "", status: "" })}>
                Clear filters
              </button>
            </div>
          ) : (
            <div className="inv-body" style={{ height: rows.length * ROW_H }}>
              {rows.slice(first, last).map((it, k) => {
                const i = first + k;
                const st = statusOf(it);
                const av = available(it);
                const seen = Date.parse(it.rfidAt);
                const isEditing = editing?.part === it.part;
                return (
                  <div
                    key={it.part}
                    role="row"
                    aria-rowindex={i + 2}
                    aria-selected={selected === it.part}
                    className={"inv-row" + (selected === it.part ? " sel" : "")}
                    style={{ top: i * ROW_H, gridTemplateColumns: TEMPLATE }}
                    onClick={() => setSelected(it.part)}
                  >
                    <div role="gridcell" className="mono">{it.part}</div>
                    <div role="gridcell" className="inv-desc" title={`${it.desc} — ${it.category}`}>
                      {it.desc}
                      <span className="muted"> · {it.category}</span>
                    </div>
                    <div role="gridcell" className="inv-loc" title={location(it)}>
                      {it.warehouse} <span className="mono muted">{it.bin}</span>
                    </div>
                    <div role="gridcell" className="num inv-edit">
                      {isEditing ? (
                        <input
                          className="inv-input"
                          autoFocus
                          inputMode="decimal"
                          aria-label={`On hand for ${it.part}`}
                          value={editing.value}
                          onFocus={(e) => e.currentTarget.select()}
                          onChange={(e) => setEditing({ part: it.part, value: e.target.value })}
                          onKeyDown={(e) => onEditKey(e, i)}
                          onBlur={() => {
                            // Clicking elsewhere saves; Enter/Esc already moved on.
                            const cur = editingNow.current;
                            if (cur?.part === it.part) {
                              setOnHand(it.part, cur.value);
                              setEditing(null);
                            }
                          }}
                        />
                      ) : (
                        <button className="inv-cellbtn" title="Edit on hand" onClick={() => editRow(i)}>
                          {nf.format(it.onHand)}
                          <span className="inv-uom">{it.uom}</span>
                        </button>
                      )}
                    </div>
                    <div role="gridcell" className="num">{nf.format(it.reserved)}</div>
                    <div role="gridcell" className={"num" + (av <= 0 ? " inv-neg" : "")}>{nf.format(av)}</div>
                    <div role="gridcell" className="num muted">{nf.format(it.reorder)}</div>
                    <div role="gridcell">
                      <span className={"pill " + STATUS_CLASS[st]}>{st}</span>
                    </div>
                    <div role="gridcell" className="inv-rfid" title={seen > 0 ? `${new Date(seen).toLocaleString()} · ${it.rfidBy}` : "Never read"}>
                      {seen > 0 ? (
                        <>
                          {relTime(it.rfidAt, now)} <span className="muted">· {it.rfidBy}</span>
                        </>
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </div>
                    <div role="gridcell" className="inv-src">
                      {it.source}
                      {it.edited && <span className="inv-edited" title="Edited here; not synced to NetSuite" />}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
      <div className="inv-foot">
        <span>
          {nf.format(rows.length)} of {nf.format(items.length)} parts
        </span>
        <span>
          <span className="inv-dot warn" /> {counts.Low} low · <span className="inv-dot bad" /> {counts.Out} out
        </span>
        {editedCount > 0 && <span>{editedCount} edited locally (not synced)</span>}
        <span className="spacer" />
        <span className="muted inv-hint">
          Click an On hand value to edit · <kbd>Enter</kbd> saves and moves down · <kbd>Esc</kbd> cancels
        </span>
      </div>
    </div>
  );
}
