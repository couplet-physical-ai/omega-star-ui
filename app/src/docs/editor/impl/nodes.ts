// Tiptap nodes for every schema.json node. Attributes come from the schema; views come from ../views.
import { Node, mergeAttributes, type AnyExtension, type Extensions } from "@tiptap/core";
import { ReactNodeViewRenderer } from "@tiptap/react";
import Document from "@tiptap/extension-document";
import Paragraph from "@tiptap/extension-paragraph";
import Text from "@tiptap/extension-text";
import Heading from "@tiptap/extension-heading";
import Blockquote from "@tiptap/extension-blockquote";
import HardBreak from "@tiptap/extension-hard-break";
import HorizontalRule from "@tiptap/extension-horizontal-rule";
import CodeBlock from "@tiptap/extension-code-block";
import { BulletList, ListItem, ListKeymap, OrderedList, TaskList, TaskItem } from "@tiptap/extension-list";
import { Table, TableCell, TableHeader, TableRow } from "@tiptap/extension-table";
import { NODE_DOM } from "../dom";
import { VIEWS } from "../views/registry";
import { nodeSpec, schemaJson } from "../../schema/spec";
import { dataAttrs, nodeAttributes } from "./attrs";
import { nodeViewFor } from "./nodeViews";
import { OsTableView, TaskItemView } from "./domViews";
import { CELL_MIN_WIDTH } from "../tableDom";

const dom = (name: string) => ({ node }: { node: { attrs: Record<string, unknown> } }) => NODE_DOM[name](node.attrs);
const int = (v: string | null, d: number) => (v === null || Number.isNaN(Number.parseInt(v, 10)) ? d : Number.parseInt(v, 10));

const OsDocument = Document.extend({ content: nodeSpec("doc")!.content });

const OsParagraph = Paragraph.extend({
  addAttributes: () =>
    nodeAttributes("paragraph", {
      textAlign: { parseHTML: (el) => (["left", "center", "right", "justify"].includes(el.style.textAlign) ? el.style.textAlign : null) },
    }),
  renderHTML: dom("paragraph"),
});

const OsHeading = Heading.extend({
  addAttributes: () =>
    nodeAttributes("heading", {
      level: { parseHTML: (el) => int(el.tagName.slice(1), 1) },
      textAlign: { parseHTML: (el) => (["left", "center", "right", "justify"].includes(el.style.textAlign) ? el.style.textAlign : null) },
    }),
  renderHTML: dom("heading"),
}).configure({ levels: [1, 2, 3, 4, 5, 6] });

const listAttrs = (name: string) => () => nodeAttributes(name);

const OsBulletList = BulletList.extend({ addAttributes: listAttrs("bulletList"), renderHTML: dom("bulletList") });
const OsOrderedList = OrderedList.extend({
  addAttributes: () =>
    nodeAttributes("orderedList", {
      start: { parseHTML: (el) => int(el.getAttribute("start"), 1) },
      type: { parseHTML: (el) => (["1", "a", "A", "i", "I"].includes(el.getAttribute("type") ?? "") ? el.getAttribute("type") : null) },
    }),
  renderHTML: dom("orderedList"),
});
const OsListItem = ListItem.extend({ addAttributes: listAttrs("listItem"), renderHTML: dom("listItem") });
const OsTaskList = TaskList.extend({ addAttributes: listAttrs("taskList"), renderHTML: dom("taskList") });
const OsTaskItem = TaskItem.extend({
  addAttributes: () =>
    nodeAttributes("taskItem", {
      checked: { parseHTML: (el) => el.getAttribute("data-checked") === "true" || !!el.querySelector(":scope > label input[type=checkbox]:checked") },
    }),
  renderHTML: ({ node }) => ["li", { "data-type": "taskItem", "data-checked": String(node.attrs.checked), ...dataAttrs("taskItem", { blockId: node.attrs.blockId }) }, ["label", ["input", { type: "checkbox", ...(node.attrs.checked ? { checked: "checked" } : {}) }]], ["div", 0]],
  addNodeView: () => (props) => new TaskItemView(props),
}).configure({ nested: true });

const OsBlockquote = Blockquote.extend({ addAttributes: listAttrs("blockquote"), renderHTML: dom("blockquote") });
const OsHorizontalRule = HorizontalRule.extend({ addAttributes: listAttrs("horizontalRule"), renderHTML: dom("horizontalRule") });
const OsHardBreak = HardBreak.extend({ renderHTML: dom("hardBreak") });

