// Plain-DOM node views (no React): task items and tables, kept identical to DocStatic's output.
import type { Node as PMNode } from "@tiptap/pm/model";
import type { EditorView, NodeView, ViewMutationRecord } from "@tiptap/pm/view";
import { TableView } from "@tiptap/extension-table";
import type { NodeViewRendererProps } from "@tiptap/core";
import { colStyle, tableFrame, tableWrapperAttrs } from "../tableDom";
import { taskItemLabel } from "../a11y";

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
      this.box.checked = !!this.node.attrs.checked;
      return;
    }
    editor.view.dispatch(editor.state.tr.setNodeAttribute(pos, "checked", this.box.checked));
  }

  private sync(node: PMNode): void {
    const checked = !!node.attrs.checked;
    this.dom.dataset.checked = String(checked);
    if (node.attrs.blockId) this.dom.dataset.blockId = String(node.attrs.blockId);
    else delete this.dom.dataset.blockId;
    this.box.checked = checked;
    this.box.setAttribute("aria-label", taskItemLabel(node.firstChild?.textContent ?? "", checked));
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

/** Tiptap's TableView plus our wrapper attributes (blockId, numbered, layout); colgroup per tableDom. */
export class OsTableView extends TableView {
  constructor(node: PMNode, cellMinWidth: number, view: EditorView, HTMLAttributes?: Record<string, unknown>) {
    super(node, cellMinWidth, view, HTMLAttributes);
    this.paint(node);
  }

  private paint(node: PMNode): void {
    for (const a of ["data-block-id", "data-numbered", "data-layout"]) this.dom.removeAttribute(a);
    for (const [k, v] of Object.entries(tableWrapperAttrs(node.attrs))) this.dom.setAttribute(k, v);
    const cells: { colspan: number; colwidth: number[] | null }[] = [];
    node.firstChild?.forEach((c) => cells.push({ colspan: c.attrs.colspan, colwidth: c.attrs.colwidth }));
    const frame = tableFrame(cells, this.cellMinWidth);
    this.table.style.width = frame.width;
    this.table.style.minWidth = frame.minWidth;
    const cols = Array.from(this.colgroup.children) as HTMLElement[];
    frame.cols.forEach((w, i) => cols[i]?.setAttribute("style", colStyle(w, this.cellMinWidth)));
  }

  update(node: PMNode): boolean {
    if (!super.update(node)) return false;
    this.paint(node);
    return true;
  }
}
