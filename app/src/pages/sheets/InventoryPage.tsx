// inventory.sheet: what we have, where, and what's short (declutter DESIGN §5). One header (Sim,
// Export ▾, ⋯; the strip's "Check count N" says what to count), the stock-state strip (`stage=` in the tab's params) with one quiet
// filter row, then the virtualized table grouped by part family (or by site, By location), one line
// per row: codes and explanations on hover. The part panel, count import, export and InvenTree are
// unchanged; writes show as pending until Omega Star answers.

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ChevronRight, ListFilter, MoreHorizontal, Search } from "lucide-react";
import { useOsGate, SignInGate, GateSkeleton, type OsGate } from "../../shell/SignInGate";
import { data, parseOsError, usePending, useRow, useTable, type Lot } from "../../omega/data";
import type { PageProps } from "../types";
import { cellTime, count, MenuButton, num, quantity, Segmented, when, type MenuItemDef } from "../../ui/human";
import { Badge, FlowPage, MixBadges, PageHeader, Sim, StageStrip, toneOf, type Mix, type Stage } from "../../ui/flow";
import { DataTable, sortRows, useLayoutColumns, type Column, type SortState } from "./live/DataTable";
import { ErrorCard } from "./live/ErrorCard";
import { ExportMenu } from "./live/ExportMenu";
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
  groupRowsOf,
  INV_STAGES,
  locName,
  locRows,
  needsLook,
  NO_PAGE_FILTER,
  PAGE_LOC_WIDTHS,
  PAGE_PART_WIDTHS,
  pageSearch,
  pageTable,
  partRowFor,
  partRows,
  planCounts,
  runLabel,
  sameNames,
  spreadStates,
  STAGE_STATE,
  stageOfState,
  STATE_WORD,
  stateFromParams,
  stateOrder,
  unitOf,
  type CountPlan,
  type InvGroup,
  type InvRow,
  type InvStage,
  type InvView,
  type LocRow,
  type PageFilter,
  type PartRow,
  type StockState,
} from "./inventory/model";
import { useInvData } from "./inventory/useInvData";
import { pickFile, saveFile } from "./workbook/files";
import { encodeCsv, readTable, tableToXlsx } from "./workbook/xlsx";
import { SectionList } from "../../platform/sections/SectionList";
import "./InventoryPage.css";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const ROW_CLASS: Record<StockState, string> = { check: "check", low: "low", out: "zero", ok: "", none: "none" };
const RANK: Record<StockState, number> = { check: 0, out: 1, low: 2, ok: 3, none: 4 };
const TIP = "Stock on hand for every part, by part or by place. A count check means the record went below zero.";
/** Up to this many rows, every group starts open (a short list reads better whole). */
const OPEN_ALL_UNDER = 30;
const PAGE = "page:inventory.sheet";
/** The stock table's columns (ids = the column keys, also the `sort` param), arranged by the layout. */
const STOCK_AT = `${PAGE}/section:stock`;

/** A row with a write still on its way to Omegastar (its part or one of its stock levels). */
function usePendingRows() {
  const parts = usePending("parts");
  const levels = usePending("stock_levels");
  const has = useCallback((r: InvRow) => parts.has(r.part.id) || (levels.size > 0 && r.levels.some((l) => levels.has(l.id))), [parts, levels]);
  return { has, n: parts.size + levels.size };
}

type Open = PageProps["open"];

/** A group header line in the table: chevron · family · count · what needs a look. */
interface GroupLine {
  group: true;
  key: string;
  g: InvGroup;
  open: boolean;
}
type Line = InvRow | GroupLine;
const isGroup = (l: Line): l is GroupLine => "group" in l;
const groupKey = (k: string) => `g:${k}`;

interface CellCtx {
  open: Open;
  /** The row's name is shared by another part in its group: it adds its run. */
  isDup(r: InvRow): boolean;
  /** Some rows are simulated and some aren't: mark the simulated ones. */
  mixedSim: boolean;
}

