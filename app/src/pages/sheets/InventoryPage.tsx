// inventory.sheet: what we have and where, from the local Omegastar mirror (cache-first, live).
// Names before codes, a level below zero flagged "Check count" (never netted away), filters kept
// in the tab's params, a part panel (counts, reorder point, scans, InvenTree beside it), export
// and count import. Writes show as pending until Omegastar answers.

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Boxes, MoreHorizontal, RefreshCw, Search, Upload, X } from "lucide-react";
import { useOsGate, SignInGate, GateSkeleton, type OsGate } from "../../shell/SignInGate";
import { data, parseOsError, usePending, useRow, useTable, type Lot } from "../../omega/data";
import type { PageProps } from "../types";
import { cellTime, count, num, quantity, scenarioOf, SimBadge, when } from "../../ui/human";
import { DataTable, sortRows, type Column, type SortState } from "./live/DataTable";
import { ErrorCard } from "./live/ErrorCard";
import { ExportMenu } from "./live/ExportMenu";
import { LiveStatus } from "./live/LiveStatus";
import { PlacePicker } from "./live/PlacePicker";
import { placeOptions } from "./live/places";
import { csvOf, entityPage } from "./live/format";
import { InventoryDetail } from "./inventory/InventoryDetail";
import { CountImport } from "./inventory/CountImport";
import {
  byState,
  classesOf,
  classLabel,
  COUNT_SHEET_WIDTHS,
  countSheet,
  countStates,
  spreadStates,
  locLabel,
  locName,
  locRows,
  NO_PAGE_FILTER,
  PAGE_LOC_WIDTHS,
  PAGE_PART_WIDTHS,
  pageSearch,
  pageTable,
  partRowFor,
  partRows,
  planCounts,
  STATE_WORD,
  stateOrder,
  STOCK_STATES,
  unitOf,
  type CountPlan,
  type InvRow,
  type InvView,
  type LocRow,
  type PageFilter,
  type PartRow,
  type StockState,
} from "./inventory/model";
import { useInvData } from "./inventory/useInvData";
import { pickFile, saveFile } from "./workbook/files";
import { encodeCsv, readTable, tableToXlsx } from "./workbook/xlsx";
import "./InventoryPage.css";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const ROW_CLASS: Record<StockState, string> = { check: "check", low: "low", out: "zero", ok: "", none: "none" };
const RANK: Record<StockState, number> = { check: 0, out: 1, low: 2, ok: 3, none: 4 };

/** A row with a write still on its way to Omegastar (its part or one of its stock levels). */
function usePendingRows() {
  const parts = usePending("parts");
  const levels = usePending("stock_levels");
  const has = useCallback((r: InvRow) => parts.has(r.part.id) || (levels.size > 0 && r.levels.some((l) => levels.has(l.id))), [parts, levels]);
  return { has, n: parts.size + levels.size };
}

type Open = PageProps["open"];

function PartCell({ r, open, place }: { r: InvRow; open: Open; place?: string }) {
  return (
    <span className="inv-part">
      <span className="inv-part-name">
        <button
          type="button"
          className="lt-link"
          title="Open the part's own page"
          onClick={(e) => {
            e.stopPropagation();
            open(entityPage("part", r.part.id));
          }}
        >
          {r.name}
        </button>
        {r.sim && <SimBadge compact scenario={scenarioOf(r.part)} />}
      </span>
      {/* By location, same-named parts (five "P3 unit"s at one bay) keep their part number after the place. */}
      {place ? (
        <span className="inv-sub2 inv-at" title={`${place} · ${r.part.part_number}`}>
          {place} · <span className="mono">{r.part.part_number}</span>
        </span>
      ) : (
        <span className="inv-sub2 mono">{r.part.part_number}</span>
      )}
    </span>
  );
}

