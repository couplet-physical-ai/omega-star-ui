// The workbook: cell storage, dependency graph and incremental recalculation.
//
// Cells live in a Map per sheet keyed row * 16384 + col (getRC is a single Map lookup). Each formula cell
// registers its precedents: single references in a global map (sheetId, row, col) -> dependents, and ranges
// in per-sheet column buckets (narrow ranges) or a "wide" list, so a cell that is empty today still notifies
// =SUM(A1:A5000) when it gets a value. A change collects the transitive dependents, orders them with Kahn's
// algorithm, and marks the strongly connected components that remain (cycles) as #CYCLE!; their downstream
// cells then evaluate normally and propagate the error.
import { fromA1, toA1 } from "./a1";
import { evaluateFormula, type EvalHost } from "./evaluate";
import { parseFormula, type Node } from "./parser";
import { STRIDE, type SheetData } from "./range";
import { renameSheetInFormula } from "./shift";
import { err, type Value } from "./types";
import { isFormula, parseLiteral } from "./values";

const SHEET_STRIDE = 2 ** 34; // > MAX_ROWS * STRIDE
const BUCKET_MAX_WIDTH = 64;

interface RangeDep {
  readonly cell: Cell;
  readonly sheet: Sheet;
  readonly r1: number;
  readonly c1: number;
  readonly r2: number;
  readonly c2: number;
}

class Cell {
  readonly sheet: Sheet;
  readonly row: number;
  readonly col: number;
  readonly raw: string;
  readonly formula: boolean;
  /** parsed formula; null for literals and for formulas with a syntax error */
  ast: Node | null = null;
  value: Value = null;
  singles: number[] = [];
  ranges: RangeDep[] = [];
  // scratch state for recalc
  indeg = 0;
  state = 0; // 0 idle, 1 pending, 2 done

  constructor(sheet: Sheet, row: number, col: number, raw: string) {
    this.sheet = sheet;
    this.row = row;
    this.col = col;
    this.raw = raw;
    this.formula = isFormula(raw);
    if (this.formula) {
      this.ast = parseFormula(raw);
      this.value = this.ast ? null : err("#ERROR!");
    } else {
      this.value = parseLiteral(raw);
    }
  }
}

class Sheet implements SheetData {
  name: string;
  readonly id: number;
  readonly cells = new Map<number, Cell>();
  readonly colBuckets = new Map<number, Set<RangeDep>>();
  readonly wide = new Set<RangeDep>();
  private rows = 0;
  private cols = 0;
  private stale = false;

  constructor(name: string, id: number) {
    this.name = name;
    this.id = id;
  }

  usedRows(): number {
    if (this.stale) this.recount();
    return this.rows;
  }

  usedCols(): number {
    if (this.stale) this.recount();
    return this.cols;
  }

  grow(row: number, col: number): void {
    if (this.stale) return;
    if (row >= this.rows) this.rows = row + 1;
    if (col >= this.cols) this.cols = col + 1;
  }

  markStale(): void {
    this.stale = true;
  }

  shrink(row: number, col: number): void {
    if (row >= this.rows - 1 || col >= this.cols - 1) this.stale = true;
  }

  private recount(): void {
    let rows = 0;
    let cols = 0;
    for (const k of this.cells.keys()) {
      const r = Math.floor(k / STRIDE);
      const c = k - r * STRIDE;
      if (r >= rows) rows = r + 1;
      if (c >= cols) cols = c + 1;
    }
    this.rows = rows;
    this.cols = cols;
    this.stale = false;
  }
}

export interface EngineOptions {
  today?: () => Date;
}

export class Engine {
  private readonly sheets = new Map<string, Sheet>(); // lower-cased name -> sheet
  private readonly list: Sheet[] = [];
  private singles = new Map<number, Set<Cell>>();
  private nextId = 1;
  private _version = 0;
  private readonly todayFn: () => Date;
  private readonly host: EvalHost;
  private cacheName: string | null = null;
  private cacheSheet: Sheet | undefined;

  constructor(opts?: EngineOptions) {
    this.todayFn = opts?.today ?? (() => new Date());
    this.host = {
      resolveSheet: (name) => this.sheets.get(name.toLowerCase()),
      today: () => this.todayFn(),
    };
  }

