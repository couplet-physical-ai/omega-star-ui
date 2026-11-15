// Where the Docs column says you are (the front tab's view), which doc space it shows, and how its rows open views.

import { useRef } from "react";
import type { PageRef, Session } from "../../../omega";
import type { Actions } from "../../../shell/actions";
import { frontTab } from "../../../shell/docsMode";
import { paths } from "../../data/client";
import { cache, docs } from "../../data/store";
import type { DocSpace, ListOut, Me } from "../../data/types";
import { goDocs, rememberDocsSpace, spaceOfRef } from "../nav";

/** The front tab's Docs view: its kind, space key and page id. */
export interface Here {
  kind: string | null;
  ds: string | null;
  pg: string | null;
}

export function hereOf(session: Session): Here {
  const p = frontTab(session)?.page;
  return { kind: p?.kind ?? null, ds: spaceOfRef(p), pg: p?.params?.pg ?? null };
}

/** A row is lit when it is the view in front: same kind, same page, and the same space when both name one. */
export function isLit(here: Here, ref: PageRef): boolean {
  if (here.kind !== ref.kind) return false;
  const pg = ref.params?.pg;
  if (pg) return here.pg === pg;
  const ds = ref.params?.ds;
  return !ds || !here.ds || here.ds === ds;
}

/** Spaces in the switcher's order: starred, then team (and archive) spaces, then personal ones; by name within. */
export function sortSpaces(list: DocSpace[]): DocSpace[] {
  const rank = (s: DocSpace) => (s.starred ? 0 : s.kind === "personal" ? 2 : 1);
  return [...list].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

/** The space the column shows: the front view's, else the last one used, else yours by default, else the first. */
export function pickSpace(front: string | null, last: string | null, me: Me | undefined, list: ListOut<DocSpace> | undefined): string | null {
  if (front) return front;
  const known = (k: string | null | undefined): k is string => !!k && (!list || list.items.some((s) => s.key === k));
  if (known(last)) return last;
  if (known(me?.default_space_key)) return me.default_space_key;
  return sortSpaces(list?.items ?? [])[0]?.key ?? null;
}

export type Open = (ref: PageRef) => void;

/** One stable open function for every row (rows are memoised): it reads the latest session through a ref. */
export function useOpen(session: Session, actions: Actions): Open {
  const live = useRef({ session, actions });
  live.current = { session, actions };
  const open = useRef<Open | null>(null);
  open.current ??= (ref) => {
    const ds = spaceOfRef(ref);
    if (ds) rememberDocsSpace(ds);
    void goDocs(live.current.session, live.current.actions.call, ref);
  };
  return open.current;
}

/** Warm a space's tree (hovering it in the switcher). */
export function prefetchTree(key: string) {
  const k = paths.tree(key);
  if (cache.due(k, 60_000)) void cache.fetch(k, () => docs().tree(key), { persist: true }).catch(() => {});
}
