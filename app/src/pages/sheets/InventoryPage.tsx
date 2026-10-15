// inventory.sheet: Omegastar stock (parts × stock levels × locations) from the local mirror,
// cache-first and live: filters, a part panel (count / Adjust, reorder point, scans, InvenTree
// beside it), export and count import. Writes show as pending until Omegastar answers.

import { useCallback, useMemo, useState } from "react";
import { Boxes, Download, RefreshCw, Search, Upload } from "lucide-react";
import { useOsGate, SignInGate, GateSkeleton, type OsGate } from "../../shell/SignInGate";
import { hostOf } from "../../shell/osFormat";
import { data, parseOsError, usePending, useRow, useTable } from "../../omega/data";
import type { PageProps } from "../types";
import { DataTable, nextSort, sortRows, type Column, type SortState } from "./live/DataTable";
import { ErrorCard } from "./live/ErrorCard";
import { csvOf, entityPage, fmtQty, relTime } from "./live/format";
import { InventoryDetail } from "./inventory/InventoryDetail";
import { CountImport } from "./inventory/CountImport";
import {
  byStatus,
  classesOf,
  countStatus,
  defaultOrder,
  locLabel,
  locRows,
  LOC_WIDTHS,
  NO_FILTER,
  partRowFor,
  partRows,
  PART_WIDTHS,
  planCounts,
  searchRows,
  STOCK_STATUSES,
  toTable,
  type CountPlan,
  type InvFilter,
  type InvRow,
  type InvView,
  type LocRow,
  type PartRow,
  type StockStatus,
} from "./inventory/model";
import { useInvData } from "./inventory/useInvData";
import { pickFile, saveFile } from "./workbook/files";
import { encodeCsv, readTable, tableToXlsx } from "./workbook/xlsx";
import "./InventoryPage.css";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

const STATUS_PILL: Record<StockStatus, string> = { OK: "ok", Low: "warn", Out: "bad" };
const ROW_CLASS: Record<StockStatus, string> = { OK: "", Low: "low", Out: "zero" };

/** A row with a write still on its way to Omegastar (its part or one of its stock levels). */
function usePendingRows() {
  const parts = usePending("parts");
  const levels = usePending("stock_levels");
  return useCallback((r: InvRow) => parts.has(r.part.id) || (levels.size > 0 && r.levels.some((l) => levels.has(l.id))), [parts, levels]);
}

type Open = PageProps["open"];

function partCols(open: Open): Column<InvRow>[] {
  return [
    {
      key: "part",
      label: "Part no.",
      width: "150px",
      sort: (r) => r.part.part_number,
      cell: (r) => (
        <button type="button" className="lt-link mono" onClick={() => open(entityPage("part", r.part.id))}>
          {r.part.part_number}
        </button>
      ),
    },
    { key: "name", label: "Name", width: "minmax(200px, 1.4fr)", sort: (r) => r.part.name, cell: (r) => r.part.name, title: (r) => r.part.description || r.part.name },
    { key: "class", label: "Class", width: "110px", sort: (r) => r.part.part_class, cell: (r) => <span className="muted">{r.part.part_class}</span> },
  ];
}

const qtyCols: Column<InvRow>[] = [
  {
    key: "qty",
    label: "On hand",
    width: "110px",
    num: true,
    sort: (r) => r.qty,
    cell: (r) => (
      <>
        {fmtQty(r.qty)}
        <span className="inv-uom">{r.uom}</span>
      </>
    ),
  },
  { key: "reorder", label: "Reorder pt", width: "92px", num: true, sort: (r) => r.reorder, cell: (r) => <span className="muted">{r.reorder === null ? "—" : fmtQty(r.reorder)}</span> },
  { key: "status", label: "Status", width: "80px", sort: (r) => STOCK_STATUSES.indexOf(r.status), cell: (r) => <span className={`pill ${STATUS_PILL[r.status]}`}>{r.status}</span> },
  { key: "updated", label: "Last change", width: "110px", sort: (r) => r.updatedAt, cell: (r) => <span className="muted">{relTime(r.updatedAt)}</span> },
];

