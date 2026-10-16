// Reconstruct a serial's surfaces as of one instant from REAL records only: history rows at or
// before it, mirror rows whose own timestamps prove their state then, build-tree edges by their
// validity. Anything that can't be proven as of the instant is left out, never filled from today.

import { EMS_ONLINE, emsOnline, pickUnit, unitState, type UnitView } from "../data/operating";
import type { ChecklistItem, Commissioning, EmsLink, HistoryItem, InstalledAsset } from "../data/types";
import { statusOf } from "../../pages/entity/lifecycle";

/** Milliseconds of an ISO instant (NaN when missing or unparsable). */
export const msOf = (iso: string | null | undefined): number => (iso ? Date.parse(iso) : NaN);

/** The instant is known and at or before `at` (ms). */
export function by(iso: string | null | undefined, at: number): boolean {
  const t = msOf(iso);
  return !Number.isNaN(t) && t <= at;
}

/** History rows at or before `at`, order kept (the server's newest first). */
export function historyAsOf(items: readonly HistoryItem[], at: number): HistoryItem[] {
  return items.filter((h) => by(h.at, at));
}

/** The newest row matching `keep` at or before `at` (ties: the first, as the server sorts newest first). */
function latest(items: readonly HistoryItem[], at: number, keep: (h: HistoryItem) => boolean): HistoryItem | null {
  let best: HistoryItem | null = null;
  for (const h of items) if (keep(h) && by(h.at, at) && (!best || msOf(h.at) > msOf(best.at))) best = h;
  return best;
}

/**
 * The serial's status then: its latest status row at or before `at`; before any status row, a
 * serial that already existed was planned; one not created yet has none.
 */
export function statusAsOf(items: readonly HistoryItem[], at: number, createdAt?: string | null): string | null {
  const row = latest(items, at, (h) => !!statusOf(h));
  if (row) return statusOf(row);
  return by(createdAt, at) ? "planned" : null;
}

/** Build-tree edges made by then; one removed later was still in place. */
export function traceAsOf<T extends { valid_from: string; valid_to: string | null }>(nodes: readonly T[], at: number): T[] {
  return nodes.filter((n) => by(n.valid_from, at)).map((n) => (n.valid_to && !by(n.valid_to, at) ? { ...n, valid_to: null } : n));
}

/** Installs begun by then; one ended later was still in place. */
export function installsAsOf(rows: readonly InstalledAsset[], at: number): InstalledAsset[] {
  return traceAsOf(rows, at);
}

const ITEM_STATUS = /\b(pass|passed|fail|failed|na|n\/a|skipped|pending)\b/gi;
const ITEM_WORDS: Record<string, string> = { passed: "pass", failed: "fail", "n/a": "na" };

/** "GPS-FIX pass" → "pass"; null when the title names no result. */
export function itemStatusOf(title: string): string | null {
  const all = title.match(ITEM_STATUS);
  if (!all) return null;
  const w = all[all.length - 1].toLowerCase();
  return ITEM_WORDS[w] ?? w;
}

const ofCommissioning = (h: HistoryItem, cid: string) => h.ref.id === cid;

/** One checklist item then: as it is now if it last changed by then, else from its history rows, else pending. */
export function itemAsOf(item: ChecklistItem, cid: string, items: readonly HistoryItem[], at: number): ChecklistItem {
  if (item.at && by(item.at, at)) return item;
  if (item.code === EMS_ONLINE) {
    const online = latest(items, at, (h) => h.kind === "ems_online" && ofCommissioning(h, cid));
    if (online) return { ...item, status: "pass", at: online.at };
  }
  const row = latest(items, at, (h) => h.kind === "commission_item" && ofCommissioning(h, cid) && (h.ref.code === item.code || h.title.startsWith(item.code)));
  const status = row ? itemStatusOf(row.title) : null;
  return status ? { ...item, status, at: row!.at } : { ...item, status: "pending", at: null };
}

