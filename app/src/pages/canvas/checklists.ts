// Checklists are board shapes (type "checklist": a title, columns, one pick per row); the side
// panel lists them from the live board's read so they work offline too.

import { fromJson } from "./json";

export interface ChecklistSummary {
  id: string;
  title: string;
  rows: number;
  picked: number;
  /** Count per column, in column order. */
  tally: [string, number][];
}

interface RawRow {
  pick?: unknown;
}

interface RawShape {
  id?: unknown;
  type?: unknown;
  title?: unknown;
  rows?: RawRow[];
  tally?: unknown;
}

function tallyOf(t: unknown): [string, number][] {
  if (Array.isArray(t)) return t.filter((p): p is [string, number] => Array.isArray(p) && typeof p[0] === "string" && typeof p[1] === "number");
  if (t && typeof t === "object") return Object.entries(t as Record<string, unknown>).filter((e): e is [string, number] => typeof e[1] === "number");
  return [];
}

function summary(s: RawShape): ChecklistSummary | null {
  if (s.type !== "checklist" || typeof s.id !== "string") return null;
  const rows = Array.isArray(s.rows) ? s.rows : [];
  const title = typeof s.title === "string" && s.title.trim() ? s.title.trim() : "Checklist";
  return { id: s.id, title, rows: rows.length, picked: rows.filter((r) => typeof r?.pick === "string" && r.pick).length, tally: tallyOf(s.tally) };
}

/** The checklists in a read result (copperCanvas.read or GET …/read), in board order. */
export function checklistSummaries(read: unknown): ChecklistSummary[] {
  const shapes = (fromJson(read) as { shapes?: RawShape[] } | null)?.shapes;
  if (!Array.isArray(shapes)) return [];
  return shapes.map(summary).filter((c): c is ChecklistSummary => !!c);
}