  get version(): number {
    return this._version;
  }

  // ---- sheets ----

  addSheet(name: string): void {
    if (!name || this.sheets.has(name.toLowerCase())) return;
    const s = new Sheet(name, this.nextId++);
    this.sheets.set(name.toLowerCase(), s);
    this.list.push(s);
    this._version++;
    this.rebuildAll();
  }

  removeSheet(name: string): void {
    const s = this.sheets.get(name.toLowerCase());
    if (!s) return;
    this.sheets.delete(name.toLowerCase());
    this.list.splice(this.list.indexOf(s), 1);
    this._version++;
    this.rebuildAll();
  }

  renameSheet(from: string, to: string): Array<{ sheet: string; a1: string; raw: string }> {
    const s = this.sheets.get(from.toLowerCase());
    if (!s || !to) return [];
    const clash = this.sheets.get(to.toLowerCase());
    if (clash && clash !== s) return [];
    const changed: Array<{ sheet: string; a1: string; raw: string }> = [];
    for (const sh of this.list) {
      const rewrites: Cell[] = [];
      for (const cell of sh.cells.values()) {
        if (!cell.formula) continue;
        const raw = renameSheetInFormula(cell.raw, from, to);
        if (raw !== cell.raw) rewrites.push(new Cell(sh, cell.row, cell.col, raw));
      }
      for (const c of rewrites) {
        sh.cells.set(c.row * STRIDE + c.col, c);
        changed.push({ sheet: sh === s ? to : sh.name, a1: toA1(c.row, c.col), raw: c.raw });
      }
    }
    this.sheets.delete(from.toLowerCase());
    s.name = to;
    this.sheets.set(to.toLowerCase(), s);
    this._version++;
    this.rebuildAll();
    return changed;
  }

  sheetNames(): string[] {
    return this.list.map((s) => s.name);
  }

  // ---- mutation ----

  load(sheet: string, cells: Record<string, string>): void {
    const s = this.ensureSheet(sheet);
    if (!s) return;
    const seeds: Array<[Sheet, number]> = [];
    for (const [key, cell] of s.cells) {
      this.unregister(cell);
      seeds.push([s, key]);
    }
    s.cells.clear();
    s.markStale();
    for (const a1 of Object.keys(cells)) {
      const p = fromA1(a1);
      if (!p) continue;
      const k = this.write(s, p.row, p.col, cells[a1]);
      seeds.push([s, k]);
    }
    this._version++;
    this.recalc(seeds);
  }

  set(sheet: string, a1: string, raw: string): void {
    this.setMany(sheet, [[a1, raw]]);
  }

  setMany(sheet: string, entries: Array<[a1: string, raw: string]>): void {
    const s = this.ensureSheet(sheet);
    if (!s) return;
    const seeds: Array<[Sheet, number]> = [];
    for (const [a1, raw] of entries) {
      const p = fromA1(a1);
      if (!p) continue;
      seeds.push([s, this.write(s, p.row, p.col, raw ?? "")]);
    }
    this._version++;
    this.recalc(seeds);
  }

  // ---- reads ----

  get(sheet: string, a1: string): Value {
    const p = fromA1(a1);
    return p ? this.getRC(sheet, p.row, p.col) : null;
  }

  getRC(sheet: string, row: number, col: number): Value {
    const s = this.lookup(sheet);
    if (!s) return null;
    const c = s.cells.get(row * STRIDE + col);
    return c ? c.value : null;
  }

  raw(sheet: string, a1: string): string {
    const p = fromA1(a1);
    return p ? this.rawRC(sheet, p.row, p.col) : "";
  }

  rawRC(sheet: string, row: number, col: number): string {
    const s = this.lookup(sheet);
    if (!s) return "";
    const c = s.cells.get(row * STRIDE + col);
    return c ? c.raw : "";
  }

  bounds(sheet: string): { rows: number; cols: number } {
    const s = this.lookup(sheet);
    if (!s) return { rows: 0, cols: 0 };
    return { rows: s.usedRows(), cols: s.usedCols() };
  }

  // ---- internals ----

  private lookup(name: string): Sheet | undefined {
    if (name === this.cacheName) return this.cacheSheet;
    const s = this.sheets.get(name.toLowerCase());
    this.cacheName = name;
    this.cacheSheet = s;
    return s;
  }

