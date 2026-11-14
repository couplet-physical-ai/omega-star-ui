// The floating table toolbar: above the table, or beside the caret's row when the table top is scrolled away,
// so it never covers the row being edited. Mod-Alt-T focuses it; arrows move, Esc returns to the cell.
import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import type { Editor } from "@tiptap/core";
import type { VirtualElement } from "@floating-ui/dom";
import {
  AlignHorizontalSpaceAround, ArrowDownAZ, Columns3, ListOrdered, MoveHorizontal, PaintBucket, PanelLeft, PanelTop, RectangleHorizontal, Rows3,
  StretchHorizontal, TableCellsMerge, TableCellsSplit, Trash2,
} from "lucide-react";
import { Popover } from "../../../ui/Popover";
import { keyLabel } from "../../../ui/keys";
import type { TableLayout } from "../../../../schema/types";
import { colActions, rowActions, sortActions, tick, type TableAction } from "./actions";
import { Btn, MenuBtn, Swatches } from "./controls";
import { TipLayer } from "./Tip";
import { busOf } from "./bus";
import type { TableSnap } from "./useTable";

const ICON = 16;
const BAR_H = 36;
const GAP = 8;

const scrollParents = new WeakMap<Element, Element | null>();

function scrollParent(el: Element): Element | null {
  if (scrollParents.has(el)) return scrollParents.get(el)!;
  let p = el.parentElement;
  while (p && !/(auto|scroll)/.test(getComputedStyle(p).overflowY)) p = p.parentElement;
  scrollParents.set(el, p);
  return p;
}

/** The highest y the bar may occupy: below the scroll container's top and a sticky toolbar slot. */
function safeTop(wrapper: HTMLElement): number {
  const sp = scrollParent(wrapper);
  const slot = wrapper.closest(".os-doc-host")?.querySelector(":scope > .os-toolbar-slot");
  return Math.max(sp?.getBoundingClientRect().top ?? 0, slot?.getBoundingClientRect().bottom ?? 0);
}

function caretRow(editor: Editor): Element | null {
  const { node } = editor.view.domAtPos(editor.state.selection.head);
  const el = node instanceof Element ? node : node.parentElement;
  return el?.closest("tr") ?? null;
}

/** Where the bar's bottom edge sits: over the table, else over the caret row, else just under it. */
function barAnchor(editor: Editor, wrapper: HTMLElement): DOMRect {
  const t = (wrapper.querySelector(":scope > table") ?? wrapper).getBoundingClientRect();
  const safe = safeTop(wrapper) + 4;
  if (t.top - GAP - BAR_H >= safe) return t;
  const row = caretRow(editor)?.getBoundingClientRect();
  if (!row) return t;
  if (row.top - GAP - BAR_H >= safe) return new DOMRect(t.left, row.top, t.width, row.height);
  return new DOMRect(t.left, row.bottom + 2 * GAP + BAR_H, t.width, 0);
}

/** The current cell colour as a dot under the bucket icon (read from the doc palette). */
function tokenDot(editor: Editor, token: string | null): CSSProperties | undefined {
  if (!token) return undefined;
  const doc = editor.view.dom.closest(".os-doc") ?? editor.view.dom;
  return { "--tbl-dot": getComputedStyle(doc).getPropertyValue(`--doc-c-${token}`) } as CSSProperties;
}

const LAYOUTS: { key: TableLayout; label: string; icon: typeof RectangleHorizontal }[] = [
  { key: "default", label: "Text width", icon: RectangleHorizontal },
  { key: "wide", label: "Wide", icon: StretchHorizontal },
  { key: "full", label: "Full width", icon: MoveHorizontal },
];

function layoutItems(s: TableSnap): TableAction[] {
  return LAYOUTS.map(({ key, label, icon: I }) => ({
    key,
    label,
    icon: <I size={ICON} />,
    checked: s.layout === key,
    hint: tick(s.layout === key),
    run: (ed: Editor) => void ed.chain().focus(undefined, { scrollIntoView: false }).osTableSetLayout(key).run(),
  }));
}

function onBarKey(e: KeyboardEvent<HTMLDivElement>, editor: Editor) {
  const all = [...e.currentTarget.querySelectorAll<HTMLElement>("button.os-ib")];
  const i = all.indexOf(document.activeElement as HTMLElement);
  const next = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: all.length - 1 }[e.key];
  if (e.key === "Escape") {
    e.preventDefault();
    editor.commands.focus();
  } else if (next !== undefined && i >= 0) {
    e.preventDefault();
    all[(next + all.length) % all.length]?.focus();
  }
}

