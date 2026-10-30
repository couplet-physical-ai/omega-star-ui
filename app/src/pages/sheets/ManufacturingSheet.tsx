// mfg.sheet: the Manufacturing page. Live Omegastar views of the build process (Work orders, Build
// check, Traveler) and the tab's own formula workbook ("My sheets": "mfg.sheet/<tab id>", .xlsx/.csv in
// and out, opened from ⋯). Each view has one slim header, then the view switcher. Live views copy into the
// workbook as dated snapshot sheets. Tab params: live (wo|bom|traveler|sheets), the views' own filters, sheet + cell.

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Bold, Camera, ChevronDown, MoreHorizontal, Plus, Redo2, Undo2, Upload, X } from "lucide-react";
import { debounce, store } from "../../omega/store";
import { useStoreReload } from "../../omega/storeEvents";
import { GateSkeleton, SignInGate, useOsGate } from "../../shell/SignInGate";
import { Menu } from "../../shell/Menus";
import { MenuButton, Segmented } from "../../ui/human";
import { ErrorLine, FlowPage, PageHeader } from "../../ui/flow";
import type { PageProps } from "../types";
import type { Engine } from "./formula";
import { isError, shiftFormula } from "./formula";
import { addressOf, Grid, parseAddress, type CellChange, type GridHandle, type Sel } from "./grid/Grid";
import { rect } from "./grid/selection";
import { ExportMenu } from "./live/ExportMenu";
import {
  buildEngine,
  cellsIn,
  formatNumber,
  newSheet,
  NUM_FORMATS,
  emptyWorkbook,
  toA1,
  uniqueSheetName,
  validSheetName,
  viewOf,
  type CellStyle,
  type NumFmt,
  type SheetDoc,
  type WorkbookDoc,
} from "./workbook/model";
import { pickFile, safeFileName, saveFile } from "./workbook/files";
import { encodeCsv, readWorkbook, sheetToCsv, workbookToXlsx } from "./workbook/xlsx";
import { LiveView } from "./mfg/LiveView";
import { isSnapshotSheet, SNAPSHOT_MAX_ROWS, snapshotNote, snapshotSheet, snapshotStamp, VIEW_HINT, VIEW_LABEL, VIEWS, type MfgView, type Table } from "./mfg/model";
import { TabChrome } from "../../platform/customize";
import { useTabs } from "../../platform/layout/hooks";
import "./ManufacturingSheet.css";

const MIN_ROWS = 500;
const MIN_COLS = 26;

const viewOfParam = (v: string | undefined): MfgView | null => (VIEWS.includes(v as MfgView) ? (v as MfgView) : null);
/** The view tabs (ids = the `live` param), arranged by the layout. */
const TABS_AT = "page:mfg.sheet/section:views";
const TABS: readonly { id: MfgView; title: string }[] = VIEWS.map((v) => ({ id: v, title: VIEW_LABEL[v] }));
type Tab = (typeof TABS)[number];
const shownView = (want: MfgView | null, tabs: readonly Tab[]): MfgView | null => (want === null || tabs.length === 0 || tabs.some((t) => t.id === want) ? want : tabs[0].id);

function tabLabel(t: Tab) {
  return (
    <TabChrome address={`${TABS_AT}/tab:${t.id}`} node={{ id: t.id, kind: "tab", title: t.title }}>
      {t.title}
    </TabChrome>
  );
}

/** Anything worth opening "My sheets" for: more than the blank Sheet 1 of a new tab. */
export const hasContent = (d: WorkbookDoc | null | undefined) =>
  !!d && (d.sheets.length > 1 || d.name !== "Workbook" || d.sheets.some((s) => Object.keys(s.cells).length > 0));

const sheetCount = (n: number) => `${n} sheet${n === 1 ? "" : "s"}`;

