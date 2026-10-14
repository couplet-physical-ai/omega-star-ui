// Pure logic for the O&M board (catalog kind "ops.board"): types, sample seed, moves, filters.
// Nothing here touches React, the DOM or the store, so it is all unit-tested in board.test.ts.

export type Status = "planned" | "scheduled" | "in_progress" | "done";
export type AssigneeKind = "human" | "robot";
export type WhoFilter = "all" | AssigneeKind;

export const STATUSES: Status[] = ["planned", "scheduled", "in_progress", "done"];
export const STATUS_LABEL: Record<Status, string> = {
  planned: "Planned",
  scheduled: "Scheduled",
  in_progress: "In progress",
  done: "Done",
};

export interface OpsCard {
  id: string;
  title: string;
  site: string;
  /** Local calendar date "YYYY-MM-DD", or "" when not set. */
  due: string;
  assignee: string;
  assigneeKind: AssigneeKind;
  status: Status;
  /** Free text, e.g. "every 2 weeks". */
  recurrence?: string;
  /** Estimated hours of work. */
  hours?: number;
}

export interface BoardData {
  v: 1;
  /** True while the board still holds the made-up seed (until the user clears it). */
  sample: boolean;
  cards: OpsCard[];
}

export const storeKey = (tabId: string) => `ops.board/${tabId}`;

/** Known robot assignees. DEXI-5 drones fly under Jev, our agent; Go2 is the Unitree quadruped. */
export const ROBOTS = ["DEXI-5 (Jev)", "Go2"];
export const SAMPLE_PEOPLE = ["Field tech A", "Field tech B", "Site lead (sample)"];
export const SAMPLE_SITES = ["Sample site A", "Sample site B", "Austin HQ"];

export function isRobotName(name: string): boolean {
  return /\b(dexi|go2|jev|drone|robot|quadruped)\b/i.test(name);
}

// ---------- dates ----------

const pad = (n: number) => String(n).padStart(2, "0");

/** Today's local date as "YYYY-MM-DD". */
export function todayISO(d: Date = new Date()): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  return todayISO(new Date(y, m - 1, d + n));
}

