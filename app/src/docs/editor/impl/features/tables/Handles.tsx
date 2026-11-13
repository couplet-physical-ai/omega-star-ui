// Hover handles: a grip on the top edge of the hovered column and the left edge of the hovered row (fixed
// layer, no layout shift). Click selects the row/column and opens its menu; drag moves it.
import { useCallback, useEffect, useId, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import { createPortal } from "react-dom";
import type { Editor } from "@tiptap/core";
import type { EditorView } from "@tiptap/pm/view";
import { TableMap } from "@tiptap/pm/tables";
import { GripHorizontal, GripVertical } from "lucide-react";
import { MenuList } from "../../../ui/MenuList";
import { Popover } from "../../../ui/Popover";
import { colActions, rowActions, type TableAction } from "./actions";
import { Swatches } from "./controls";
import { snapOf } from "./useTable";
import { focusSoon } from "./focus";
import type { Axis } from "./model";

interface Spot {
  tablePos: number;
  row: number;
  col: number;
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Span {
  a: number;
  b: number;
}

interface Geo {
  col: Box;
  row: Box;
  /** Every row's top/bottom and every column's left/right, for drag targets and the drop line. */
  rows: Span[];
  cols: Span[];
  table: DOMRect;
}

const HIDE_MS = 220;
const DRAG_PX = 4;

/** The hovered cell as (table position, row, column). */
function spotOf(view: EditorView, cell: Element): Spot | null {
  const $pos = view.state.doc.resolve(view.posAtDOM(cell, 0));
  for (let d = $pos.depth; d > 1; d -= 1) {
    const role = $pos.node(d).type.spec.tableRole;
    if (role !== "cell" && role !== "header_cell") continue;
    const table = $pos.node(d - 2);
    const start = $pos.start(d - 2);
    const rect = TableMap.get(table).findCell($pos.before(d) - start);
    return { tablePos: start - 1, row: rect.top, col: rect.left };
  }
  return null;
}

function cellEl(view: EditorView, tablePos: number, map: TableMap, row: number, col: number): HTMLElement | null {
  return view.nodeDOM(tablePos + 1 + map.map[row * map.width + col]) as HTMLElement | null;
}

/** A cell that covers exactly this column (else any covering cell). */
function columnCell(view: EditorView, s: Spot, map: TableMap): HTMLElement | null {
  for (let r = 0; r < map.height; r += 1) {
    const rect = map.findCell(map.map[r * map.width + s.col]);
    if (rect.right - rect.left === 1) return cellEl(view, s.tablePos, map, r, s.col);
  }
  return cellEl(view, s.tablePos, map, s.row, s.col);
}

function geometry(view: EditorView, s: Spot): Geo | null {
  const node = view.state.doc.nodeAt(s.tablePos);
  if (!node || node.type.spec.tableRole !== "table") return null;
  const map = TableMap.get(node);
  const tableEl = (view.nodeDOM(s.tablePos) as HTMLElement | null)?.querySelector(":scope > table") as HTMLTableElement | null;
  if (!tableEl || s.row >= map.height || s.col >= map.width) return null;
  const t = tableEl.getBoundingClientRect();
  const c = columnCell(view, s, map)?.getBoundingClientRect();
  const r = tableEl.rows[s.row]?.getBoundingClientRect();
  if (!c || !r) return null;
  const rows = [...tableEl.rows].map((tr) => {
    const b = tr.getBoundingClientRect();
    return { a: b.top, b: b.bottom };
  });
  const cols = Array.from({ length: map.width }, (_, i) => {
    const b = columnCell(view, { ...s, col: i }, map)?.getBoundingClientRect();
    return { a: b?.left ?? 0, b: b?.right ?? 0 };
  });
  return { col: { x: c.left, y: t.top, w: c.width, h: 0 }, row: { x: t.left, y: r.top, w: 0, h: r.height }, rows, cols, table: t };
}

/** The row/column whose span is closest to `v`. */
const nearest = (spans: Span[], v: number) => {
  const d = (s: Span) => (v < s.a ? s.a - v : v > s.b ? v - s.b : 0);
  return spans.reduce((best, s, i) => (d(s) < d(spans[best]) ? i : best), 0);
};

interface MenuState {
  axis: Axis;
  el: HTMLElement;
}

interface Drag {
  axis: Axis;
  from: number;
  x: number;
  y: number;
  to: number | null;
}

function useHover(editor: Editor, pinned: boolean) {
  const [spot, setSpot] = useState<Spot | null>(null);
  const timer = useRef(0);
  const pin = useRef(pinned);
  pin.current = pinned;
  const hold = useCallback(() => window.clearTimeout(timer.current), []);
  const release = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => !pin.current && setSpot(null), HIDE_MS);
  }, []);
  useEffect(() => {
    const dom = editor.view.dom;
    const onMove = (e: PointerEvent) => {
      if (pin.current) return;
      const cell = editor.isEditable ? (e.target as Element).closest?.("td, th") : null;
      const s = cell && dom.contains(cell) ? spotOf(editor.view, cell) : null;
      if (!s) return release();
      hold();
      setSpot((p) => (p && p.tablePos === s.tablePos && p.row === s.row && p.col === s.col ? p : s));
    };
    const onKey = () => !pin.current && setSpot(null);
    dom.addEventListener("pointermove", onMove, { passive: true });
    dom.addEventListener("pointerleave", release);
    dom.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(timer.current);
      dom.removeEventListener("pointermove", onMove);
      dom.removeEventListener("pointerleave", release);
      dom.removeEventListener("keydown", onKey);
    };
  }, [editor, hold, release]);
  return { spot, hold, release };
}

