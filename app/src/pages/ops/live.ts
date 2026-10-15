// The O&M board, live: once Settings › Connections has Omegastar (as for Inventory and Wiring),
// its cards are Omegastar's open work instead of the tab's stored board. Faults raised in the
// field (the EMS, robots, sims, people) and work orders, each in the column its status maps to.
// A card moves only the way Omegastar's lifecycle allows, through its action route.

import { asConnectError, type ConnectError } from "../../omega/connect";
import type { Settings } from "../../omega/settings";
import { readSite } from "../commission/contract";
import { inventorySource, listPages, omegastarCall, omegastarHost, type Call } from "../sheets/inventory/omegastar";
import type { Status } from "./board";

export type { Call };
export { omegastarCall, omegastarHost };

export type BoardSource = "stored" | "live";
export const boardSource = (s: Settings | null): BoardSource => (inventorySource(s) === "live" ? "live" : "stored");

/** The board's columns, named for Omegastar's statuses when live. */
export const LIVE_LABEL: Record<Status, string> = {
  planned: "Open",
  scheduled: "Acknowledged",
  in_progress: "In progress",
  done: "Closed",
};

/** Closed faults and finished work orders kept for the Done count: this recent, at most this many of each. */
export const DONE_DAYS = 1;
export const DONE_MAX = 200;

// ---------- the server's shapes (src/areas/quality/faults.rs, src/areas/production/work_orders.rs) ----------

export interface RawFault {
  id: string;
  serial_id: string | null;
  site_id: string | null;
  functional_location_id: string | null;
  source: string;
  severity: string;
  code: string | null;
  title: string;
  status: string;
  acknowledged_at: string | null;
  closed_at: string | null;
  occurred_at: string;
  scenario: string | null;
}

export interface RawWorkOrder {
  id: string;
  wo_number: string;
  serial_id: string | null;
  status: string;
  started_at: string | null;
  completed_at: string | null;
  notes: string;
  created_at: string;
}

export interface LiveSnapshot {
  faults: RawFault[];
  workOrders: RawWorkOrder[];
  /** site id → code and name */
  sites: Record<string, { code: string; name: string }>;
  /** functional location id → code */
  fls: Record<string, string>;
}

/** A verb Omegastar takes on a card, and the column it lands in. */
export interface LiveAction {
  verb: "acknowledge" | "close" | "start" | "complete";
  label: string;
  to: Status;
}

export interface LiveCard {
  /** "fault:<uuid>" or "wo:<uuid>" (ids stay apart across the two lists). */
  id: string;
  kind: "fault" | "work_order";
  rawId: string;
  /** In plain words: the fault's title, or "Build P3-SIM-0006". */
  title: string;
  /** The code that goes under the title: the work order number, or the fault code. */
  ref: string | null;
  /** Raised by a simulation (a scenario tag, source sim, or a simulated work order). */
  sim: boolean;
  /** The unit it is about, for the Unit page: its serial id, else its slot. */
  unit: { serial: string } | { fl: string } | null;
  column: Status;
  /** Omegastar's own status (open, acknowledged, closed; open, in_progress, complete). */
  status: string;
  site: string | null;
  siteName: string | null;
  location: string | null;
  /** Who raised it: ems, robot, human, test, sim; "production" for a work order. */
  source: string;
  severity: string | null;
  code: string | null;
  scenario: string | null;
  openedAt: string;
  closedAt: string | null;
  actions: LiveAction[];
}

const FAULT_COLUMN: Record<string, Status> = { open: "planned", acknowledged: "scheduled", closed: "done" };
const WO_COLUMN: Record<string, Status> = { open: "planned", in_progress: "in_progress", complete: "done" };
const FAULT_ACTIONS: Record<string, LiveAction[]> = {
  open: [
    { verb: "acknowledge", label: "Acknowledge", to: "scheduled" },
    { verb: "close", label: "Close", to: "done" },
  ],
  acknowledged: [{ verb: "close", label: "Close", to: "done" }],
};
const WO_ACTIONS: Record<string, LiveAction[]> = {
  open: [{ verb: "start", label: "Start", to: "in_progress" }],
  in_progress: [{ verb: "complete", label: "Complete", to: "done" }],
};

// ---------- reads ----------

