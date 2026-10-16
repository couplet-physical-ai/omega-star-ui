// Due-date buckets for "My Tuesday": overdue · this week · later · no date (done items last).

import type { TuesdayItem } from "./types";

export type DueBucket = "overdue" | "week" | "later" | "none" | "done";
export const DUE_BUCKETS: DueBucket[] = ["overdue", "week", "later", "none", "done"];
export const DUE_LABEL: Record<DueBucket, string> = {
  overdue: "Overdue",
  week: "This week",
  later: "Later",
  none: "No date",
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

/** Items grouped by bucket, each sorted by due date then title; empty buckets omitted. */
export function groupByDue<T extends Pick<TuesdayItem, "end_date" | "status" | "title">>(items: readonly T[], today: Date) {
  const out = new Map<DueBucket, T[]>();
  for (const b of DUE_BUCKETS) out.set(b, []);
  for (const it of items) out.get(dueBucket(it, today))!.push(it);
  const by = (a: T, b: T) => (a.end_date ?? "9999").localeCompare(b.end_date ?? "9999") || a.title.localeCompare(b.title);
  return DUE_BUCKETS.map((bucket) => ({ bucket, items: out.get(bucket)!.sort(by) })).filter((g) => g.items.length);
}

/** "Today", "Tomorrow", "Yesterday", "Oct 24" or "Oct 24, 2027". */
export function dueLabel(day: string | null | undefined, today: Date): string {
  if (!day) return "No date";
  const d = day.slice(0, 10);
  const words: Record<string, string> = { [isoDay(today)]: "Today", [isoDay(addDays(today, 1))]: "Tomorrow", [isoDay(addDays(today, -1))]: "Yesterday" };
  if (words[d]) return words[d];
  const [y, m, dd] = d.split("-").map(Number);
  const date = new Date(y, m - 1, dd);
  const opts: Intl.DateTimeFormatOptions = y === today.getFullYear() ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" };
  return Number.isNaN(date.getTime()) ? d : date.toLocaleDateString([], opts);
}