/** The imported workbook's sheets added after this one's, renamed where names clash (formulas follow). */
function addSheets(doc: WorkbookDoc, wb: WorkbookDoc): { doc: WorkbookDoc; first: SheetDoc } {
  const engine = buildEngine(wb);
  let sheets = wb.sheets.map((s) => ({ ...s, cells: { ...s.cells } }));
  const taken = new Set(doc.sheets.map((s) => s.name.toLowerCase()));
  for (const s of [...sheets]) {
    if (!taken.has(s.name.toLowerCase())) {
      taken.add(s.name.toLowerCase());
      continue;
    }
    let to = s.name;
    for (let i = 2; taken.has(to.toLowerCase()) || sheets.some((x) => x !== s && x.name.toLowerCase() === to.toLowerCase()); i++) to = `${s.name.slice(0, 27)} ${i}`;
    taken.add(to.toLowerCase());
    const from = s.name;
    for (const w of engine.renameSheet(from, to)) {
      const owner = sheets.find((x) => x.name === (w.sheet === to ? from : w.sheet));
      if (owner) owner.cells[w.a1] = w.raw;
    }
    sheets = sheets.map((x) => (x.name === from ? { ...x, name: to } : x));
  }
  const ids = new Set(doc.sheets.map((s) => s.id));
  sheets = sheets.map((s) => (ids.has(s.id) ? { ...s, id: newSheet(s.name).id } : s));
  return { doc: { ...doc, sheets: [...doc.sheets, ...sheets], active: sheets[0].id }, first: sheets[0] };
}

interface Note {
  text: string;
  bad?: boolean;
}

/** Each view's own params. */
const USES: Record<MfgView, string[]> = { wo: ["stage", "sim", "q"], bom: ["wo", "asm", "build"], traveler: ["wo", "step"], sheets: ["sheet", "cell"] };
const ALL_PARAMS = ["wo", "stage", "status", "sort", "sim", "q", "asm", "build", "depth", "step", "sheet", "cell"];

/** The params only other views read (and retired ones), cleared on the way to `v`, so a copied link carries nothing unrelated (R1 #15). */
export function staleParams(v: MfgView): Record<string, string> {
  return Object.fromEntries(ALL_PARAMS.filter((k) => !USES[v].includes(k)).map((k) => [k, ""]));
}