const historyAt = (items: readonly HistoryItem[], at: number, kind: string, cid: string) => latest(items, at, (h) => h.kind === kind && ofCommissioning(h, cid))?.at ?? null;

/** A commissioning as it stood then (null if not opened yet): complete only once completed by then. */
export function commissioningAsOf(c: Commissioning, items: readonly HistoryItem[], at: number): Commissioning | null {
  if (!by(c.created_at, at) && !historyAt(items, at, "commissioning_created", c.id)) return null;
  const completedAt = c.completed_at && by(c.completed_at, at) ? c.completed_at : historyAt(items, at, "commissioning_completed", c.id);
  const settled = c.status !== "complete" && c.status !== "open" && by(c.updated_at, at);
  const status = completedAt ? "complete" : settled ? c.status : "open";
  return { ...c, status, completed_at: completedAt, checklist: c.checklist.map((i) => itemAsOf(i, c.id, items, at)) };
}

/** Commissionings opened by then, as they stood. */
export function commissioningsAsOf(rows: readonly Commissioning[], items: readonly HistoryItem[], at: number): Commissioning[] {
  return rows.map((c) => commissioningAsOf(c, items, at)).filter((c): c is Commissioning => !!c);
}

const LINK_ON = new Set(["ems_linked", "ems_link_created"]);
const LINK_OFF = /deactivat|unlink|inactive|disabl|removed|retired/i;
const isLinkRow = (h: HistoryItem) => h.kind.startsWith("ems_link") || h.kind === "ems_unlinked" || h.ref.kind === "ems_link";
const linkOff = (h: HistoryItem) => isLinkRow(h) && (LINK_OFF.test(h.kind) || LINK_OFF.test(h.title));

/**
 * An EMS link then (null if not made yet). Active approximated: made by then (its row or an
 * ems_linked / ems_link_created row) and no deactivation by then (a later re-link counts).
 */
export function linkAsOf(link: EmsLink, items: readonly HistoryItem[], at: number): EmsLink | null {
  const on = latest(items, at, (h) => LINK_ON.has(h.kind) && (h.ref.id === link.id || h.ref.kind !== "ems_link"));
  if (!by(link.created_at, at) && !on) return null;
  const off = latest(items, at, linkOff);
  const relinked = !!off && !!on && msOf(on.at) > msOf(off.at);
  const offNow = !link.active && by(link.updated_at, at);
  return { ...link, active: (!off || relinked) && !offNow };
}

export function linksAsOf(rows: readonly EmsLink[], items: readonly HistoryItem[], at: number): EmsLink[] {
  return rows.map((l) => linkAsOf(l, items, at)).filter((l): l is EmsLink => !!l);
}

export interface SerialRows {
  installs: readonly InstalledAsset[];
  commissionings: readonly Commissioning[];
  links: readonly EmsLink[];
}

/** Where the unit stood then: the same derivation as today (operating.ts), fed only what existed by then. */
export function unitAsOf(status: string | null, rows: SerialRows, items: readonly HistoryItem[], at: number): UnitView {
  const inputs = pickUnit(installsAsOf(rows.installs, at), commissioningsAsOf(rows.commissionings, items, at), linksAsOf(rows.links, items, at));
  return {
    inputs,
    state: unitState(status ? { status } : null, inputs.openInstall, inputs.commissioning, inputs.link),
    online: emsOnline(inputs.commissioning) && !!inputs.link?.active,
  };
}

/** Distinct instants (ISO, ascending) strictly after `from` and at or before `to`. */
export function instantsBetween(all: Iterable<string | null | undefined>, from: number, to: number): string[] {
  const seen = new Set<number>();
  for (const iso of all) {
    const t = msOf(iso);
    if (!Number.isNaN(t) && t > from && t <= to) seen.add(t);
  }
  return [...seen].sort((a, b) => a - b).map((t) => new Date(t).toISOString());
}