function QtyCell({ r }: { r: InvRow }) {
  if (r.state === "none") return <span className="muted">—</span>;
  return (
    <span className="inv-qty">
      {/* Nothing on hand but a gap: just "1 short", not "0" over it. */}
      {(r.onHand !== 0 || r.short <= 0) && <span className="inv-qty-n">{quantity(r.onHand, unitOf(r))}</span>}
      {r.short > 0 && <span className="inv-short">{quantity(r.short, unitOf(r))} short</span>}
    </span>
  );
}

function StatusCell({ s }: { s: StockState }) {
  const w = STATE_WORD[s];
  return (
    <span className={`pill h-status ${w.tone === "neutral" ? "" : w.tone}`} title={w.meaning}>
      <span className="h-dot" aria-hidden />
      {w.label}
    </span>
  );
}

const placesTitle = (r: PartRow) => r.locations.map((l) => `${locName(l.location, l.locationId)}: ${quantity(l.qty, unitOf(r))}`).join("\n");

function WhereCell({ r }: { r: PartRow }) {
  const top = r.locations.find((l) => l.qty > 0) ?? r.locations[0];
  if (!top) return null;
  const neg = r.locations.filter((l) => l.qty < 0);
  return (
    <span className="inv-two">
      <span className="inv-where">
        <span className="inv-where-name">{locName(top.location, top.locationId)}</span>
        {r.locations.length > 1 && <span className="muted inv-where-more">+{r.locations.length - 1}</span>}
      </span>
      {neg.length > 0 && <span className="inv-short">{neg.length === 1 ? `below zero at ${locName(neg[0].location, neg[0].locationId)}` : `below zero in ${neg.length} places`}</span>}
    </span>
  );
}

const LocCell = ({ r }: { r: LocRow }) => (
  <span className="inv-two">
    <span className="inv-where-name">{locName(r.location, r.locationId)}</span>
    <span className="inv-sub2 mono">{locLabel(r.location, r.locationId)}</span>
  </span>
);

const updatedCell = (r: InvRow) => <span className="muted">{cellTime(r.updatedAt)}</span>;

function columnsFor(view: InvView, open: Open, compact: boolean): Column<InvRow>[] {
  const part: Column<InvRow> = { key: "part", label: "Part", width: "minmax(110px, 2fr)", sort: (r) => r.name, cell: (r) => <PartCell r={r} open={open} />, title: (r) => r.part.description || undefined };
  const qty: Column<InvRow> = { key: "qty", label: "On hand", width: "minmax(72px, 0.7fr)", num: true, sort: (r) => (r.state === "none" ? null : r.onHand), cell: (r) => <QtyCell r={r} /> };
  const status: Column<InvRow> = { key: "status", label: "Status", width: "120px", sort: (r) => RANK[r.state], cell: (r) => <StatusCell s={r.state} /> };
  if (compact && view === "location") {
    // The panel is open: one column holds the part and its place, so By location still says where (R1 #6).
    const partAt: Column<InvRow> = { ...part, cell: (r) => <PartCell r={r} open={open} place={locName((r as LocRow).location, (r as LocRow).locationId)} /> };
    return [partAt, qty, status];
  }
  if (compact) return [part, qty, status];
  const updated: Column<InvRow> = { key: "updated", label: "Updated", width: "104px", sort: (r) => r.updatedAt, cell: updatedCell, title: (r) => (r.updatedAt ? when(r.updatedAt).abs : undefined) };
  if (view === "location") {
    const loc: Column<InvRow> = { key: "location", label: "Location", width: "minmax(150px, 1.3fr)", sort: (r) => locName((r as LocRow).location, (r as LocRow).locationId), cell: (r) => <LocCell r={r as LocRow} /> };
    const batches: Column<InvRow> = { key: "levels", label: "Lots", width: "76px", title: () => "Lots (batches that arrived together) or single units held", num: true, sort: (r) => r.levels.length, cell: (r) => num(r.levels.length) };
    return [part, loc, qty, batches, status, updated];
  }
  const where: Column<InvRow> = { key: "where", label: "Where", width: "minmax(140px, 1.3fr)", sort: (r) => (r as PartRow).locations.length, cell: (r) => <WhereCell r={r as PartRow} />, title: (r) => placesTitle(r as PartRow) || undefined };
  return [part, qty, where, status, updated];
}