const CHIPS = 2;

function LocationsCell({ r }: { r: PartRow }) {
  if (!r.locations.length) return <span className="muted">No stock records</span>;
  return (
    <span className="inv-locs">
      {r.locations.slice(0, CHIPS).map((l) => (
        <span key={l.locationId} className={"inv-loc" + (l.qty < 0 ? " neg" : "")} title={`${l.location?.name ?? ""}: ${fmtQty(l.qty)}`}>
          <span className="mono">{locLabel(l.location, l.locationId)}</span> {fmtQty(l.qty)}
        </span>
      ))}
      {r.locations.length > CHIPS && <span className="muted">+{r.locations.length - CHIPS}</span>}
    </span>
  );
}

function columnsFor(view: InvView, open: Open): Column<InvRow>[] {
  const [part, name, cls] = partCols(open);
  if (view === "location") {
    const loc: Column<InvRow> = {
      key: "location",
      label: "Location",
      width: "minmax(180px, 1fr)",
      sort: (r) => locLabel((r as LocRow).location, (r as LocRow).locationId),
      cell: (r) => <LocCell r={r as LocRow} />,
    };
    const lots: Column<InvRow> = { key: "levels", label: "Lots / serials", width: "110px", num: true, sort: (r) => r.levels.length, cell: (r) => r.levels.length };
    return [part, name, loc, qtyCols[0], lots, ...qtyCols.slice(1)];
  }
  const trace: Column<InvRow> = { key: "trace", label: "Trace", width: "84px", sort: (r) => r.part.trace_level, cell: (r) => <span className="muted">{r.part.trace_level}</span> };
  const locs: Column<InvRow> = { key: "locations", label: "Locations", width: "minmax(220px, 1.2fr)", sort: (r) => (r as PartRow).locations.length, cell: (r) => <LocationsCell r={r as PartRow} /> };
  return [part, name, cls, trace, locs, ...qtyCols];
}

const LocCell = ({ r }: { r: LocRow }) => (
  <span title={r.location?.name}>
    <span className="mono">{locLabel(r.location, r.locationId)}</span> <span className="muted">{r.location?.name}</span>
  </span>
);

const partIdOf = (key: string | null) => (key ? key.split(":")[0] : null);

// With the side panel open the table drops what the panel shows, so it fits without scrolling.
const PANEL_HIDES = ["class", "trace", "updated"];
const WIDTH: Record<InvView, [wide: number, narrow: number]> = { part: [1180, 860], location: [1000, 920] };

function useInventoryView(filter: InvFilter, view: InvView, sort: SortState | null, open: Open) {
  const data = useInvData();
  const base = useMemo(() => partRows(data, filter.location), [data, filter.location]);
  const rows = useMemo<InvRow[]>(() => (view === "location" ? locRows(base) : base), [base, view]);
  const searched = useMemo(() => searchRows(rows, filter), [rows, filter]);
  const counts = useMemo(() => countStatus(searched), [searched]);
  const columns = useMemo(() => columnsFor(view, open), [view, open]);
  const shown = useMemo(() => {
    const list = byStatus(searched, filter.status);
    return sort ? sortRows(list, columns.find((c) => c.key === sort.key), sort.dir) : defaultOrder(list);
  }, [searched, filter.status, sort, columns]);
  return { data, rows, shown, counts, columns };
}

type Ext = "xlsx" | "csv";

/** Writes the shown rows; resolves to where they went (null: the save dialog was cancelled). */
async function exportRows(ext: Ext, rows: InvRow[], view: InvView) {
  const table = toTable(rows, view);
  const name = "Inventory " + new Date().toISOString().slice(0, 10) + "." + ext;
  const bytes = ext === "csv" ? encodeCsv(csvOf(table)) : tableToXlsx("Inventory", table, view === "location" ? LOC_WIDTHS : PART_WIDTHS);
  return saveFile(name, bytes);
}

