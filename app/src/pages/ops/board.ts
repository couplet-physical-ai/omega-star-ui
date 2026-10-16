// Pure model of the O&M board (kind "ops.board"): faults, NCRs and the Tuesday items linked to
// each site become cards in site lanes × status columns. No React, DOM or store; see board.test.ts.

import type { Agent, Fault, LocalChange, Ncr, Person, Site, WriteMethod } from "../../omega/data";
import type { Commissioning, EmsLink, FunctionalLocation, InstalledAsset } from "../../omega/data";
import { patchSnapshot, siteIndex, siteItems, normStatus, TUESDAY_STATUS_LABEL } from "./tuesday";
import type { LinkRow, SiteItem, TuesdayStatus } from "./tuesday";

export type CardKind = "fault" | "ncr" | "tuesday";
export type Column = "new" | "in_work" | "planned" | "done";
export type Severity = "critical" | "major" | "minor" | "info";
export type SeverityFilter = "all" | "major" | "critical";

export const COLUMNS: Column[] = ["new", "in_work", "planned", "done"];
export const COLUMN_LABEL: Record<Column, string> = { new: "New", in_work: "In work", planned: "Planned", done: "Done · 30 d" };
export const KIND_LABEL: Record<CardKind, string> = { fault: "Fault", ncr: "NCR", tuesday: "Tuesday" };
export const SEVERITY_RANK: Record<Severity, number> = { critical: 3, major: 2, minor: 1, info: 0 };
export const DONE_WINDOW_DAYS = 30;
const DAY = 86_400_000;

export interface OpsInput {
  sites: readonly Site[];
  faults: readonly Fault[];
  ncrs: readonly Ncr[];
  installed: readonly InstalledAsset[];
  commissionings: readonly Commissioning[];
  links: readonly LinkRow[];
  people: readonly Person[];
  agents: readonly Agent[];
}

/** Every mirrored table the board and the deployment timeline read. */
export interface OpsData extends OpsInput {
  emsLinks: readonly EmsLink[];
  fls: readonly FunctionalLocation[];
}

export interface Me {
  email: string | null;
  personId: string | null;
}

export type OpenTarget = { kind: "os.entity"; params: { type: string; id: string } } | { kind: "app"; params: { url: string } };

export interface OpsCard {
  key: string;
  kind: CardKind;
  /** Fault / NCR id, or the Tuesday item id as "node:4211". */
  id: string;
  ref: string;
  title: string;
  siteId: string | null;
  severity: Severity | null;
  status: string;
  statusLabel: string;
  column: Column;
  /** When it was raised (ms), or null for Tuesday items. */
  openedAt: number | null;
  ageDays: number | null;
  owner: string;
  mine: boolean;
  /** Tuesday due date "YYYY-MM-DD". */
  due: string | null;
  overdue: boolean;
  open: OpenTarget | null;
  fault?: Fault;
  ncr?: Ncr;
  tuesday?: SiteItem;
}

// ---------- names ----------

export interface Names {
  person(id: string | null): string | null;
  agent(id: string | null): string | null;
  email(email: string | null): string | null;
}

export function names(people: readonly Person[], agents: readonly Agent[]): Names {
  const label = (p: Person) => p.name || p.email.split("@")[0];
  const byId = new Map(people.map((p) => [p.id, label(p)]));
  const byEmail = new Map(people.map((p) => [p.email.toLowerCase(), label(p)]));
  const agentById = new Map(agents.map((a) => [a.id, a.name]));
  return {
    person: (id) => (id ? (byId.get(id) ?? null) : null),
    agent: (id) => (id ? (agentById.get(id) ?? null) : null),
    email: (e) => (e ? (byEmail.get(e.toLowerCase()) ?? e.split("@")[0]) : null),
  };
}

// ---------- dates ----------

const ms = (iso: string | null | undefined) => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? t : null;
};

