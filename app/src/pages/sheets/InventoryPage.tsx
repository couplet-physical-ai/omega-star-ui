// inventory.sheet: Omegastar stock from the local mirror — parts × stock levels × locations,
// per part or per part and location, with search, filters, low/zero highlight, a part panel
// (stock per lot/serial, Adjust = a stock move, latest scans, InvenTree beside it), .xlsx/.csv
// export and a cycle-count import. First paint comes from the mirror; nothing waits on the network.

import { useCallback, useMemo, useState } from "react";
import { Boxes, Download, Search, Upload } from "lucide-react";
import { useOsGate, SignInGate, GateSkeleton } from "../../shell/SignInGate";
import { useRow, useTable } from "../../omega/data";
import type { PageProps } from "../types";
import { DataTable, nextSort, sortRows, type Column, type SortState } from "./live/DataTable";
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

const STATUS_PILL: Record<StockStatus, string> = { OK: "ok", Low: "warn", Out: "bad" };
const ROW_CLASS: Record<StockStatus, string> = { OK: "", Low: "low", Out: "zero" };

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

export default function InventoryPage({ tab, setParams, open }: PageProps) {
  const params = tab.page.params ?? {};
  const [filter, setFilter] = useState<InvFilter>(NO_FILTER);
  const [view, setView] = useState<InvView>(params.view === "location" ? "location" : "part");
  const [sort, setSort] = useState<SortState | null>(null);
  const [selKey, setSelKey] = useState<string | null>(params.sel || null);
  const [itOpen, setItOpen] = useState(params.inventree === "1");
  const [counting, setCounting] = useState<{ name: string; plan: CountPlan } | null>(null);
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);
  const gate = useOsGate();
  const v = useInventoryView(filter, view, sort, open);
  const lots = useTable("lots");
  const selPart = useRow("parts", partIdOf(selKey));
  const selRow = useMemo(() => (selPart ? partRowFor(selPart, v.data) : null), [selPart, v.data]);
  const panel = !!(counting || selRow);

  const flash = useCallback((text: string, bad = false) => {
    setNote({ text, bad });
    setTimeout(() => setNote((n) => (n?.text === text ? null : n)), 5000);
  }, []);
  const select = (key: string | null) => {
    setSelKey(key);
    setCounting(null);
    setParams({ sel: key ?? "" });
  };
  const switchView = (next: InvView) => {
    setView(next);
    setSort(null);
    setSelKey(partIdOf(selKey));
    setParams({ view: next, sel: partIdOf(selKey) ?? "" });
  };

  const exportAs = async (ext: "xlsx" | "csv") => {
    const table = toTable(v.shown, view);
    const name = `Inventory ${new Date().toISOString().slice(0, 10)}.${ext}`;
    try {
      const bytes = ext === "csv" ? encodeCsv(csvOf(table)) : tableToXlsx("Inventory", table, view === "location" ? LOC_WIDTHS : PART_WIDTHS);
      const where = await saveFile(name, bytes);
      if (where) flash(`Exported ${v.shown.length} rows to ${where}`);
    } catch (e) {
      flash(`Couldn't export: ${e instanceof Error ? e.message : String(e)}`, true);
    }
  };

  const importCounts = async () => {
    try {
      const f = await pickFile(["xlsx", "xls", "csv"]);
      if (!f) return;
      setCounting({ name: f.name, plan: planCounts(readTable(f.bytes, f.name), v.data, lots) });
    } catch (e) {
      flash(`Couldn't read the file: ${e instanceof Error ? e.message : String(e)}`, true);
    }
  };

  return (
    <div className="page inv">
      <div className="toolbar">
        <Boxes className="inv-icon" aria-hidden />
        <span className="title">Inventory</span>
        <span className="muted inv-sub">Omegastar stock · parts × locations</span>
        <div className="spacer" />
        {note && <span className={"pill" + (note.bad ? " bad" : "")}>{note.text}</span>}
        <button className="btn" disabled={!gate.signedIn} onClick={() => void importCounts()} title="Record cycle counts from an .xlsx or .csv (Part no., Location, Lot, Counted) as adjust stock moves; you review them first">
          <Upload /> Import counts
        </button>
        <button className="btn" disabled={!gate.signedIn} onClick={() => void exportAs("csv")} title="The rows in this view, as .csv">
          <Download /> .csv
        </button>
        <button className="btn primary" disabled={!gate.signedIn} onClick={() => void exportAs("xlsx")} title="The rows in this view, as .xlsx">
          <Download /> Export .xlsx
        </button>
      </div>
      <SignInGate skeleton={<GateSkeleton rows={12} />}>
        <div className="inv-body">
          <Filters data={v.data} filter={filter} setFilter={setFilter} counts={v.counts} view={view} setView={switchView} />
          <div className="lt-main">
            <DataTable
              label="Inventory"
              rows={v.shown}
              columns={panel ? v.columns.filter((c) => !PANEL_HIDES.includes(c.key)) : v.columns}
              rowKey={(r) => r.key}
              selected={selKey}
              onSelect={(r) => select(r.key)}
              onOpen={(r) => open(entityPage("part", r.part.id))}
              rowClass={(r) => ROW_CLASS[r.status]}
              sort={sort}
              onSort={(k) => setSort((s) => nextSort(s, k))}
              minWidth={WIDTH[view][panel ? 1 : 0]}
              empty={<Empty total={v.data.parts.length} clear={() => setFilter(NO_FILTER)} />}
            />
            {counting ? (
              <CountImport name={counting.name} plan={counting.plan} onClose={() => setCounting(null)} onApplied={(n) => (setCounting(null), flash(`Recorded ${n} adjust moves.`))} />
            ) : selRow ? (
              <InventoryDetail row={selRow} open={open} onClose={() => select(null)} inventreeOpen={itOpen} setInventreeOpen={(o) => (setItOpen(o), setParams({ inventree: o ? "1" : "" }))} />
            ) : null}
          </div>
          <Foot shown={v.shown} total={v.rows.length} view={view} counts={v.counts} />
        </div>
      </SignInGate>
    </div>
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

function Foot({ shown, total, view, counts }: { shown: InvRow[]; total: number; view: InvView; counts: Record<StockStatus, number> }) {
  return (
    <div className="lt-foot">
      <span>
        {fmtQty(shown.length)} of {fmtQty(total)} {view === "location" ? "part × location rows" : "parts"}
      </span>
      <span>
        <span className="lt-dot bad" /> {counts.Out} out · <span className="lt-dot warn" /> {counts.Low} low
      </span>
      <span className="spacer" />
      <span className="muted lt-hint">
        Click a part no. to open it · <kbd>↑</kbd>
        <kbd>↓</kbd> select · <kbd>Enter</kbd> opens · Low = at or under the part's reorder point
      </span>
    </div>
  );
}