async function readCounts(d: Parameters<typeof planCounts>[1], lots: Parameters<typeof planCounts>[2]) {
  const f = await pickFile(["xlsx", "xls", "csv"]);
  return f ? { name: f.name, plan: planCounts(readTable(f.bytes, f.name), d, lots) } : null;
}

const viewParam = (v: string | undefined): InvView => (v === "location" ? "location" : "part");
const orNull = (v: string | undefined) => v || null;
const syncErrorOf = (g: OsGate) => (g.signedIn && g.status.online && g.status.error ? parseOsError(g.status.error) : null);
const visibleColumns = (cols: Column<InvRow>[], panel: boolean) => (panel ? cols.filter((c) => !PANEL_HIDES.includes(c.key)) : cols);
const rowClassOf = (r: InvRow, pending: (r: InvRow) => boolean) => ROW_CLASS[r.status] + (pending(r) ? " lt-pending" : "");

function useFlash() {
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);
  const flash = useCallback((text: string, bad = false) => {
    setNote({ text, bad });
    setTimeout(() => setNote((n) => (n?.text === text ? null : n)), 5000);
  }, []);
  return { note, flash };
}

/** The page's view state, mirrored into the tab's params so a reopened tab comes back the same. */
function useInvState(params: Record<string, string>, setParams: PageProps["setParams"], flash: (text: string) => void) {
  const [view, setView] = useState<InvView>(viewParam(params.view));
  const [sort, setSort] = useState<SortState | null>(null);
  const [selKey, setSelKey] = useState<string | null>(orNull(params.sel));
  const [itOpen, setItOpen] = useState(params.inventree === "1");
  const [counting, setCounting] = useState<{ name: string; plan: CountPlan } | null>(null);
  function select(key: string | null) {
    setSelKey(key);
    setCounting(null);
    setParams({ sel: key ?? "" });
  }
  function switchView(next: InvView) {
    setView(next);
    setSort(null);
    setSelKey(partIdOf(selKey));
    setParams({ view: next, sel: partIdOf(selKey) ?? "" });
  }
  function setInventree(o: boolean) {
    setItOpen(o);
    setParams({ inventree: o ? "1" : "" });
  }
  function applied(n: number) {
    setCounting(null);
    flash("Recorded " + n + " adjust moves.");
  }
  return { view, sort, setSort, selKey, itOpen, counting, setCounting, select, switchView, setInventree, applied };
}

export default function InventoryPage({ tab, setParams, open }: PageProps) {
  const [filter, setFilter] = useState<InvFilter>(NO_FILTER);
  const { note, flash } = useFlash();
  const st = useInvState(tab.page.params ?? {}, setParams, flash);
  const { view, sort, setSort, selKey, itOpen, counting, setCounting, select, switchView, setInventree, applied } = st;
  const gate = useOsGate();
  const v = useInventoryView(filter, view, sort, open);
  const lots = useTable("lots");
  const selPart = useRow("parts", partIdOf(selKey));
  const selRow = useMemo(() => selPart && partRowFor(selPart, v.data), [selPart, v.data]);
  const panel = !!counting || !!selRow;
  const pending = usePendingRows();
  const syncError = syncErrorOf(gate);
  const exportAs = (ext: Ext) => exportRows(ext, v.shown, view).then((where) => where && flash("Exported " + v.shown.length + " rows to " + where), (e) => flash("Couldn’t export: " + errText(e), true));
  const importCounts = () => readCounts(v.data, lots).then((c) => c && setCounting(c), (e) => flash("Couldn’t read the file: " + errText(e), true));

  return (
    <div className="page inv">
      <InvToolbar note={note} gate={gate} syncError={!!syncError} onImport={() => void importCounts()} onExport={(ext) => void exportAs(ext)} />
      <SignInGate skeleton={<GateSkeleton rows={12} />}>
        <div className="inv-body">
          <Filters data={v.data} filter={filter} setFilter={setFilter} counts={v.counts} view={view} setView={switchView} />
          {syncError && <ErrorCard title="Omegastar" error={syncError} onRetry={() => void data.syncNow()} />}
          <div className="lt-main">
            <DataTable
              label="Inventory"
              rows={v.shown}
              columns={visibleColumns(v.columns, panel)}
              rowKey={(r) => r.key}
              selected={selKey}
              onSelect={(r) => select(r.key)}
              onOpen={(r) => open(entityPage("part", r.part.id))}
              rowClass={(r) => rowClassOf(r, pending)}
              sort={sort}
              onSort={(k) => setSort((s) => nextSort(s, k))}
              minWidth={WIDTH[view][+panel]}
              empty={<Empty total={v.data.parts.length} clear={() => setFilter(NO_FILTER)} />}
            />
            {counting && <CountImport name={counting.name} plan={counting.plan} onClose={() => setCounting(null)} onApplied={applied} />}
            {!counting && selRow && <InventoryDetail row={selRow} open={open} onClose={() => select(null)} flash={flash} inventreeOpen={itOpen} setInventreeOpen={setInventree} />}
          </div>
          <Foot shown={v.shown} total={v.rows.length} view={view} counts={v.counts} stale={!!syncError} />
        </div>
      </SignInGate>
    </div>
  );
}