/** Faults by status (closed: the newest page only), work orders, and the sites and slots they name. */
export async function fetchLive(call: Call = omegastarCall): Promise<LiveSnapshot> {
  const [open, acked, closed, wos, sites] = await Promise.all([
    listPages<RawFault>(call, "/api/v1/faults", { status: "open" }),
    listPages<RawFault>(call, "/api/v1/faults", { status: "acknowledged" }),
    listPages<RawFault>(call, "/api/v1/faults", { status: "closed" }, 1),
    listPages<RawWorkOrder>(call, "/api/v1/work-orders"),
    listPages<unknown>(call, "/api/v1/sites"),
  ]);
  const faults = [...open.items, ...acked.items, ...closed.items];
  const flIds = [...new Set(faults.map((f) => f.functional_location_id).filter((x): x is string => !!x))];
  const fls: Record<string, string> = {};
  await Promise.all(
    flIds.map((id) =>
      call("GET", `/api/v1/functional-locations/${encodeURIComponent(id)}`).then(
        (r) => void (fls[id] = String((r.body as { code?: unknown })?.code ?? id.slice(0, 8))),
        () => void (fls[id] = id.slice(0, 8)),
      ),
    ),
  );
  const siteMap: LiveSnapshot["sites"] = {};
  for (const s of sites.items.map(readSite)) if (s) siteMap[s.id] = { code: s.code, name: s.name };
  return { faults, workOrders: wos.items, sites: siteMap, fls };
}

// ---------- cards ----------

const recent = (iso: string | null, now: number) => !!iso && now - Date.parse(iso) <= DONE_DAYS * 86_400_000;

function faultCard(f: RawFault, s: LiveSnapshot): LiveCard {
  const site = f.site_id ? s.sites[f.site_id] : undefined;
  return {
    id: `fault:${f.id}`,
    kind: "fault",
    rawId: f.id,
    title: f.title,
    ref: f.code,
    sim: !!f.scenario || f.source === "sim",
    unit: f.serial_id ? { serial: f.serial_id } : f.functional_location_id ? { fl: f.functional_location_id } : null,
    column: FAULT_COLUMN[f.status] ?? "planned",
    status: f.status,
    site: site?.code ?? null,
    siteName: site?.name ?? null,
    location: f.functional_location_id ? (s.fls[f.functional_location_id] ?? null) : null,
    source: f.source,
    severity: f.severity,
    code: f.code,
    scenario: f.scenario,
    openedAt: f.occurred_at,
    closedAt: f.closed_at,
    actions: FAULT_ACTIONS[f.status] ?? [],
  };
}

/** A work order builds a unit: its notes when they say so ("Build P3-000001 for SITE-MARFA"), else "Build <number>". */
export function workOrderTitle(w: Pick<RawWorkOrder, "wo_number" | "notes">): string {
  if (/^build\b/i.test(w.notes)) return w.notes;
  return `Build ${w.wo_number.replace(/^WO-/, "")}`;
}

function workOrderCard(w: RawWorkOrder): LiveCard {
  return {
    id: `wo:${w.id}`,
    kind: "work_order",
    rawId: w.id,
    title: workOrderTitle(w),
    ref: w.wo_number,
    unit: w.serial_id ? { serial: w.serial_id } : null,
    sim: /simulated/i.test(w.notes) || /-SIM-/.test(w.wo_number),
    column: WO_COLUMN[w.status] ?? "planned",
    status: w.status,
    site: null,
    siteName: null,
    location: null,
    source: "production",
    severity: null,
    code: w.wo_number,
    scenario: null,
    openedAt: w.started_at ?? w.created_at,
    closedAt: w.completed_at,
    actions: WO_ACTIONS[w.status] ?? [],
  };
}

const SEVERITY = ["critical", "major", "minor", "info"];
const severityRank = (c: LiveCard) => (c.severity ? SEVERITY.indexOf(c.severity) : SEVERITY.length);

/**
 * Omegastar's records as cards: open work first by severity then age, and in the last column only
 * what closed in the last DONE_DAYS day(s) (newest first, at most DONE_MAX faults and DONE_MAX work orders).
 */
export function toLiveCards(s: LiveSnapshot, now = Date.now()): LiveCard[] {
  const all = [...s.faults.map((f) => faultCard(f, s)), ...s.workOrders.map(workOrderCard)];
  const open = all.filter((c) => c.column !== "done").sort((a, b) => severityRank(a) - severityRank(b) || Date.parse(a.openedAt) - Date.parse(b.openedAt));
  const done = (kind: LiveCard["kind"]) =>
    all
      .filter((c) => c.kind === kind && c.column === "done" && recent(c.closedAt, now))
      .sort((a, b) => Date.parse(b.closedAt!) - Date.parse(a.closedAt!))
      .slice(0, DONE_MAX);
  return [...open, ...[...done("fault"), ...done("work_order")].sort((a, b) => Date.parse(b.closedAt!) - Date.parse(a.closedAt!))];
}

export interface LiveFilter {
  kind?: LiveCard["kind"] | null;
  site?: string | null;
  source?: string | null;
  search?: string | null;
}

