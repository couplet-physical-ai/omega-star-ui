// A virtualized spreadsheet grid: only the rows and columns on screen are in the DOM, so a
// 5,000 × 30 sheet scrolls like a 50 × 10 one. The grid knows nothing about formulas: it asks
// the owner for each cell's raw text (to edit) and its view (to show), and reports edits as
// batches of changes, which is also what undo/redo replays.

import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type Ref,
} from "react";
import { clamp, extend, fromRect, indexAt, isSingle, jump, rect, single, stepInRange, type Rect, type Sel } from "./selection";
import { parseTSV, toTSV } from "./tsv";
import { copyText as copyToClipboard, readClipboard } from "../../../shell/share/copy";
import { showLinkToast } from "../../../shell/share/toast";
import "./Grid.css";

export type { Sel, Rect } from "./selection";

export const ROW_H = 24;
export const HEAD_H = 24;
export const ROWHEAD_W = 52;
const MIN_COL_W = 32;

export interface CellView {
  text: string;
  align?: "left" | "right" | "center";
  bold?: boolean;
  error?: boolean;
  /** Hover text (what an error means). */
  title?: string;
}

export interface CellChange {
  row: number;
  col: number;
  raw: string;
}

export interface GridHandle {
  undo(): void;
  redo(): void;
  focus(): void;
  select(sel: Sel): void;
  selection(): Sel;
  /** Apply changes through the grid so they land in its undo history. */
  apply(changes: CellChange[]): void;
}

export interface GridProps {
  /** Changing it resets selection and undo history (a different sheet). */
  docKey: string;
  rows: number;
  cols: number;
  getRaw(row: number, col: number): string;
  getView(row: number, col: number): CellView;
  onChange(changes: CellChange[]): void;
  colWidths?: Record<number, number>;
  defaultColWidth?: number;
  onColResize?(col: number, width: number): void;
  /** Rewrites relative references when formulas are pasted somewhere else. */
  shiftFormula?(raw: string, dRow: number, dCol: number): string;
  colLabel?(col: number): string;
  onSelectionChange?(sel: Sel): void;
  onHistoryChange?(canUndo: boolean, canRedo: boolean): void;
  formulaBar?: boolean;
  readOnly?: boolean;
  /** The cell to select when a document opens (a deep link's "C7"); default A1. */
  initialCell?: { row: number; col: number } | null;
  /** What screen readers hear for the active cell ("B4, =SUM(B1:B3), 42"); default the address and value. */
  describeCell?(row: number, col: number): string;
  ref?: Ref<GridHandle>;
}

interface Editing {
  row: number;
  col: number;
  value: string;
  /** "enter": started by typing, arrows commit and move. "edit": F2 / double-click, arrows move the caret. */
  mode: "enter" | "edit";
  where: "cell" | "bar";
}

interface Undoable {
  row: number;
  col: number;
  before: string;
  after: string;
}