const OsCodeBlock = CodeBlock.extend({
  addAttributes: () =>
    nodeAttributes("codeBlock", {
      language: {
        parseHTML: (el) => {
          const c = el.querySelector("code")?.className ?? el.className;
          const m = /(?:^|\s)(?:language|lang)-([A-Za-z0-9_+#.-]{1,32})/.exec(c);
          return m ? m[1].toLowerCase() : el.getAttribute("data-language");
        },
      },
    }),
  renderHTML: ({ node }) => ["pre", dataAttrs("codeBlock", node.attrs), ["code", node.attrs.language ? { class: `language-${node.attrs.language}` } : {}, 0]],
  addNodeView: () => ReactNodeViewRenderer(nodeViewFor("codeBlock"), { className: "os-node" }),
}).configure({ enableTabIndentation: true, tabSize: 2, exitOnTripleEnter: true, exitOnArrowDown: true });

const cellAttrs = (name: string) => () =>
  nodeAttributes(name, {
    colspan: { parseHTML: (el) => int(el.getAttribute("colspan"), 1) },
    rowspan: { parseHTML: (el) => int(el.getAttribute("rowspan"), 1) },
    colwidth: {
      parseHTML: (el) => {
        const raw = el.getAttribute("data-colwidth");
        const ws = raw ? raw.split(",").map((x) => int(x, 0)) : null;
        return ws && ws.every((w) => w > 0) ? ws : null;
      },
    },
  });

const OsTable = Table.extend({
  addAttributes: () => nodeAttributes("table", { numbered: { parseHTML: (el) => el.getAttribute("data-numbered") === "true" } }),
  renderHTML: ({ node }) => ["table", dataAttrs("table", node.attrs), ["tbody", 0]],
}).configure({ resizable: true, cellMinWidth: CELL_MIN_WIDTH, lastColumnResizable: true, allowTableNodeSelection: true, View: OsTableView });
const OsTableRow = TableRow.extend({ renderHTML: dom("tableRow") });
const OsTableCell = TableCell.extend({ addAttributes: cellAttrs("tableCell"), renderHTML: dom("tableCell") });
const OsTableHeader = TableHeader.extend({ addAttributes: cellAttrs("tableHeader"), renderHTML: dom("tableHeader") });

const str = (v: unknown) => (typeof v === "string" ? v : "");
/** Readable text inside inline atoms' clipboard HTML (Slack, mail); parseHTML reads only the attributes. */
const ATOM_TEXT: Record<string, (a: Record<string, unknown>) => string> = {
  mention: (a) => `@${str(a.label) || str(a.email)}`,
  date: (a) => str(a.date),
  status: (a) => str(a.text).toUpperCase(),
  emoji: (a) => str(a.char),
  math: (a) => str(a.latex),
  entityLink: (a) => str(a.label) || str(a.id),
  pageLink: () => "Linked page",
};

/** A node defined only by schema.json + a React view: atoms, inline chips, panels, media. */
function viewNode(name: string, extra: Record<string, unknown> = {}) {
  const spec = nodeSpec(name)!;
  const tag = spec.dom?.tag === "span" || spec.dom?.tag === "a" || spec.dom?.tag === "time" ? "span" : spec.dom?.tag === "figure" ? "figure" : "div";
  const leaf = spec.content === undefined;
  return Node.create({
    name,
    group: spec.group,
    content: spec.content,
    inline: !!spec.inline,
    atom: !!spec.atom,
    code: !!spec.code,
    marks: spec.marks,
    selectable: true,
    draggable: !spec.inline && leaf,
    defining: !leaf,
    isolating: !leaf && !spec.code,
    addAttributes: () => nodeAttributes(name),
    parseHTML: () => [{ tag: `${tag}[data-type="${name}"]` }],
    renderHTML: ({ node, HTMLAttributes }) => {
      const attrs = mergeAttributes(HTMLAttributes, { "data-type": name }, dataAttrs(name, node.attrs));
      if (!leaf) return [tag, attrs, 0];
      const text = spec.inline ? ATOM_TEXT[name]?.(node.attrs) : "";
      return text ? [tag, attrs, text] : [tag, attrs];
    },
    addNodeView: () => ReactNodeViewRenderer(nodeViewFor(name), { className: "os-node", ...(VIEWS[name]?.outer ? { as: VIEWS[name].outer } : {}) }),
    ...extra,
  });
}

const DecisionList = Node.create({
  name: "decisionList",
  group: "block list",
  content: "decisionItem+",
  addAttributes: () => nodeAttributes("decisionList"),
  parseHTML: () => [{ tag: 'ul[data-type="decisionList"]', priority: 60 }],
  renderHTML: dom("decisionList"),
});

const Columns = Node.create({
  name: "columns",
  group: "layout",
  content: "column{2,3}",
  isolating: true,
  defining: true,
  addAttributes: () => nodeAttributes("columns"),
  parseHTML: () => [{ tag: 'div[data-type="columns"]' }],
  renderHTML: dom("columns"),
});

const Column = Node.create({
  name: "column",
  content: "block+",
  isolating: true,
  defining: true,
  addAttributes: () => nodeAttributes("column", { width: { parseHTML: (el) => Number(el.getAttribute("data-width")) || null } }),
  parseHTML: () => [{ tag: 'div[data-type="column"]' }],
  renderHTML: dom("column"),
});

const VIEW_NODES = [
  "decisionItem", "image", "file", "embed", "linkCard", "panel", "expand", "toc", "childPages", "include",
  "mathBlock", "diagram", "pageLink", "entityLink", "mention", "date", "status", "emoji", "math",
];

/** Every schema node in schema.json order (paragraph stays the first block: ProseMirror's default block). */
export function nodeExtensions(): Extensions {
  const byName = new Map<string, AnyExtension>([
    ["doc", OsDocument], ["paragraph", OsParagraph], ["text", Text], ["heading", OsHeading], ["bulletList", OsBulletList],
    ["orderedList", OsOrderedList], ["listItem", OsListItem], ["taskList", OsTaskList], ["taskItem", OsTaskItem],
    ["decisionList", DecisionList], ["blockquote", OsBlockquote], ["codeBlock", OsCodeBlock], ["horizontalRule", OsHorizontalRule],
    ["table", OsTable], ["tableRow", OsTableRow], ["tableHeader", OsTableHeader], ["tableCell", OsTableCell],
    ["columns", Columns], ["column", Column], ["hardBreak", OsHardBreak],
    ...VIEW_NODES.map((n) => [n, viewNode(n)] as [string, AnyExtension]),
  ]);
  return [...schemaJson.nodes.map((n) => byName.get(n.name)!), ListKeymap];
}
