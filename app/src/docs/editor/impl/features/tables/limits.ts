// Table size limits (tableDom.ts): the page plan (collapsed tables), the floor (read-only past it) and the authoring
// cap. Peers' (y-sync) transactions always pass; a local refusal is whole, said here and shown by Refused.tsx.
import type { Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState, type Transaction } from "@tiptap/pm/state";
import type { Step } from "@tiptap/pm/transform";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { ySyncPluginKey } from "@tiptap/y-tiptap";
import { fitRows, MAX_AUTHOR_CELLS, MAX_TABLE_CELLS, pagePlan, shownTables, type Fit } from "../../../tableDom";
import { sayRefused } from "./bus";

export const AUTHOR_CAP_TEXT = "Tables can have up to 20,000 cells, so nothing was changed.";
export const FLOOR_EDIT_TEXT = "Tables with more than 100,000 cells can't be edited here, so nothing was changed.";

const isTable = (n: PMNode) => n.type.spec.tableRole === "table";
const fits = new WeakMap<PMNode, Fit>();

/** The rows within the floor, once per table version; reads row sizes only until the floor is passed. */
export function fitTable(t: PMNode): Fit {
  let f = fits.get(t);
  if (!f) fits.set(t, (f = fitRows(t.childCount, (i) => t.child(i).childCount)));
  return f;
}

/** Cells, exact up to the floor (past it: floor + 1, and that table is read-only anyway). */
const cellCount = (t: PMNode) => (fitTable(t).over ? MAX_TABLE_CELLS + 1 : fitTable(t).cells);
/** A cell takes at least 2 positions (its open and close tokens, even empty from a peer): an O(1) bound before
 * any count, so a blockId pass of 20,000 steps over an ordinary table never recounts it per step. */
const mayExceed = (t: PMNode, cells: number) => t.content.size > 2 * cells;
const isBig = (n: PMNode) => isTable(n) && mayExceed(n, MAX_TABLE_CELLS) && fitTable(n).over;

const shownNodes = new WeakSet<PMNode>();
const paintedIn = new WeakMap<PMNode, number>();
/** Cells a block paints in tables, nested ones too (as DocStatic's `painted`), per node version: a keystroke
 * re-walks only the blocks it changed. */
function painted(n: PMNode): number {
  if (isTable(n)) return fitTable(n).cells;
  let sum = paintedIn.get(n);
  if (sum !== undefined) return sum;
  sum = 0;
  if (!n.isTextblock) n.forEach((c) => (sum! += painted(c)));
  paintedIn.set(n, sum);
  return sum;
}
const shown = (n: PMNode) => shownNodes.has(n) || shownTables.has(n.attrs.blockId as string);

interface Plan {
  hidden: ReadonlySet<PMNode>;
  /** A node decoration per collapsed table, so ProseMirror calls its view's update() when the plan changes. */
  decos: DecorationSet | null;
}
const NO_PLAN: Plan = { hidden: new Set(), decos: null };
const planKey = new PluginKey<Plan>("osTableLimits");

/** As DocStatic: the top-level blocks past the bound, and in them every table not shown (each count cached). */
function planFor(doc: PMNode): Plan {
  const over = pagePlan(doc.content.content, painted, shown);
  if (!over.size) return NO_PLAN;
  const hidden = new Set<PMNode>();
  const decos: Decoration[] = [];
  const hide = (n: PMNode, pos: number) => {
    if (!isTable(n)) return !n.isTextblock;
    if (!shown(n)) {
      hidden.add(n);
      decos.push(Decoration.node(pos, pos + n.nodeSize, {}));
    }
    return false;
  };
  doc.forEach((n, pos) => {
    if (over.has(n) && hide(n, pos)) n.descendants((c, p) => hide(c, pos + 1 + p));
  });
  return { hidden, decos: DecorationSet.create(doc, decos) };
}

export const isHiddenTable = (state: EditorState, t: PMNode): boolean => !!planKey.getState(state)?.hidden.has(t);

/** "Show table": paints it in full here, and for this page (static included) by its blockId. */
export function showTable(view: EditorView, t: PMNode): void {
  shownNodes.add(t);
  if (typeof t.attrs.blockId === "string") shownTables.add(t.attrs.blockId);
  view.dispatch(view.state.tr.setMeta(planKey, true));
}

/** Whether `pos` lies inside a table past the floor (its rows, cells, or its own attributes). */
function inBigTable(doc: PMNode, pos: number): boolean {
  const $p = doc.resolve(pos);
  for (let d = $p.depth; d > 0; d -= 1) if (isBig($p.node(d))) return true;
  return false;
}

function rangeHasBig(doc: PMNode, from: number, to: number): boolean {
  let hit = false;
  doc.nodesBetween(from, to, (n) => {
    hit ||= isBig(n);
    return !hit && !n.isTextblock;
  });
  return hit;
}

