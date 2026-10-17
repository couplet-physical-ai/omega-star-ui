// Repeated commissioning (a soak test, a recommission) folds into one row per contiguous run, so
// the live cycle and the build story read on the first screen. Pure: it reruns as pages load,
// so a run that spans a page boundary is one group.

import type { HistoryItem } from "../../omega/data";
import { displayZone } from "../../omega/replay/clock";
import { itemKey } from "./lifecycle";

/** Kinds a QR provisioning or commissioning cycle writes. */
const CYCLE_KINDS = new Set([
  "qr_planned", "qr_scan", "ems_enroll", "qr_retired",
  "commissioning_created", "commission_item", "ems_online", "ems_linked", "commissioning_completed",
  "ems_link_created", "ems_link_updated",
]);
/** A run shorter than this stays as plain rows. */
const MIN_RUN = 2;
/** This many cycles inside a day reads as a soak test. */
const SOAK_CYCLES = 5;
const DAY_MS = 86_400_000;
const STATUS_SAME_MS = 1000;

const isCycle = (h: HistoryItem) => CYCLE_KINDS.has(h.kind);
const ms = (iso: string) => Date.parse(iso);

// ---------- duplicate status rows ----------

const sameStatus = (a: HistoryItem, b: HistoryItem) => a.kind === "status" && b.kind === "status" && a.title === b.title;

/** Whether `h` repeats a status row kept just before it (same title, within a second). */
function repeats(kept: readonly HistoryItem[], h: HistoryItem): boolean {
  if (h.kind !== "status") return false;
  const at = ms(h.at);
  for (let i = kept.length - 1; i >= 0 && Math.abs(ms(kept[i].at) - at) <= STATUS_SAME_MS; i--) if (sameStatus(kept[i], h)) return true;
  return false;
}

/** Drops a status row identical to one just before it (two "installed" at the same instant). */
export function dedupeStatus(items: readonly HistoryItem[]): readonly HistoryItem[] {
  const kept: HistoryItem[] = [];
  for (const h of items) if (!repeats(kept, h)) kept.push(h);
  return kept.length === items.length ? items : kept;
}

// ---------- the live cycle ----------

export interface Live {
  /** The newest commissioning. */
  commissioning: string | null;
  /** The newest provisioning not retired (else the newest). */
  provisioning: string | null;
  /** When the live cycle's oldest loaded row happened (ms); EMS link rows before it are old. */
  from: number | null;
}

const newestRef = (items: readonly HistoryItem[], kind: string, skip: ReadonlySet<string> = new Set()) =>
  items.find((h) => isCycle(h) && h.ref.kind === kind && !skip.has(h.ref.id))?.ref.id ?? null;

/** The cycle the unit is in now, from loaded history (newest first). */
export function liveOf(items: readonly HistoryItem[]): Live {
  const retired = new Set(items.filter((h) => h.kind === "qr_retired").map((h) => h.ref.id));
  const commissioning = newestRef(items, "commissioning");
  const provisioning = newestRef(items, "provisioning", retired) ?? newestRef(items, "provisioning");
  let from: number | null = null;
  for (const h of items) {
    const mine = isCycle(h) && (h.ref.id === commissioning || h.ref.id === provisioning);
    if (mine && (from === null || ms(h.at) < from)) from = ms(h.at);
  }
  return { commissioning, provisioning, from };
}

/** A row of an earlier cycle: another commissioning or provisioning, or an EMS link row older than the live cycle. */
export function isEarlier(h: HistoryItem, live: Live): boolean {
  if (!isCycle(h)) return false;
  if (h.ref.kind === "commissioning") return h.ref.id !== live.commissioning;
  if (h.ref.kind === "provisioning") return h.ref.id !== live.provisioning;
  return live.from !== null && ms(h.at) < live.from;
}

// ---------- groups ----------

export interface CycleGroup {
  /** The run's newest row: stable as older pages extend the run. */
  key: string;
  items: readonly HistoryItem[];
  /** Distinct commissionings and provisionings in the run. */
  cycles: number;
  provisionings: number;
  newest: string;
  oldest: string;
  soak: boolean;
}

export type TimelineEntry = { type: "row"; h: HistoryItem } | { type: "group"; g: CycleGroup };

const distinct = (items: readonly HistoryItem[], kind: string) => new Set(items.filter((h) => h.ref.kind === kind).map((h) => h.ref.id)).size;

function groupOf(items: HistoryItem[]): CycleGroup {
  const cycles = distinct(items, "commissioning");
  const [newestAt, oldestAt] = [items[0].at, items[items.length - 1].at];
  const soak = Math.max(cycles, distinct(items, "provisioning")) >= SOAK_CYCLES && ms(newestAt) - ms(oldestAt) <= DAY_MS;
  return { key: itemKey(items[0]), items, cycles, provisionings: distinct(items, "provisioning"), newest: newestAt, oldest: oldestAt, soak };
}

/** Rows as they show: earlier-cycle runs (of at least two rows) become one group each. */
export function groupCycles(items: readonly HistoryItem[], live: Live): TimelineEntry[] {
  const out: TimelineEntry[] = [];
  let run: HistoryItem[] = [];
  const flush = () => {
    if (run.length >= MIN_RUN) out.push({ type: "group", g: groupOf(run) });
    else out.push(...run.map((h) => ({ type: "row" as const, h })));
    run = [];
  };
  for (const h of items) {
    if (isEarlier(h, live)) {
      run.push(h);
    } else {
      flush();
      out.push({ type: "row", h });
    }
  }
  flush();
  return out;
}

/** "34 earlier commissioning runs (soak test)"; `more` when the run may go on in an unloaded page. */
export function groupLabel(g: CycleGroup, more = false): string {
  const [n, what] = g.cycles ? [g.cycles, "commissioning run"] : g.provisionings ? [g.provisionings, "QR label cycle"] : [g.items.length, "commissioning event"];
  const plural = n === 1 && !more ? "" : "s";
  return `${n}${more ? "+" : ""} earlier ${what}${plural}${g.soak ? " (soak test)" : ""}`;
}

/** Whether every commissioning that finished in the run passed (null: none finished in it). */
export function groupPassed(g: CycleGroup): boolean | null {
  const done = g.items.filter((h) => h.kind === "commissioning_completed");
  if (!done.length) return null;
  return done.every((h) => h.ref.code !== "failed");
}

const dayFmt: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" };
const timeFmt: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit", hourCycle: "h23" };

/** "Oct 15 08:12–12:31", or "Oct 14 22:10 – Oct 15 01:05" across days. */
export function spanText(oldest: string, newest: string): string {
  const [a, b] = [new Date(oldest), new Date(newest)];
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return "";
  const timeZone = displayZone();
  const ymd = (d: Date) => d.toLocaleDateString("en-CA", { timeZone });
  const thisYear = ymd(new Date()).slice(0, 4);
  const day = (d: Date) => d.toLocaleDateString("en-US", { ...dayFmt, timeZone, year: ymd(d).startsWith(thisYear) ? undefined : "numeric" });
  const time = (d: Date) => d.toLocaleTimeString("en-US", { ...timeFmt, timeZone });
  return ymd(a) === ymd(b) ? `${day(a)} ${time(a)}–${time(b)}` : `${day(a)} ${time(a)} – ${day(b)} ${time(b)}`;
}

/** Plain rows on screen (groups count as none): what the first screen has to read. */
export const rowsShown = (entries: readonly TimelineEntry[]) => entries.reduce((n, e) => n + (e.type === "row" ? 1 : 0), 0);