const partIdOf = (key: string | null) => (key ? key.split(":")[0] : null);

function useInventoryView(filter: PageFilter, view: InvView, sort: SortState | null, columns: Column<InvRow>[]) {
  const data = useInvData();
  const base = useMemo(() => partRows(data, filter.location), [data, filter.location]);
  const rows = useMemo<InvRow[]>(() => (view === "location" ? locRows(base) : base), [base, view]);
  const searched = useMemo(() => pageSearch(rows, filter), [rows, filter]);
  const counts = useMemo(() => countStates(searched), [searched]);
  const spread = useMemo(() => spreadStates(searched), [searched]);
  const simShare = useMemo(() => (searched.length ? searched.filter((r) => r.sim).length / searched.length : 0), [searched]);
  const allSim = useMemo(() => rows.some((r) => r.sim), [rows]);
  const shown = useMemo(() => {
    const list = byState(searched, filter);
    return sort ? sortRows(list, columns.find((c) => c.key === sort.key), sort.dir) : stateOrder(list);
  }, [searched, filter, sort, columns]);
  return { data, rows, searched, shown, counts, spread, simShare, allSim };
}

type Ext = "xlsx" | "csv";
const today = () => new Date().toISOString().slice(0, 10);

/** Writes the shown rows; resolves to where they went (null: the save dialog was cancelled). */
async function exportRows(ext: Ext, rows: InvRow[], view: InvView) {
  const table = pageTable(rows, view);
  const bytes = ext === "csv" ? encodeCsv(csvOf(table)) : tableToXlsx("Inventory", table, view === "location" ? PAGE_LOC_WIDTHS : PAGE_PART_WIDTHS);
  return saveFile(`Inventory ${today()}.${ext}`, bytes);
}

async function readCounts(d: Parameters<typeof planCounts>[1], lots: Parameters<typeof planCounts>[2]) {
  const f = await pickFile(["xlsx", "xls", "csv"]);
  return f ? { name: f.name, plan: planCounts(readTable(f.bytes, f.name), d, lots) } : null;
}

const syncErrorOf = (g: OsGate) => (g.signedIn && g.status.online && g.status.error ? parseOsError(g.status.error) : null);

function useFlash() {
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);
  const flash = useCallback((text: string, bad = false) => {
    setNote({ text, bad });
    setTimeout(() => setNote((n) => (n?.text === text ? null : n)), 6000);
  }, []);
  return { note, flash };
}

const STATE_PARAM = new Set<string>(STOCK_STATES.concat("none"));

/** The filter a tab's params describe (q, loc, status, cls, sim=hide, never=1). */
function filterOf(p: Record<string, string>): PageFilter {
  return {
    q: p.q ?? "",
    location: p.loc ?? "",
    cls: p.cls ?? "",
    state: STATE_PARAM.has(p.status ?? "") ? (p.status as StockState) : "",
    hideSim: p.sim === "hide",
    never: p.never === "1",
  };
}

const paramsOf = (f: PageFilter) => ({ q: f.q, loc: f.location, status: f.state, cls: f.cls, sim: f.hideSim ? "hide" : "", never: f.never ? "1" : "" });
const sortOf = (v: string | undefined): SortState | null => (v ? { key: v.replace(/^-/, ""), dir: v.startsWith("-") ? -1 : 1 } : null);
const sortParam = (s: SortState | null) => (s ? (s.dir === -1 ? "-" : "") + s.key : "");

/** Ascending → descending → back to the page's order (Check count first). */
const nextSortOf = (s: SortState | null, key: string): SortState | null => (s?.key !== key ? { key, dir: 1 } : s.dir === 1 ? { key, dir: -1 } : null);