export default function ManufacturingSheet({ tab, setTitle, setParams, open }: PageProps) {
  const key = `mfg.sheet/${tab.id}`;
  const params = tab.page.params ?? {};
  const paramsRef = useRef(params);
  paramsRef.current = params;
  const [doc, setDoc] = useState<WorkbookDoc | null>(null);
  const docRef = useRef<WorkbookDoc | null>(null);
  docRef.current = doc;
  const [loadErr, setLoadErr] = useState<unknown>(null);
  const [saveErr, setSaveErr] = useState<unknown>(null);
  const engineRef = useRef<Engine | null>(null);
  const gridRef = useRef<GridHandle>(null);
  const [sel, setSel] = useState<Sel | null>(null);
  const [hist, setHist] = useState({ undo: false, redo: false });
  const [note, setNote] = useState<Note | null>(null);
  const [renamingBook, setRenamingBook] = useState<string | null>(null);
  const [renamingSheet, setRenamingSheet] = useState<{ id: string; value: string } | null>(null);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const menuFrom = useRef<HTMLElement | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [importing, setImporting] = useState<{ wb: WorkbookDoc; file: string } | null>(null);

  // The view: the tab's choice, else Work orders unless this tab's workbook holds something.
  // A link with another view's own params (the Dashboard's `stage=in_progress`) opens that view.
  const chosen = viewOfParam(params.live) ?? (params.stage || params.status || params.q ? "wo" : params.asm || params.build ? "bom" : params.step ? "traveler" : null);
  const tabs = useTabs(TABS_AT, TABS);
  const view = shownView(chosen ?? (doc ? (hasContent(doc) ? "sheets" : "wo") : loadErr ? "wo" : null), tabs);
  const sheetsTab = tabs.find((t) => t.id === "sheets") ?? null;
  // Where each view was when the page left it (Work orders' stage and search come back with it).
  const memo = useRef<Record<string, Record<string, string>>>({});

  // ---------- load + save ----------
  const write = useCallback(
    (d: WorkbookDoc) =>
      store.set(key, d).then(
        () => setSaveErr(null),
        (e: unknown) => setSaveErr(e ?? new Error("save failed")),
      ),
    [key],
  );
  const save = useMemo(() => debounce((d: WorkbookDoc) => void write(d), 500), [write]);
  useEffect(() => () => save.flush(), [save]);

  // A page tool or another window changed the workbook: drop our pending save, read it again
  // (the load below rebuilds the formula engine).
  const [reload, setReload] = useState(0);
  useStoreReload(key, () => {
    save.cancel?.();
    setReload((n) => n + 1);
  });

  useEffect(() => {
    let alive = true;
    setLoadErr(null);
    store.get<WorkbookDoc>(key).then(
      (d) => {
        if (!alive) return;
        let wb = d && d.version === 1 && d.sheets?.length ? d : emptyWorkbook();
        const want = paramsRef.current.sheet;
        const named = want ? wb.sheets.find((s) => s.name === want) : undefined;
        if (named && named.id !== wb.active) wb = { ...wb, active: named.id };
        engineRef.current = buildEngine(wb);
        setDoc(wb);
      },
      // Never fall back to a blank workbook here: the next edit would save over the stored one.
      (e: unknown) => alive && setLoadErr(e ?? new Error("load failed")),
    );
    return () => {
      alive = false;
    };
  }, [key, reload]);

  const update = useCallback(
    (fn: (d: WorkbookDoc) => WorkbookDoc) => {
      setDoc((d) => {
        if (!d) return d;
        const n = fn(d);
        save(n);
        return n;
      });
    },
    [save],
  );

  const noteTimer = useRef(0);
  const flash = useCallback((text: string, bad = false) => {
    window.clearTimeout(noteTimer.current);
    setNote({ text, bad });
    // Errors stay until dismissed; the rest fade after a few seconds.
    if (!bad) noteTimer.current = window.setTimeout(() => setNote((n) => (n?.text === text ? null : n)), 5000);
  }, []);
  useEffect(() => () => window.clearTimeout(noteTimer.current), []);

  const sheet: SheetDoc | undefined = doc?.sheets.find((s) => s.id === doc.active) ?? doc?.sheets[0];
  const engine = engineRef.current;

  // The active sheet and cell live in the tab params, so a restored tab or a link opens where it was.
  useEffect(() => {
    if (view !== "sheets" || !sheet) return;
    const p = paramsRef.current;
    if (p.sheet !== sheet.name) setParams(p.sheet ? { sheet: sheet.name, cell: "" } : { sheet: sheet.name });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, sheet?.name]);
  const cellTimer = useRef(0);
  const onSelection = useCallback(
    (s: Sel) => {
      setSel(s);
      window.clearTimeout(cellTimer.current);
      cellTimer.current = window.setTimeout(() => {
        const a = addressOf(s.row, s.col);
        if (paramsRef.current.cell !== a && !(a === "A1" && !paramsRef.current.cell)) setParams({ cell: a });
      }, 400);
    },
    [setParams],
  );
  useEffect(() => () => window.clearTimeout(cellTimer.current), []);
  // A link's cell applies to its own sheet only (switching sheets starts at A1).
  const initialCell = useMemo(() => (params.cell && params.sheet === sheet?.name ? parseAddress(params.cell) : null), [sheet?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const patchSheet = (id: string, fn: (s: SheetDoc) => SheetDoc) => update((d) => ({ ...d, sheets: d.sheets.map((s) => (s.id === id ? fn(s) : s)) }));

  // ---------- grid callbacks ----------
  const getRaw = useCallback((r: number, c: number) => (engine && sheet ? engine.rawRC(sheet.name, r, c) : ""), [engine, sheet]);
  const getView = useCallback(
    (r: number, c: number) => {
      if (!engine || !sheet) return { text: "" };
      const v = engine.getRC(sheet.name, r, c);
      if (v === null) return { text: "" };
      const out = viewOf(v, sheet.styles[toA1(r, c)]);
      return isError(v) ? { ...out, title: explain(v.error) } : out;
    },
    [engine, sheet],
  );
  const describeCell = useCallback(
    (r: number, c: number) => {
      const raw = getRaw(r, c);
      const shown = getView(r, c);
      return [addressOf(r, c), raw.startsWith("=") ? raw : "", shown.title ?? (shown.text || "empty")].filter(Boolean).join(", ");
    },
    [getRaw, getView],
  );

  const onChange = useCallback(
    (changes: CellChange[]) => {
      if (!engine || !sheet) return;
      const entries = changes.map((ch) => [toA1(ch.row, ch.col), ch.raw] as [string, string]);
      engine.setMany(sheet.name, entries);
      patchSheet(sheet.id, (s) => {
        const cells = { ...s.cells };
        for (const [a, raw] of entries) {
          if (raw === "") delete cells[a];
          else cells[a] = raw;
        }
        return { ...s, cells };
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [engine, sheet],
  );

  const onColResize = useCallback(
    (col: number, w: number) => sheet && patchSheet(sheet.id, (s) => ({ ...s, colWidths: { ...s.colWidths, [col]: w } })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sheet?.id],
  );

  const onHistory = useCallback((undo: boolean, redo: boolean) => setHist({ undo, redo }), []);

  // ---------- styling ----------
  const activeStyle: CellStyle | undefined = sel && sheet ? sheet.styles[toA1(sel.row, sel.col)] : undefined;
  const styleSelection = (fn: (st: CellStyle) => CellStyle) => {
    if (!sel || !sheet) return;
    const r = rect(sel);
    patchSheet(sheet.id, (s) => {
      const styles = { ...s.styles };
      for (const a of cellsIn(r.r0, r.c0, r.r1, r.c1)) {
        const next = fn(styles[a] ?? {});
        if (!next.b && (!next.fmt || next.fmt === "general")) delete styles[a];
        else styles[a] = next;
      }
      return { ...s, styles };
    });
    gridRef.current?.focus();
  };

  // ---------- sheets ----------
  const addSheet = () =>
    update((d) => {
      const s = newSheet(uniqueSheetName(d));
      engine?.addSheet(s.name);
      return { ...d, sheets: [...d.sheets, s], active: s.id };
    });

  const renameSheet = (id: string, to: string) => {
    setRenamingSheet(null);
    if (!doc || !engine) return;
    const s = doc.sheets.find((x) => x.id === id);
    to = to.trim();
    if (!s || to === s.name) return;
    if (!validSheetName(to)) return flash("Sheet names are 1–31 characters, without : \\ / ? * [ ]", true);
    if (doc.sheets.some((x) => x.id !== id && x.name.toLowerCase() === to.toLowerCase()))
      return flash(`There's already a sheet called "${to}".`, true);
    const rewritten = engine.renameSheet(s.name, to);
    update((d) => ({
      ...d,
      sheets: d.sheets.map((x) => {
        const mine = rewritten.filter((w) => w.sheet === (x.id === id ? to : x.name));
        const cells = mine.length ? { ...x.cells } : x.cells;
        for (const w of mine) cells[w.a1] = w.raw;
        return { ...x, name: x.id === id ? to : x.name, cells };
      }),
    }));
  };

  const deleteSheet = (id: string) => {
    setDeleting(null);
    if (!doc || doc.sheets.length < 2) return;
    const s = doc.sheets.find((x) => x.id === id);
    if (!s) return;
    engine?.removeSheet(s.name);
    update((d) => {
      const i = d.sheets.findIndex((x) => x.id === id);
      const sheets = d.sheets.filter((x) => x.id !== id);
      return { ...d, sheets, active: d.active === id ? sheets[Math.max(0, i - 1)].id : d.active };
    });
  };

  const renameBook = (name: string) => {
    setRenamingBook(null);
    name = name.trim();
    if (!name || !doc || name === doc.name) return;
    update((d) => ({ ...d, name }));
    setTitle(name);
  };

  const openMenu = (id: string, x: number, y: number, from: HTMLElement | null) => {
    menuFrom.current = from;
    setDeleting(null);
    // The strip sits at the bottom: the menu opens upwards (two items).
    setMenu({ id, x, y: Math.max(8, y - 84) });
  };
  const closeMenu = useCallback(() => {
    setMenu(null);
    const el = menuFrom.current;
    menuFrom.current = null;
    if (el?.isConnected) requestAnimationFrame(() => el.focus());
  }, []);

  // ---------- files ----------
  const replaceWith = (wb: WorkbookDoc, file: string) => {
    engineRef.current = buildEngine(wb);
    setDoc(wb);
    save(wb);
    setTitle(wb.name);
    setParams({ live: "sheets", ...staleParams("sheets"), sheet: wb.sheets.find((s) => s.id === wb.active)?.name ?? wb.sheets[0].name, cell: "" });
    flash(`Opened ${file} (${sheetCount(wb.sheets.length)}).`);
  };
  const addFrom = (wb: WorkbookDoc, file: string) => {
    if (!doc) return;
    const { doc: next, first } = addSheets(doc, wb);
    engineRef.current = buildEngine(next);
    setDoc(next);
    save(next);
    setParams({ live: "sheets", ...staleParams("sheets"), sheet: first.name, cell: "" });
    flash(`Added ${sheetCount(wb.sheets.length)} from ${file}.`);
  };

  const importFile = async () => {
    try {
      const f = await pickFile(["xlsx", "xls", "xlsm", "ods", "csv"]);
      if (!f) return;
      const wb = readWorkbook(f.bytes, f.name);
      // An empty workbook is simply replaced; anything else asks first (replacing can't be undone).
      if (!hasContent(doc)) replaceWith(wb, f.name);
      else setImporting({ wb, file: f.name });
    } catch (e) {
      flash(`Couldn't open that file: ${e instanceof Error ? e.message : String(e)}`, true);
    }
  };

  const exportXlsx = async () => {
    if (!doc || !engine) return;
    try {
      const where = await saveFile(`${safeFileName(doc.name)}.xlsx`, workbookToXlsx(doc, engine));
      if (where) flash(`Saved ${where}`);
    } catch (e) {
      flash(`Couldn't download: ${e instanceof Error ? e.message : String(e)}`, true);
    }
  };

  const exportCsv = async () => {
    if (!sheet || !engine || !doc) return;
    try {
      const where = await saveFile(`${safeFileName(doc.name)} - ${safeFileName(sheet.name)}.csv`, encodeCsv(sheetToCsv(sheet, engine)));
      if (where) flash(`Saved ${where}`);
    } catch (e) {
      flash(`Couldn't download: ${e instanceof Error ? e.message : String(e)}`, true);
    }
  };

  // ---------- copy from a live view ----------
  const snapshot = (base: string | readonly string[], table: Table, what: string) => {
    if (!doc) return flash("Couldn't copy: this tab's workbook didn't open. Retry from My sheets.", true);
    const now = new Date();
    const { sheet: s, truncated } = snapshotSheet(doc, base, table, { stamp: snapshotStamp(now), note: snapshotNote(what, now) });
    const next: WorkbookDoc = { ...doc, sheets: [...doc.sheets, s], active: s.id };
    engineRef.current = buildEngine(next);
    setDoc(next);
    save(next);
    setParams({ live: "sheets", ...staleParams("sheets"), sheet: s.name, cell: "" });
    const n = Math.min(table.length - 1, SNAPSHOT_MAX_ROWS);
    flash(`Copied ${n.toLocaleString()} rows to “${s.name}”${truncated ? " (the first 5,000)" : ""}.`);
  };

  // ---------- status (sum / average / count of the selection) ----------
  const status = useMemo(() => {
    if (!sel || !engine || !sheet) return null;
    const r = rect(sel);
    if ((r.r1 - r.r0 + 1) * (r.c1 - r.c0 + 1) < 2) return null;
    const b = engine.bounds(sheet.name);
    let sum = 0;
    let nums = 0;
    let count = 0;
    for (let row = r.r0; row <= Math.min(r.r1, b.rows - 1); row++)
      for (let col = r.c0; col <= Math.min(r.c1, b.cols - 1); col++) {
        const v = engine.getRC(sheet.name, row, col);
        if (v === null || v === "") continue;
        count++;
        if (typeof v === "number") {
          sum += v;
          nums++;
        }
      }
    return { sum, nums, count };
    // doc is in the deps so the totals follow edits
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel, engine, sheet, doc]);

  const live = view && view !== "sheets" ? view : null;
  const gate = useOsGate();
  // Switching views keeps where the other view was (Work orders' stage and search; a traveler's step).
  const go = useCallback(
    (v: MfgView, extra: Record<string, string> = {}) => {
      const p = paramsRef.current;
      if (p.live && p.live !== v) memo.current[p.live] = Object.fromEntries(USES[p.live as MfgView]?.map((k) => [k, p[k] ?? ""]) ?? []);
      setParams({ live: v, ...staleParams(v), ...(memo.current[v] ?? {}), ...extra });
    },
    [setParams],
  );
  const switcher = (
    <Segmented
      className="mfg-switch"
      label="View"
      value={view ?? "wo"}
      onChange={(v) => go(v)}
      options={tabs.filter((t) => t.id !== "sheets" || view === "sheets").map((t) => ({ value: t.id, label: tabLabel(t), hint: VIEW_HINT[t.id] }))}
    />
  );
  const notes = (
    <>
      {note && (
        <div className={"mfg-note" + (note.bad ? " bad" : "")} role={note.bad ? "alert" : "status"}>
          <span className="mfg-note-text">{note.text}</span>
          <button type="button" className="btn ghost icon" aria-label="Dismiss" onClick={() => setNote(null)}>
            <X aria-hidden />
          </button>
        </div>
      )}
      {saveErr ? (
        <ErrorLine error={saveErr} onRetry={() => docRef.current && void write(docRef.current)}>
          Couldn't save your sheets: changes are only in this window until saving works again.
        </ErrorLine>
      ) : null}
    </>
  );

  if (live) {
    const viewProps = { params, setParams, open, onSnapshot: snapshot, flash, go, switcher, sheetsLabel: sheetsTab?.title ?? null };
    return (
      <FlowPage width={live === "wo" ? "normal" : "wide"} className="mfg">
        {notes}
        {gate.state === "ready" ? (
          <LiveView kind={live} {...viewProps} />
        ) : (
          <>
            {!gate.show && (
              <>
                <PageHeader
                  title={VIEW_LABEL[live]}
                  actions={sheetsTab && <MenuButton label="More" button={<MoreHorizontal aria-hidden />} buttonClass="btn icon" align="end" items={[{ key: "sheets", label: sheetsTab.title, hint: "your workbook", onSelect: () => go("sheets") }]} />}
                />
                <div className="mfg-views">{switcher}</div>
              </>
            )}
            <SignInGate skeleton={<GateSkeleton rows={10} />}>
              <LiveView kind={live} {...viewProps} />
            </SignInGate>
          </>
        )}
      </FlowPage>
    );
  }

  return (
    <FlowPage width="full" className="mfg mfg-book">
      <PageHeader
        title="My sheets"
        tip="Your own workbook, saved with this tab. Formulas work across sheets; Copy to my sheets from a live view lands here as a dated snapshot."
        actions={
          view === "sheets" && doc
            ? [
                <button key="import" className="btn" onClick={() => void importFile()} title="Open an .xlsx, .xls, .ods or .csv file: add its sheets here, or replace this workbook">
                  <Upload /> Import…
                </button>,
                <ExportMenu
                  key="export"
                  title="Download the workbook or this sheet"
                  items={[
                    { label: "Whole workbook (.xlsx, with formulas)", run: () => void exportXlsx() },
                    { label: `This sheet's values (.csv)`, run: () => void exportCsv() },
                  ]}
                />,
              ]
            : undefined
        }
      />
      <div className="mfg-views">
        {switcher}
        {view === "sheets" && doc && sheet && engine && (
          <div className="mfg-views-tools mfg-bar" role="toolbar" aria-label="Sheet tools">
            {renamingBook !== null ? (
              <input
                className="field mfg-bookname"
                autoFocus
                aria-label="Workbook name"
                value={renamingBook}
                onChange={(e) => setRenamingBook(e.target.value)}
                onBlur={() => renameBook(renamingBook)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") renameBook(renamingBook);
                  if (e.key === "Escape") setRenamingBook(null);
                }}
              />
            ) : (
              <button className="btn ghost mfg-title" title="Rename workbook" onClick={() => setRenamingBook(doc.name)}>
                <span>{doc.name}</span>
              </button>
            )}
            <span className="mfg-sep" />
            <button className="btn ghost icon" title="Undo (Ctrl/⌘Z)" aria-label="Undo" disabled={!hist.undo} onClick={() => gridRef.current?.undo()}>
              <Undo2 />
            </button>
            <button className="btn ghost icon" title="Redo (Ctrl/⌘⇧Z)" aria-label="Redo" disabled={!hist.redo} onClick={() => gridRef.current?.redo()}>
              <Redo2 />
            </button>
            <span className="mfg-sep" />
            <button
              className={"btn ghost icon" + (activeStyle?.b ? " mfg-on" : "")}
              title="Bold"
              aria-label="Bold"
              aria-pressed={!!activeStyle?.b}
              onClick={() => {
                const on = !activeStyle?.b;
                styleSelection((st) => ({ ...st, b: on || undefined }));
              }}
            >
              <Bold />
            </button>
            <select className="field mfg-fmt" aria-label="Number format" value={activeStyle?.fmt ?? "general"} onChange={(e) => styleSelection((st) => ({ ...st, fmt: e.target.value as NumFmt }))}>
              {NUM_FORMATS.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
      {notes}
      {view === "sheets" && loadErr ? (
        <ErrorLine error={loadErr} what="this workbook" onRetry={() => setReload((n) => n + 1)}>
          Couldn't open this workbook
        </ErrorLine>
      ) : view === "sheets" && doc && sheet && engine ? (
        <div className="mfg-sheet">
          {importing && (
            <ImportAsk
              file={importing.file}
              sheets={importing.wb.sheets.length}
              book={doc.name}
              bookSheets={doc.sheets.length}
              onAdd={() => {
                const it = importing;
                setImporting(null);
                addFrom(it.wb, it.file);
              }}
              onReplace={() => {
                const it = importing;
                setImporting(null);
                replaceWith(it.wb, it.file);
              }}
              onCancel={() => setImporting(null)}
            />
          )}
          <p className="mfg-narrow-note" role="note">
            Sheets need a wider screen: open this tab on a laptop or tablet to edit.
          </p>
          <Grid
            ref={gridRef}
            docKey={sheet.id}
            rows={Math.max(MIN_ROWS, engine.bounds(sheet.name).rows + 200)}
            cols={Math.max(MIN_COLS, engine.bounds(sheet.name).cols + 4)}
            getRaw={getRaw}
            getView={getView}
            onChange={onChange}
            colWidths={sheet.colWidths}
            onColResize={onColResize}
            shiftFormula={shiftFormula}
            onSelectionChange={onSelection}
            onHistoryChange={onHistory}
            initialCell={initialCell}
            describeCell={describeCell}
          />
          <SheetTabs
            doc={doc}
            sheet={sheet}
            renaming={renamingSheet}
            setRenaming={setRenamingSheet}
            renameSheet={renameSheet}
            addSheet={addSheet}
            pick={(s) => {
              closeMenu();
              if (s.id !== doc.active) update((d) => ({ ...d, active: s.id }));
            }}
            openMenu={openMenu}
            deleting={deleting}
            confirmDelete={deleteSheet}
            cancelDelete={() => setDeleting(null)}
            status={
              status ? (
                <>
                  {status.nums > 0 && (
                    <>
                      <span>Sum {formatNumber(status.sum, activeStyle?.fmt ?? "general")}</span>
                      <span>Average {formatNumber(status.sum / status.nums, activeStyle?.fmt ?? "general")}</span>
                    </>
                  )}
                  <span>Count {status.count}</span>
                </>
              ) : sel && isError(engine.getRC(sheet.name, sel.row, sel.col)) ? (
                <span className="mfg-err">{explain((engine.getRC(sheet.name, sel.row, sel.col) as { error: string }).error)}</span>
              ) : null
            }
          />
          {menu && (
            <Menu
              x={menu.x}
              y={menu.y}
              onClose={closeMenu}
              items={[
                { label: "Rename", icon: "edit", run: () => setRenamingSheet({ id: menu.id, value: doc.sheets.find((s) => s.id === menu.id)?.name ?? "" }) },
                ...(doc.sheets.length > 1 ? [{ label: "Delete…", icon: "trash", danger: true, run: () => setDeleting(menu.id) }] : []),
              ]}
            />
          )}
        </div>
      ) : (
        <div className="mfg-body-wait" aria-busy="true" />
      )}
    </FlowPage>
  );
}

function ImportAsk({ file, sheets, book, bookSheets, onAdd, onReplace, onCancel }: { file: string; sheets: number; book: string; bookSheets: number; onAdd(): void; onReplace(): void; onCancel(): void }) {
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => first.current?.focus(), []);
  return (
    <div className="mfg-ask" role="alertdialog" aria-label={`Import ${file}`} onKeyDown={(e) => e.key === "Escape" && onCancel()}>
      <div className="mfg-ask-text">
        <b>
          Add {sheets === 1 ? "the sheet" : `the ${sheetCount(sheets)}`} from “{file}” to this workbook?
        </b>
        <span>
          Or replace “{book}” ({sheetCount(bookSheets)}) with it. Replacing can't be undone.
        </span>
      </div>
      <button ref={first} type="button" className="btn" onClick={onAdd}>
        {sheets === 1 ? "Add as a new sheet" : "Add as new sheets"}
      </button>
      <button type="button" className="btn danger" onClick={onReplace}>
        Replace workbook
      </button>
      <button type="button" className="btn ghost" onClick={onCancel}>
        Cancel
      </button>
    </div>
  );
}

interface TabsProps {
  doc: WorkbookDoc;
  sheet: SheetDoc;
  renaming: { id: string; value: string } | null;
  setRenaming(r: { id: string; value: string } | null): void;
  renameSheet(id: string, to: string): void;
  addSheet(): void;
  pick(s: SheetDoc): void;
  openMenu(id: string, x: number, y: number, from: HTMLElement | null): void;
  deleting: string | null;
  confirmDelete(id: string): void;
  cancelDelete(): void;
  status: ReactNode;
}

/** The workbook's sheet tabs (inside My sheets only), with Sum / Average / Count on the right. */
function SheetTabs({ doc, sheet, renaming, setRenaming, renameSheet, addSheet, pick, openMenu, deleting, confirmDelete, cancelDelete, status }: TabsProps) {
  const doomed = deleting ? doc.sheets.find((s) => s.id === deleting) : null;
  return (
    <div className="mfg-tabs">
      <button className="btn ghost icon" title="Add sheet" aria-label="Add sheet" onClick={addSheet}>
        <Plus />
      </button>
      <div className="mfg-tablist" role="tablist" aria-label="Sheets">
        {doc.sheets.map((s) =>
          renaming?.id === s.id ? (
            <input
              key={s.id}
              className="field mfg-tabedit"
              autoFocus
              aria-label="Sheet name"
              value={renaming.value}
              onChange={(e) => setRenaming({ id: s.id, value: e.target.value })}
              onBlur={() => renameSheet(s.id, renaming.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") renameSheet(s.id, renaming.value);
                if (e.key === "Escape") setRenaming(null);
              }}
            />
          ) : (
            <div key={s.id} className={"mfg-tab" + (s.id === sheet.id ? " on" : "")} role="tab" aria-selected={s.id === sheet.id}>
              <button
                className="mfg-tabname"
                onClick={() => pick(s)}
                onDoubleClick={() => setRenaming({ id: s.id, value: s.name })}
                onContextMenu={(e) => {
                  e.preventDefault();
                  openMenu(s.id, e.clientX, e.clientY, e.currentTarget);
                }}
                title={isSnapshotSheet(s) ? "A copy of live data from Omega Star; it doesn't update" : undefined}
              >
                {isSnapshotSheet(s) && <Camera className="mfg-snapicon" aria-hidden />}
                {s.name}
                {isSnapshotSheet(s) && <span className="mfg-sr"> (snapshot)</span>}
              </button>
              {s.id === sheet.id && (
                <button
                  className="mfg-tabmenu"
                  aria-label={`${s.name} options`}
                  aria-haspopup="menu"
                  onClick={(e) => {
                    const r = e.currentTarget.getBoundingClientRect();
                    openMenu(s.id, r.left, r.top, e.currentTarget);
                  }}
                >
                  <ChevronDown />
                </button>
              )}
            </div>
          ),
        )}
      </div>
      <div className="spacer" />
      {doomed ? (
        <DeleteAsk name={doomed.name} onYes={() => confirmDelete(doomed.id)} onNo={cancelDelete} />
      ) : (
        <div className="mfg-status mono">{status}</div>
      )}
    </div>
  );
}

/** "Delete “Sheet 1”? Formulas that use it show #REF!. [Delete sheet] [Cancel]": in place, Escape cancels. */
function DeleteAsk({ name, onYes, onNo }: { name: string; onYes(): void; onNo(): void }) {
  const yes = useRef<HTMLButtonElement>(null);
  useEffect(() => yes.current?.focus(), []);
  return (
    <span className="h-confirm mfg-delask" role="group" aria-label={`Delete ${name}`} onKeyDown={(e) => e.key === "Escape" && onNo()}>
      <span className="h-confirm-q" title={`Delete “${name}”? Formulas that use it show #REF!.`}>
        Delete “{name}”? Formulas that use it show #REF!.
      </span>
      <button ref={yes} type="button" className="btn danger solid" onClick={onYes}>
        Delete sheet
      </button>
      <button type="button" className="btn ghost" onClick={onNo}>
        Cancel
      </button>
    </span>
  );
}

function explain(code: string): string {
  switch (code) {
    case "#CYCLE!":
      return "#CYCLE! — this formula depends on itself";
    case "#REF!":
      return "#REF! — a reference points at a sheet or cell that doesn't exist";
    case "#DIV/0!":
      return "#DIV/0! — division by zero";
    case "#NAME?":
      return "#NAME? — unknown function or name";
    case "#VALUE!":
      return "#VALUE! — wrong type of value";
    case "#N/A":
      return "#N/A — lookup value not found";
    default:
      return code + " — the formula couldn't be read";
  }
}
