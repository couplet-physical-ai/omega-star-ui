// The chrome Customize puts around a page's parts. Sections get a bar (handle, title, rename, move, hide,
// Arrange…); tabs and column headers sit inside buttons, so theirs only shows state: dimmed and "Hidden".
import { useRef, useState, type DragEvent, type ReactNode } from "react";
import { ArrowDown, ArrowUp, Eye, EyeOff, GripVertical, Pencil } from "lucide-react";
import { currentLayout, useLayout } from "../layout/hooks";
import type { LayoutNode } from "../layout/types";
import { ArrangePanel, arrangedChildren } from "./ArrangePanel";
import { useMounted, shownSiblingIds } from "./mounted";
import { dropOp, gesturesFor, moveOp, renameOp, visibilityOp, type Dir } from "./ops";
import { focusedAct, HiddenPill, IconBtn, moveKeys, refocus, RenameField, rowControl, useRefocus } from "./parts";
import { perform } from "./session";
import { useCustomizing } from "./state";
import { findNode, kindOf, nameOf, pageIdOf, parentOf } from "./tree";

export interface ChromeProps {
  /** The node's own address, e.g. `page:inventory.sheet/section:stock`. */
  address: string;
  node: LayoutNode;
  children: ReactNode;
}

/** A section's handle, title, hide and move controls while customizing; just its children otherwise. */
export function SectionChrome({ address, node, children }: ChromeProps): ReactNode {
  const on = useCustomizing();
  const fixed = useLayout().pages[pageIdOf(address)]?.layout === "fixed";
  return on && !fixed ? <SectionEditor address={address} node={node}>{children}</SectionEditor> : children;
}

/** A tab's label while customizing: dimmed with "Hidden" when the layout hides it. Never interactive. */
export function TabChrome({ address, node, children }: ChromeProps): ReactNode {
  const on = useCustomizing();
  return on ? <StateChrome address={address} node={node} kind="tab">{children}</StateChrome> : children;
}

/** A column header's label while customizing (the table's "Arrange…" edits it). Never interactive. */
export function ColumnHeaderChrome({ address, node, children }: ChromeProps): ReactNode {
  const on = useCustomizing();
  return on ? <StateChrome address={address} node={node} kind="column">{children}</StateChrome> : children;
}

function StateChrome({ address, node, kind, children }: ChromeProps & { kind: string }) {
  const layout = useLayout();
  const hidden = !!(node.hidden ?? findNode(layout, address)?.hidden);
  return (
    <span className={`cz-state cz-${kind}`} data-hidden={hidden || undefined} data-cz-address={address}>
      <span className="cz-state-label">{children}</span>
      {hidden && <HiddenPill />}
    </span>
  );
}

/** The section being dragged (by its handle) and the list it belongs to. */
let dragging: { parent: string; id: string; address: string; name: string } | null = null;

function SectionEditor({ address, node, children }: ChromeProps) {
  const layout = useLayout();
  const live = (findNode(layout, address) as LayoutNode | null) ?? node;
  const parent = parentOf(address);
  useMounted(parent, node.id, true);
  const root = useRef<HTMLDivElement>(null);
  useRefocus(root);
  const [renaming, setRenaming] = useState(false);
  const [arranging, setArranging] = useState(false);
  const [drop, setDrop] = useState<"before" | "after" | null>(null);
  const kind = kindOf(live);
  const name = nameOf(live);
  const hidden = !!live.hidden;
  const can = gesturesFor(kind, live);
  const ids = parent === null ? [] : shownSiblingIds(layout, parent);
  const at = ids.indexOf(node.id);

  const move = (dir: Dir, act: string) => {
    const op = parent === null ? null : moveOp(address, shownSiblingIds(currentLayout(), parent), node.id, dir);
    if (!op) return;
    refocus(rowControl(node.id, act));
    perform([op], `Moved ${name} ${dir < 0 ? "up" : "down"}`);
  };
  const toggle = () => {
    refocus(rowControl(node.id, "hide"));
    perform([visibilityOp(address, !hidden)], `${hidden ? "Showed" : "Hid"} ${name}`);
  };
  const rename = (text: string | null) => {
    setRenaming(false);
    const op = text === null ? null : renameOp(address, kind, text);
    refocus(rowControl(node.id, "rename"));
    if (op) perform([op], `Renamed ${name} to ${text!.trim()}`);
  };
  const half = (e: DragEvent) => {
    const r = e.currentTarget.getBoundingClientRect();
    return r.height > 0 && e.clientY > r.top + r.height / 2;
  };
  const dnd = {
    onDragOver: (e: DragEvent) => {
      if (!dragging || dragging.parent !== parent || dragging.id === node.id) return;
      e.preventDefault();
      e.stopPropagation();
      setDrop(half(e) ? "after" : "before");
    },
    onDragLeave: () => setDrop(null),
    onDrop: (e: DragEvent) => {
      const from = dragging;
      setDrop(null);
      if (!from || from.parent !== parent || parent === null) return;
      e.preventDefault();
      e.stopPropagation();
      dragging = null;
      const op = dropOp(from.address, shownSiblingIds(currentLayout(), parent), from.id, node.id, half(e));
      if (op) perform([op], `Moved ${from.name}`);
    },
  };

  return (
    <div ref={root} className="cz-section" data-cz-id={node.id} data-hidden={hidden || undefined} data-drop={drop ?? undefined} {...dnd}>
      <div className="cz-bar" role="toolbar" aria-label={`Section: ${name}`} onKeyDown={can.move ? moveKeys((d) => move(d, focusedAct("handle"))) : undefined}>
        {can.move && (
          <button
            type="button"
            className="cz-handle"
            data-act="handle"
            draggable
            aria-label={`Reorder ${name}`}
            title="Drag to move, or press ↑ / ↓"
            onKeyDown={moveKeys((d) => move(d, "handle"), true)}
            onDragStart={(e) => {
              dragging = parent === null ? null : { parent, id: node.id, address, name };
              e.dataTransfer?.setData("text/plain", node.id);
            }}
            onDragEnd={() => (dragging = null)}
          >
            <GripVertical size={14} aria-hidden />
          </button>
        )}
        {renaming ? <RenameField initial={name} label={`New name for ${name}`} onDone={rename} /> : <span className="cz-name">{name}</span>}
        {hidden && <HiddenPill />}
        <span className="cz-spacer" />
        {arrangedChildren(live).length > 0 && (
          <button type="button" className="btn ghost cz-text-btn" data-act="arrange" aria-haspopup="dialog" aria-label={`Arrange ${name}…`} onClick={() => setArranging(true)}>
            Arrange…
          </button>
        )}
        {can.move && <IconBtn icon={ArrowUp} act="up" label={`Move ${name} up`} disabled={at <= 0} onClick={() => move(-1, "up")} />}
        {can.move && <IconBtn icon={ArrowDown} act="down" label={`Move ${name} down`} disabled={at < 0 || at >= ids.length - 1} onClick={() => move(1, "down")} />}
        {can.rename && <IconBtn icon={Pencil} act="rename" label={`Rename ${name}`} onClick={() => setRenaming(true)} />}
        {can.hide && <IconBtn icon={hidden ? Eye : EyeOff} act="hide" label={hidden ? `Show ${name}` : `Hide ${name}`} onClick={toggle} />}
      </div>
      <div className="cz-body">{children}</div>
      {arranging && <ArrangePanel address={address} onClose={() => setArranging(false)} />}
    </div>
  );
}

