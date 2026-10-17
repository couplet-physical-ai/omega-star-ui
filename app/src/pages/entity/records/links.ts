// Where a record's actions live: the O&M board (faults, NCRs), Wiring & cables (cable runs) and ChangeWatch
// (its changes). Record pages are read-only and link there with the item picked out.

import type { PageRef } from "../../../omega";

const params = (p: Record<string, string | null | undefined>): Record<string, string> =>
  Object.fromEntries(Object.entries(p).filter((e): e is [string, string] => !!e[1]));

/**
 * The O&M board narrowed to one card: its site, its kind and its code; `focus` is the card key the board
 * will scroll to once it supports it; `dispose` opens the NCR decision dialog.
 */
export function onBoard(kind: "fault" | "ncr", r: { id: string; site_id: string | null; ref: string | null }, opts: { dispose?: boolean } = {}): PageRef {
  return { kind: "ops.board", params: params({ kind, site: r.site_id, q: r.ref, focus: `${kind}:${r.id}`, dispose: opts.dispose ? r.id : null }) };
}

/** ChangeWatch showing one record's changes (the search matches its id). */
export const inChangeWatch = (type: string, id: string): PageRef => ({ kind: "changewatch", params: { entity: `${type}:${id}` } });

/** ChangeWatch showing everything done by or for a person (the search matches the person's name). */
export const peopleChangeWatch = (name: string): PageRef => ({ kind: "changewatch", params: { q: name } });

/** Wiring & cables for a site, with one run selected. */
export const inWiring = (siteId: string, connId?: string | null): PageRef => ({ kind: "deploy.connections", params: params({ site: siteId, conn: connId }) });