interface ToolbarProps {
  note: { text: string; bad?: boolean } | null;
  gate: OsGate;
  syncError: boolean;
  onImport: () => void;
  onExport: (ext: Ext) => void;
}

function InvToolbar({ note, gate, syncError, onImport, onExport }: ToolbarProps) {
  return (
    <div className="toolbar">
      <Boxes className="inv-icon" aria-hidden />
      <span className="title">Inventory</span>
      <span className="muted inv-sub">Omegastar stock · parts × locations</span>
      <div className="spacer" />
      {note ? (
        <span className={"pill" + (note.bad ? " bad" : "")} role="status" title={note.text}>
          {note.text}
        </span>
      ) : (
        <LivePill gate={gate} error={syncError} />
      )}
      <button className="btn ghost icon" disabled={!gate.signedIn} title="Read Omegastar again" aria-label="Refresh from Omegastar" onClick={() => void data.syncNow()}>
        <RefreshCw className={gate.status.syncing ? "lt-spin" : undefined} />
      </button>
      <button className="btn" disabled={!gate.signedIn} onClick={() => onImport()} title="Record cycle counts from an .xlsx or .csv (Part no., Location, Lot, Counted) as adjust stock moves; you review them first">
        <Upload /> Import counts
      </button>
      <button className="btn" disabled={!gate.signedIn} onClick={() => onExport("csv")} title="The rows in this view, as .csv">
        <Download /> .csv
      </button>
      <button className="btn primary" disabled={!gate.signedIn} onClick={() => onExport("xlsx")} title="The rows in this view, as .xlsx">
        <Download /> Export .xlsx
      </button>
    </div>
  );
}

/** Live · Omegastar (host): green when the last sync answered, red with an error, quiet while syncing. */
function LivePill({ gate, error }: { gate: OsGate; error: boolean }) {
  if (!gate.signedIn) return null;
  const host = hostOf(gate.status.serverUrl);
  const tone = error || !gate.status.online ? "bad" : "ok";
  const title = `Omegastar at ${gate.status.serverUrl}: stock levels, lots and scans, kept live. A count or Adjust records an adjust stock move there.`;
  return (
    <span className={`pill ${tone}`} title={title}>
      {gate.status.online ? "Live" : "Offline"} · Omegastar {host}
    </span>
  );
}

function Empty({ total, clear }: { total: number; clear(): void }) {
  if (!total)
    return (
      <div className="empty">
        <h2>No parts in Omegastar yet</h2>
        <p>Parts and their stock appear here as soon as they are added on the server; this page updates live.</p>
      </div>
    );
  return (
    <div className="empty">
      <h2>No parts match</h2>
      <p>Try another search, location, class or status.</p>
      <button className="btn" onClick={clear}>
        Clear filters
      </button>
    </div>
  );
}

interface FiltersProps {
  data: ReturnType<typeof useInvData>;
  filter: InvFilter;
  setFilter(f: InvFilter): void;
  counts: Record<StockStatus, number>;
  view: InvView;
  setView(v: InvView): void;
}