export function filterLive(cards: LiveCard[], f: LiveFilter): LiveCard[] {
  const q = f.search?.trim().toLowerCase();
  return cards.filter(
    (c) =>
      (!f.kind || c.kind === f.kind) &&
      (!f.site || c.site === f.site) &&
      (!f.source || c.source === f.source) &&
      (!q || [c.title, c.site ?? "", c.location ?? "", c.code ?? "", c.scenario ?? ""].some((x) => x.toLowerCase().includes(q))),
  );
}

// ---------- the live board's columns and words ----------

export interface LiveColumns {
  /** Open and acknowledged faults, and work not started. */
  attention: LiveCard[];
  inProgress: LiveCard[];
  done: LiveCard[];
}

export function columns(cards: LiveCard[]): LiveColumns {
  return {
    attention: cards.filter((c) => c.column === "planned" || c.column === "scheduled"),
    inProgress: cards.filter((c) => c.column === "in_progress"),
    done: cards.filter((c) => c.column === "done"),
  };
}

/** Simulated builds past this many in one column fold into one card. */
export const FOLD_AT = 3;

/** A column's cards, with its simulated work orders folded into one group when there are many. */
export function foldSimBuilds(cards: LiveCard[]): { cards: LiveCard[]; folds: { key: string; label: string; cards: LiveCard[] }[] } {
  const sims = cards.filter((c) => c.kind === "work_order" && c.sim);
  if (sims.length <= FOLD_AT) return { cards, folds: [] };
  return { cards: cards.filter((c) => !sims.includes(c)), folds: [{ key: "sim-builds", label: `${sims.length} simulated builds`, cards: sims }] };
}

/** "2 faults need attention (1 major) · 1 build in progress · 33 done in the last 24 h" */
export function boardSentence(cards: LiveCard[]): string {
  const c = columns(cards);
  const faults = c.attention.filter((x) => x.kind === "fault");
  const serious = faults.filter((x) => x.severity === "critical" || x.severity === "major").length;
  const builds = c.inProgress.length;
  const parts = [
    faults.length
      ? `${faults.length} fault${faults.length === 1 ? " needs" : "s need"} attention${serious ? ` (${serious} major or critical)` : ""}`
      : "no open faults",
    `${builds} build${builds === 1 ? "" : "s"} in progress`,
    `${c.done.length} done in the last 24 h`,
  ];
  return parts.join(" · ");
}

// ---------- actions ----------

/** The action that takes `card` to column `to`, or a message saying which ones it has. */
export function actionTo(card: LiveCard, to: Status): LiveAction {
  const a = card.actions.find((x) => x.to === to);
  if (a) return a;
  const what = card.kind === "fault" ? "fault" : "work order";
  const can = card.actions.map((x) => `${x.label.toLowerCase()} (→ ${LIVE_LABEL[x.to]})`).join(" or ");
  throw Object.assign(
    new Error(`Omegastar can't move this ${what} from ${LIVE_LABEL[card.column]} to ${LIVE_LABEL[to]}${can ? `: ${can}` : ": it is finished"}.`),
    {
      code: "not_allowed",
    },
  );
}

const ROUTE: Record<LiveAction["verb"], (id: string) => string> = {
  acknowledge: (id) => `/api/v1/faults/${encodeURIComponent(id)}/acknowledge`,
  close: (id) => `/api/v1/faults/${encodeURIComponent(id)}/close`,
  start: (id) => `/api/v1/work-orders/${encodeURIComponent(id)}/start`,
  complete: (id) => `/api/v1/work-orders/${encodeURIComponent(id)}/complete`,
};

/** POSTs the action (a work order's takes an optional body; `{}` means "now"). */
export async function runAction(call: Call, card: LiveCard, a: LiveAction): Promise<void> {
  await call("POST", ROUTE[a.verb](card.rawId), card.kind === "work_order" ? {} : undefined);
}

const subs = new Set<() => void>();
/** An open live board reads again when a tool acts on a card. */
export function subscribeLive(fn: () => void): () => void {
  subs.add(fn);
  return () => void subs.delete(fn);
}
export const notifyLive = () => subs.forEach((f) => f());

/** A failure as the board shows it. */
export function explainLive(e: unknown): ConnectError {
  const err = asConnectError(e);
  if (err.status === 401 && !err.hint) err.hint = "Omegastar refused the key: paste a valid key in Settings › Connections.";
  if (err.status === 403 && !err.hint) err.hint = "This key can read but not act on faults or work orders; ask for a key with write access.";
  return err;
}

export const sourceLabel = (s: string): string =>
  ({ ems: "EMS", robot: "Robot", human: "Person", test: "Test", sim: "Simulation", production: "Work order" })[s] ?? s;