  private ensureSheet(name: string): Sheet | undefined {
    let s = this.sheets.get(name.toLowerCase());
    if (!s) {
      this.addSheet(name);
      s = this.sheets.get(name.toLowerCase());
    }
    return s;
  }

  /** Replaces the cell at (row, col); returns its key. Does not recalc. */
  private write(s: Sheet, row: number, col: number, raw: string): number {
    const key = row * STRIDE + col;
    const old = s.cells.get(key);
    if (old) {
      this.unregister(old);
      s.cells.delete(key);
    }
    if (raw === "") {
      if (old) s.shrink(row, col);
      return key;
    }
    const cell = new Cell(s, row, col, raw);
    s.cells.set(key, cell);
    s.grow(row, col);
    this.register(cell);
    return key;
  }

  private register(cell: Cell): void {
    if (!cell.ast) return;
    const walk = (n: Node): void => {
      switch (n.t) {
        case "ref": {
          const sh = n.sheet === null ? cell.sheet : this.sheets.get(n.sheet.toLowerCase());
          if (!sh) return;
          const g = sh.id * SHEET_STRIDE + n.row * STRIDE + n.col;
          let set = this.singles.get(g);
          if (!set) this.singles.set(g, (set = new Set()));
          set.add(cell);
          cell.singles.push(g);
          return;
        }
        case "range": {
          const sh = n.sheet === null ? cell.sheet : this.sheets.get(n.sheet.toLowerCase());
          if (!sh) return;
          const rd: RangeDep = { cell, sheet: sh, r1: n.r1, c1: n.c1, r2: n.r2, c2: n.c2 };
          if (n.c2 - n.c1 + 1 <= BUCKET_MAX_WIDTH) {
            for (let c = n.c1; c <= n.c2; c++) {
              let b = sh.colBuckets.get(c);
              if (!b) sh.colBuckets.set(c, (b = new Set()));
              b.add(rd);
            }
          } else sh.wide.add(rd);
          cell.ranges.push(rd);
          return;
        }
        case "neg":
        case "pct":
          walk(n.e);
          return;
        case "bin":
          walk(n.l);
          walk(n.r);
          return;
        case "call":
          for (const a of n.args) walk(a);
          return;
        default:
          return;
      }
    };
    walk(cell.ast);
  }

  private unregister(cell: Cell): void {
    for (const g of cell.singles) {
      const set = this.singles.get(g);
      if (!set) continue;
      set.delete(cell);
      if (set.size === 0) this.singles.delete(g);
    }
    for (const rd of cell.ranges) {
      const sh = rd.sheet;
      if (rd.c2 - rd.c1 + 1 <= BUCKET_MAX_WIDTH) {
        for (let c = rd.c1; c <= rd.c2; c++) {
          const b = sh.colBuckets.get(c);
          if (!b) continue;
          b.delete(rd);
          if (b.size === 0) sh.colBuckets.delete(c);
        }
      } else sh.wide.delete(rd);
    }
    cell.singles = [];
    cell.ranges = [];
  }

  /** Calls `visit` for every formula cell that reads (sheet, row, col). */
  private dependentsAt(sheet: Sheet, row: number, col: number, visit: (c: Cell) => void): void {
    const set = this.singles.get(sheet.id * SHEET_STRIDE + row * STRIDE + col);
    if (set) for (const c of set) visit(c);
    const b = sheet.colBuckets.get(col);
    if (b) for (const rd of b) if (row >= rd.r1 && row <= rd.r2) visit(rd.cell);
    if (sheet.wide.size) {
      for (const rd of sheet.wide) {
        if (row >= rd.r1 && row <= rd.r2 && col >= rd.c1 && col <= rd.c2) visit(rd.cell);
      }
    }
  }

  /** Re-resolves every formula's precedents (after sheets were added/removed/renamed) and recalcs everything. */
  private rebuildAll(): void {
    this.cacheName = null;
    this.cacheSheet = undefined;
    this.singles = new Map();
    const seeds: Array<[Sheet, number]> = [];
    for (const s of this.list) {
      s.colBuckets.clear();
      s.wide.clear();
    }
    for (const s of this.list) {
      for (const [k, cell] of s.cells) {
        if (!cell.formula) continue;
        cell.singles = [];
        cell.ranges = [];
        this.register(cell);
        seeds.push([s, k]);
      }
    }
    this.recalc(seeds);
  }

