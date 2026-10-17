// Due-date buckets for "My Tuesday": overdue · this week · later · no date (done items last).

import type { TuesdayItem } from "./types";

export type DueBucket = "overdue" | "week" | "later" | "none" | "done";
export const DUE_BUCKETS: DueBucket[] = ["overdue", "week", "later", "none", "done"];
export const DUE_LABEL: Record<DueBucket, string> = {
  overdue: "Overdue",
  week: "This week",
  later: "Later",
  none: "No due date",
  done: "Done",
};

/** Local "YYYY-MM-DD" for a date (Tuesday dates are plain days). */
export function isoDay(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

export function dueBucket(item: Pick<TuesdayItem, "end_date" | "status">, today: Date): DueBucket {
  if (item.status === "done") return "done";
  const due = item.end_date?.slice(0, 10);
  if (!due) return "none";
  if (due < isoDay(today)) return "overdue";
  return due <= isoDay(addDays(today, 6)) ? "week" : "later";
}

/** Items grouped by bucket, soonest due first (overdue: most recently due first); empty buckets omitted. */
export function groupByDue<T extends Pick<TuesdayItem, "end_date" | "status" | "title">>(items: readonly T[], today: Date) {
  const out = new Map<DueBucket, T[]>();
  for (const b of DUE_BUCKETS) out.set(b, []);
  for (const it of items) out.get(dueBucket(it, today))!.push(it);
  const by = (a: T, b: T) => (a.end_date ?? "9999").localeCompare(b.end_date ?? "9999") || a.title.localeCompare(b.title);
  const recent = (a: T, b: T) => (b.end_date ?? "").localeCompare(a.end_date ?? "") || a.title.localeCompare(b.title);
  return DUE_BUCKETS.map((bucket) => ({ bucket, items: out.get(bucket)!.sort(bucket === "overdue" ? recent : by) })).filter((g) => g.items.length);
}

/** Whole days from `day` to today (positive when `day` is past). */
function daysLate(day: string, today: Date): number {
  const [y, m, d] = day.slice(0, 10).split("-").map(Number);
  const due = new Date(y, m - 1, d), now = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.round((now.getTime() - due.getTime()) / 86_400_000);
}

/** One lateness style, in days, so neighbours compare at a glance (R3 P2 18, R5 F23): "1 day late", "20 days late"; past ~3 months "4 months late". */
export function lateWords(days: number): string {
  if (days < 90) return `${days} day${days === 1 ? "" : "s"} late`;
  return `${Math.floor(days / 30)} months late`;
}

/** "Jul 6 · 3 mo late" for an open item past due, else `dueLabel` ("Tomorrow", "Oct 24", "No due date"). */
export function dueWords(item: Pick<TuesdayItem, "end_date" | "status">, today: Date): { text: string; late: boolean } {
  const day = item.end_date?.slice(0, 10);
  if (!day) return { text: "No due date", late: false };
  const late = item.status !== "done" ? daysLate(day, today) : 0;
  return late > 0 ? { text: `${dueLabel(day, today)} · ${lateWords(late)}`, late: true } : { text: dueLabel(day, today), late: false };
}

/** "Today", "Tomorrow", "Yesterday", "Oct 24" or "Oct 24, 2027". */
export function dueLabel(day: string | null | undefined, today: Date): string {
  if (!day) return "No due date";
  const d = day.slice(0, 10);
  const words: Record<string, string> = { [isoDay(today)]: "Today", [isoDay(addDays(today, 1))]: "Tomorrow", [isoDay(addDays(today, -1))]: "Yesterday" };
  if (words[d]) return words[d];
  const [y, m, dd] = d.split("-").map(Number);
  const date = new Date(y, m - 1, dd);
  const opts: Intl.DateTimeFormatOptions = y === today.getFullYear() ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" };
  return Number.isNaN(date.getTime()) ? d : date.toLocaleDateString([], opts);
}
