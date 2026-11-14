// Plain-DOM node views (no React): task items and tables, kept identical to DocStatic's output.
import type { Node as PMNode } from "@tiptap/pm/model";
import type { NodeView, ViewMutationRecord } from "@tiptap/pm/view";
import type { NodeViewRendererProps } from "@tiptap/core";
import { colStyle, tableFrame, tableWrapperAttrs, type CellWidth } from "../tableDom";
import { taskItemLabel } from "../a11y";
import { nodeAttrs } from "../../schema/check";

const isChecked = (node: PMNode) => nodeAttrs("taskItem", node.attrs).checked === true;

export class TaskItemView implements NodeView {
  dom: HTMLLIElement;
  contentDOM: HTMLDivElement;
  private box: HTMLInputElement;
  private node: PMNode;

  constructor(private props: NodeViewRendererProps) {
    this.node = props.node;
    this.dom = document.createElement("li");
    this.dom.dataset.type = "taskItem";
    const label = document.createElement("label");
    label.contentEditable = "false";
    this.box = document.createElement("input");
    this.box.type = "checkbox";
    this.box.addEventListener("mousedown", (e) => e.preventDefault());
    this.box.addEventListener("change", () => this.toggle());
    label.append(this.box);
    this.contentDOM = document.createElement("div");
    this.dom.append(label, this.contentDOM);
    this.sync(this.node);
  }

  private toggle(): void {
    const { editor, getPos } = this.props;
    const pos = typeof getPos === "function" ? getPos() : undefined;
    if (!editor.isEditable || typeof pos !== "number") {
      this.box.checked = isChecked(this.node);
      return;
    }
    editor.view.dispatch(editor.state.tr.setNodeAttribute(pos, "checked", this.box.checked));
  }

  private sync(node: PMNode): void {
    const a = nodeAttrs("taskItem", node.attrs);
    const checked = a.checked === true;
    this.dom.dataset.checked = String(checked);
    if (a.blockId) this.dom.dataset.blockId = a.blockId as string;
    else delete this.dom.dataset.blockId;
    this.box.checked = checked;
    this.box.setAttribute("aria-label", taskItemLabel(checked));
  }

  update(node: PMNode): boolean {
    if (node.type !== this.node.type) return false;
    this.node = node;
    this.sync(node);
    return true;
  }

  ignoreMutation(m: ViewMutationRecord): boolean {
    return m.type === "attributes" || (m.type !== "selection" && !this.contentDOM.contains(m.target));
  }
}

function firstRow(node: PMNode): CellWidth[] {
  const cells: CellWidth[] = [];
  node.firstChild?.forEach((c) => {
    const a = nodeAttrs(c.type.name, c.attrs);
    cells.push({ colspan: (a.colspan as number) ?? 1, colwidth: (a.colwidth as number[] | null) ?? null });
  });
  return cells;
}

function syncCols(group: HTMLElement, cols: (number | null)[], cellMinWidth: number): void {
  while (group.children.length > cols.length) group.lastElementChild!.remove();
  while (group.children.length < cols.length) group.append(document.createElement("col"));
  cols.forEach((w, i) => group.children[i].setAttribute("style", colStyle(w, cellMinWidth)));
}

/** Tiptap's TableView shape (wrapper > table > colgroup + tbody) painted from tableDom with schema-checked attrs:
 * Tiptap's own view adds one <col> per raw colspan, so a peer's colspan of 200000 built 200000 of them. */
export class OsTableView implements NodeView {
  dom: HTMLDivElement;
  table: HTMLTableElement;
  colgroup: HTMLTableColElement;
  contentDOM: HTMLTableSectionElement;

  constructor(
    public node: PMNode,
    public cellMinWidth: number,
  ) {
    this.dom = document.createElement("div");
    this.dom.className = "tableWrapper";
    this.table = this.dom.appendChild(document.createElement("table"));
    this.colgroup = this.table.appendChild(document.createElement("colgroup"));
    this.contentDOM = this.table.appendChild(document.createElement("tbody"));
    this.paint(node);
  }

  private paint(node: PMNode): void {
    for (const a of ["data-block-id", "data-numbered", "data-layout"]) this.dom.removeAttribute(a);
    for (const [k, v] of Object.entries(tableWrapperAttrs(nodeAttrs("table", node.attrs)))) this.dom.setAttribute(k, v);
    const frame = tableFrame(firstRow(node), this.cellMinWidth);
    this.table.style.width = frame.width;
    this.table.style.minWidth = frame.minWidth;
    syncCols(this.colgroup, frame.cols, this.cellMinWidth);
  }

  update(node: PMNode): boolean {
    if (node.type !== this.node.type) return false;
    this.node = node;
    this.paint(node);
    return true;
  }

  /** As Tiptap's TableView: the frame outside the cells is ours to change. */
  ignoreMutation(m: ViewMutationRecord): boolean {
    return m.type !== "selection" && this.dom.contains(m.target) && !this.contentDOM.contains(m.target);
  }
}
