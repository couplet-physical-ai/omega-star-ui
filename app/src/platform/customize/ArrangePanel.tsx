// "Arrange…" (also §6.5's "Columns…"): a section's tabs, columns and fields in a keyboard-friendly list. Tabs
// and columns hide, rename and move; fields only hide, and required fields can't.
import { useRef, useState } from "react";
import { ArrowDown, ArrowUp, Eye, EyeOff, Pencil } from "lucide-react";
import { Button, Dialog } from "@exowatt/omegastar-ui";
import { listedWhenHidden, useLayout } from "../layout/hooks";
import type { LayoutNode } from "../layout/types";
import { gesturesFor, isRequired, moveOp, renameOp, visibilityOp, type Dir } from "./ops";
import { focusedAct, HiddenPill, IconBtn, moveKeys, refocus, RenameField, rowControl, useRefocus } from "./parts";
import { perform } from "./session";
import { childAddress, findNode, kindOf, nameOf } from "./tree";

const ARRANGED: ReadonlySet<string> = new Set(["tab", "column", "field"]);
const KIND_WORD: Record<string, string> = { tab: "Tab", column: "Column", field: "Field" };
const GROUP_WORD: Record<string, string> = { tab: "tabs", column: "columns", field: "fields" };

/** The children "Arrange…" lists: tabs, columns and fields (nested sections carry their own chrome), never locked ones. */
export const arrangedChildren = (node: LayoutNode): LayoutNode[] => (node.children ?? []).filter((c) => ARRANGED.has(kindOf(c)) && (!c.hidden || listedWhenHidden(c)));

/** "columns", "tabs and fields": what the panel holds, in words. */
export function arrangedWords(nodes: readonly LayoutNode[]): string {
  const kinds = [...new Set(nodes.map(kindOf))].map((k) => GROUP_WORD[k] ?? k);
  return kinds.length > 1 ? `${kinds.slice(0, -1).join(", ")} and ${kinds.at(-1)}` : (kinds[0] ?? "parts");
}

export function ArrangePanel({ address, onClose }: { address: string; onClose(): void }) {
  const layout = useLayout();
  const node = findNode(layout, address) as LayoutNode | null;
  const kids = node ? arrangedChildren(node) : [];
  const name = node ? nameOf(node) : "";
  const list = useRef<HTMLUListElement>(null);
  useRefocus(list);
  const words = arrangedWords(kids);
  return (
    <Dialog open title={`Arrange ${name}`} onClose={onClose} className="cz-arrange" footer={<Button onClick={onClose}>Done</Button>}>
      <p className="cz-hint">Hide, rename or reorder its {words}. Alt+↑ / Alt+↓ moves the row you're on.</p>
      <ul ref={list} className="cz-rows" aria-label={`${name}: ${words}`}>
        {kids.map((c) => (
          <ArrangeRow key={c.id} parent={address} node={c} ids={kids.filter((k) => kindOf(k) === kindOf(c)).map((k) => k.id)} />
        ))}
      </ul>
    </Dialog>
  );
}

function ArrangeRow({ parent, node, ids }: { parent: string; node: LayoutNode; ids: string[] }) {
  const [renaming, setRenaming] = useState(false);
  const kind = kindOf(node);
  const address = childAddress(parent, kind, node.id);
  const can = gesturesFor(kind, node);
  const name = nameOf(node);
  const hidden = !!node.hidden;
  const at = ids.indexOf(node.id);
  const move = (dir: Dir, act: string) => {
    const op = moveOp(address, ids, node.id, dir);
    if (!op) return;
    refocus(rowControl(node.id, act));
    perform([op], `Moved ${name} ${dir < 0 ? "up" : "down"}`);
  };
  const rename = (text: string | null) => {
    setRenaming(false);
    refocus(rowControl(node.id, "rename"));
    const op = text === null ? null : renameOp(address, kind, text);
    if (op) perform([op], `Renamed ${name} to ${text!.trim()}`);
  };
  const toggle = () => {
    refocus(rowControl(node.id, "hide"));
    perform([visibilityOp(address, !hidden)], `${hidden ? "Showed" : "Hid"} ${name}`);
  };
  return (
    <li className="cz-row" data-cz-id={node.id} data-hidden={hidden || undefined} onKeyDown={can.move ? moveKeys((d) => move(d, focusedAct("up"))) : undefined}>
      <span className="cz-kind">{KIND_WORD[kind] ?? kind}</span>
      {renaming ? <RenameField initial={name} label={`New name for ${name}`} onDone={rename} /> : <span className="cz-name">{name}</span>}
      {hidden && <HiddenPill />}
      {kind === "field" && isRequired(node) && <span className="cz-note">Always shown</span>}
      <span className="cz-spacer" />
      {can.move && <IconBtn icon={ArrowUp} act="up" label={`Move ${name} up`} disabled={at <= 0} onClick={() => move(-1, "up")} />}
      {can.move && <IconBtn icon={ArrowDown} act="down" label={`Move ${name} down`} disabled={at >= ids.length - 1} onClick={() => move(1, "down")} />}
      {can.rename && <IconBtn icon={Pencil} act="rename" label={`Rename ${name}`} onClick={() => setRenaming(true)} />}
      {can.hide && <IconBtn icon={hidden ? Eye : EyeOff} act="hide" label={hidden ? `Show ${name}` : `Hide ${name}`} onClick={toggle} />}
    </li>
  );
}