/** The page's view state, mirrored into the tab's params so a reopened or shared tab comes back the same. */
function useInvState(params: Record<string, string>, setParams: PageProps["setParams"], flash: (text: string) => void) {
  const [view, setView] = useState<InvView>(params.view === "location" ? "location" : "part");
  const [filter, setFilterState] = useState<PageFilter>(() => filterOf(params));
  const [sort, setSortState] = useState<SortState | null>(() => sortOf(params.sort));
  const [selKey, setSelKey] = useState<string | null>(params.sel || null);
  const [itOpen, setItOpen] = useState(params.inventree === "1");
  const [counting, setCounting] = useState<{ name: string; plan: CountPlan } | null>(null);
  const setFilter = (f: PageFilter) => {
    setFilterState(f);
    setParams(paramsOf(f));
  };
  const setSort = (key: string) => {
    const next = nextSortOf(sort, key);
    setSortState(next);
    setParams({ sort: sortParam(next) });
  };
  function select(key: string | null) {
    setSelKey(key);
    setCounting(null);
    setParams({ sel: key ?? "" });
  }
  function switchView(next: InvView) {
    setView(next);
    setSortState(null);
    setSelKey(partIdOf(selKey));
    setParams({ view: next === "part" ? "" : next, sort: "", sel: partIdOf(selKey) ?? "" });
  }
  function setInventree(o: boolean) {
    setItOpen(o);
    setParams({ inventree: o ? "1" : "" });
  }
  function applied(n: number) {
    setCounting(null);
    flash(`Saved ${count(n, "count")}.`);
  }
  return { view, filter, setFilter, sort, setSort, selKey, itOpen, counting, setCounting, select, switchView, setInventree, applied };
}

/** The page's width, for the narrow layouts (compact columns below 640 px, a full-sheet panel below 900). */
function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(1200);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setW(el.clientWidth || 1200));
    ro.observe(el);
    setW(el.clientWidth || 1200);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

const lotCodeOf = (lots: readonly Lot[]) => {
  const m = new Map(lots.map((l) => [l.id, l.lot_code]));
  return (id: string | null) => (id ? m.get(id) ?? "" : "");
};

