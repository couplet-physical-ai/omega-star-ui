// inventory.sheet: parts on hand by location, as a typed table (not free-form cells): search,
// filter, sort, edit On hand inline, import/export .xlsx. Rows are virtualized.
// Two sources (Settings › Connections, as for Commission): Omegastar when a URL and key are set
// (./inventory/omegastar.ts; an On hand edit records an adjust stock move there), else the
// generated sample, whose edits persist in the page store under "inventory.sheet/<tab id>".

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ArrowDown, ArrowUp, Boxes, Download, RefreshCw, RotateCcw, Search, Settings2, Upload } from "lucide-react";
import { debounce, store } from "../../omega/store";
import { useStoreReload } from "../../omega/storeEvents";
import type { ConnectError } from "../../omega/connect";
import { useSettings } from "../../shell/agent/store";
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
  warehousesOf,
  type Filter,
  type Item,
  type SortKey,
  type Status,
} from "./inventory/data";
import {
  cachedInventory,
  explain,
  inventorySource,
  liveInventory,
  omegastarCall,
  omegastarHost,
  patchLive,
  recordCount,
  rowKey,
  subscribeLive,
} from "./inventory/omegastar";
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
  /** Live rows show bin and lot (the warehouse is in the tooltip and the filter), so Location is wider. */
  liveWidth?: string;
  num?: boolean;
}

const COLS: Col[] = [
  { key: "part", label: "Part no.", width: "150px" },
  { key: "desc", label: "Description", width: "minmax(220px, 1fr)" },
  { key: "location", label: "Location", width: "190px", liveWidth: "250px" },
  { key: "onHand", label: "On hand", width: "96px", num: true },
  { key: "reserved", label: "Reserved", width: "88px", num: true },
  { key: "available", label: "Available", width: "92px", num: true },
  { key: "reorder", label: "Reorder pt", width: "92px", num: true },
  { key: "status", label: "Status", width: "84px" },
  { key: "rfidAt", label: "RFID last seen", width: "170px" },
  { key: "source", label: "Source", width: "118px" },
];
const TEMPLATE = COLS.map((c) => c.width).join(" ");
const LIVE_TEMPLATE = COLS.map((c) => c.liveWidth ?? c.width).join(" ");

const nf = new Intl.NumberFormat("en-US");
const STATUS_CLASS: Record<Status, string> = { OK: "ok", Low: "warn", Out: "bad" };
const openSettings = () => dispatchEvent(new CustomEvent("omega:open-settings", { detail: { section: "connections" } }));
const capital = (s: string) => (/^[a-z]/.test(s) ? s[0].toUpperCase() + s.slice(1) : s);
/** Live reads younger than this are reused when the page opens (a tool may have just read). */
const FRESH_MS = 5_000;