function PartCell({ r, ctx, place }: { r: InvRow; ctx: CellCtx; place?: string }) {
  const run = ctx.isDup(r) ? runLabel(r.part) : "";
  const extra = [run, place].filter(Boolean).join(" · ");
  return (
    <span className="inv-part">
      <button
        type="button"
        className="lt-link inv-name"
        onClick={(e) => {
          e.stopPropagation();
          ctx.open(entityPage("part", r.part.id));
        }}
      >
        {r.name}
      </button>
      {ctx.mixedSim && r.sim && <Sim compact plain />}
      {extra && <span className="inv-extra">{extra}</span>}
    </span>
  );
}

/** Hover text for a part: its part number, then what it is. */
const partTitle = (r: InvRow) => [r.part.part_number, r.part.description].filter(Boolean).join(" · ") + " · open the part's page";

/** "12 short: below zero at Test lab" (what the second line used to say), for the status badge's hover. */
function shortText(r: InvRow): string {
  if (r.short <= 0) return "";
  // By location the row is the place; by part, name the place (or how many) it went below zero at.
  const neg = "locations" in r ? r.locations.filter((l) => l.levels.some((x) => Number(x.qty) < 0)) : [];
  const where = neg.length === 1 ? ` at ${locName(neg[0].location, neg[0].locationId)}` : neg.length > 1 ? ` in ${count(neg.length, "place")}` : "";
  return `${quantity(r.short, unitOf(r))} short: below zero${where}.`;
}

function QtyCell({ r }: { r: InvRow }) {
  if (r.state === "none") return <span className="muted">—</span>;
  return <span className="inv-qty-n">{quantity(r.onHand, unitOf(r))}</span>;
}

function StatusCell({ r, stage }: { r: InvRow; stage?: StockState | "" }) {
  const w = STATE_WORD[r.state];
  const tip = [shortText(r), w.meaning].filter(Boolean).join(" ");
  // With "Check count" picked the strip says the state: each row says how many are short instead.
  if (stage === "check" && r.short > 0)
    return (
      <Badge tone="warn" tip={tip} plain>
        {`${quantity(r.short, unitOf(r))} short`}
      </Badge>
    );
  return (
    <Badge tone={toneOf(w.tone)} tip={tip} plain>
      {w.label}
    </Badge>
  );
}

const placesTitle = (r: PartRow) => r.locations.map((l) => `${locName(l.location, l.locationId)}: ${quantity(l.qty, unitOf(r))}`).join("\n");

function WhereCell({ r }: { r: PartRow }) {
  const top = r.locations.find((l) => l.qty > 0) ?? r.locations[0];
  if (!top) return null;
  return (
    <span className="inv-where">
      <span className="inv-where-name">{locName(top.location, top.locationId)}</span>
      {r.locations.length > 1 && <Badge plain className="inv-where-more">{`+${r.locations.length - 1}`}</Badge>}
    </span>
  );
}

const updatedCell = (r: InvRow) => <span className="muted">{cellTime(r.updatedAt)}</span>;

/** By location, stock held at the site itself (no place inside it) would repeat the group's name. */
function PlaceCell({ r }: { r: LocRow }) {
  if (r.location && !r.location.parent_id) return <span className="muted">At the site</span>;
  return <span className="inv-where-name">{locName(r.location, r.locationId)}</span>;
}