export function colName(c: number): string {
  let s = "";
  c += 1;
  while (c > 0) {
    const m = (c - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    c = Math.floor((c - 1) / 26);
  }
  return s;
}

const a1 = (r: number, c: number) => colName(c) + (r + 1);

function parseAddress(s: string): { row: number; col: number } | null {
  const m = /^\s*\$?([A-Za-z]{1,3})\$?(\d{1,7})\s*$/.exec(s);
  if (!m) return null;
  let col = 0;
  for (const ch of m[1].toUpperCase()) col = col * 26 + (ch.charCodeAt(0) - 64);
  return { row: Number(m[2]) - 1, col: col - 1 };
}

const PASTE_BLOCKED = "This browser didn't let Omega Star read the clipboard. Paste with the keyboard again, or allow clipboard access for this site.";

/** What the last copy put on the clipboard, so a paste back into a grid keeps formulas. */
let internalClip: { text: string; raws: string[][]; row: number; col: number } | null = null;

const MAX_UNDO = 500;

export function Grid(props: GridProps) {
  const {
    docKey,
    rows,
    cols,
    getRaw,
    getView,
    onChange,
    colWidths,
    defaultColWidth = 100,
    onColResize,
    shiftFormula,
    colLabel = colName,
    onSelectionChange,
    onHistoryChange,
    formulaBar = true,
    initialCell,
    describeCell,
    readOnly = false,
    ref,
  } = props;

  const scrollerRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const sinkRef = useRef<HTMLTextAreaElement>(null);
  const editorRef = useRef<HTMLInputElement>(null);
  const barRef = useRef<HTMLInputElement>(null);

  const [sel, setSelState] = useState<Sel>(() => single(0, 0));
  const selRef = useRef(sel);
  const [editing, setEditing] = useState<Editing | null>(null);
  const editingRef = useRef(editing);
  editingRef.current = editing;
  const [scroll, setScroll] = useState({ top: 0, left: 0 });
  const [view, setView] = useState({ w: 0, h: 0 });
  const [nameBox, setNameBox] = useState<string | null>(null);

  const history = useRef<{ undo: Undoable[][]; redo: Undoable[][] }>({ undo: [], redo: [] });

  // ---------- geometry ----------
  const colX = useMemo(() => {
    const x = new Array<number>(cols + 1);
    x[0] = 0;
    for (let c = 0; c < cols; c++) x[c + 1] = x[c] + (colWidths?.[c] ?? defaultColWidth);
    return x;
  }, [cols, colWidths, defaultColWidth]);
  const totalW = colX[cols];
  const totalH = rows * ROW_H;

  const setSel = useCallback(
    (s: Sel) => {
      const fixed: Sel = {
        row: clamp(s.row, 0, rows - 1),
        col: clamp(s.col, 0, cols - 1),
        arow: clamp(s.arow, 0, rows - 1),
        acol: clamp(s.acol, 0, cols - 1),
        frow: clamp(s.frow, 0, rows - 1),
        fcol: clamp(s.fcol, 0, cols - 1),
      };
      selRef.current = fixed;
      setSelState(fixed);
      onSelectionChange?.(fixed);
    },
    [rows, cols, onSelectionChange],
  );

  // A new document: fresh selection and history.
  useEffect(() => {
    history.current = { undo: [], redo: [] };
    onHistoryChange?.(false, false);
    setEditing(null);
    const at = initialCell ? { row: clamp(initialCell.row, 0, rows - 1), col: clamp(initialCell.col, 0, cols - 1) } : null;
    setSel(single(at?.row ?? 0, at?.col ?? 0));
    if (at && (at.row || at.col)) requestAnimationFrame(() => ensureVisible(at.row, at.col));
    else scrollerRef.current?.scrollTo?.({ top: 0, left: 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docKey]);

  useLayoutEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const measure = () => setView({ w: el.clientWidth, h: el.clientHeight });
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const raf = useRef(0);
  const onScroll = () => {
    if (raf.current) return;
    raf.current = requestAnimationFrame(() => {
      raf.current = 0;
      const el = scrollerRef.current;
      if (el) setScroll({ top: el.scrollTop, left: el.scrollLeft });
    });
  };
  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  const ensureVisible = useCallback(
    (row: number, col: number) => {
      const el = scrollerRef.current;
      if (!el) return;
      const bodyW = el.clientWidth - ROWHEAD_W;
      const bodyH = el.clientHeight - HEAD_H;
      if (bodyW <= 0 || bodyH <= 0) return;
      const top = row * ROW_H;
      const bottom = top + ROW_H;
      if (top < el.scrollTop) el.scrollTop = top;
      else if (bottom > el.scrollTop + bodyH) el.scrollTop = bottom - bodyH;
      const left = colX[col];
      const right = colX[col + 1];
      if (left < el.scrollLeft) el.scrollLeft = left;
      else if (right > el.scrollLeft + bodyW) el.scrollLeft = Math.min(left, right - bodyW);
    },
    [colX],
  );

  const focusSink = useCallback(() => sinkRef.current?.focus({ preventScroll: true }), []);

  // ---------- edits + history ----------
  const notifyHistory = () => onHistoryChange?.(history.current.undo.length > 0, history.current.redo.length > 0);

  const apply = useCallback(
    (changes: CellChange[]) => {
      if (readOnly) return;
      const batch: Undoable[] = [];
      const seen = new Set<number>();
      for (let i = changes.length - 1; i >= 0; i--) {
        const ch = changes[i];
        if (ch.row < 0 || ch.col < 0 || ch.row >= rows || ch.col >= cols) continue;
        const k = ch.row * 100000 + ch.col;
        if (seen.has(k)) continue;
        seen.add(k);
        const before = getRaw(ch.row, ch.col);
        if (before !== ch.raw) batch.push({ row: ch.row, col: ch.col, before, after: ch.raw });
      }
      if (!batch.length) return;
      batch.reverse();
      onChange(batch.map((b) => ({ row: b.row, col: b.col, raw: b.after })));
      const h = history.current;
      h.undo.push(batch);
      if (h.undo.length > MAX_UNDO) h.undo.shift();
      h.redo = [];
      notifyHistory();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [readOnly, rows, cols, getRaw, onChange],
  );

  const replay = (dir: "undo" | "redo") => {
    const h = history.current;
    const batch = (dir === "undo" ? h.undo : h.redo).pop();
    if (!batch) return;
    onChange(batch.map((b) => ({ row: b.row, col: b.col, raw: dir === "undo" ? b.before : b.after })));
    (dir === "undo" ? h.redo : h.undo).push(batch);
    notifyHistory();
    let r0 = Infinity, c0 = Infinity, r1 = -1, c1 = -1;
    for (const b of batch) {
      r0 = Math.min(r0, b.row);
      c0 = Math.min(c0, b.col);
      r1 = Math.max(r1, b.row);
      c1 = Math.max(c1, b.col);
    }
    setSel(fromRect({ r0, c0, r1, c1 }));
    ensureVisible(r0, c0);
  };

  const clearRange = () => {
    const r = rect(selRef.current);
    const out: CellChange[] = [];
    for (let row = r.r0; row <= r.r1; row++)
      for (let col = r.c0; col <= r.c1; col++) if (getRaw(row, col) !== "") out.push({ row, col, raw: "" });
    apply(out);
  };

  useImperativeHandle(
    ref,
    () => ({
      undo: () => replay("undo"),
      redo: () => replay("redo"),
      focus: focusSink,
      select: (s) => {
        setSel(s);
        ensureVisible(s.row, s.col);
      },
      selection: () => selRef.current,
      apply,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [apply, focusSink, setSel, ensureVisible],
  );

  // ---------- editing ----------
  const startEdit = (value: string, mode: Editing["mode"], where: Editing["where"] = "cell") => {
    if (readOnly) return;
    const s = selRef.current;
    setEditing({ row: s.row, col: s.col, value, mode, where });
  };

  const move = (dr: number, dc: number) => {
    const s = selRef.current;
    if (!isSingle(s) && (dr === 0 || dc === 0) && Math.abs(dr + dc) === 1) {
      const n = stepInRange(s, dr, dc);
      setSel(n);
      ensureVisible(n.row, n.col);
      return;
    }
    const row = clamp(s.row + dr, 0, rows - 1);
    const col = clamp(s.col + dc, 0, cols - 1);
    setSel(single(row, col));
    ensureVisible(row, col);
  };

  const commit = (dr: number, dc: number) => {
    const e = editingRef.current;
    if (!e) return;
    setEditing(null);
    apply([{ row: e.row, col: e.col, raw: e.value }]);
    if (dr || dc) move(dr, dc);
    focusSink();
  };

  const cancel = () => {
    setEditing(null);
    focusSink();
  };

  useEffect(() => {
    if (editing?.where === "cell") {
      const el = editorRef.current;
      if (el && document.activeElement !== el) {
        el.focus({ preventScroll: true });
        const n = el.value.length;
        el.setSelectionRange(n, n);
      }
    }
  }, [editing?.where, editing?.row, editing?.col]);

  // ---------- clipboard ----------
  const copyText = (): string => {
    const r = rect(selRef.current);
    const raws: string[][] = [];
    const texts: string[][] = [];
    for (let row = r.r0; row <= r.r1; row++) {
      const rr: string[] = [];
      const tt: string[] = [];
      for (let col = r.c0; col <= r.c1; col++) {
        rr.push(getRaw(row, col));
        tt.push(getView(row, col).text);
      }
      raws.push(rr);
      texts.push(tt);
    }
    const text = toTSV(texts);
    internalClip = { text, raws, row: r.r0, col: r.c0 };
    return text;
  };

  const pasteText = (text: string) => {
    if (readOnly) return;
    const own = internalClip && internalClip.text === text.replace(/\r\n?/g, "\n").replace(/\n$/, "") ? internalClip : null;
    const data = own ? own.raws : parseTSV(text);
    const h = data.length;
    const w = Math.max(...data.map((r) => r.length));
    const target = rect(selRef.current);
    const tr = target.r1 - target.r0 + 1;
    const tc = target.c1 - target.c0 + 1;
    // Tile when the selection is a whole multiple of the clipboard (Excel does the same).
    const reps = tr % h === 0 && tc % w === 0 ? { r: tr / h, c: tc / w } : { r: 1, c: 1 };
    const out: CellChange[] = [];
    for (let i = 0; i < h * reps.r; i++)
      for (let j = 0; j < w * reps.c; j++) {
        const row = target.r0 + i;
        const col = target.c0 + j;
        if (row >= rows || col >= cols) continue;
        let raw = data[i % h][j % w] ?? "";
        if (own && shiftFormula && raw.startsWith("=")) raw = shiftFormula(raw, row - (own.row + (i % h)), col - (own.col + (j % w)));
        out.push({ row, col, raw });
      }
    apply(out);
    setSel(
      fromRect({
        r0: target.r0,
        c0: target.c0,
        r1: Math.min(rows - 1, target.r0 + h * reps.r - 1),
        c1: Math.min(cols - 1, target.c0 + w * reps.c - 1),
      }),
    );
  };

  const pastePending = useRef(false);
  const copyPending = useRef<string | null>(null);

  // The browser's copy/cut/paste events (onCopy below) carry the data. Some webviews fire none:
  // then the shared clipboard helper, and a toast when the browser refuses it too.
  const copyKey = (cut: boolean) => {
    const text = copyText();
    const sink = sinkRef.current;
    if (sink) {
      // Selected text in the focused sink, so the native copy fires even where it needs a selection.
      sink.value = text;
      sink.select();
    }
    copyPending.current = text;
    setTimeout(() => {
      if (copyPending.current !== text) return;
      copyPending.current = null;
      void copyToClipboard(text).then((ok) => ok && cut && clearRange());
    }, 120);
  };

  const pasteKey = () => {
    pastePending.current = true;
    setTimeout(() => {
      if (!pastePending.current) return;
      pastePending.current = false;
      void readClipboard().then((text) => (text === null ? showLinkToast("Couldn't paste", PASTE_BLOCKED) : pasteText(text)));
    }, 120);
  };

  // ---------- keyboard ----------
  const lastFilledInRow = (row: number) => {
    for (let c = cols - 1; c >= 0; c--) if (getRaw(row, c) !== "") return c;
    return 0;
  };

  const onKey = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (editingRef.current) return;
    const mod = e.metaKey || e.ctrlKey;
    const s = selRef.current;
    const k = e.key;
    const filled = (r: number, c: number) => getRaw(r, c) !== "";
    const page = Math.max(1, Math.floor((view.h - HEAD_H) / ROW_H) - 1);

    if (mod && !e.altKey) {
      const lk = k.toLowerCase();
      if (lk === "z") {
        e.preventDefault();
        replay(e.shiftKey ? "redo" : "undo");
        return;
      }
      if (lk === "y") {
        e.preventDefault();
        replay("redo");
        return;
      }
      if (lk === "a") {
        e.preventDefault();
        setSel({ row: s.row, col: s.col, arow: 0, acol: 0, frow: rows - 1, fcol: cols - 1 });
        return;
      }
      if (lk === "c" || lk === "x") return copyKey(lk === "x");
      if (lk === "v") return pasteKey();
    }

    const arrows: Record<string, [number, number]> = {
      ArrowUp: [-1, 0],
      ArrowDown: [1, 0],
      ArrowLeft: [0, -1],
      ArrowRight: [0, 1],
    };
    if (k in arrows) {
      e.preventDefault();
      const [dr, dc] = arrows[k];
      if (e.shiftKey) {
        const to = mod ? jump({ row: s.frow, col: s.fcol }, dr, dc, rows, cols, filled) : { row: s.frow + dr, col: s.fcol + dc };
        const n = extend(s, clamp(to.row, 0, rows - 1), clamp(to.col, 0, cols - 1));
        setSel(n);
        ensureVisible(n.frow, n.fcol);
      } else if (mod) {
        const to = jump({ row: s.row, col: s.col }, dr, dc, rows, cols, filled);
        setSel(single(to.row, to.col));
        ensureVisible(to.row, to.col);
      } else move(dr, dc);
      return;
    }
    switch (k) {
      case "Tab":
        e.preventDefault();
        move(0, e.shiftKey ? -1 : 1);
        return;
      case "Enter":
        e.preventDefault();
        move(e.shiftKey ? -1 : 1, 0);
        return;
      case "Home": {
        e.preventDefault();
        const to = mod ? { row: 0, col: 0 } : { row: s.row, col: 0 };
        if (e.shiftKey) setSel(extend(s, to.row, to.col));
        else setSel(single(to.row, to.col));
        ensureVisible(to.row, to.col);
        return;
      }
      case "End": {
        e.preventDefault();
        let to: { row: number; col: number };
        if (mod) {
          let lr = 0;
          for (let r = rows - 1; r >= 0; r--)
            if (lastFilledInRow(r) > 0 || getRaw(r, 0) !== "") {
              lr = r;
              break;
            }
          let lc = 0;
          for (let r = 0; r <= lr; r++) lc = Math.max(lc, lastFilledInRow(r));
          to = { row: lr, col: lc };
        } else to = { row: s.row, col: lastFilledInRow(s.row) };
        if (e.shiftKey) setSel(extend(s, to.row, to.col));
        else setSel(single(to.row, to.col));
        ensureVisible(to.row, to.col);
        return;
      }
      case "PageDown":
      case "PageUp": {
        e.preventDefault();
        const dr = k === "PageDown" ? page : -page;
        if (e.shiftKey) {
          const n = extend(s, clamp(s.frow + dr, 0, rows - 1), s.fcol);
          setSel(n);
          ensureVisible(n.frow, n.fcol);
        } else move(dr, 0);
        return;
      }
      case "F2":
        e.preventDefault();
        startEdit(getRaw(s.row, s.col), "edit");
        return;
      case "Delete":
      case "Backspace":
        e.preventDefault();
        clearRange();
        return;
      case "Escape":
        if (!isSingle(s)) setSel(single(s.row, s.col));
        return;
    }
    if (k.length === 1 && !mod && !e.altKey) {
      e.preventDefault();
      startEdit(k, "enter");
    }
  };

  const onEditorKey = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    e.stopPropagation();
    const ed = editingRef.current;
    if (!ed) return;
    const mod = e.metaKey || e.ctrlKey;
    switch (e.key) {
      case "Enter":
        e.preventDefault();
        commit(e.shiftKey ? -1 : 1, 0);
        return;
      case "Tab":
        e.preventDefault();
        commit(0, e.shiftKey ? -1 : 1);
        return;
      case "Escape":
        e.preventDefault();
        cancel();
        return;
      case "ArrowUp":
      case "ArrowDown":
      case "ArrowLeft":
      case "ArrowRight":
        if (ed.mode === "enter" && ed.where === "cell" && !mod && !e.shiftKey) {
          e.preventDefault();
          const d = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key] as [number, number];
          commit(d[0], d[1]);
        }
        return;
    }
  };

  // ---------- mouse ----------
  const cellAt = (clientX: number, clientY: number) => {
    const b = bodyRef.current!.getBoundingClientRect();
    const x = clientX - b.left;
    const y = clientY - b.top;
    return { row: clamp(Math.floor(y / ROW_H), 0, rows - 1), col: clamp(indexAt(colX, x), 0, cols - 1) };
  };

  /** While typing a formula, clicking a cell inserts its address (like Excel). */
  const wantsRef = (ed: Editing | null) => !!ed && ed.value.startsWith("=") && /[=(,+\-*/^&<>:;]\s*$/.test(ed.value);

  const drag = (onMove: (ev: PointerEvent) => void) => {
    const up = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", up);
  };

  const autoscroll = (ev: PointerEvent) => {
    const el = scrollerRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (ev.clientY > r.bottom - 10) el.scrollTop += ROW_H;
    else if (ev.clientY < r.top + HEAD_H + 4) el.scrollTop -= ROW_H;
    if (ev.clientX > r.right - 10) el.scrollLeft += 40;
    else if (ev.clientX < r.left + ROWHEAD_W + 4) el.scrollLeft -= 40;
  };

  const onBodyDown = (e: ReactPointerEvent) => {
    if (e.button !== 0) return;
    const at = cellAt(e.clientX, e.clientY);
    const ed = editingRef.current;
    if (ed && (ed.row !== at.row || ed.col !== at.col || ed.where === "bar")) {
      if (wantsRef(ed)) {
        e.preventDefault();
        const next = { ...ed, value: ed.value + a1(at.row, at.col), mode: "edit" as const };
        setEditing(next);
        setTimeout(() => (ed.where === "bar" ? barRef.current : editorRef.current)?.focus({ preventScroll: true }), 0);
        return;
      }
      commit(0, 0);
    } else if (ed) return; // clicking inside the cell being edited
    e.preventDefault();
    focusSink();
    const s = selRef.current;
    setSel(e.shiftKey ? extend(s, at.row, at.col) : single(at.row, at.col));
    drag((ev) => {
      autoscroll(ev);
      const to = cellAt(ev.clientX, ev.clientY);
      const cur = selRef.current;
      if (to.row !== cur.frow || to.col !== cur.fcol) setSel(extend(cur, to.row, to.col));
    });
  };

  const onBodyDouble = (e: React.MouseEvent) => {
    const at = cellAt(e.clientX, e.clientY);
    setSel(single(at.row, at.col));
    if (readOnly) return;
    setEditing({ row: at.row, col: at.col, value: getRaw(at.row, at.col), mode: "edit", where: "cell" });
  };

  const onColHeadDown = (e: ReactPointerEvent, col: number) => {
    if (e.button !== 0) return;
    e.preventDefault();
    if (editingRef.current) commit(0, 0);
    focusSink();
    const s = selRef.current;
    const base: Sel = e.shiftKey ? s : { row: 0, col, arow: 0, acol: col, frow: rows - 1, fcol: col };
    setSel({ ...base, arow: 0, frow: rows - 1, row: e.shiftKey ? s.row : 0, fcol: col });
    drag((ev) => {
      const b = bodyRef.current!.getBoundingClientRect();
      const c = clamp(indexAt(colX, ev.clientX - b.left), 0, cols - 1);
      const cur = selRef.current;
      if (c !== cur.fcol) setSel({ ...cur, fcol: c });
    });
  };

  const onRowHeadDown = (e: ReactPointerEvent, row: number) => {
    if (e.button !== 0) return;
    e.preventDefault();
    if (editingRef.current) commit(0, 0);
    focusSink();
    const s = selRef.current;
    const base: Sel = e.shiftKey ? s : { row, col: 0, arow: row, acol: 0, frow: row, fcol: cols - 1 };
    setSel({ ...base, acol: 0, fcol: cols - 1, col: e.shiftKey ? s.col : 0, frow: row });
    drag((ev) => {
      const b = bodyRef.current!.getBoundingClientRect();
      const r = clamp(Math.floor((ev.clientY - b.top) / ROW_H), 0, rows - 1);
      const cur = selRef.current;
      if (r !== cur.frow) setSel({ ...cur, frow: r });
    });
  };

  const onResizeDown = (e: ReactPointerEvent, col: number) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startW = colX[col + 1] - colX[col];
    drag((ev) => onColResize?.(col, Math.max(MIN_COL_W, Math.round(startW + ev.clientX - startX))));
  };

  // ---------- render ----------
  const vw = view.w || 1200;
  const vh = view.h || 800;
  const r0 = clamp(Math.floor(scroll.top / ROW_H) - 3, 0, Math.max(0, rows - 1));
  const r1 = clamp(Math.ceil((scroll.top + vh) / ROW_H) + 3, 0, rows - 1);
  const c0 = clamp(indexAt(colX, scroll.left) - 1, 0, Math.max(0, cols - 1));
  const c1 = clamp(indexAt(colX, scroll.left + vw) + 1, 0, cols - 1);

  const sr = rect(sel);
  const fullCols = sr.r0 === 0 && sr.r1 === rows - 1;
  const fullRows = sr.c0 === 0 && sr.c1 === cols - 1;

  const colHeads = [];
  for (let c = c0; c <= c1; c++) {
    const on = c >= sr.c0 && c <= sr.c1;
    colHeads.push(
      <div
        key={c}
        className={"gc-ch" + (on ? (fullCols ? " full" : " on") : "")}
        style={{ left: colX[c], width: colX[c + 1] - colX[c] }}
        onPointerDown={(e) => onColHeadDown(e, c)}
      >
        {colLabel(c)}
        {onColResize && <span className="gc-resize" onPointerDown={(e) => onResizeDown(e, c)} />}
      </div>,
    );
  }
  const rowHeads = [];
  for (let r = r0; r <= r1; r++) {
    const on = r >= sr.r0 && r <= sr.r1;
    rowHeads.push(
      <div
        key={r}
        className={"gc-rh" + (on ? (fullRows ? " full" : " on") : "")}
        style={{ top: r * ROW_H }}
        onPointerDown={(e) => onRowHeadDown(e, r)}
      >
        {r + 1}
      </div>,
    );
  }

  const cells = [];
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      const v = getView(r, c);
      if (!v.text) continue; // empty cells are just the gridlines drawn by the background
      let w = colX[c + 1] - colX[c];
      // Left-aligned text spills into empty neighbours, as in Excel.
      if ((v.align ?? "left") === "left") {
        let n = c + 1;
        while (n < cols && n <= c1 + 4 && getRaw(r, n) === "") n++;
        w = colX[n] - colX[c];
      }
      cells.push(
        <div
          key={r * 100000 + c}
          className={"gc-cell" + (v.align === "right" ? " num" : v.align === "center" ? " mid" : "") + (v.bold ? " b" : "") + (v.error ? " err" : "")}
          style={{ left: colX[c], top: r * ROW_H, width: w }}
          title={v.title}
        >
          {v.text}
        </div>,
      );
    }
  }

  // Boxes sit on the gridlines: one pixel up/left (CSS margin) and one wider/taller.
  const active = { left: colX[sel.col], top: sel.row * ROW_H, width: colX[sel.col + 1] - colX[sel.col] + 1, height: ROW_H + 1 };
  const range = {
    left: colX[sr.c0],
    top: sr.r0 * ROW_H,
    width: colX[sr.c1 + 1] - colX[sr.c0] + 1,
    height: (sr.r1 - sr.r0 + 1) * ROW_H + 1,
  };

  const edVal = editing ? editing.value : getRaw(sel.row, sel.col);
  const activeView = getView(sel.row, sel.col);
  const announce = describeCell
    ? describeCell(sel.row, sel.col)
    : [a1(sel.row, sel.col), getRaw(sel.row, sel.col).startsWith("=") ? getRaw(sel.row, sel.col) : "", activeView.text || "empty"].filter(Boolean).join(", ");
  const edCellW = editing ? colX[editing.col + 1] - colX[editing.col] : 0;

  return (
    <div className={"gc" + (readOnly ? " ro" : "")}>
      {formulaBar && (
        <div className="gc-bar">
          <input
            className="gc-name mono"
            aria-label="Cell address"
            value={nameBox ?? (isSingle(sel) ? a1(sel.row, sel.col) : `${a1(sr.r0, sr.c0)}:${a1(sr.r1, sr.c1)}`)}
            onFocus={(e) => {
              setNameBox(e.currentTarget.value);
              e.currentTarget.select();
            }}
            onChange={(e) => setNameBox(e.target.value)}
            onBlur={() => setNameBox(null)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                const [a, b] = (nameBox ?? "").split(":");
                const p = parseAddress(a ?? "");
                const q = b ? parseAddress(b) : p;
                if (p && q) {
                  const s: Sel = { row: p.row, col: p.col, arow: p.row, acol: p.col, frow: q.row, fcol: q.col };
                  setSel(s);
                  ensureVisible(clamp(p.row, 0, rows - 1), clamp(p.col, 0, cols - 1));
                }
                setNameBox(null);
                focusSink();
              } else if (e.key === "Escape") {
                setNameBox(null);
                focusSink();
              }
            }}
          />
          <span className="gc-fx">fx</span>
          <input
            ref={barRef}
            className={"gc-formula mono" + (activeView.error ? " err" : "")}
            title={activeView.error ? activeView.title : undefined}
            aria-invalid={activeView.error || undefined}
            aria-label="Formula"
            value={edVal}
            readOnly={readOnly}
            onFocus={() => {
              if (!editingRef.current) startEdit(getRaw(selRef.current.row, selRef.current.col), "edit", "bar");
              else setEditing({ ...editingRef.current, where: "bar", mode: "edit" });
            }}
            onChange={(e) => editingRef.current && setEditing({ ...editingRef.current, value: e.target.value })}
            onKeyDown={onEditorKey}
          />
        </div>
      )}
      <div className="gc-scroller" ref={scrollerRef} onScroll={onScroll}>
        <div className="gc-sizer" style={{ width: ROWHEAD_W + totalW, height: HEAD_H + totalH }}>
          <div className="gc-headrow" style={{ width: ROWHEAD_W + totalW }}>
            <div
              className="gc-corner"
              onPointerDown={(e) => {
                e.preventDefault();
                focusSink();
                setSel({ row: 0, col: 0, arow: 0, acol: 0, frow: rows - 1, fcol: cols - 1 });
              }}
            />
            <div className="gc-cols" style={{ width: totalW }}>
              {colHeads}
            </div>
          </div>
          <div className="gc-rows" style={{ height: totalH }}>
            {rowHeads}
          </div>
          <div
            className="gc-body"
            ref={bodyRef}
            style={{ width: totalW, height: totalH, backgroundSize: `100% ${ROW_H}px` }}
            onPointerDown={onBodyDown}
            onDoubleClick={onBodyDouble}
          >
            <div className="gc-vlines">
              {Array.from({ length: c1 - c0 + 1 }, (_, i) => (
                <span key={c0 + i} style={{ left: colX[c0 + i + 1] - 1 }} />
              ))}
            </div>
            {cells}
            {!isSingle(sel) && <div className="gc-range" style={range} />}
            <div className="gc-active" style={active} />
            {editing && editing.where === "cell" && (
              <input
                ref={editorRef}
                className="gc-editor"
                aria-label="Cell editor"
                style={{
                  left: colX[editing.col],
                  top: editing.row * ROW_H,
                  width: 1 + Math.min(Math.max(edCellW, editing.value.length * 7.6 + 18), Math.max(edCellW, totalW - colX[editing.col])),
                }}
                value={editing.value}
                onChange={(e) => setEditing({ ...editing, value: e.target.value })}
                onKeyDown={onEditorKey}
                onBlur={(e) => {
                  // Leaving the grid commits (clicking a toolbar button, another pane).
                  const to = e.relatedTarget as Node | null;
                  if (to && (to === barRef.current || to === sinkRef.current)) return;
                  if (editingRef.current?.where === "cell") commit(0, 0);
                }}
              />
            )}
          </div>
        </div>
      </div>
      <span className="gc-sr" aria-live="polite" aria-atomic="true">
        {announce}
      </span>
      <textarea
        ref={sinkRef}
        className="gc-sink"
        aria-label={`Spreadsheet, ${announce}`}
        aria-roledescription="spreadsheet"
        data-testid="grid-sink"
        autoComplete="off"
        spellCheck={false}
        onKeyDown={onKey}
        onChange={(e) => (e.currentTarget.value = "")}
        onCopy={(e) => {
          e.preventDefault();
          copyPending.current = null;
          e.clipboardData.setData("text/plain", copyText());
        }}
        onCut={(e) => {
          e.preventDefault();
          copyPending.current = null;
          e.clipboardData.setData("text/plain", copyText());
          clearRange();
        }}
        onPaste={(e) => {
          e.preventDefault();
          pastePending.current = false;
          pasteText(e.clipboardData.getData("text/plain"));
        }}
      />
    </div>
  );
}

export type { CellChange as Change };
export { a1 as addressOf, parseAddress };
export type { Rect as GridRect };