export default function InventoryPage({ tab, setParams, open }: PageProps) {
  const { note, flash } = useFlash();
  const st = useInvState(tab.page.params ?? {}, setParams, flash);
  const { view, filter, setFilter, sort, selKey, counting, setCounting, select } = st;
  const gate = useOsGate();
  const [rootRef, width] = useWidth();
  const selPart = useRow("parts", partIdOf(selKey));
  const panelOpen = !!counting || !!selPart;
  const sheet = width < 900;
  const compact = width < 640 || (panelOpen && !sheet);
  const columns = useMemo(() => columnsFor(view, open, compact), [view, open, compact]);
  const v = useInventoryView(filter, view, sort, columns);
  const lots = useTable("lots");
  const selRow = useMemo(() => selPart && partRowFor(selPart, v.data), [selPart, v.data]);
  const pending = usePendingRows();
  const syncError = syncErrorOf(gate);
  const done = (what: string) => (where: string | null) => where && flash(`${what} saved to ${where}`);
  const fail = (what: string) => (e: unknown) => flash(`Couldn't ${what}: ${errText(e)}`, true);
  const exportAs = (ext: Ext) => void exportRows(ext, v.shown, view).then(done(`${count(v.shown.length, "row")}`), fail("export"));
  const template = () => void saveFile(`Count sheet ${today()}.xlsx`, tableToXlsx("Counts", countSheet(v.shown, v.data.locById, lotCodeOf(lots)), COUNT_SHEET_WIDTHS)).then(done("Count sheet"), fail("save the count sheet"));
  const importCounts = () => void readCounts(v.data, lots).then((c) => c && setCounting(c), fail("read the file"));
  const exportItems = [
    { label: "Spreadsheet (.xlsx)", icon: "download", run: () => exportAs("xlsx") },
    { label: "CSV (.csv)", run: () => exportAs("csv") },
    "sep" as const,
    { label: "Blank count sheet (.xlsx)", run: template },
  ];

  return (
    <div className={"page inv" + (width < 640 ? " narrow" : "")} ref={rootRef}>
      <InvHeader note={note} gate={gate} syncError={!!syncError} view={view} setView={st.switchView} onImport={importCounts} exportItems={exportItems} />
      <SignInGate skeleton={<GateSkeleton rows={12} />}>
        <div className="inv-body">
          <Summary counts={v.counts} spread={view === "location" ? v.spread : null} filter={filter} setFilter={setFilter} simShare={v.simShare} allSim={v.allSim} />
          <Filters data={v.data} filter={filter} setFilter={setFilter} counts={v.counts} />
          {syncError && <ErrorCard error={syncError} since={gate.status.lastSyncAt} onRetry={() => void data.syncNow()} />}
          <div className="lt-main">
            <DataTable
              label="Inventory"
              rows={v.shown}
              columns={columns}
              rowKey={(r) => r.key}
              selected={selKey}
              onSelect={(r) => select(r.key)}
              onOpen={(r) => open(entityPage("part", r.part.id))}
              rowClass={(r) => ROW_CLASS[r.state] + (pending.has(r) ? " lt-pending" : "")}
              sort={sort}
              onSort={st.setSort}
              rowHeight={48}
              empty={<EmptyState total={v.data.parts.length} hidden={v.counts.none} filter={filter} setFilter={setFilter} />}
            />
            {counting && <CountImport name={counting.name} plan={counting.plan} onClose={() => setCounting(null)} onApplied={st.applied} onTemplate={template} sheet={sheet} />}
            {!counting && selRow && (
              <InventoryDetail row={selRow} open={open} onClose={() => select(null)} flash={flash} inventreeOpen={st.itOpen} setInventreeOpen={st.setInventree} canWrite={gate.signedIn} sheet={sheet} />
            )}
          </div>
          <Foot shown={v.shown.length} total={v.searched.length} view={view} counts={v.counts} filter={filter} setFilter={setFilter} stale={!!syncError} pending={pending.n} />
        </div>
      </SignInGate>
    </div>
  );
}

interface HeaderProps {
  note: { text: string; bad?: boolean } | null;
  gate: OsGate;
  syncError: boolean;
  view: InvView;
  setView(v: InvView): void;
  onImport(): void;
  exportItems: Parameters<typeof ExportMenu>[0]["items"];
}

function InvHeader({ note, gate, syncError, view, setView, onImport, exportItems }: HeaderProps) {
  return (
    <div className="toolbar inv-toolbar">
      <Boxes className="inv-icon" aria-hidden />
      <h1 className="title inv-h1">Inventory</h1>
      {note ? (
        <span className={"pill inv-note" + (note.bad ? " bad" : "")} role="status" title={note.text}>
          {note.text}
        </span>
      ) : (
        <LiveStatus gate={gate} error={syncError} />
      )}
      <div className="lt-seg" role="group" aria-label="Rows">
        <button className={view === "part" ? "on" : ""} aria-pressed={view === "part"} onClick={() => setView("part")}>
          By part
        </button>
        <button className={view === "location" ? "on" : ""} aria-pressed={view === "location"} onClick={() => setView("location")}>
          By location
        </button>
      </div>
      <div className="spacer" />
      {gate.signedIn && (
        <>
          <button className="btn ghost icon" title="Load the latest from Omega Star now" aria-label="Refresh from Omega Star" onClick={() => void data.syncNow()}>
            <RefreshCw className={gate.status.syncing ? "lt-spin" : undefined} />
          </button>
          <button className="btn" onClick={onImport} title="Review a counted .xlsx or .csv (Part no., Location, Lot, Counted) before saving it">
            <Upload aria-hidden /> Import counts
          </button>
          <ExportMenu items={exportItems} title="The rows in this view" />
        </>
      )}
    </div>
  );
}