function columnsFor(view: InvView, ctx: CellCtx, compact: boolean, stage: StockState | "" = ""): Column<InvRow>[] {
  const part: Column<InvRow> = { key: "part", label: "Part", width: "minmax(140px, 2fr)", sort: (r) => r.name, cell: (r) => <PartCell r={r} ctx={ctx} />, title: partTitle };
  const qty: Column<InvRow> = { key: "qty", label: "On hand", width: "minmax(72px, 0.6fr)", num: true, sort: (r) => (r.state === "none" ? null : r.onHand), cell: (r) => <QtyCell r={r} /> };
  // A picked stage is the strip's to say: the column goes (Check count keeps it, as "N short").
  const status: Column<InvRow>[] = stage && stage !== "check" ? [] : [{ key: "status", label: stage ? "Short" : "Status", width: "128px", sort: (r) => (stage ? -r.short : RANK[r.state]), cell: (r) => <StatusCell r={r} stage={stage} /> }];
  if (compact && view === "location") {
    // The panel is open: one column holds the part and its place, so By location still says where (R1 #6).
    const partAt: Column<InvRow> = { ...part, cell: (r) => <PartCell r={r} ctx={ctx} place={(r as LocRow).location?.parent_id === null ? "" : locName((r as LocRow).location, (r as LocRow).locationId)} /> };
    return [partAt, qty, ...status];
  }
  if (compact) return [part, qty, ...status];
  const updated: Column<InvRow> = { key: "updated", label: "Updated", width: "104px", sort: (r) => r.updatedAt, cell: updatedCell, title: (r) => (r.updatedAt ? when(r.updatedAt).abs : undefined) };
  if (view === "location") {
    const loc: Column<InvRow> = {
      key: "location",
      label: "Place",
      width: "minmax(150px, 1.3fr)",
      sort: (r) => locName((r as LocRow).location, (r as LocRow).locationId),
      cell: (r) => <PlaceCell r={r as LocRow} />,
      title: (r) => [locName((r as LocRow).location, (r as LocRow).locationId), (r as LocRow).location?.code].filter(Boolean).join(" · ") || undefined,
    };
    return [part, loc, qty, ...status, updated];
  }
  const where: Column<InvRow> = { key: "where", label: "Where", width: "minmax(140px, 1.3fr)", sort: (r) => (r as PartRow).locations.length, cell: (r) => <WhereCell r={r as PartRow} />, title: (r) => placesTitle(r as PartRow) || undefined };
  return [part, qty, where, ...status, updated];
}

/** Every sortable column of a view (sorting needs no cell context). */
const NO_CTX: CellCtx = { open: () => {}, isDup: () => false, mixedSim: false };

const partIdOf = (key: string | null) => (key ? key.split(":")[0] : null);