/** Local calendar day "YYYY-MM-DD" of an instant. */
export function dayOf(t: number): string {
  const d = new Date(t);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const ageDays = (from: number | null, now: number) => (from === null ? null : Math.max(0, Math.floor((now - from) / DAY)));

/** "3d", "5h", "just now". */
export function fmtAge(from: number | null, now: number): string {
  if (from === null) return "";
  const h = Math.floor((now - from) / 3_600_000);
  if (h < 1) return "just now";
  if (h < 48) return `${h}h`;
  return `${Math.floor(h / 24)}d`;
}

/** "Oct 24", with the year when it is not this year. */
export function fmtDue(day: string, today: string): string {
  const [y, m, d] = day.split("-").map(Number);
  const opts: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" };
  if (String(y) !== today.slice(0, 4)) opts.year = "numeric";
  return new Date(y, m - 1, d).toLocaleDateString("en-US", opts);
}

// ---------- cards ----------

const FAULT_COLUMN: Record<Fault["status"], Column> = { open: "new", acknowledged: "in_work", closed: "done" };
const NCR_COLUMN: Record<Ncr["status"], Column> = { open: "new", review: "in_work", dispositioned: "in_work", closed: "done" };
const TUESDAY_COLUMN: Record<TuesdayStatus, Column> = { not_started: "planned", in_progress: "in_work", blocked: "in_work", done: "done" };
const FAULT_STATUS_LABEL: Record<Fault["status"], string> = { open: "Open", acknowledged: "Acknowledged", closed: "Closed" };
const NCR_STATUS_LABEL: Record<Ncr["status"], string> = { open: "Open", review: "In review", dispositioned: "Dispositioned", closed: "Closed" };
const SOURCE_LABEL: Record<string, string> = { ems: "EMS", robot: "Robot", human: "Field report", test: "Test" };

const entity = (type: string, id: string): OpenTarget => ({ kind: "os.entity", params: { type, id } });
const isMe = (me: Me, personId: string | null) => !!me.personId && personId === me.personId;
const sameEmail = (a: string | null, b: string | null) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

/** Who last touched a fault or NCR: the person, else the agent, else a fallback. */
function actor(n: Names, row: { person_id: string | null; agent_id: string | null }, fallback: string): string {
  return n.person(row.person_id) ?? n.agent(row.agent_id) ?? fallback;
}

function faultCard(f: Fault, n: Names, me: Me, now: number): OpsCard {
  const openedAt = ms(f.occurred_at);
  return {
    key: `fault:${f.id}`,
    kind: "fault",
    id: f.id,
    ref: f.code || "Fault",
    title: f.title,
    siteId: f.site_id,
    severity: f.severity,
    status: f.status,
    statusLabel: FAULT_STATUS_LABEL[f.status],
    column: FAULT_COLUMN[f.status],
    openedAt,
    ageDays: ageDays(openedAt, now),
    owner: actor(n, f, SOURCE_LABEL[f.source] ?? f.source),
    mine: isMe(me, f.person_id),
    due: null,
    overdue: false,
    open: entity("fault", f.id),
    fault: f,
  };
}

function ncrCard(r: Ncr, n: Names, me: Me, now: number): OpsCard {
  const openedAt = ms(r.created_at);
  return {
    key: `ncr:${r.id}`,
    kind: "ncr",
    id: r.id,
    ref: r.ncr_number,
    title: r.title,
    siteId: r.site_id,
    severity: r.severity,
    status: r.status,
    statusLabel: NCR_STATUS_LABEL[r.status],
    column: NCR_COLUMN[r.status],
    openedAt,
    ageDays: ageDays(openedAt, now),
    owner: actor(n, r, ""),
    mine: isMe(me, r.person_id),
    due: null,
    overdue: false,
    open: entity("ncr", r.id),
    ncr: r,
  };
}

function tuesdayCard(s: SiteItem, n: Names, me: Me, today: string): OpsCard {
  const it = s.item;
  const status = normStatus(it.status);
  const due = it.end_date ? it.end_date.slice(0, 10) : null;
  const overdue = status !== "done" && due !== null && due < today;
  return {
    key: `tuesday:${s.key}`,
    kind: "tuesday",
    id: `${it.kind}:${it.id}`,
    ref: it.board || "Tuesday",
    title: it.title || `Tuesday item ${it.id}`,
    siteId: s.siteId,
    severity: null,
    status,
    statusLabel: TUESDAY_STATUS_LABEL[status],
    column: TUESDAY_COLUMN[status],
    openedAt: null,
    ageDays: null,
    owner: n.email(it.owner_email) ?? "Unassigned",
    mine: sameEmail(me.email, it.owner_email),
    due,
    overdue,
    open: it.url ? { kind: "app", params: { url: it.url } } : null,
    tuesday: s,
  };
}

/** When a done card was finished, for the 30-day window (null: keep it). */
function doneAt(c: OpsCard): number | null {
  if (c.fault) return ms(c.fault.closed_at);
  if (c.ncr) return ms(c.ncr.closed_at);
  return ms(c.tuesday?.item.updated_at);
}

const recent = (c: OpsCard, now: number) => {
  if (c.column !== "done") return true;
  const t = doneAt(c);
  return t === null || now - t <= DONE_WINDOW_DAYS * DAY;
};

/** Every card on the board (done ones from the last 30 days only). */
export function buildCards(input: OpsInput, me: Me, now: number): OpsCard[] {
  const n = names(input.people, input.agents);
  const today = dayOf(now);
  const ix = siteIndex(input);
  const cards = [
    ...input.faults.map((f) => faultCard(f, n, me, now)),
    ...input.ncrs.map((r) => ncrCard(r, n, me, now)),
    ...siteItems(input.links, ix).map((s) => tuesdayCard(s, n, me, today)),
  ];
  return cards.filter((c) => recent(c, now));
}

// ---------- filters ----------

export interface Filter {
  /** "all", a site id, or "none" for cards with no site. */
  site: string;
  kind: "all" | CardKind;
  severity: SeverityFilter;
  mine: boolean;
  search: string;
}

export const NO_FILTER: Filter = { site: "all", kind: "all", severity: "all", mine: false, search: "" };

const SEVERITY_MIN: Record<SeverityFilter, number> = { all: -1, major: 2, critical: 3 };

export const isFiltered = (f: Filter) => f.kind !== "all" || f.severity !== "all" || f.mine || f.search.trim() !== "";

const siteMatch = (c: OpsCard, site: string) => site === "all" || (site === "none" ? c.siteId === null : c.siteId === site);
const sevMatch = (c: OpsCard, sev: SeverityFilter) => sev === "all" || (c.severity !== null && SEVERITY_RANK[c.severity] >= SEVERITY_MIN[sev]);
const textMatch = (c: OpsCard, q: string) => !q || [c.title, c.ref, c.owner, c.statusLabel].some((s) => s.toLowerCase().includes(q));

export function filterCards(cards: readonly OpsCard[], f: Filter): OpsCard[] {
  const q = f.search.trim().toLowerCase();
  return cards.filter(
    (c) => siteMatch(c, f.site) && (f.kind === "all" || c.kind === f.kind) && sevMatch(c, f.severity) && (!f.mine || c.mine) && textMatch(c, q),
  );
}

// ---------- lanes ----------

export interface Lane {
  /** Site id, or "none". */
  id: string;
  site: Site | null;
  columns: Record<Column, OpsCard[]>;
  /** Cards not done. */
  open: number;
  overdue: number;
  worst: Severity | null;
}

const sevRank = (c: OpsCard) => (c.severity ? SEVERITY_RANK[c.severity] : -1);
const dueKey = (c: OpsCard) => c.due ?? "9999";

/** Column order: worst and oldest first; planned by due date; done newest first. */
const ORDER: Record<Column, (a: OpsCard, b: OpsCard) => number> = {
  new: (a, b) => sevRank(b) - sevRank(a) || (a.openedAt ?? 0) - (b.openedAt ?? 0),
  in_work: (a, b) => sevRank(b) - sevRank(a) || dueKey(a).localeCompare(dueKey(b)) || (a.openedAt ?? 0) - (b.openedAt ?? 0),
  planned: (a, b) => dueKey(a).localeCompare(dueKey(b)) || a.title.localeCompare(b.title),
  done: (a, b) => (doneAt(b) ?? 0) - (doneAt(a) ?? 0),
};

function emptyColumns(): Record<Column, OpsCard[]> {
  return { new: [], in_work: [], planned: [], done: [] };
}

function worstOf(cards: OpsCard[]): Severity | null {
  let worst: Severity | null = null;
  for (const c of cards) if (c.column !== "done" && c.severity && (!worst || SEVERITY_RANK[c.severity] > SEVERITY_RANK[worst])) worst = c.severity;
  return worst;
}

function lane(id: string, site: Site | null, cards: OpsCard[]): Lane {
  const columns = emptyColumns();
  for (const c of cards) columns[c.column].push(c);
  for (const col of COLUMNS) columns[col].sort(ORDER[col]);
  const live = cards.filter((c) => c.column !== "done");
  return { id, site, columns, open: live.length, overdue: live.filter((c) => c.overdue).length, worst: worstOf(cards) };
}

const laneRank = (l: Lane) => (l.worst ? SEVERITY_RANK[l.worst] : -1);
const laneName = (l: Lane) => l.site?.code ?? "~";

/**
 * One lane per site (every site in the site filter, even with no cards: those are healthy),
 * plus a "No site" lane when cards have none. Busiest and worst first.
 */
export function buildLanes(cards: readonly OpsCard[], sites: readonly Site[], site = "all"): Lane[] {
  const bySite = new Map<string, OpsCard[]>();
  for (const c of cards) {
    const k = c.siteId ?? "none";
    bySite.set(k, [...(bySite.get(k) ?? []), c]);
  }
  const known = new Set(sites.map((s) => s.id));
  const lanes = sites.filter((s) => site === "all" || s.id === site).map((s) => lane(s.id, s, bySite.get(s.id) ?? []));
  const orphans = [...bySite.entries()].filter(([k]) => k === "none" || !known.has(k)).flatMap(([, cs]) => cs);
  if (orphans.length && (site === "all" || site === "none")) lanes.push(lane("none", null, orphans));
  return lanes.sort((a, b) => laneRank(b) - laneRank(a) || b.open - a.open || laneName(a).localeCompare(laneName(b)));
}

export interface Summary {
  faults: number;
  ncrs: number;
  planned: number;
  overdue: number;
  critical: number;
}

/** Open counts over the given cards. */
export function summarise(cards: readonly OpsCard[]): Summary {
  const s: Summary = { faults: 0, ncrs: 0, planned: 0, overdue: 0, critical: 0 };
  for (const c of cards) {
    if (c.column === "done") continue;
    if (c.kind === "fault") s.faults += 1;
    else if (c.kind === "ncr") s.ncrs += 1;
    else s.planned += 1;
    if (c.overdue) s.overdue += 1;
    if (c.severity === "critical") s.critical += 1;
  }
  return s;
}

// ---------- actions ----------

export type ActionId = "ack" | "close" | "disposition" | "plan" | "start" | "block" | "finish";

export const ACTION_LABEL: Record<ActionId, string> = {
  ack: "Acknowledge",
  close: "Close",
  disposition: "Disposition…",
  plan: "Not started",
  start: "Start",
  block: "Blocked",
  finish: "Done",
};

export type DispositionKind = NonNullable<Ncr["disposition"]>;
export const DISPOSITIONS: DispositionKind[] = ["use_as_is", "rework", "repair", "scrap", "return_to_vendor"];
export const DISPOSITION_LABEL: Record<string, string> = {
  use_as_is: "Use as is",
  rework: "Rework",
  repair: "Repair",
  scrap: "Scrap",
  return_to_vendor: "Return to vendor",
};

const FAULT_ACTIONS: Record<string, ActionId[]> = { open: ["ack", "close"], acknowledged: ["close"] };
const NCR_ACTIONS: Record<string, ActionId[]> = { open: ["disposition"], review: ["disposition"], dispositioned: ["close"] };
const TUESDAY_ACTIONS: Record<TuesdayStatus, ActionId[]> = {
  not_started: ["start", "finish"],
  in_progress: ["finish", "block"],
  blocked: ["start", "finish"],
  done: ["start"],
};

/** Actions the server has real endpoints for, given the card's state. */
export function actionsFor(c: OpsCard, tuesdayWritable: boolean): ActionId[] {
  if (c.kind === "fault") return FAULT_ACTIONS[c.status] ?? [];
  if (c.kind === "ncr") return NCR_ACTIONS[c.status] ?? [];
  const writable = tuesdayWritable && c.tuesday?.item.kind === "node";
  return writable ? TUESDAY_ACTIONS[normStatus(c.status)] : [];
}

export function actionLabel(c: OpsCard, a: ActionId): string {
  return a === "start" && c.status === "done" ? "Reopen" : ACTION_LABEL[a];
}

export interface WriteReq {
  method: WriteMethod;
  path: string;
  body?: unknown;
  optimistic: LocalChange[];
}

export interface ActionExtra {
  disposition?: string;
  note?: string;
}

const TUESDAY_TARGET: Partial<Record<ActionId, TuesdayStatus>> = { plan: "not_started", start: "in_progress", block: "blocked", finish: "done" };

function faultReq(f: Fault, a: ActionId, nowIso: string): WriteReq {
  const row: Fault = a === "ack" ? { ...f, status: "acknowledged", acknowledged_at: nowIso } : { ...f, status: "closed", closed_at: nowIso };
  const verb = a === "ack" ? "acknowledge" : "close";
  return { method: "POST", path: `/faults/${f.id}/${verb}`, optimistic: [{ type: "faults", row }] };
}

function ncrReq(r: Ncr, a: ActionId, x: ActionExtra, nowIso: string): WriteReq {
  if (a === "close") return { method: "POST", path: `/ncrs/${r.id}/close`, optimistic: [{ type: "ncrs", row: { ...r, status: "closed", closed_at: nowIso } }] };
  if (!x.disposition || !DISPOSITIONS.includes(x.disposition as DispositionKind)) {
    throw new Error(`disposition must be one of ${DISPOSITIONS.join(", ")}`);
  }
  const row: Ncr = { ...r, status: "dispositioned", disposition: x.disposition as DispositionKind, disposition_note: x.note ?? "" };
  return { method: "POST", path: `/ncrs/${r.id}/disposition`, body: { disposition: x.disposition, note: x.note ?? "" }, optimistic: [{ type: "ncrs", row }] };
}

/** PATCH a Tuesday node as the signed-in person; every link row's snapshot follows at once. */
export function tuesdayPatch(s: SiteItem, patch: { status?: TuesdayStatus; owner_email?: string; end_date?: string }): WriteReq {
  if (s.item.kind !== "node") throw new Error("Only Tuesday store items (nodes) can be changed from Omegastar");
  const optimistic = s.links.map((l) => ({ type: "tuesday_links" as const, row: patchSnapshot(l, patch) }));
  return { method: "PATCH", path: `/tuesday/items/node/${s.item.id}`, body: patch, optimistic };
}

/** The write for one action on one card. Throws when the action does not apply. */
export function actionRequest(c: OpsCard, a: ActionId, x: ActionExtra = {}, nowIso = new Date().toISOString()): WriteReq {
  if (c.fault && (a === "ack" || a === "close")) return faultReq(c.fault, a, nowIso);
  if (c.ncr && (a === "close" || a === "disposition")) return ncrReq(c.ncr, a, x, nowIso);
  const to = TUESDAY_TARGET[a];
  if (c.tuesday && to) return tuesdayPatch(c.tuesday, { status: to });
  throw new Error(`${ACTION_LABEL[a]} does not apply to a ${KIND_LABEL[c.kind]}`);
}

/** Moving a card to a column = this action (null: no such move for that kind). */
const MOVES: Record<CardKind, Partial<Record<Column, ActionId>>> = {
  fault: { in_work: "ack", done: "close" },
  ncr: { in_work: "disposition", done: "close" },
  tuesday: { planned: "plan", in_work: "start", done: "finish" },
};

export function moveAction(c: OpsCard, to: Column): ActionId | null {
  return MOVES[c.kind][to] ?? null;
}

/** Where a card lives, for the lane/column listing tools. */
export function siteLabel(sites: readonly Site[], id: string | null): string {
  if (!id) return "No site";
  const s = sites.find((x) => x.id === id);
  return s ? `${s.code} · ${s.name}` : "Unknown site";
}
