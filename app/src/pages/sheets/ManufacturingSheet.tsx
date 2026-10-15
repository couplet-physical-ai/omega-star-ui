// mfg.sheet: a general-purpose workbook (build plans, BOM roll-ups, travelers) with formulas,
// several sheets, and .xlsx/.csv in and out. The workbook lives in the page store under
// "mfg.sheet/<tab id>"; the tab's title follows the workbook's name. Beside the workbook's
// sheets are live tabs (Work orders, BOM, Traveler) read from Omegastar; "Copy to sheet"
// snapshots one into the workbook.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bold, ChevronDown, Download, FileSpreadsheet, Plus, Redo2, Undo2, Upload } from "lucide-react";
import { debounce, store } from "../../omega/store";
import { useStoreReload } from "../../omega/storeEvents";
import { GateSkeleton, SignInGate } from "../../shell/SignInGate";
import type { PageProps } from "../types";
import type { Engine } from "./formula";
import { isError, shiftFormula } from "./formula";
import { Grid, type CellChange, type GridHandle, type Sel } from "./grid/Grid";
import { rect } from "./grid/selection";
import {
  buildEngine,
  cellsIn,
  formatNumber,
  newSheet,
  NUM_FORMATS,
  sampleWorkbook,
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
import { LIVE_KINDS, LIVE_LABEL, LIVE_NAME, SNAPSHOT_MAX_ROWS, snapshotSheet, type LiveKind, type Table } from "./mfg/model";
import "./ManufacturingSheet.css";

const MIN_ROWS = 500;
const MIN_COLS = 26;

const liveOf = (v: string | undefined): LiveKind | null => (LIVE_KINDS.includes(v as LiveKind) ? (v as LiveKind) : null);

function LiveTabs({ live, setLive }: { live: LiveKind | null; setLive(k: LiveKind): void }) {
  return (
    <>
      <span className="mfg-tabs-sep" aria-hidden />
      <span className="mfg-live-eyebrow" aria-hidden>
        Live
      </span>
      {LIVE_KINDS.map((k) => (
        <div key={k} className={"mfg-tab live" + (live === k ? " on" : "")} role="tab" aria-label={LIVE_NAME[k]} aria-selected={live === k}>
          <button className="mfg-tabname" title={`${LIVE_LABEL[k]}, live from Omegastar (read-only)`} onClick={() => setLive(k)}>
            <span className="mfg-livedot" aria-hidden />
            {LIVE_LABEL[k]}
          </button>
        </div>
      ))}
    </>
  );
}

export default function ManufacturingSheet({ tab, setTitle, setParams, open }: PageProps) {
  const key = `mfg.sheet/${tab.id}`;
  const params = tab.page.params ?? {};
  const live = liveOf(params.live);
  const setLive = (k: LiveKind | null) => setParams({ live: k ?? "" });
  const [doc, setDoc] = useState<WorkbookDoc | null>(null);
  const engineRef = useRef<Engine | null>(null);
  const gridRef = useRef<GridHandle>(null);
  const [sel, setSel] = useState<Sel | null>(null);
  const [hist, setHist] = useState({ undo: false, redo: false });
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);
  const [renamingBook, setRenamingBook] = useState<string | null>(null);
  const [renamingSheet, setRenamingSheet] = useState<{ id: string; value: string } | null>(null);
  const [menu, setMenu] = useState<{ id: string; confirmDelete?: boolean } | null>(null);

  // ---------- load + save ----------
  const save = useMemo(() => debounce((d: WorkbookDoc) => void store.set(key, d).catch(() => {}), 500), [key]);
  useEffect(() => () => save.flush(), [save]);

  // A page tool or another window changed the workbook: drop our pending save, read it again
  // (the load below rebuilds the formula engine).
  const [reload, setReload] = useState(0);
  useStoreReload(key, () => {
    save.cancel?.();
    setReload((n) => n + 1);
  });

  useEffect(() => {
    let live = true;
    store
      .get<WorkbookDoc>(key)
      .catch(() => undefined)
      .then((d) => {
        if (!live) return;
        const wb = d && d.version === 1 && d.sheets?.length ? d : sampleWorkbook();
        engineRef.current = buildEngine(wb);
        setDoc(wb);
      });
    return () => {
      live = false;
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

  const flash = (text: string, bad = false) => {
    setNote({ text, bad });
    setTimeout(() => setNote((n) => (n?.text === text ? null : n)), 4000);
  };

  const sheet: SheetDoc | undefined = doc?.sheets.find((s) => s.id === doc.active) ?? doc?.sheets[0];
  const engine = engineRef.current;

  const patchSheet = (id: string, fn: (s: SheetDoc) => SheetDoc) => update((d) => ({ ...d, sheets: d.sheets.map((s) => (s.id === id ? fn(s) : s)) }));

  // ---------- grid callbacks ----------
  const getRaw = useCallback((r: number, c: number) => (engine && sheet ? engine.rawRC(sheet.name, r, c) : ""), [engine, sheet]);
  const getView = useCallback(
    (r: number, c: number) => {
      if (!engine || !sheet) return { text: "" };
      const v = engine.getRC(sheet.name, r, c);
      if (v === null) return { text: "" };
      return viewOf(v, sheet.styles[toA1(r, c)]);
    },
    [engine, sheet],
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
    setMenu(null);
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

  // ---------- files ----------
  const importFile = async () => {
    try {
      const f = await pickFile(["xlsx", "xls", "xlsm", "ods", "csv"]);
      if (!f) return;
      const wb = readWorkbook(f.bytes, f.name);
      engineRef.current = buildEngine(wb);
      setDoc(wb);
      save(wb);
      setTitle(wb.name);
      flash(`Imported ${f.name} (${wb.sheets.length} sheet${wb.sheets.length === 1 ? "" : "s"}).`);
    } catch (e) {
      flash(`Couldn't import: ${e instanceof Error ? e.message : String(e)}`, true);
    }
  };

  const exportXlsx = async () => {
    if (!doc || !engine) return;
    try {
      const where = await saveFile(`${safeFileName(doc.name)}.xlsx`, workbookToXlsx(doc, engine));
      if (where) flash(`Saved ${where}`);
    } catch (e) {
      flash(`Couldn't export: ${e instanceof Error ? e.message : String(e)}`, true);
    }
  };

  const exportCsv = async () => {
    if (!sheet || !engine || !doc) return;
    try {
      const where = await saveFile(`${safeFileName(doc.name)} - ${safeFileName(sheet.name)}.csv`, encodeCsv(sheetToCsv(sheet, engine)));
      if (where) flash(`Saved ${where}`);
    } catch (e) {
      flash(`Couldn't export: ${e instanceof Error ? e.message : String(e)}`, true);
    }
  };

  // ---------- live tabs ----------
  const snapshot = (base: string, table: Table) => {
    if (!doc) return;
    const { sheet: s, truncated } = snapshotSheet(doc, base, table);
    const next: WorkbookDoc = { ...doc, sheets: [...doc.sheets, s], active: s.id };
    engineRef.current = buildEngine(next);
    setDoc(next);
    save(next);
    setLive(null);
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

  if (!doc || !sheet || !engine) return <div className="page mfg" />;

  const b = engine.bounds(sheet.name);
  const rows = Math.max(MIN_ROWS, b.rows + 200);
  const cols = Math.max(MIN_COLS, b.cols + 4);
  const fmt: NumFmt = activeStyle?.fmt ?? "general";
  const activeValue = sel ? engine.getRC(sheet.name, sel.row, sel.col) : null;

  return (
    <div className="page mfg">
      <div className="toolbar">
        <FileSpreadsheet className="mfg-icon" aria-hidden />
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
          <button className="btn ghost title mfg-title" title="Rename workbook" onClick={() => setRenamingBook(doc.name)}>
            <span>{doc.name}</span>
          </button>
        )}
        {live ? (
          <span className="mfg-live-note">Live from Omegastar · read-only</span>
        ) : (
          <>
            <span className="mfg-sep" />
            <button className="btn ghost icon" title="Undo (Ctrl/⌘Z)" aria-label="Undo" disabled={!hist.undo} onClick={() => gridRef.current?.undo()}>
              <Undo2 />
            </button>
            <button
              className="btn ghost icon"
              title="Redo (Ctrl/⌘⇧Z)"
              aria-label="Redo"
              disabled={!hist.redo}
              onClick={() => gridRef.current?.redo()}
            >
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
            <select
              className="field mfg-fmt"
              aria-label="Number format"
              value={fmt}
              onChange={(e) => styleSelection((st) => ({ ...st, fmt: e.target.value as NumFmt }))}
            >
              {NUM_FORMATS.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label}
                </option>
              ))}
            </select>
          </>
        )}
        <div className="spacer" />
        {note && <span className={"pill" + (note.bad ? " bad" : "")}>{note.text}</span>}
        <button className="btn" onClick={importFile} title="Open an .xlsx, .xls, .ods or .csv file as this workbook">
          <Upload /> Import
        </button>
        {!live && (
          <button className="btn" onClick={exportCsv} title="This sheet's values as .csv">
            <Download /> .csv
          </button>
        )}
        <button className="btn primary" onClick={exportXlsx} title="The whole workbook, formulas included">
          <Download /> Export .xlsx
        </button>
      </div>

      {live ? (
        <SignInGate skeleton={<GateSkeleton rows={10} />}>
          <LiveView kind={live} params={params} setParams={setParams} open={open} onSnapshot={snapshot} flash={flash} />
        </SignInGate>
      ) : (
        <Grid
          ref={gridRef}
          docKey={sheet.id}
          rows={rows}
          cols={cols}
          getRaw={getRaw}
          getView={getView}
          onChange={onChange}
          colWidths={sheet.colWidths}
          onColResize={onColResize}
          shiftFormula={shiftFormula}
          onSelectionChange={setSel}
          onHistoryChange={onHistory}
        />
      )}

      <div className="mfg-tabs" role="tablist" aria-label="Sheets">
        <button className="btn ghost icon" title="Add sheet" aria-label="Add sheet" onClick={addSheet}>
          <Plus />
        </button>
        {doc.sheets.map((s) =>
          renamingSheet?.id === s.id ? (
            <input
              key={s.id}
              className="field mfg-tabedit"
              autoFocus
              aria-label="Sheet name"
              value={renamingSheet.value}
              onChange={(e) => setRenamingSheet({ id: s.id, value: e.target.value })}
              onBlur={() => renameSheet(s.id, renamingSheet.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") renameSheet(s.id, renamingSheet.value);
                if (e.key === "Escape") setRenamingSheet(null);
              }}
            />
          ) : (
            <div key={s.id} className={"mfg-tab" + (!live && s.id === sheet.id ? " on" : "")} role="tab" aria-selected={!live && s.id === sheet.id}>
              <button
                className="mfg-tabname"
                onClick={() => {
                  setMenu(null);
                  if (live) setLive(null);
                  if (s.id !== doc.active) update((d) => ({ ...d, active: s.id }));
                }}
                onDoubleClick={() => setRenamingSheet({ id: s.id, value: s.name })}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setMenu({ id: s.id });
                }}
              >
                {s.name}
              </button>
              {!live && s.id === sheet.id && (
                <button className="mfg-tabmenu" aria-label={`${s.name} options`} onClick={() => setMenu(menu?.id === s.id ? null : { id: s.id })}>
                  <ChevronDown />
                </button>
              )}
              {menu?.id === s.id && (
                <div className="mfg-menu" role="menu" onMouseLeave={() => !menu.confirmDelete && setMenu(null)}>
                  {menu.confirmDelete ? (
                    <>
                      <div className="mfg-menu-note">Delete “{s.name}”? Formulas that use it show #REF!.</div>
                      <button role="menuitem" className="danger" onClick={() => deleteSheet(s.id)}>
                        Delete sheet
                      </button>
                      <button role="menuitem" onClick={() => setMenu(null)}>
                        Cancel
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        role="menuitem"
                        onClick={() => {
                          setMenu(null);
                          setRenamingSheet({ id: s.id, value: s.name });
                        }}
                      >
                        Rename
                      </button>
                      <button role="menuitem" disabled={doc.sheets.length < 2} onClick={() => setMenu({ id: s.id, confirmDelete: true })}>
                        Delete
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          ),
        )}
        <LiveTabs live={live} setLive={setLive} />
        <div className="spacer" />
        <div className="mfg-status mono">
          {live ? null : status ? (
            <>
              {status.nums > 0 && (
                <>
                  <span>Sum {formatNumber(status.sum, fmt)}</span>
                  <span>Average {formatNumber(status.sum / status.nums, fmt)}</span>
                </>
              )}
              <span>Count {status.count}</span>
            </>
          ) : activeValue !== null && isError(activeValue) ? (
            <span className="mfg-err">{explain(activeValue.error)}</span>
          ) : null}
        </div>
      </div>
    </div>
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