type StepAt = { from?: number; to?: number; gapFrom?: number; gapTo?: number; pos?: number; mark?: unknown };
const nums = (...xs: (number | undefined)[]) => xs.filter((x): x is number => typeof x === "number");

/** A mark step changes everything in its range; others touch their end points (a whole table deleted or moved
 * has both outside it); attribute steps touch the node they change (pos + 1 is inside it). */
function hitsBig(step: Step, doc: PMNode): boolean {
  const s = step as unknown as StepAt;
  if (s.mark !== undefined && typeof s.from === "number") return rangeHasBig(doc, s.from, s.to ?? s.from);
  const at = nums(s.from, s.to, s.gapFrom, s.gapTo);
  return (at.length ? at : nums(s.pos === undefined ? undefined : s.pos + 1)).some((p) => inBigTable(doc, p));
}

type Removed = (t: PMNode) => number;

/** Cells of the tables a transaction took out whole, by node and blockId: a move takes one out and puts it back. */
function removedTables(tr: Transaction): Removed {
  const seen = new Map<unknown, number>();
  const note = (n: PMNode) => [n, n.attrs.blockId].forEach((k) => k && seen.set(k, Math.max(seen.get(k) ?? 0, cellCount(n))));
  tr.steps.forEach((step, i) =>
    step.getMap().forEach((from, to) =>
      tr.docs[i].nodesBetween(from, to, (n, pos) => {
        if (isTable(n) && pos >= from && pos + n.nodeSize <= to) note(n);
        return !n.isTextblock;
      }),
    ),
  );
  return (t) => Math.max(seen.get(t) ?? 0, seen.get(t.attrs.blockId) ?? 0);
}

const oldCells = (doc: PMNode, pos: number) => {
  const t = doc.nodeAt(pos);
  return t && isTable(t) ? cellCount(t) : 0;
};

/** A table around the change is compared with itself before; one inside it with what the transaction removed. */
function stepGrows(step: Step, before: PMNode, after: PMNode, removed: () => Removed): boolean {
  const map = step.getMap();
  const back = map.invert();
  let grew = false;
  map.forEach((_a, _b, from, to) =>
    after.nodesBetween(from, to, (n, pos) => {
      if (grew || !isTable(n) || !mayExceed(n, MAX_AUTHOR_CELLS) || cellCount(n) <= MAX_AUTHOR_CELLS) return !grew && !n.isTextblock;
      grew = cellCount(n) > (pos < from ? oldCells(before, back.map(pos)) : removed()(n));
      return !grew;
    }),
  );
  return grew;
}

function refusal(tr: Transaction): string | null {
  const docs = [...tr.docs, tr.doc];
  if (tr.steps.some((s, i) => hitsBig(s, docs[i]))) return FLOOR_EDIT_TEXT;
  let removed: Removed | null = null;
  const lazy = () => (removed ??= removedTables(tr));
  return tr.steps.some((s, i) => stepGrows(s, docs[i], docs[i + 1], lazy)) ? AUTHOR_CAP_TEXT : null;
}

const isRemote = (tr: Transaction) => !!(tr.getMeta(ySyncPluginKey) as { isChangeOrigin?: boolean } | undefined)?.isChangeOrigin;

/** Made on the first refusal, beside the editor (announce.ts's pattern). */
function makeRegion(view: EditorView): HTMLElement {
  const el = document.createElement("div");
  el.className = "os-sr os-tbl-said";
  el.setAttribute("role", "status");
  el.setAttribute("aria-live", "polite");
  view.dom.after(el);
  return el;
}

/** Refusals are said for transactions built on the view's doc: a person's edit or a command. An appended one (a
 * blockId or fixTables pass over a table past the floor) is built on a newer doc and is refused quietly. */
export function limitsPlugin(editor: Editor): Plugin<Plan> {
  let view: EditorView | null = null;
  let region: HTMLElement | null = null;
  let n = 0;
  const say = (text: string) =>
    queueMicrotask(() => {
      if (editor.isDestroyed) return;
      region ??= makeRegion(editor.view);
      n += 1;
      region.textContent = text + (n % 2 ? "\u00a0" : "");
      sayRefused(editor, text);
    });
  return new Plugin<Plan>({
    key: planKey,
    state: {
      init: (_c, state) => planFor(state.doc),
      apply: (tr, prev, _old, state) => (tr.docChanged || tr.getMeta(planKey) ? planFor(state.doc) : prev),
    },
    props: { decorations: (state) => planKey.getState(state)?.decos },
    filterTransaction: (tr) => {
      if (!tr.docChanged || isRemote(tr)) return true;
      const why = refusal(tr);
      if (why && tr.before === view?.state.doc) say(why);
      return !why;
    },
    view: (v) => {
      view = v;
      return { destroy: () => region?.remove() };
    },
  });
}