function useInventoryView(filter: PageFilter, view: InvView, sort: SortState | null, columns: Column<InvRow>[]) {
  const data = useInvData();
  const base = useMemo(() => partRows(data, filter.location), [data, filter.location]);
  const rows = useMemo<InvRow[]>(() => (view === "location" ? locRows(base) : base), [base, view]);
  const searched = useMemo(() => pageSearch(rows, filter), [rows, filter]);
  const counts = useMemo(() => countStates(searched), [searched]);
  const spread = useMemo(() => (view === "location" ? spreadStates(searched) : null), [searched, view]);
  const anySim = useMemo(() => rows.some((r) => r.sim), [rows]);
  const mixedSim = useMemo(() => anySim && rows.some((r) => !r.sim), [rows, anySim]);
  const shown = useMemo(() => {
    const list = byState(searched, filter);
    return sort ? sortRows(list, columns.find((c) => c.key === sort.key), sort.dir) : stateOrder(list);
  }, [searched, filter, sort, columns]);
  return { data, rows, searched, shown, counts, spread, anySim, mixedSim };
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

/** The filter a tab's params describe (q, loc, stage | status, cls, sim=hide, never=1). */
function filterOf(p: Record<string, string>): PageFilter {
  const state = stateFromParams(p);
  return { q: p.q ?? "", location: p.loc ?? "", cls: p.cls ?? "", state, hideSim: p.sim === "hide", never: p.never === "1" };
}

const paramsOf = (f: PageFilter) => ({
  q: f.q,
  loc: f.location,
  stage: stageOfState(f.state),
  status: f.state === "none" ? "none" : "",
  cls: f.cls,
  sim: f.hideSim ? "hide" : "",
  never: f.never ? "1" : "",
});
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
  // A dashboard link (stage=…) into a tab that's already open moves the strip.
  const stageParam = params.stage;
  useEffect(() => {
    if (stageParam === undefined) return;
    setFilterState((f) => {
      const s = stateFromParams({ stage: stageParam });
      return f.state === s || (f.state === "none" && !stageParam) ? f : { ...f, state: s };
    });
  }, [stageParam]);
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

/** Which groups are open: what the person toggled, else attention groups (or all, for a short or filtered list). */
function useGroups(shown: InvRow[], locById: Parameters<typeof groupRowsOf>[1], filtered: boolean, selKey: string | null) {
  const [toggled, setToggled] = useState<ReadonlyMap<string, boolean>>(new Map());
  const groups = useMemo(() => groupRowsOf(shown, locById), [shown, locById]);
  const all = filtered || shown.length <= OPEN_ALL_UNDER;
  const lines = useMemo(() => {
    const out: Line[] = [];
    for (const g of groups) {
      const open = toggled.get(g.key) ?? (all || needsLook(g) || (!!selKey && g.rows.some((r) => r.key === selKey)));
      out.push({ group: true, key: groupKey(g.key), g, open });
      if (open) out.push(...g.rows);
    }
    return out;
  }, [groups, toggled, all, selKey]);
  const setOpen = useCallback((key: string, open: boolean) => setToggled((m) => new Map(m).set(key, open)), []);
  return { groups, lines, setOpen };
}

const MIX = (g: InvGroup): Mix[] => [
  { label: "to count", count: g.counts.check, tone: "warn" },
  { label: "out", count: g.counts.out, tone: "bad" },
  { label: "low", count: g.counts.low, tone: "warn" },
];

function GroupHead({ l, onToggle }: { l: GroupLine; onToggle(): void }) {
  return (
    <button
      type="button"
      className="inv-ghead"
      tabIndex={-1}
      aria-expanded={l.open}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
    >
      <ChevronRight className="inv-gchev" size={14} aria-hidden />
      <span className="inv-glabel">{l.g.label}</span>
      <Badge count={l.g.rows.length} />
      <MixBadges mix={MIX(l.g)} />
    </button>
  );
}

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
  const sortCols = useMemo(() => columnsFor(view, NO_CTX, false), [view]);
  const v = useInventoryView(filter, view, sort, sortCols);
  const filtered = !!(filter.state || filter.q.trim() || filter.location || filter.cls);
  const { groups, lines, setOpen } = useGroups(v.shown, v.data.locById, filtered, selKey);
  // Same-named parts in one group add their run; a list mixing real and simulated parts marks the simulated ones.
  const isDup = useMemo(() => {
    const dup = new Set<string>();
    for (const g of groups) {
      const names = sameNames(g.rows);
      if (names.size) for (const r of g.rows) if (names.has(r.name)) dup.add(r.key);
    }
    return (r: InvRow) => dup.has(r.key);
  }, [groups]);
  const ctx = useMemo<CellCtx>(() => ({ open, isDup, mixedSim: v.mixedSim }), [open, isDup, v.mixedSim]);
  const own = useMemo(() => columnsFor(view, ctx, compact, filter.state === "none" ? "" : filter.state), [view, ctx, compact, filter.state]);
  const columns = useLayoutColumns(STOCK_AT, own);
  const lots = useTable("lots");
  const selRow = useMemo(() => selPart && partRowFor(selPart, v.data), [selPart, v.data]);
  const pending = usePendingRows();
  const syncError = syncErrorOf(gate);
  const [cursor, setCursor] = useState<string | null>(null);

  const done = (what: string) => (where: string | null) => where && flash(`${what} saved to ${where}`);
  const fail = (what: string) => (e: unknown) => flash(`Couldn't ${what}: ${errText(e)}`, true);
  const exportAs = (ext: Ext) => void exportRows(ext, v.shown, view).then(done(`${count(v.shown.length, "row")}`), fail("export"));
  const template = () => void saveFile(`Count sheet ${today()}.xlsx`, tableToXlsx("Counts", countSheet(v.shown, v.data.locById, lotCodeOf(lots)), COUNT_SHEET_WIDTHS)).then(done("Count sheet"), fail("save the count sheet"));
  const importCounts = () => void readCounts(v.data, lots).then((c) => c && setCounting(c), fail("read the file"));
  const exportItems = [
    { label: "Spreadsheet (.xlsx)", icon: "download", run: () => exportAs("xlsx") },
    { label: "CSV (.csv)", run: () => exportAs("csv") },
  ];
  const moreItems: MenuItemDef[] = [
    { key: "import", label: "Import counts…", hint: ".xlsx or .csv", onSelect: importCounts },
    { key: "sheet", label: "Blank count sheet", hint: ".xlsx", onSelect: template },
    { key: "refresh", label: "Refresh from Omega Star", onSelect: () => void data.syncNow(), separator: true },
  ];

  const stages: Stage[] = INV_STAGES.map((k) => {
    const s = STAGE_STATE[k];
    return { key: k, label: STATE_WORD[s].label, count: v.counts[s], hint: STATE_WORD[s].meaning };
  });
  const stage = stageOfState(filter.state) || null;
  const pickStage = (k: string | null) => setFilter({ ...filter, state: k ? STAGE_STATE[k as InvStage] : "" });

  const lineKey = (l: Line) => l.key;
  const onSelect = (l: Line) => {
    if (isGroup(l)) return setCursor(l.key);
    setCursor(null);
    select(l.key);
  };
  const onOpen = (l: Line) => (isGroup(l) ? setOpen(l.g.key, !l.open) : open(entityPage("part", l.part.id)));
  // ← / → close and open the group under the cursor (↑ ↓ and Enter are the table's own).
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!cursor || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
    const l = lines.find((x) => isGroup(x) && x.key === cursor) as GroupLine | undefined;
    if (!l) return;
    e.preventDefault();
    setOpen(l.g.key, e.key === "ArrowRight");
  };

  return (
    <FlowPage width="wide" className={"inv" + (width < 640 ? " narrow" : "")}>
      <PageHeader
        title="Inventory"
        sim={v.anySim}
        tip={TIP}
        actions={
          gate.signedIn
            ? [
                <ExportMenu key="export" items={exportItems} title="The rows in this view" />,
                <MenuButton key="more" label="More" button={<MoreHorizontal aria-hidden />} buttonClass="btn icon" align="end" items={moreItems} />,
              ]
            : undefined
        }
      />
      <div className="inv-body" ref={rootRef}>
        <SignInGate skeleton={<GateSkeleton rows={12} />}>
          <SectionList
            address={PAGE}
            render={{
              filters: () => (
                <StageStrip
                  stages={stages}
                  value={stage}
                  onSelect={pickStage}
                  label="Stock status"
                  noun={view === "location" ? "stock place" : "part"}
                  tools={<Tools data={v.data} filter={filter} setFilter={setFilter} view={view} setView={st.switchView} never={v.counts.none} anySim={v.anySim} />}
                />
              ),
              stock: () => (
                <>
                  {syncError && <ErrorCard error={syncError} since={gate.status.lastSyncAt} stale={v.shown.length > 0} onRetry={() => void data.syncNow()} />}
                  <div className="lt-main inv-main" onKeyDown={onKey}>
                    <DataTable<Line>
                      label="Inventory"
                      rows={lines}
                      columns={columns as unknown as Column<Line>[]}
                      rowKey={lineKey}
                      selected={cursor ?? selKey}
                      onSelect={onSelect}
                      onOpen={onOpen}
                      groupRow={(l) => (isGroup(l) ? <GroupHead l={l} onToggle={() => setOpen(l.g.key, !l.open)} /> : null)}
                      rowClass={(l) => (isGroup(l) ? "inv-grow" + (l.open ? " open" : "") + (needsLook(l.g) ? " attention" : "") : ROW_CLASS[l.state] + (pending.has(l) ? " lt-pending" : ""))}
                      sort={sort}
                      onSort={st.setSort}
                      layoutAt={STOCK_AT}
                      rowHeight={36}
                      empty={<EmptyState total={v.data.parts.length} hidden={v.counts.none} filter={filter} setFilter={setFilter} />}
                    />
                    {counting && <CountImport name={counting.name} plan={counting.plan} onClose={() => setCounting(null)} onApplied={st.applied} onTemplate={template} sheet={sheet} />}
                    {!counting && selRow && (
                      <InventoryDetail row={selRow} open={open} onClose={() => select(null)} flash={flash} inventreeOpen={st.itOpen} setInventreeOpen={st.setInventree} canWrite={gate.signedIn} sheet={sheet} mixedSim={v.mixedSim} />
                    )}
                  </div>
                </>
              ),
            }}
          />
          <span className="h-sr" aria-live="polite">
            {pending.n ? `Saving ${count(pending.n, "change")}…` : ""}
          </span>
        </SignInGate>
      </div>
      {note && (
        <div className={"inv-toast" + (note.bad ? " bad" : "")} role="status" title={note.text}>
          {note.text}
        </div>
      )}
    </FlowPage>
  );
}