/** Whole days from `today` to `iso` (negative when past). */
export function daysUntil(iso: string, today: string): number {
  const [y1, m1, d1] = iso.split("-").map(Number);
  const [y2, m2, d2] = today.split("-").map(Number);
  return Math.round((Date.UTC(y1, m1 - 1, d1) - Date.UTC(y2, m2 - 1, d2)) / 86_400_000);
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Due before today and not done. */
export function isOverdue(card: OpsCard, today: string): boolean {
  return card.status !== "done" && ISO_DATE.test(card.due) && card.due < today;
}

/** Due today or within `days` days, not done, not overdue. */
export function isDueSoon(card: OpsCard, today: string, days = 2): boolean {
  if (card.status === "done" || !ISO_DATE.test(card.due) || card.due < today) return false;
  return daysUntil(card.due, today) <= days;
}

export type DueState = "overdue" | "soon" | "ok" | "none";
export function dueState(card: OpsCard, today: string): DueState {
  if (!ISO_DATE.test(card.due)) return "none";
  if (isOverdue(card, today)) return "overdue";
  if (isDueSoon(card, today)) return "soon";
  return "ok";
}

export function formatDue(iso: string, today: string): string {
  if (!ISO_DATE.test(iso)) return "No due date";
  const n = daysUntil(iso, today);
  const [y, m, d] = iso.split("-").map(Number);
  const label = new Date(y, m - 1, d).toLocaleDateString("en-US", { month: "short", day: "numeric" });
  if (n === 0) return `${label} (today)`;
  if (n === 1) return `${label} (tomorrow)`;
  if (n < 0) return `${label} (${-n}d ago)`;
  return label;
}

// ---------- ids ----------

let seq = 0;
export function newId(): string {
  seq += 1;
  return `c-${Date.now().toString(36)}-${seq.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

// ---------- seed ----------

type SeedRow = [string, string, number, string, Status, string?, number?];

/** The made-up sample board. Dates are relative to `today` so some are overdue and some soon. */
export function seedCards(today: string = todayISO()): OpsCard[] {
  const rows: SeedRow[] = [
    ["Hive lens cleaning", "Sample site A", 2, "DEXI-5 (Jev)", "scheduled", "every 2 weeks", 6],
    ["Hive lens cleaning", "Sample site B", 9, "DEXI-5 (Jev)", "planned", "every 2 weeks", 8],
    ["PCU inspection", "Sample site A", -1, "Field tech A", "in_progress", "monthly", 3],
    ["Blower service", "Sample site B", -3, "Field tech B", "planned", "every 6 months", 5],
    ["Receiver inspection", "Sample site A", 5, "DEXI-5 (Jev)", "scheduled", "monthly", 2],
    ["RFID inventory audit by drone", "Sample site B", 1, "DEXI-5 (Jev)", "in_progress", "quarterly", 1.5],
    ["Thermal storage check", "Sample site A", -2, "Field tech A", "done", "weekly", 1],
    ["Perimeter walk by Go2", "Sample site B", 1, "Go2", "scheduled", "weekly", 2],
    ["Perimeter walk by Go2", "Sample site A", -5, "Go2", "done", "weekly", 2],
    ["Spare parts restock", "Austin HQ", 12, "Site lead (sample)", "planned", "monthly", 2],
    ["Go2 battery and leg service", "Austin HQ", 7, "Field tech B", "scheduled", "quarterly", 3],
    ["DEXI-5 drone calibration", "Austin HQ", 3, "Field tech A", "in_progress", undefined, 4],
    ["Receiver inspection", "Sample site B", -4, "DEXI-5 (Jev)", "done", "monthly", 2],
  ];
  return rows.map(([title, site, offset, assignee, status, recurrence, hours], i) => ({
    id: `sample-${i + 1}`,
    title,
    site,
    due: addDays(today, offset),
    assignee,
    assigneeKind: isRobotName(assignee) ? "robot" : "human",
    status,
    ...(recurrence ? { recurrence } : {}),
    ...(hours !== undefined ? { hours } : {}),
  }));
}

export function seedBoard(today?: string): BoardData {
  return { v: 1, sample: true, cards: seedCards(today) };
}

export function emptyBoard(): BoardData {
  return { v: 1, sample: false, cards: [] };
}

// ---------- normalisation ----------

const str = (x: unknown) => (typeof x === "string" ? x : "");

function normCard(raw: unknown): OpsCard | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const title = str(r.title).trim();
  if (!title) return null;
  const status = STATUSES.includes(r.status as Status) ? (r.status as Status) : "planned";
  const assignee = str(r.assignee).trim();
  const assigneeKind: AssigneeKind =
    r.assigneeKind === "robot" || r.assigneeKind === "human"
      ? r.assigneeKind
      : isRobotName(assignee)
        ? "robot"
        : "human";
  const card: OpsCard = {
    id: str(r.id) || newId(),
    title,
    site: str(r.site).trim(),
    due: ISO_DATE.test(str(r.due)) ? str(r.due) : "",
    assignee,
    assigneeKind,
    status,
  };
  const rec = str(r.recurrence).trim();
  if (rec) card.recurrence = rec;
  const hours = typeof r.hours === "number" ? r.hours : Number(r.hours);
  if (r.hours !== undefined && r.hours !== "" && Number.isFinite(hours) && hours >= 0) card.hours = hours;
  return card;
}

/** Turns whatever came out of the store into a valid board, or null if it is not one. */
export function normalise(raw: unknown): BoardData | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (r.v !== 1 || !Array.isArray(r.cards)) return null;
  const seen = new Set<string>();
  const cards: OpsCard[] = [];
  for (const c of r.cards) {
    const card = normCard(c);
    if (!card) continue;
    if (seen.has(card.id)) card.id = newId();
    seen.add(card.id);
    cards.push(card);
  }
  return { v: 1, sample: r.sample === true, cards };
}

// ---------- moves ----------

/**
 * Moves card `id` into `toStatus`, at position `index` among that column's cards (end when
 * omitted or out of range). Order within a column is the order in the array. Returns a new array.
 */
export function moveCard(cards: OpsCard[], id: string, toStatus: Status, index?: number): OpsCard[] {
  const from = cards.findIndex((c) => c.id === id);
  if (from < 0) return cards;
  const card = { ...cards[from], status: toStatus };
  const rest = cards.filter((c) => c.id !== id);
  const slots: number[] = [];
  rest.forEach((c, i) => c.status === toStatus && slots.push(i));
  let at: number;
  if (index === undefined || index >= slots.length) at = slots.length ? slots[slots.length - 1] + 1 : rest.length;
  else at = slots[Math.max(0, index)];
  rest.splice(at, 0, card);
  return rest;
}

/** Index in `status`'s full column of card `beforeId` (for drop-before-card), or undefined. */
export function columnIndexOf(cards: OpsCard[], status: Status, beforeId: string, movingId?: string): number | undefined {
  const col = cards.filter((c) => c.status === status && c.id !== movingId);
  const i = col.findIndex((c) => c.id === beforeId);
  return i < 0 ? undefined : i;
}

/** The neighbouring status (for the arrow buttons), or null at the ends. */
export function stepStatus(s: Status, dir: -1 | 1): Status | null {
  return STATUSES[STATUSES.indexOf(s) + dir] ?? null;
}

export function upsertCard(cards: OpsCard[], card: OpsCard): OpsCard[] {
  const i = cards.findIndex((c) => c.id === card.id);
  if (i < 0) return [...cards, card];
  const prev = cards[i];
  if (prev.status !== card.status) return moveCard(cards.map((c) => (c.id === card.id ? card : c)), card.id, card.status);
  return cards.map((c) => (c.id === card.id ? card : c));
}

export function removeCard(cards: OpsCard[], id: string): OpsCard[] {
  return cards.filter((c) => c.id !== id);
}

// ---------- filters & grouping ----------

export interface Filter {
  site: string; // "all" or a site name
  who: WhoFilter;
}

export function filterCards(cards: OpsCard[], f: Filter): OpsCard[] {
  return cards.filter(
    (c) => (f.site === "all" || c.site === f.site) && (f.who === "all" || c.assigneeKind === f.who),
  );
}

export function groupByStatus(cards: OpsCard[]): Record<Status, OpsCard[]> {
  const g: Record<Status, OpsCard[]> = { planned: [], scheduled: [], in_progress: [], done: [] };
  for (const c of cards) g[c.status].push(c);
  return g;
}

export function sitesOf(cards: OpsCard[]): string[] {
  return [...new Set(cards.map((c) => c.site).filter(Boolean))].sort((a, b) => a.localeCompare(b));
}

export function assigneesOf(cards: OpsCard[]): string[] {
  return [...new Set([...ROBOTS, ...cards.map((c) => c.assignee).filter(Boolean)])];
}

export interface Summary {
  open: number;
  overdue: number;
  robotHours: number;
  humanHours: number;
}

/** Open work (not done): counts and estimated hours split robot vs people. */
export function summarise(cards: OpsCard[], today: string): Summary {
  const s: Summary = { open: 0, overdue: 0, robotHours: 0, humanHours: 0 };
  for (const c of cards) {
    if (c.status === "done") continue;
    s.open += 1;
    if (isOverdue(c, today)) s.overdue += 1;
    if (c.assigneeKind === "robot") s.robotHours += c.hours ?? 0;
    else s.humanHours += c.hours ?? 0;
  }
  return s;
}

export function sumHours(cards: OpsCard[]): number {
  return cards.reduce((n, c) => n + (c.hours ?? 0), 0);
}

export const fmtHours = (h: number) => `${Number.isInteger(h) ? h : h.toFixed(1)} h`;