function Filters({ data, filter, setFilter, counts, view, setView }: FiltersProps) {
  const classes = useMemo(() => classesOf(data.parts), [data.parts]);
  const locations = useMemo(() => locationOptions(data.locations), [data.locations]);
  return (
    <div className="lt-filters">
      <div className="lt-search">
        <Search aria-hidden />
        <input className="field" type="search" placeholder="Search part, name, location…" aria-label="Search inventory" value={filter.q} onChange={(e) => setFilter({ ...filter, q: e.target.value })} />
      </div>
      <select className="field" aria-label="Location" value={filter.location} onChange={(e) => setFilter({ ...filter, location: e.target.value })}>
        <option value="">All locations</option>
        {locations.map((l) => (
          <option key={l.id} value={l.id}>
            {"\u00a0\u00a0".repeat(l.depth)}
            {l.code} — {l.name}
          </option>
        ))}
      </select>
      <select className="field" aria-label="Part class" value={filter.cls} onChange={(e) => setFilter({ ...filter, cls: e.target.value })}>
        <option value="">All classes</option>
        {classes.map((c) => (
          <option key={c} value={c}>
            {c}
          </option>
        ))}
      </select>
      <div className="lt-chips" role="group" aria-label="Stock status">
        {(["", ...STOCK_STATUSES] as const).map((s) => (
          <button key={s || "all"} className={"lt-chip" + (filter.status === s ? " on" : "")} aria-pressed={filter.status === s} onClick={() => setFilter({ ...filter, status: s })}>
            {s ? (
              <>
                <span className={"lt-dot " + STATUS_PILL[s]} />
                {s} <span className="muted">{counts[s]}</span>
              </>
            ) : (
              "All"
            )}
          </button>
        ))}
      </div>
      <span className="spacer" />
      <div className="lt-seg" role="group" aria-label="Rows">
        <button className={view === "part" ? "on" : ""} aria-pressed={view === "part"} onClick={() => setView("part")}>
          By part
        </button>
        <button className={view === "location" ? "on" : ""} aria-pressed={view === "location"} onClick={() => setView("location")}>
          By location
        </button>
      </div>
    </div>
  );
}

interface LocOption {
  id: string;
  code: string;
  name: string;
  depth: number;
}

/** Locations as a tree (warehouses, then their bins), for the filter. */
export function locationOptions(locations: readonly { id: string; code: string; name: string; parent_id: string | null }[]): LocOption[] {
  const kids = new Map<string | null, typeof locations[number][]>();
  const ids = new Set(locations.map((l) => l.id));
  for (const l of locations) {
    const parent = l.parent_id && ids.has(l.parent_id) ? l.parent_id : null;
    const list = kids.get(parent);
    if (list) list.push(l);
    else kids.set(parent, [l]);
  }
  const out: LocOption[] = [];
  const walk = (parent: string | null, depth: number) => {
    const list = [...(kids.get(parent) ?? [])].sort((a, b) => a.code.localeCompare(b.code));
    for (const l of list) {
      out.push({ id: l.id, code: l.code, name: l.name, depth });
      if (depth < 8) walk(l.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

function Foot({ shown, total, view, counts, stale }: { shown: InvRow[]; total: number; view: InvView; counts: Record<StockStatus, number>; stale: boolean }) {
  return (
    <div className="lt-foot">
      <span>
        {fmtQty(shown.length)} of {fmtQty(total)} {view === "location" ? "part × location rows" : "parts"}
      </span>
      <span>
        <span className="lt-dot bad" /> {counts.Out} out · <span className="lt-dot warn" /> {counts.Low} low
      </span>
      {stale && shown.length > 0 && <span className="inv-neg">Showing the last good sync</span>}
      <span className="spacer" />
      <span className="muted lt-hint">
        Click a part no. to open it · <kbd>↑</kbd>
        <kbd>↓</kbd> select · <kbd>Enter</kbd> opens · Low = at or under the part’s reorder point
      </span>
    </div>
  );
}