function EmptyState({ total, hidden, filter, setFilter }: { total: number; hidden: number; filter: PageFilter; setFilter(f: PageFilter): void }) {
  if (!total)
    return (
      <div className="empty">
        <h2>No parts yet</h2>
        <p>Parts added in Omega Star appear here.</p>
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
      <button className="btn" onClick={() => setFilter(NO_PAGE_FILTER)}>
        Clear filters
      </button>
    </div>
  );
}

interface ToolsProps {
  data: ReturnType<typeof useInvData>;
  filter: PageFilter;
  setFilter(f: PageFilter): void;
  view: InvView;
  setView(v: InvView): void;
  /** Never-stocked parts the Filter menu can show. */
  never: number;
  anySim: boolean;
}

const VIEWS = [
  { value: "part" as const, label: "By part" },
  { value: "location" as const, label: "By location" },
];

/** The strip's one filter row: search, place, By part / By location, and the rarely needed rest in Filter ▾. */
function Tools({ data, filter, setFilter, view, setView, never, anySim }: ToolsProps) {
  const places = useMemo(() => placeOptions(data.locations), [data.locations]);
  return (
    <>
      <div className="lt-search inv-search">
        <Search aria-hidden />
        <input className="field" type="search" placeholder="Search parts or places" aria-label="Search inventory" value={filter.q} onChange={(e) => setFilter({ ...filter, q: e.target.value })} />
      </div>
      <PlacePicker options={places} value={filter.location} onChange={(location) => setFilter({ ...filter, location })} label="Location" allLabel="All places" />
      <Segmented label="Rows" size="sm" options={VIEWS} value={view} onChange={setView} />
      <FilterMenu parts={data.parts} filter={filter} setFilter={setFilter} never={never} anySim={anySim} />
    </>
  );
}

