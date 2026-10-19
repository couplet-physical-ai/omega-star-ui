// My Tuesday's process view: due buckets with a Today stage (omega/tuesday's due.ts has none), the
// strip's counts, and the groups (by due bucket, or by board once a stage is picked). Pure; tested in MyTuesdayPage.test.tsx.

import { dueLabel, isoDay, type TuesdayItem } from "../../omega/tuesday";
import { boardName } from "./words";

export type Bucket = "overdue" | "today" | "week" | "later" | "none" | "done";
export const BUCKETS: readonly Bucket[] = ["overdue", "today", "week", "later", "none", "done"];
export const BUCKET_LABEL: Record<Bucket, string> = { overdue: "Overdue", today: "Today", week: "This week", later: "Later", none: "No due date", done: "Done" };
/** Shorter words on the strip. */
export const STAGE_LABEL: Record<Bucket, string> = { ...BUCKET_LABEL, none: "No date" };
export const BUCKET_HINT: Record<Bucket, string> = {
  overdue: "Open, and the due date has passed",
  today: "Due today",
  week: "Due in the next 6 days",
  later: "Due after this week",
  none: "Open, with no due date in Tuesday",
  done: "Done in Tuesday",
};
/** Groups open by default: the late and today's. */
export const OPEN_BY_DEFAULT: readonly Bucket[] = ["overdue", "today"];

type Due = Pick<TuesdayItem, "end_date" | "status">;
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

export function bucketOf(item: Due, today: Date): Bucket {
  if (item.status === "done") return "done";
  const due = item.end_date?.slice(0, 10);
  if (!due) return "none";
  const t = isoDay(today);
  if (due < t) return "overdue";
  if (due === t) return "today";
  return due <= isoDay(addDays(today, 6)) ? "week" : "later";
}

/** Whole days past due (0 when not late). */
export function daysLate(item: Due, today: Date): number {
  const day = item.end_date?.slice(0, 10);
  if (!day || item.status === "done") return 0;
  const [y, m, d] = day.split("-").map(Number);
  const due = new Date(y, m - 1, d);
  const now = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.max(0, Math.round((now.getTime() - due.getTime()) / 86_400_000));
}

/** "5 d late", "4 mo late": short enough for a badge. */
export function lateBadge(days: number): string {
  return days < 90 ? `${days} d late` : `${Math.floor(days / 30)} mo late`;
}

export interface StageCount {
  key: Bucket;
  label: string;
  hint: string;
  count: number;
  /** Blocked items in the stage (the strip's attention badge). */
  blocked: number;
}

/** Strip stages (Done only when done items are shown), with counts over the given items. */
export function stageCounts(items: readonly Due[], today: Date, withDone: boolean): StageCount[] {
  const n = new Map<Bucket, number>();
  const blocked = new Map<Bucket, number>();
  for (const it of items) {
    const b = bucketOf(it, today);
    n.set(b, (n.get(b) ?? 0) + 1);
    if (it.status === "blocked") blocked.set(b, (blocked.get(b) ?? 0) + 1);
  }
  return BUCKETS.filter((b) => withDone || b !== "done").map((b) => ({ key: b, label: STAGE_LABEL[b], hint: BUCKET_HINT[b], count: n.get(b) ?? 0, blocked: blocked.get(b) ?? 0 }));
}

export interface ItemGroup<T> {
  /** "overdue" (a bucket) or "b:<board>". */
  key: string;
  label: string;
  items: T[];
  /** Open unless the person folded it. */
  open: boolean;
  late: number;
}

type Item = Due & Pick<TuesdayItem, "title" | "board">;
const soonest = (a: Item, b: Item) => (a.end_date ?? "9999").localeCompare(b.end_date ?? "9999") || a.title.localeCompare(b.title);
const latest = (a: Item, b: Item) => (b.end_date ?? "").localeCompare(a.end_date ?? "") || a.title.localeCompare(b.title);

/** Toggled groups live in the tab param `groups` (comma list of keys flipped from their default). */
const flipped = (groups: string) => new Set(groups.split(",").filter(Boolean));
export const isOpen = (groups: string, key: string, byDefault: boolean) => byDefault !== flipped(groups).has(key);

/** No stage picked: one group per due bucket (overdue: most recently due first; others soonest first). */
export function byBucket<T extends Item>(items: readonly T[], today: Date, groups = ""): ItemGroup<T>[] {
  const out = BUCKETS.map((b) => ({ b, items: items.filter((i) => bucketOf(i, today) === b).sort(b === "overdue" ? latest : soonest) })).filter((g) => g.items.length);
  return out.map(({ b, items: its }) => ({
    key: b,
    label: BUCKET_LABEL[b],
    items: its,
    open: isOpen(groups, b, OPEN_BY_DEFAULT.includes(b) || out.length === 1),
    late: b === "overdue" ? its.length : 0,
  }));
}

/** A stage picked: one group per board, the biggest first; all open when few (or the stage is late / today). */
export function byBoard<T extends Item>(items: readonly T[], today: Date, stage: Bucket, groups = ""): ItemGroup<T>[] {
  const m = new Map<string, T[]>();
  for (const it of items) {
    const b = boardName(it.board) || "No board";
    m.set(b, [...(m.get(b) ?? []), it]);
  }
  const out = [...m.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
  const all = out.length <= 3 || stage === "overdue" || stage === "today";
  return out.map(([name, its], i) => {
    const key = `b:${name}`;
    return { key, label: name, items: its.sort(stage === "overdue" ? latest : soonest), open: isOpen(groups, key, all || i === 0), late: its.filter((x) => daysLate(x, today) > 0).length };
  });
}

/** The due day in words: "Today", "Tomorrow", "Oct 24", "No due date". */
export const dueText = (item: Due, today: Date) => dueLabel(item.end_date, today);