export default function InventoryPage({ tab }: PageProps) {
  const key = `inventory.sheet/${tab.id}`;
  const [settings] = useSettings();
  const source = settings ? inventorySource(settings) : null;
  const live = source === "live";
  const server = settings?.omegastar.url ?? "";
  const host = omegastarHost(settings);
  // A URL or key saved in Settings › Connections reads again (instead of an error until Retry).
  const conn = live ? `${server}|${settings?.secrets.omegastarKey ?? false}` : String(source);

  const [items, setItems] = useState<Item[] | null>(null);
  const [filter, setFilter] = useState<Filter>({ q: "", warehouse: "", status: "" });
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 } | null>({ key: "status", dir: 1 });
  const [editing, setEditingState] = useState<{ key: string; value: string } | null>(null);
  const editingNow = useRef(editing);
  const setEditing = (e: { key: string; value: string } | null) => {
    editingNow.current = e;
    setEditingState(e);
  };
  const [selected, setSelected] = useState<string | null>(null);
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);
  const [error, setError] = useState<ConnectError | null>(null);
  const [loading, setLoading] = useState(false);
  const [reloads, setReloads] = useState(0);
  const [truncated, setTruncated] = useState<string[]>([]);
  const [pending, setPending] = useState<Set<string>>(() => new Set());

  const save = useMemo(() => debounce((list: Item[]) => void store.set(key, { version: 1, items: list } satisfies Saved).catch(() => {}), 500), [key]);
  useEffect(() => () => save.flush(), [save]);

  // A page tool or another window changed the rows: drop our pending save and read them again.
  const [reload, setReload] = useState(0);
  useStoreReload(key, () => {
    save.cancel?.();
    setReload((n) => n + 1);
  });

  // The other source's warehouses mean nothing here.
  useEffect(() => setFilter((f) => (f.warehouse ? { ...f, warehouse: "" } : f)), [source]);

  // Sample: the tab's saved rows, else the generated sample.
  useEffect(() => {
    if (source !== "sample") return;
    let alive = true;
    setError(null);
    store
      .get<Saved>(key)
      .catch(() => undefined)
      .then((s) => alive && setItems(s?.version === 1 && Array.isArray(s.items) ? s.items : sampleItems()));
    return () => {
      alive = false;
    };
  }, [key, reload, source]);

  // Live: Omegastar's rows (the shared copy at once, then a fresh read).
  useEffect(() => {
    if (!live) return;
    let alive = true;
    const hit = cachedInventory(server);
    setItems(hit ? hit.items : null);
    setLoading(true);
    liveInventory({ server, maxAgeMs: reloads ? 0 : FRESH_MS }).then(
      (c) => alive && (setItems(c.items), setTruncated(c.truncated), setError(null), setLoading(false)),
      (e) => alive && (setError(explain(e)), setItems((cur) => cur ?? []), setLoading(false)),
    );
    return () => {
      alive = false;
    };
  }, [live, server, conn, reloads]);

  // A tool's count or another read changed the shared copy.
  useEffect(
    () =>
      live
        ? subscribeLive(() => {
            const c = cachedInventory(server);
            if (c) setItems(c.items);
          })
        : undefined,
    [live, server],
  );

  const commitItems = (fn: (prev: Item[]) => Item[]) =>
    setItems((prev) => {
      if (!prev) return prev;
      const next = fn(prev);
      if (next !== prev) save(next);
      return next;
    });

  const flash = (text: string, bad = false, ms = 4000) => {
    setNote({ text, bad });
    setTimeout(() => setNote((n) => (n?.text === text ? null : n)), ms);
  };

  const list = items ?? [];
  const rows = useMemo(() => view(list, filter, sort), [items, filter, sort]);
  const counts = useMemo(() => {
    const c = { OK: 0, Low: 0, Out: 0 } as Record<Status, number>;
    for (const it of list) if (!filter.warehouse || it.warehouse === filter.warehouse) c[statusOf(it)]++;
    return c;
  }, [items, filter.warehouse]);
  const warehouses = useMemo(() => (live ? warehousesOf(list).sort((a, b) => a.localeCompare(b)) : WAREHOUSES), [items, live]);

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
  const canEdit = (it: Item) => !live || (!!it.live && !it.live.readOnly);

  /** Live: the count becomes an adjust stock move for the difference from what Omegastar has now. */
  const recordLive = async (it: Item, counted: number) => {
    const k = rowKey(it);
    setPending((p) => new Set(p).add(k));
    try {
      const r = await recordCount(omegastarCall, it, counted);
      patchLive(server, (all) => all.map((x) => (rowKey(x) === k ? { ...x, onHand: r.after } : x)));
      const drift = r.before !== it.onHand ? ` (Omegastar had ${nf.format(r.before)}, the page showed ${nf.format(it.onHand)})` : "";
      if (!r.move) flash(`No change: Omegastar already has ${nf.format(r.before)} ${it.uom} of ${it.part} there.`);
      else {
        const d = r.after - r.before;
        flash(`Recorded a count of ${it.part}: adjust ${d > 0 ? "+" : "−"}${nf.format(Math.abs(d))} ${it.uom} (move ${r.move.id.slice(-8)})${drift}`, false, 6000);
      }
    } catch (e) {
      const err = explain(e);
      flash(`Couldn't record the count for ${it.part}: ${err.message}${err.status ? ` (${err.status})` : ""}${err.hint ? `. ${err.hint}` : ""}`, true, 8000);
    } finally {
      setPending((p) => {
        const n = new Set(p);
        n.delete(k);
        return n;
      });
    }
  };

  const setOnHand = (k: string, raw: string): boolean => {
    if (!items) return false;
    const n = Number(raw.replace(/,/g, "").trim());
    if (!Number.isFinite(n) || n < 0 || raw.trim() === "") {
      flash("On hand must be a number ≥ 0.", true);
      return false;
    }
    const v = Math.round(n * 1000) / 1000;
    if (live) {
      const it = items.find((x) => rowKey(x) === k);
      if (it && it.onHand !== v) void recordLive(it, v);
      return true;
    }
    commitItems((list) => list.map((it) => (rowKey(it) === k ? (it.onHand === v ? it : { ...it, onHand: v, edited: true }) : it)));
    return true;
  };

  const editRow = (i: number) => {
    const it = rows[i];
    if (!it) return;
    setSelected(rowKey(it));
    if (!canEdit(it)) {
      setEditing(null);
      if (it.live?.readOnly) flash(it.live.readOnly);
      return;
    }
    setEditing({ key: rowKey(it), value: String(it.onHand) });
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
      if (!setOnHand(editing.key, editing.value)) return;
      const step = e.key === "ArrowUp" || (e.shiftKey && e.key !== "ArrowDown") ? -1 : 1;
      if (i + step >= 0 && i + step < rows.length && canEdit(rows[i + step])) editRow(i + step);
      else {
        setEditing(null);
        tableRef.current?.focus({ preventScroll: true });
      }
    }
  };

  const onListKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (editing || !rows.length) return;
    const i = selected ? rows.findIndex((r) => rowKey(r) === selected) : -1;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const n = Math.max(0, Math.min(rows.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)));
      setSelected(rowKey(rows[n]));
      scrollToRow(n);
    } else if ((e.key === "Enter" || e.key === "F2") && i >= 0) {
      e.preventDefault();
      editRow(i);
    } else if (/^[0-9]$/.test(e.key) && i >= 0 && canEdit(rows[i])) {
      e.preventDefault();
      setEditing({ key: rowKey(rows[i]), value: e.key });
    }
  };

  // ---------- files ----------
  const exportXlsx = async () => {
    try {
      const where = await saveFile(
        `Inventory ${new Date().toISOString().slice(0, 10)}.xlsx`,
        tableToXlsx("Inventory", toRows(rows), [130, 280, 130, 130, 80, 70, 70, 70, 90, 50, 60, 140, 110, 120, 130]),
      );
      if (where) flash(`Exported ${rows.length} rows to ${where}`);
    } catch (e) {
      flash(`Couldn't export: ${e instanceof Error ? e.message : String(e)}`, true);
    }
  };

  const importFile = async () => {
    if (!items || live) return;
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

  if (source === null || (items === null && !live)) return <div className="page inv" />;

  const editedCount = list.filter((it) => it.edited).length;
  const now = Date.now();
  const template = live ? LIVE_TEMPLATE : TEMPLATE;

  return (
    <div className="page inv" data-source={source}>
      <div className="toolbar">
        <Boxes className="inv-icon" aria-hidden />
        <span className="title">Inventory</span>
        <span className="muted inv-sub">{live ? "Stock on hand by location and lot · Omegastar" : "Parts on hand by location · NetSuite-shaped"}</span>
        <div className="spacer" />
        {note ? (
          <span className={"pill" + (note.bad ? " bad" : "")} role="status" title={note.text}>
            {note.text}
          </span>
        ) : live ? (
          <span className={"pill " + (error ? "bad" : "ok")} title={`Omegastar at ${server}: stock levels, lots and RFID scans. An On hand edit records an adjust stock move there.`}>
            Live · Omegastar {host}
          </span>
        ) : (
          <span className="pill" title="Generated sample rows. Set an Omegastar URL and key in Settings › Connections to show the real stock.">
            Sample data — connect NetSuite
          </span>
        )}
        {live ? (
          <button className="btn ghost icon" title="Read Omegastar again" aria-label="Refresh from Omegastar" onClick={() => setReloads((n) => n + 1)}>
            <RefreshCw className={loading ? "inv-spin" : undefined} />
          </button>
        ) : (
          <button className="btn ghost icon" title="Restore the sample data" aria-label="Restore sample data" onClick={reset}>
            <RotateCcw />
          </button>
        )}
        <button
          className="btn"
          onClick={importFile}
          disabled={live}
          title={live ? "Import writes numbers over the sample; Omegastar's stock changes only through stock moves (edit On hand to record a count)." : "Update on hand / reserved / reorder point from an .xlsx or .csv (matched on Part no.)"}
        >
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
            placeholder={live ? "Search part, description, bin, lot…" : "Search part, description, bin…"}
            aria-label="Search inventory"
            value={filter.q}
            onChange={(e) => setFilter({ ...filter, q: e.target.value })}
          />
        </div>
        <select className="field" aria-label="Location" value={filter.warehouse} onChange={(e) => setFilter({ ...filter, warehouse: e.target.value })}>
          <option value="">All locations</option>
          {warehouses.map((w) => (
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

      {error && (
        <div className="inv-error" role="alert">
          <div className="inv-error-head">
            <strong>{capital(error.message)}</strong>
            <span className="inv-code">
              {error.status ? `${error.status} · ` : ""}
              {error.code}
            </span>
          </div>
          {error.hint && <p className="inv-error-hint">{error.hint}</p>}
          <div className="inv-error-actions">
            <button className="btn" onClick={() => setReloads((n) => n + 1)}>
              <RotateCcw /> Retry
            </button>
            <button className="btn ghost" onClick={openSettings}>
              <Settings2 /> Settings › Connections
            </button>
          </div>
        </div>
      )}

      <div className="inv-scroller" ref={scrollerRef} onScroll={(e) => setScroll({ top: e.currentTarget.scrollTop, h: e.currentTarget.clientHeight })}>
        <div className="inv-table" ref={tableRef} role="grid" aria-rowcount={rows.length + 1} tabIndex={0} onKeyDown={onListKey}>
          <div className="inv-head" role="row" style={{ gridTemplateColumns: template }}>
            {COLS.map((c) => (
              <div
                key={c.key}
                role="columnheader"
                aria-sort={sort?.key === c.key ? (sort.dir === 1 ? "ascending" : "descending") : "none"}
                className={"inv-th" + (c.num ? " num" : "") + (sort?.key === c.key ? " sorted" : "")}
                title={live && c.key === "reserved" ? "Omegastar doesn't track reservations" : undefined}
                onClick={() => toggleSort(c.key)}
              >
                {c.label}
                {sort?.key === c.key && (sort.dir === 1 ? <ArrowUp /> : <ArrowDown />)}
              </div>
            ))}
          </div>
          {items === null ? (
            <div className="empty inv-empty">
              <p className="muted">Reading Omegastar…</p>
            </div>
          ) : rows.length === 0 ? (
            error ? null : list.length === 0 && live ? (
              <div className="empty inv-empty">
                <h2>No stock in Omegastar yet</h2>
                <p>Receive a lot into a location (a receive stock move) and it shows here.</p>
              </div>
            ) : (
              <div className="empty inv-empty">
                <h2>No parts match</h2>
                <p>Try another search, location or status.</p>
                <button className="btn" onClick={() => setFilter({ q: "", warehouse: "", status: "" })}>
                  Clear filters
                </button>
              </div>
            )
          ) : (
            <div className="inv-body" style={{ height: rows.length * ROW_H }}>
              {rows.slice(first, last).map((it, k) => {
                const i = first + k;
                const rk = rowKey(it);
                const st = statusOf(it);
                const av = available(it);
                const seen = Date.parse(it.rfidAt);
                const isEditing = editing?.key === rk;
                const lotStatus = it.live?.lotStatus && it.live.lotStatus !== "received" ? it.live.lotStatus : null;
                return (
                  <div
                    key={rk}
                    role="row"
                    aria-rowindex={i + 2}
                    aria-selected={selected === rk}
                    className={"inv-row" + (selected === rk ? " sel" : "")}
                    style={{ top: i * ROW_H, gridTemplateColumns: template }}
                    onClick={() => setSelected(rk)}
                  >
                    <div role="gridcell" className="mono">{it.part}</div>
                    <div role="gridcell" className="inv-desc" title={`${it.desc} — ${it.category}`}>
                      {it.desc}
                      <span className="muted"> · {it.category}</span>
                    </div>
                    {!it.live ? (
                      <div role="gridcell" className="inv-loc" title={location(it)}>
                        {it.warehouse} <span className="mono muted">{it.bin}</span>
                      </div>
                    ) : it.live.locationId ? (
                      <div role="gridcell" className="inv-loc" title={`${location(it)} · ${it.lot}`}>
                        <span className="mono">{it.bin}</span>
                        <span className="mono muted inv-lot"> · {it.lot}</span>
                      </div>
                    ) : (
                      <div role="gridcell" className="inv-loc muted" title={it.live.readOnly ?? undefined}>
                        No stock in Omegastar
                      </div>
                    )}
                    <div role="gridcell" className={"num inv-edit" + (pending.has(rk) ? " inv-pending" : "")}>
                      {isEditing ? (
                        <input
                          className="inv-input"
                          autoFocus
                          inputMode="decimal"
                          aria-label={`On hand for ${it.part}`}
                          value={editing.value}
                          onFocus={(e) => e.currentTarget.select()}
                          onChange={(e) => setEditing({ key: rk, value: e.target.value })}
                          onKeyDown={(e) => onEditKey(e, i)}
                          onBlur={() => {
                            // Clicking elsewhere saves; Enter/Esc already moved on.
                            const cur = editingNow.current;
                            if (cur?.key === rk) {
                              setOnHand(rk, cur.value);
                              setEditing(null);
                            }
                          }}
                        />
                      ) : canEdit(it) ? (
                        <button className="inv-cellbtn" title={live ? "Record a count (an adjust stock move in Omegastar)" : "Edit on hand"} onClick={() => editRow(i)}>
                          {nf.format(it.onHand)}
                          <span className="inv-uom">{it.uom}</span>
                        </button>
                      ) : (
                        <span className="inv-cellro" title={it.live?.readOnly ?? undefined}>
                          {nf.format(it.onHand)}
                          <span className="inv-uom">{it.uom}</span>
                        </span>
                      )}
                    </div>
                    <div role="gridcell" className="num">
                      {live ? <span className="muted">—</span> : nf.format(it.reserved)}
                    </div>
                    <div role="gridcell" className={"num" + (av <= 0 ? " inv-neg" : "")}>{nf.format(av)}</div>
                    <div role="gridcell" className="num muted">{nf.format(it.reorder)}</div>
                    <div role="gridcell">
                      <span className={"pill " + STATUS_CLASS[st]} title={it.partOnHand !== undefined ? `${nf.format(it.partOnHand)} ${it.uom} of ${it.part} across all locations` : undefined}>
                        {st}
                      </span>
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
                      {lotStatus && <span className="muted"> · {lotStatus}</span>}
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
          {nf.format(rows.length)} of {nf.format(list.length)} {live ? "rows" : "parts"}
        </span>
        <span>
          <span className="inv-dot warn" /> {counts.Low} low · <span className="inv-dot bad" /> {counts.Out} out
        </span>
        {editedCount > 0 && <span>{editedCount} edited locally (not synced)</span>}
        {truncated.length > 0 && live && <span className="inv-neg">Only the first {truncated.join(", ")} pages were read</span>}
        {error && live && list.length > 0 && <span className="inv-neg">Showing the last good read</span>}
        <span className="spacer" />
        <span className="muted inv-hint">
          {live ? (
            <>
              Click an On hand value to record a count (an adjust stock move) · <kbd>Enter</kbd> records and moves down · <kbd>Esc</kbd> cancels
            </>
          ) : (
            <>
              Click an On hand value to edit · <kbd>Enter</kbd> saves and moves down · <kbd>Esc</kbd> cancels
            </>
          )}
        </span>
      </div>
    </div>
  );
}
