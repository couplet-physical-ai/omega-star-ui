// The virtual list: only the rows in view (plus overscan) are in the DOM, each absolutely placed at
// its offset, so 10k changes scroll like 50. Scrolled down, new changes land above without moving
// what you're reading (anchored by row key) and a pill counts them; at the top they flash in.

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FocusEvent, type MouseEvent, type ReactNode, type RefObject } from "react";
import { ArrowUp } from "lucide-react";
import { flashOf, Row } from "./Row";
import { rowAt, visibleRange, type Flat, type FlatRow } from "./model";

export interface FeedListApi {
  /** Bring a row into view (keyboard selection). */
  reveal(key: string): void;
  toTop(): void;
}

export interface FeedListProps {
  flat: Flat;
  selected: string | null;
  arrived: ReadonlyMap<number, number>;
  now: number;
  /** The clock rows read their time from (changes once a minute). */
  tick: number;
  canOpen(row: FlatRow): boolean;
  onRowClick(row: FlatRow, e: MouseEvent): void;
  onOpen(row: FlatRow): void;
  onToggle(key: string): void;
  onGap(row: FlatRow): void;
  /** Paused with changes waiting: the pill says how many and resumes. */
  waiting?: { n: number; onShow(): void } | null;
  /** The last row ("Load older"), placed by the list. */
  more?: ReactNode;
  onFocus?(e: FocusEvent): void;
  api: RefObject<FeedListApi | null>;
  scroller: RefObject<HTMLDivElement | null>;
  label: string;
  /** Test hook: the viewport height when the DOM has none (jsdom). */
  fallbackHeight?: number;
}

const AT_TOP = 4;

const headSeq = (rows: readonly FlatRow[]) => {
  for (const r of rows) if (r.kind === "event" || r.kind === "child" || r.kind === "run") return r.ev.seq;
  return 0;
};

export function FeedList(p: FeedListProps) {
  const { flat, scroller } = p;
  const [vp, setVp] = useState({ top: 0, h: p.fallbackHeight ?? 800 });
  /** The first row in view and how far into it the viewport starts, so inserts above don't move it. */
  const anchor = useRef<{ key: string; delta: number } | null>(null);
  /** The newest seq on screen when the person scrolled away from the top. */
  const [leftAt, setLeftAt] = useState<number | null>(null);
  const prev = useRef<Flat | null>(null);

  const measure = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    setVp({ top: el.scrollTop, h: el.clientHeight || p.fallbackHeight || 800 });
  }, [scroller, p.fallbackHeight]);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    measure();
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [scroller, measure]);

  const recordAnchor = (top: number, f: Flat) => {
    if (top <= AT_TOP || !f.rows.length) return void (anchor.current = null);
    const lo = rowAt(f.offsets, top);
    anchor.current = { key: f.rows[lo].key, delta: top - f.offsets[lo] };
  };

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    const top = el.scrollTop;
    setVp({ top, h: el.clientHeight || p.fallbackHeight || 800 });
    recordAnchor(top, flat);
    if (top <= AT_TOP) setLeftAt(null);
    else if (leftAt === null) setLeftAt(headSeq(flat.rows));
  };

  // New rows above the anchor: keep the anchored row where it was on screen.
  useLayoutEffect(() => {
    const el = scroller.current;
    const was = prev.current;
    prev.current = flat;
    if (!el || !was || was === flat) return;
    const a = anchor.current;
    if (!a || el.scrollTop <= AT_TOP) return;
    const i = flat.rows.findIndex((r) => r.key === a.key);
    if (i < 0) return;
    const want = flat.offsets[i] + a.delta;
    if (Math.abs(want - el.scrollTop) > 0.5) {
      el.scrollTop = want;
      setVp({ top: want, h: el.clientHeight || p.fallbackHeight || 800 });
    }
  }, [flat, scroller, p.fallbackHeight]);

  const keyIndex = useRef(new Map<string, number>());
  keyIndex.current = new Map(flat.rows.map((r, i) => [r.key, i]));

  p.api.current = {
    reveal: (key) => {
      const el = scroller.current;
      const i = keyIndex.current.get(key);
      if (!el || i === undefined) return;
      const top = flat.offsets[i];
      const bottom = flat.offsets[i + 1];
      const h = el.clientHeight || p.fallbackHeight || 800;
      if (top < el.scrollTop) el.scrollTop = top;
      else if (bottom > el.scrollTop + h) el.scrollTop = bottom - h;
      else return;
      setVp({ top: el.scrollTop, h });
      recordAnchor(el.scrollTop, flat);
    },
    toTop: () => {
      const el = scroller.current;
      if (!el) return;
      el.scrollTo?.({ top: 0, behavior: "smooth" });
      if (!el.scrollTo) el.scrollTop = 0;
      anchor.current = null;
      setLeftAt(null);
    },
  };

  // A deep link's selection (`?sel=`) scrolls into view once its row has arrived (R1 #29).
  const revealed = useRef<string | null>(null);
  useEffect(() => {
    const sel = p.selected;
    if (!sel || revealed.current === sel || !keyIndex.current.has(sel)) return;
    revealed.current = sel;
    p.api.current?.reveal(sel);
  }, [p.selected, flat, p.api]);

  const [first, last] = visibleRange(flat.offsets, vp.top, vp.h, 8);
  const total = flat.offsets[flat.rows.length] ?? 0;
  let unseen = 0;
  if (leftAt !== null)
    for (const r of flat.rows) {
      if (r.kind !== "event" && r.kind !== "run") continue;
      if (r.ev.seq <= leftAt) break;
      unseen++;
    }

  const rows = [];
  for (let i = first; i < last; i++) {
    const row = flat.rows[i];
    const top = flat.offsets[i];
    const height = flat.offsets[i + 1] - top;
    if (row.kind === "more") {
      rows.push(
        <div key={row.key} className="cw-row more" style={{ transform: `translateY(${top}px)`, height }}>
          {p.more}
        </div>,
      );
      continue;
    }
    rows.push(
      <Row
        key={row.key}
        row={row}
        top={top}
        height={height}
        selected={row.key === p.selected}
        flash={flashOf(row, p.arrived, p.now)}
        now={p.now}
        tick={p.tick}
        canOpen={p.canOpen(row)}
        onClick={p.onRowClick}
        onOpen={p.onOpen}
        onToggle={p.onToggle}
        onGap={p.onGap}
      />,
    );
  }

  const active = p.selected && keyIndex.current.has(p.selected) ? `cw-row-${p.selected}` : undefined;
  return (
    <div className="cw-list-wrap">
      {p.waiting ? (
        <button type="button" className="cw-newpill waiting" onClick={p.waiting.onShow} title="Resume and show them (P)">
          <ArrowUp aria-hidden /> {p.waiting.n.toLocaleString("en-US")} new {p.waiting.n === 1 ? "change" : "changes"}
        </button>
      ) : unseen > 0 && (
        <button type="button" className="cw-newpill" onClick={() => p.api.current?.toTop()}>
          <ArrowUp aria-hidden /> {unseen.toLocaleString()} new {unseen === 1 ? "change" : "changes"}
        </button>
      )}
      <div
        className="cw-scroller"
        ref={scroller}
        onScroll={onScroll}
        tabIndex={0}
        role="listbox"
        aria-label={p.label}
        aria-activedescendant={active}
        onFocus={p.onFocus}
      >
        <div className="cw-list" style={{ height: total }}>
          {rows}
        </div>
      </div>
    </div>
  );
}