/** Filter ▾: never-stocked parts (hidden by default), simulated parts, and the part class. */
function FilterMenu({ parts, filter, setFilter, never, anySim }: { parts: ReturnType<typeof useInvData>["parts"]; filter: PageFilter; setFilter(f: PageFilter): void; never: number; anySim: boolean }) {
  const classes = useMemo(() => classesOf(parts).filter((c) => c !== "simulated"), [parts]);
  const active = (filter.never ? 1 : 0) + (filter.hideSim ? 1 : 0) + (filter.cls ? 1 : 0);
  // Every item carries a check (the menu draws them as one checked list): on = shown / picked.
  const items: MenuItemDef[] = [
    { key: "never", label: "Show never-stocked parts", hint: never ? num(never) : undefined, checked: filter.never, onSelect: () => setFilter({ ...filter, never: !filter.never }) },
  ];
  if (anySim || filter.hideSim) items.push({ key: "sim", label: "Show simulated parts", checked: !filter.hideSim, onSelect: () => setFilter({ ...filter, hideSim: !filter.hideSim }) });
  if (classes.length > 1) {
    items.push({ key: "cls:", label: "All classes", checked: !filter.cls, separator: true, onSelect: () => setFilter({ ...filter, cls: "" }) });
    for (const c of classes) items.push({ key: `cls:${c}`, label: classLabel(c), checked: filter.cls === c, onSelect: () => setFilter({ ...filter, cls: c }) });
  }
  return (
    <MenuButton
      label="Filter"
      buttonClass={"btn ghost inv-filter" + (active ? " on" : "")}
      align="end"
      items={items}
      button={
        <>
          <ListFilter aria-hidden /> Filter{active ? <span className="h-count">{active}</span> : null}
        </>
      }
    />
  );
}