interface SummaryProps {
  counts: Record<StockState, number>;
  /** By location: the distinct parts and places behind each count (rows are part × place there). */
  spread: Record<StockState, { parts: number; places: number }> | null;
  filter: PageFilter;
  setFilter(f: PageFilter): void;
  simShare: number;
  allSim: boolean;
}

/** "16 parts in stock · 2 need a count check · 79 never stocked": each clause picks its chip. */
function Summary({ counts, spread, filter, setFilter, simShare, allSim }: SummaryProps) {
  const pick = (state: StockState) => setFilter({ ...filter, state, never: state === "none" || filter.never });
  // By location a row is a part at a place: say parts, and how many places (R1 #7).
  const across = (s: StockState) => (spread && spread[s].places ? ` across ${count(spread[s].places, "place")}` : "");
  const parts = (s: StockState) => (spread ? spread[s].parts : counts[s]);
  const clauses: [StockState, string][] = [
    ["ok", `${count(parts("ok"), "part")} in stock${across("ok")}`],
    ["low", counts.low ? `${num(parts("low"))} low${across("low")}` : ""],
    ["check", counts.check ? (spread ? `${count(counts.check, "place")} need${counts.check === 1 ? "s" : ""} a count check` : `${num(counts.check)} need${counts.check === 1 ? "s" : ""} a count check`) : ""],
    ["out", counts.out ? `${num(counts.out)} out of stock` : ""],
    ["none", counts.none ? `${num(counts.none)} never stocked` : ""],
  ];
  return (
    <div className="inv-summary">
      <p className="inv-lede">
        {clauses
          .filter(([, t]) => t)
          .map(([s, t], i) => (
            <span key={s}>
              {i > 0 && <span className="inv-sep"> · </span>}
              <button type="button" className={"inv-clause" + (filter.state === s ? " on" : "")} onClick={() => pick(s)}>
                {t}
              </button>
            </span>
          ))}
      </p>
      <SimNotice share={simShare} any={allSim} hidden={filter.hideSim} toggle={() => setFilter({ ...filter, hideSim: !filter.hideSim })} />
    </div>
  );
}

function SimNotice({ share, any, hidden, toggle }: { share: number; any: boolean; hidden: boolean; toggle(): void }) {
  if (hidden && any)
    return (
      <p className="inv-sim">
        Simulated parts are hidden.{" "}
        <button type="button" className="lt-link" onClick={toggle}>
          Show them
        </button>
      </p>
    );
  if (share <= 0.5) return null;
  return (
    <p className="inv-sim">
      <SimBadge /> Most of this stock is made up by manufacturing and deployment rehearsals.{" "}
      <button type="button" className="lt-link" onClick={toggle}>
        Hide simulated
      </button>
    </p>
  );
}

function EmptyState({ total, hidden, filter, setFilter }: { total: number; hidden: number; filter: PageFilter; setFilter(f: PageFilter): void }) {
  if (!total)
    return (
      <div className="empty">
        <h2>No parts yet</h2>
        <p>Add parts in Omega Star; they appear here automatically.</p>
      </div>
    );
  if (hidden && !filter.never && !filter.state && !filter.q)
    return (
      <div className="empty">
        <h2>Nothing is stocked here</h2>
        <button className="btn" onClick={() => setFilter({ ...filter, never: true })}>
          Show {count(hidden, "never-stocked part")}
        </button>
      </div>
    );
  return (
    <div className="empty">
      <h2>No parts match</h2>
      <p>Try another search, place or status.</p>
      <button className="btn" onClick={() => setFilter(NO_PAGE_FILTER)}>
        Clear filters
      </button>
    </div>
  );
}

interface FiltersProps {
  data: ReturnType<typeof useInvData>;
  filter: PageFilter;
  setFilter(f: PageFilter): void;
  counts: Record<StockState, number>;
}