export interface ToolbarProps {
  editor: Editor;
  snap: TableSnap;
  show: boolean;
}

export function TableToolbar({ editor, snap, show }: ToolbarProps) {
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const wrapper = editor.view.nodeDOM(snap.pos) as HTMLElement | null;
  const pos = useRef(snap.pos);
  pos.current = snap.pos;
  const anchor = useMemo<VirtualElement | null>(() => {
    if (!wrapper) return null;
    const live = () => (wrapper.isConnected ? wrapper : ((editor.view.nodeDOM(pos.current) as HTMLElement | null) ?? wrapper));
    return { contextElement: wrapper, getBoundingClientRect: () => barAnchor(editor, live()) };
  }, [wrapper, editor]);
  const focusSeen = useRef(busOf(editor).focusBar);
  const focusBar = busOf(editor).focusBar;
  useEffect(() => {
    if (focusBar === focusSeen.current) return;
    focusSeen.current = focusBar;
    root?.querySelector<HTMLElement>("button.os-ib:not([aria-disabled])")?.focus();
  }, [focusBar, root]);
  // Keyboard users stay in the bar; a click (which never took focus) keeps the editor focused anyway.
  const run = (fn: (c: ReturnType<Editor["chain"]>) => ReturnType<Editor["chain"]>) => () => {
    const inBar = !!root?.contains(document.activeElement);
    void fn(inBar ? editor.chain() : editor.chain().focus(undefined, { scrollIntoView: false })).run();
  };
  const L = LAYOUTS.find((l) => l.key === snap.layout) ?? LAYOUTS[0];
  return (
    <Popover open={show && !!anchor} anchor={anchor} placement="top-start" gap={GAP} className="os-tbl-bar" bar>
      <div ref={setRoot} className="os-tb os-tbl-tb" role="toolbar" aria-label={`Table tools (${keyLabel("Mod-Alt-o")})`} onKeyDown={(e) => onBarKey(e, editor)}>
        <Btn label="Header row" icon={<PanelTop size={ICON} />} pressed={snap.headerRow} onRun={run((c) => c.toggleHeaderRow())} />
        <Btn label="Header column" icon={<PanelLeft size={ICON} />} pressed={snap.headerCol} onRun={run((c) => c.toggleHeaderColumn())} />
        <Btn label="Numbered rows" icon={<ListOrdered size={ICON} />} pressed={snap.numbered} onRun={run((c) => c.osTableToggleNumbered())} />
        <span className="os-tb-sep" aria-hidden="true" />
        <MenuBtn label={`Layout: ${L.label}`} icon={<L.icon size={ICON} />} editor={editor} items={layoutItems(snap)} disabled={!snap.topLevel} />
        <MenuBtn
          label="Cell background"
          editor={editor}
          icon={
            <span className="os-tbl-bg-icon" style={tokenDot(editor, snap.background)}>
              <PaintBucket size={ICON} />
            </span>
          }
          render={(close) => (
            <Swatches
              autoFocus
              editor={editor}
              value={snap.background}
              onPick={(t) => {
                close();
                run((c) => c.osTableSetBackground(t))();
              }}
            />
          )}
        />
        <span className="os-tb-sep" aria-hidden="true" />
        <Btn label="Merge cells" icon={<TableCellsMerge size={ICON} />} disabled={!snap.canMerge} onRun={run((c) => c.mergeCells())} />
        <Btn label="Split cell" icon={<TableCellsSplit size={ICON} />} disabled={!snap.canSplit} onRun={run((c) => c.splitCell())} />
        <span className="os-tb-sep" aria-hidden="true" />
        <MenuBtn label="Row" icon={<Rows3 size={ICON} />} editor={editor} items={rowActions(snap)} />
        <MenuBtn label="Column" icon={<Columns3 size={ICON} />} editor={editor} items={colActions(snap)} />
        <MenuBtn label="Sort by this column" icon={<ArrowDownAZ size={ICON} />} editor={editor} items={sortActions(snap)} />
        <Btn label="Distribute columns evenly" icon={<AlignHorizontalSpaceAround size={ICON} />} onRun={run((c) => c.osTableDistribute())} />
        <span className="os-tb-sep" aria-hidden="true" />
        <Btn label="Delete table" className="os-tbl-danger" icon={<Trash2 size={ICON} />} onRun={run((c) => c.deleteTable())} />
      </div>
      <TipLayer root={root} />
    </Popover>
  );
}