  private evaluate(c: Cell): void {
    c.value = c.ast ? evaluateFormula(c.ast, this.host, c.sheet) : err("#ERROR!");
  }

  /** Recomputes the formula cells at / downstream of the seed positions, in dependency order. */
  private recalc(seeds: Array<[Sheet, number]>): void {
    const dirty: Cell[] = [];
    const succ = new Map<Cell, Cell[]>();
    const mark = (c: Cell) => {
      if (c.state === 0) {
        c.state = 1;
        dirty.push(c);
      }
    };
    for (const [s, k] of seeds) {
      const cell = s.cells.get(k);
      if (cell && cell.formula) mark(cell);
      else {
        const row = Math.floor(k / STRIDE);
        this.dependentsAt(s, row, k - row * STRIDE, mark);
      }
    }
    for (let i = 0; i < dirty.length; i++) {
      const c = dirty[i];
      let list: Cell[] | undefined;
      this.dependentsAt(c.sheet, c.row, c.col, (d) => {
        (list ??= []).push(d);
        mark(d);
      });
      if (list) succ.set(c, list);
    }
    if (dirty.length === 0) return;

    for (const c of dirty) c.indeg = 0;
    for (const list of succ.values()) for (const d of list) d.indeg++;

    const queue: Cell[] = [];
    for (const c of dirty) if (c.indeg === 0) queue.push(c);
    let done = 0;
    const drain = () => {
      while (queue.length) {
        const c = queue.pop()!;
        this.evaluate(c);
        c.state = 2;
        done++;
        const list = succ.get(c);
        if (list) for (const d of list) if (d.state === 1 && --d.indeg === 0) queue.push(d);
      }
    };
    drain();

    if (done < dirty.length) {
      const remaining = dirty.filter((c) => c.state === 1);
      const cyclic = findCycles(remaining, succ);
      const cycleErr = err("#CYCLE!");
      for (const c of cyclic) {
        c.value = cycleErr;
        c.state = 2;
        done++;
      }
      for (const c of cyclic) {
        const list = succ.get(c);
        if (list) for (const d of list) if (d.state === 1 && --d.indeg === 0) queue.push(d);
      }
      drain();
      // Defensive: anything still pending (should not happen) is part of a cycle.
      for (const c of dirty) if (c.state === 1) c.value = cycleErr;
    }
    for (const c of dirty) c.state = 0;
  }
}

/** Iterative Tarjan over the pending cells; returns the members of every cycle (SCC > 1 or self-loop). */
function findCycles(nodes: Cell[], succ: Map<Cell, Cell[]>): Cell[] {
  let counter = 0;
  const index = new Map<Cell, number>();
  const low = new Map<Cell, number>();
  const onStack = new Set<Cell>();
  const stack: Cell[] = [];
  const out: Cell[] = [];
  const EMPTY: Cell[] = [];
  const open = (v: Cell) => {
    index.set(v, counter);
    low.set(v, counter);
    counter++;
    stack.push(v);
    onStack.add(v);
  };
  for (const root of nodes) {
    if (index.has(root)) continue;
    open(root);
    const work: Array<[Cell, number]> = [[root, 0]];
    while (work.length) {
      const top = work[work.length - 1];
      const v = top[0];
      const next = succ.get(v) ?? EMPTY;
      if (top[1] < next.length) {
        const w = next[top[1]++];
        if (w.state !== 1) continue;
        if (!index.has(w)) {
          open(w);
          work.push([w, 0]);
        } else if (onStack.has(w)) {
          low.set(v, Math.min(low.get(v)!, index.get(w)!));
        }
        continue;
      }
      work.pop();
      if (work.length) {
        const p = work[work.length - 1][0];
        low.set(p, Math.min(low.get(p)!, low.get(v)!));
      }
      if (low.get(v) === index.get(v)) {
        const comp: Cell[] = [];
        let w: Cell;
        do {
          w = stack.pop()!;
          onStack.delete(w);
          comp.push(w);
        } while (w !== v);
        if (comp.length > 1 || next.includes(v)) out.push(...comp);
      }
    }
  }
  return out;
}