/** Re-render on scroll, resize and document changes while something is shown (positions are read live). */
function useLiveLayout(editor: Editor, on: boolean) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!on) return;
    let frame = 0;
    const bump = () => {
      if (!frame) frame = requestAnimationFrame(() => ((frame = 0), setTick((t) => t + 1)));
    };
    window.addEventListener("scroll", bump, { capture: true, passive: true });
    window.addEventListener("resize", bump, { passive: true });
    editor.on("transaction", bump);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", bump, { capture: true });
      window.removeEventListener("resize", bump);
      editor.off("transaction", bump);
    };
  }, [editor, on]);
}

export function TableHandles({ editor }: { editor: Editor }) {
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [active, setActive] = useState(0);
  const { spot, hold, release } = useHover(editor, !!menu || !!drag);
  useLiveLayout(editor, !!spot);
  const popId = useId();
  useEffect(() => {
    if (!menu) return;
    return focusSoon(() => document.getElementById(popId)?.querySelector<HTMLElement>('[role="menu"] [tabindex="0"]'));
  }, [menu, popId]);
  const geo = spot ? geometry(editor.view, spot) : null;
  if (!spot || !geo) return null;

  const select = (axis: Axis) => editor.chain().focus(undefined, { scrollIntoView: false }).osTableSelectLine(axis, axis === "row" ? spot.row : spot.col, spot.tablePos).run();
  const down = (axis: Axis) => (e: RPointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // A pointer that is no longer active cannot be captured; the drag still works over the grip.
    }
    setDrag({ axis, from: axis === "row" ? spot.row : spot.col, x: e.clientX, y: e.clientY, to: null });
  };
  const move = (e: RPointerEvent<HTMLButtonElement>) => {
    if (!drag) return;
    const far = Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y) > DRAG_PX;
    if (!far && drag.to === null) return;
    const at = drag.axis === "row" ? nearest(geo.rows, e.clientY) : nearest(geo.cols, e.clientX);
    const to = at === drag.from || editor.can().osTableMoveLine(drag.axis, drag.from, at, spot.tablePos) ? at : drag.from;
    if (to !== drag.to) setDrag({ ...drag, to });
  };
  const up = (e: RPointerEvent<HTMLButtonElement>) => {
    const d = drag;
    setDrag(null);
    if (!d) return;
    if (d.to === null) {
      select(d.axis);
      setActive(0);
      setMenu({ axis: d.axis, el: e.currentTarget });
    } else if (d.to !== d.from) {
      editor.chain().focus(undefined, { scrollIntoView: false }).osTableSelectLine(d.axis, d.from, spot.tablePos).osTableMoveLine(d.axis, d.from, d.to, spot.tablePos).run();
      release();
    }
  };
  const snap = menu ? snapOf(editor.state) : null;
  const items: TableAction[] = snap ? (menu!.axis === "row" ? rowActions(snap) : colActions(snap)) : [];
  const handle = (axis: Axis) => {
    const b = axis === "row" ? geo.row : geo.col;
    const pos = axis === "row" ? { left: b.x - 7, top: b.y + b.h / 2 - 12 } : { left: b.x + b.w / 2 - 12, top: b.y - 7 };
    const open = menu?.axis === axis;
    const label = axis === "row" ? `Row ${spot.row + 1} options` : `Column ${spot.col + 1} options`;
    return (
      <button
        type="button"
        className={`os-tbl-grip os-tbl-grip--${axis}`}
        style={pos}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        title={`${label}. Drag to move.`}
        tabIndex={-1}
        data-os-editor-layer=""
        onPointerEnter={hold}
        onPointerLeave={() => !menu && !drag && release()}
        onPointerDown={down(axis)}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={() => setDrag(null)}
      >
        {axis === "row" ? <GripVertical size={12} /> : <GripHorizontal size={12} />}
      </button>
    );
  };
  const line = drag?.to != null && drag.to !== drag.from ? dropLine(geo, drag) : null;
  return createPortal(
    <>
      {handle("col")}
      {handle("row")}
      {line ? <div className={`os-tbl-drop os-tbl-drop--${drag!.axis}`} style={line} aria-hidden="true" data-os-editor-layer="" /> : null}
      <Popover
        open={!!menu}
        anchor={menu?.el ?? null}
        placement={menu?.axis === "row" ? "right-start" : "bottom-start"}
        fitHeight
        id={popId}
        label={menu?.axis === "row" ? "Row" : "Column"}
        onClose={(why) => {
          setMenu(null);
          release();
          if (why === "escape") editor.commands.focus();
        }}
      >
        <MenuList
          focusable
          label={menu?.axis === "row" ? "Row" : "Column"}
          items={items}
          active={active}
          onActive={setActive}
          onPick={(it) => {
            (it as TableAction).run(editor);
            if (!(it as TableAction).keepOpen) setMenu(null);
          }}
        />
        <div className="os-menu-group">Cell background</div>
        <Swatches
          editor={editor}
          value={snap?.background ?? null}
          onPick={(t) => {
            editor.chain().focus(undefined, { scrollIntoView: false }).osTableSetBackground(t).run();
            setMenu(null);
          }}
        />
      </Popover>
    </>,
    document.body,
  );
}

/** Where the drop indicator goes: the edge of the target row/column that the dragged one lands against. */
function dropLine(geo: Geo, d: Drag): { left: number; top: number; width?: number; height?: number } {
  const t = geo.table;
  const after = d.to! > d.from;
  const span = (d.axis === "row" ? geo.rows : geo.cols)[d.to!];
  const at = (after ? span.b : span.a) - 1;
  return d.axis === "row" ? { left: t.left, top: at, width: t.width } : { left: at, top: t.top, height: t.height };
}
