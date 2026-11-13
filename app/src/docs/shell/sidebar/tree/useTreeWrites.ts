// What the tree changes: new pages (in rename mode at once), titles, moves (asking first when who-can-see changes),
// Move up/down, trash with Undo, and Copy link. Every write is optimistic; a refusal snaps back with a reason.

import { useMemo, type RefObject } from "react";
import { createPage, movePage, renamePage, restorePage, trashPage } from "../../../data/actions";
import { paths } from "../../../data/client";
import { cache } from "../../../data/store";
import type { Row, TreeIndex } from "../../../data/tree";
import type { Page, SpaceTree, TreeNode } from "../../../data/types";
import { writeClipboard } from "../../../../shell/share/copy";
import { showLinkToast } from "../../../../shell/share/toast";
import { docsWebLink } from "../../links";
import { descendantCount, moveQuestion, shifted, titleOf, whyNot, type Drop } from "./model";
import type { Notice } from "./Notice";

export interface Editing {
  id: string;
  fresh: boolean;
}

/** The tree's own state the writes drive. */
export interface TreeUi {
  setEditing(e: Editing | null): void;
  setNotice(n: Notice | null): void;
  focusRow(id: string | null): void;
  expand(ids: readonly string[]): void;
  open(id: string): void;
}

export interface TreeNow {
  index: TreeIndex;
  rows: readonly Row[];
}

const settled = (p: Promise<unknown>) => p.then(() => true, () => false);

/** The node a write just added (createPage makes the id; the optimistic tree already holds the row). */
function added(space: string, before: ReadonlySet<string>): TreeNode | undefined {
  const nodes = cache.peek<SpaceTree>(paths.tree(space))?.nodes ?? [];
  for (let i = nodes.length - 1; i >= 0; i--) if (!before.has(nodes[i].id)) return nodes[i];
  return undefined;
}

function putTitle(space: string, id: string, title: string) {
  const key = paths.tree(space);
  const t = cache.peek<SpaceTree>(key);
  if (t?.nodes.some((n) => n.id === id && n.title !== title)) cache.set<SpaceTree>(key, { ...t, nodes: t.nodes.map((n) => (n.id === id ? { ...n, title } : n)) });
}

/** A tree refetch already in flight when a rename landed can bring the old title back: put the new one in. */
async function keepTitle(space: string, id: string, title: string) {
  await cache.entry(paths.tree(space))?.inflight?.catch(() => {});
  putTitle(space, id, title);
}

const error = (after: string | null, word: string, e: unknown): Notice => ({ kind: "error", after, word, detail: whyNot(e) });

/** The row that takes the focus when `id` (and its pages) leave: the next one below, else the one above. */
function nextFocus(now: TreeNow, id: string): string | null {
  const i = now.rows.findIndex((r) => r.node.id === id);
  if (i < 0) return null;
  const depth = now.rows[i].depth;
  let j = i + 1;
  while (j < now.rows.length && now.rows[j].depth > depth) j++;
  return now.rows[j]?.node.id ?? now.rows[i - 1]?.node.id ?? null;
}

export function useTreeWrites(space: string, now: RefObject<TreeNow>, ui: TreeUi) {
  return useMemo(() => {
    const making = new Map<string, Promise<Page>>();
    const node = (id: string) => now.current.index.byId.get(id);

    const create = (parent: string | null) => {
      const before = new Set(cache.peek<SpaceTree>(paths.tree(space))?.nodes.map((n) => n.id));
      const made = createPage({ space, parent, title: "" });
      made.catch((e) => ui.setNotice(error(parent, "Couldn't add the page.", e)));
      const row = added(space, before);
      if (!row) return;
      making.set(row.id, made);
      if (parent) ui.expand([parent]);
      ui.setNotice(null);
      ui.setEditing({ id: row.id, fresh: true });
      ui.focusRow(row.id);
    };

    const commit = async (id: string, title: string | null, fresh: boolean, refocus: boolean) => {
      ui.setEditing(null);
      if (refocus) ui.focusRow(id);
      const made = making.get(id);
      making.delete(id);
      const name = title?.trim() ?? "";
      const was = made ? "" : (node(id)?.title ?? "");
      // A new page shows its title at once, while the page itself may still be on its way.
      if (made && name) putTitle(space, id, name);
      if (made && !(await settled(made))) return;
      if (name && name !== was)
        renamePage(space, id, name).then(
          () => keepTitle(space, id, name),
          (e) => ui.setNotice(error(id, `Couldn't rename “${titleOf(node(id) ?? { title: was })}”.`, e)),
        );
      if (fresh) ui.open(id);
    };

    const move = (id: string, parent: string | null, after: string | null) => {
      const n = node(id);
      if (!n) return;
      if (parent) ui.expand([parent]);
      ui.setNotice(null);
      ui.focusRow(id);
      movePage({ id, from: space, parent, after }).catch((e) => ui.setNotice(error(id, `Couldn't move “${titleOf(n)}”.`, e)));
    };

    const drop = (id: string, d: Drop) => {
      const n = node(id);
      const question = n && moveQuestion(now.current.index, n, d.parent);
      if (!question) return move(id, d.parent, d.after);
      ui.setNotice({ kind: "ask", after: id, text: question, yes: "Move", onYes: () => move(id, d.parent, d.after) });
    };

    const shift = (id: string, dir: -1 | 1) => {
      const n = node(id);
      const to = n && shifted(now.current.index, n, dir);
      if (to) move(id, to.parent, to.after);
    };

    const reallyTrash = (id: string) => {
      const n = node(id);
      if (!n) return;
      const above = now.current.rows[now.current.rows.findIndex((r) => r.node.id === id) - 1]?.node.id ?? null;
      ui.focusRow(nextFocus(now.current, id));
      trashPage(space, id).then(
        () => ui.setNotice({ kind: "done", after: above, text: `Moved “${titleOf(n)}” to the trash.`, action: { label: "Undo", run: () => void restorePage(space, id).catch((e) => ui.setNotice(error(above, "Couldn't bring it back.", e))) } }),
        (e) => ui.setNotice(error(id, `Couldn't move “${titleOf(n)}” to the trash.`, e)),
      );
    };

    const trash = (id: string) => {
      const n = node(id);
      const under = n ? descendantCount(now.current.index, id) : 0;
      if (!n || !under) return reallyTrash(id);
      const text = `Trash “${titleOf(n)}” and its ${under} ${under === 1 ? "page" : "pages"}?`;
      ui.setNotice({ kind: "ask", after: id, text, yes: "Move to trash", danger: true, onYes: () => reallyTrash(id) });
    };

    const copyLink = (id: string) => {
      const link = docsWebLink(space, id);
      void writeClipboard(link).then((ok) => showLinkToast(ok ? "Link copied" : "Couldn't copy the link", link));
    };

    return { create, commit, move, drop, shift, trash, copyLink };
  }, [space, now, ui]);
}

export type TreeWrites = ReturnType<typeof useTreeWrites>;