function Filters({ data, filter, setFilter, counts }: FiltersProps) {
  const places = useMemo(() => placeOptions(data.locations), [data.locations]);
  return (
    <div className="lt-filters inv-filters">
      <div className="lt-search">
        <Search aria-hidden />
        <input className="field" type="search" placeholder="Search parts or places" aria-label="Search inventory" value={filter.q} onChange={(e) => setFilter({ ...filter, q: e.target.value })} />
      </div>
      <PlacePicker options={places} value={filter.location} onChange={(location) => setFilter({ ...filter, location })} label="Location" allLabel="All places" />
      <div className="lt-chips" role="group" aria-label="Stock status">
        {STOCK_STATES.map((s) => (
          <button key={s} className={"lt-chip" + (filter.state === s ? " on" : "")} aria-pressed={filter.state === s} title={STATE_WORD[s].meaning} onClick={() => setFilter({ ...filter, state: filter.state === s ? "" : s })}>
            <span className={"lt-dot " + STATE_WORD[s].tone} />
            {STATE_WORD[s].label} <span className="muted">{num(counts[s])}</span>
          </button>
        ))}
      </div>
      {filter.cls && (
        <button type="button" className="inv-active" onClick={() => setFilter({ ...filter, cls: "" })} aria-label={`Clear class ${classLabel(filter.cls)}`}>
          Class: {classLabel(filter.cls)} <X aria-hidden />
        </button>
      )}
      <MoreFilters parts={data.parts} filter={filter} setFilter={setFilter} />
    </div>
  );
}

/** The ⋯ menu: the class filter and the simulated toggle (rarely needed, so out of the main row). */
function MoreFilters({ parts, filter, setFilter }: { parts: ReturnType<typeof useInvData>["parts"]; filter: PageFilter; setFilter(f: PageFilter): void }) {
  const classes = useMemo(() => classesOf(parts).filter((c) => c !== "simulated"), [parts]);
  return (
    <details className="inv-more">
      <summary className="btn ghost icon" aria-label="More filters" title="More filters">
        <MoreHorizontal aria-hidden />
      </summary>
      <div className="inv-more-pop">
        <label>
          Part class
          <select className="field" aria-label="Part class" value={filter.cls} onChange={(e) => setFilter({ ...filter, cls: e.target.value })}>
            <option value="">All classes</option>
            {classes.map((c) => (
              <option key={c} value={c}>
                {classLabel(c)}
              </option>
            ))}
          </select>
        </label>
        <label className="inv-check">
          <input type="checkbox" checked={!filter.hideSim} onChange={() => setFilter({ ...filter, hideSim: !filter.hideSim })} /> Show simulated parts
        </label>
      </div>
    </details>
  );
}

interface FootProps {
  shown: number;
  total: number;
  view: InvView;
  counts: Record<StockState, number>;
  filter: PageFilter;
  setFilter(f: PageFilter): void;
  stale: boolean;
  pending: number;
}

function Foot({ shown, total, view, counts, filter, setFilter, stale, pending }: FootProps): ReactNode {
  const noun = view === "location" ? "stocked place" : "part";
  return (
    <div className="lt-foot">
      <span>
        {num(shown)} of {count(total, noun)}
      </span>
      {!filter.state && counts.none > 0 && (
        <button type="button" className="lt-link inv-never" onClick={() => setFilter({ ...filter, never: !filter.never })}>
          {filter.never ? "Hide never-stocked parts" : `Show ${count(counts.none, "never-stocked part")}`}
        </button>
      )}
      {stale && shown > 0 && <span className="inv-neg">Showing the last loaded data</span>}
      <span className="lt-sr" aria-live="polite">
        {pending ? `Saving ${count(pending, "change")}…` : ""}
      </span>
      <span className="spacer" />
      <span className="muted lt-hint">
        <kbd>↑</kbd>
        <kbd>↓</kbd> select · <kbd>Enter</kbd> opens the part
      </span>
    </div>
  );
}
