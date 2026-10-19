// The Faults & work page's process view (ops.board): each kind's life as stages, and the cards of
// one stage grouped by site. Pure (no React, DOM or store); see stages.test.ts. The card model is board.ts.

import type { Site } from "../../omega/data";
import { filterCards, siteName, siteStatusWords, type CardKind, type Filter, type OpsCard, type Severity } from "./board";
import { normStatus } from "./tuesday";

export const VIEW_KINDS: readonly CardKind[] = ["fault", "ncr", "tuesday"];
export const VIEW_LABEL: Record<CardKind, string> = { fault: "Faults", ncr: "NCRs", tuesday: "Tasks" };
export const VIEW_HINT: Record<CardKind, string> = {
  fault: "Faults reported at a site (EMS, robots, field reports)",
  ncr: "Quality issues (NCRs) tied to a site",
  tuesday: "Tuesday tasks linked to a site, its units, faults or NCRs",
};

export interface StageDef {
  /** The tab param `stage` (the Operations dashboard links with these: `ops.board?stage=open`). */
  key: string;
  label: string;
  hint: string;
  /** Finished (last 30 days): not listed unless picked. */
  closed?: boolean;
  statuses: readonly string[];
  /** The one line when the picked stage has nothing. */
  empty: string;
}

/** Each kind's life, first to last. Fault keys are the §4 contract shared with the Operations dashboard. */
export const STAGES: Record<CardKind, readonly StageDef[]> = {
  fault: [
    { key: "open", label: "New", hint: "Reported and not acknowledged yet", statuses: ["open"], empty: "No new faults" },
    { key: "acknowledged", label: "Being handled", hint: "Acknowledged: someone is on it", statuses: ["acknowledged"], empty: "No faults being handled" },
    { key: "closed", label: "Closed (30 d)", hint: "Closed in the last 30 days", closed: true, statuses: ["closed"], empty: "No faults closed in the last 30 days" },
  ],
  ncr: [
    { key: "open", label: "Open", hint: "Raised, not reviewed yet", statuses: ["open"], empty: "No open NCRs" },
    { key: "review", label: "In review", hint: "Quality is looking at it", statuses: ["review"], empty: "No NCRs in review" },
    { key: "dispositioned", label: "Decided", hint: "A decision is recorded (rework, scrap…); close it once done", statuses: ["dispositioned"], empty: "No decided NCRs waiting to close" },
    { key: "closed", label: "Closed (30 d)", hint: "Closed in the last 30 days", closed: true, statuses: ["closed"], empty: "No NCRs closed in the last 30 days" },
  ],
  tuesday: [
    { key: "not_started", label: "Not started", hint: "Planned in Tuesday, not started", statuses: ["not_started"], empty: "No tasks waiting to start" },
    { key: "in_progress", label: "In progress", hint: "Started, or blocked", statuses: ["in_progress", "blocked"], empty: "No tasks in progress" },
    { key: "done", label: "Done (30 d)", hint: "Done in the last 30 days", closed: true, statuses: ["done"], empty: "No tasks done in the last 30 days" },
  ],
};

const statusOf = (c: OpsCard) => (c.kind === "tuesday" ? normStatus(c.status) : c.status);

export function stageOf(c: OpsCard): StageDef | undefined {
  const s = statusOf(c);
  return STAGES[c.kind].find((st) => st.statuses.includes(s));
}

export const isClosed = (c: OpsCard) => !!stageOf(c)?.closed;
export const isSerious = (c: OpsCard) => c.severity === "critical" || c.severity === "major";
export const isBlocked = (c: OpsCard) => c.kind === "tuesday" && normStatus(c.status) === "blocked";
/** An open card someone should look at first: serious, late or blocked. */
export const needsLook = (c: OpsCard) => !isClosed(c) && (isSerious(c) || c.overdue || isBlocked(c));

/** `kind` param, else the focused card's kind, else faults (old links with kind=all land on faults too). */
export function viewKind(param: string | undefined, focus?: OpsCard | null): CardKind {
  if (VIEW_KINDS.includes(param as CardKind)) return param as CardKind;
  return focus?.kind ?? "fault";
}

/** `stage` param when it is one of this kind's stages; absent → the focused card's stage when that's closed; else none. */
export function viewStage(kind: CardKind, param: string | undefined, focus?: OpsCard | null): string | null {
  if (param !== undefined) return STAGES[kind].some((s) => s.key === param) ? param : null;
  const st = focus && focus.kind === kind ? stageOf(focus) : undefined;
  return st?.closed ? st.key : null;
}

export interface StageCount {
  key: string;
  label: string;
  hint: string;
  count: number;
  /** Serious (faults / NCRs), late (not started) or blocked (in progress). */
  attention: number;
  attentionLabel: string;
  attentionTone: "bad" | "warn";
}

/** Stage counts of one kind, over cards already filtered by site / severity / mine / search. */
export function stageCounts(cards: readonly OpsCard[], kind: CardKind): StageCount[] {
  const mine = cards.filter((c) => c.kind === kind);
  return STAGES[kind].map((st) => {
    const at = mine.filter((c) => stageOf(c)?.key === st.key);
    if (kind === "tuesday") {
      const blocked = st.key === "in_progress";
      const n = st.closed ? 0 : blocked ? at.filter(isBlocked).length : at.filter((c) => c.overdue).length;
      return { key: st.key, label: st.label, hint: st.hint, count: at.length, attention: n, attentionLabel: blocked ? "blocked" : "late", attentionTone: blocked ? "bad" : "warn" };
    }
    return { key: st.key, label: st.label, hint: st.hint, count: at.length, attention: st.closed ? 0 : at.filter(isSerious).length, attentionLabel: "serious", attentionTone: "bad" };
  });
}

/** The filters as they apply to one kind (tasks have no severity, so that filter skips them). */
export const kindFilter = (f: Filter, kind: CardKind): Filter => ({ ...f, kind, severity: kind === "tuesday" ? "all" : f.severity });

/** The cards the list shows: this kind, the filters, and the picked stage (none picked = every open stage). */
export function viewCards(all: readonly OpsCard[], kind: CardKind, filter: Filter, stage: string | null): OpsCard[] {
  return filterCards(all, kindFilter(filter, kind)).filter((c) => (stage ? stageOf(c)?.key === stage : !isClosed(c)));
}

/** Open cards per kind under the filters (the Faults · NCRs · Tasks switch). */
export function kindCounts(all: readonly OpsCard[], filter: Filter): Record<CardKind, number> {
  const n = (k: CardKind) => filterCards(all, kindFilter(filter, k)).filter((c) => !isClosed(c)).length;
  return { fault: n("fault"), ncr: n("ncr"), tuesday: n("tuesday") };
}

export interface SiteGroup {
  /** Site id, or "none". */
  id: string;
  site: Site | null;
  label: string;
  /** The site's lifecycle in words ("Operating", "Planned"). */
  status: string;
  cards: OpsCard[];
  critical: number;
  major: number;
  late: number;
  blocked: number;
  /** Opens by default: something serious, late or blocked. */
  attention: boolean;
}

const SEV: Record<Severity, number> = { critical: 3, major: 2, minor: 1, info: 0 };
const sevRank = (c: OpsCard) => (c.severity ? SEV[c.severity] : -1);
const stageRank = (c: OpsCard) => {
  const k = stageOf(c)?.key;
  return STAGES[c.kind].findIndex((s) => s.key === k);
};
const doneAt = (c: OpsCard) => Date.parse(c.fault?.closed_at ?? c.ncr?.closed_at ?? c.tuesday?.item.updated_at ?? "") || 0;

/** Rows in a group: closed newest first; open by stage, then worst, late, oldest; tasks by due date. */
export function rowOrder(a: OpsCard, b: OpsCard): number {
  if (isClosed(a) && isClosed(b)) return doneAt(b) - doneAt(a);
  return (
    stageRank(a) - stageRank(b) ||
    Number(needsLook(b)) - Number(needsLook(a)) ||
    sevRank(b) - sevRank(a) ||
    (a.due ?? "9999").localeCompare(b.due ?? "9999") ||
    (a.openedAt ?? 0) - (b.openedAt ?? 0) ||
    a.title.localeCompare(b.title)
  );
}

/** One group per site with cards (sites with nothing shown are left out), worst first; cards with no site last. */
export function siteGroups(cards: readonly OpsCard[], sites: readonly Site[]): SiteGroup[] {
  const by = new Map<string, OpsCard[]>();
  const known = new Map(sites.map((s) => [s.id, s]));
  for (const c of cards) {
    const k = c.siteId && known.has(c.siteId) ? c.siteId : "none";
    by.set(k, [...(by.get(k) ?? []), c]);
  }
  const groups = [...by.entries()].map(([id, cs]): SiteGroup => {
    const site = known.get(id) ?? null;
    const open = cs.filter((c) => !isClosed(c));
    return {
      id,
      site,
      label: site ? siteName(site) : "Not tied to a site",
      status: site ? siteStatusWords(site.status) : "",
      cards: [...cs].sort(rowOrder),
      critical: open.filter((c) => c.severity === "critical").length,
      major: open.filter((c) => c.severity === "major").length,
      late: open.filter((c) => c.overdue).length,
      blocked: open.filter(isBlocked).length,
      attention: open.some(needsLook),
    };
  });
  const worst = (g: SiteGroup) => (g.critical ? 3 : g.major ? 2 : g.blocked || g.late ? 1 : 0);
  return groups.sort((a, b) => Number(a.id === "none") - Number(b.id === "none") || worst(b) - worst(a) || b.cards.length - a.cards.length || a.label.localeCompare(b.label));
}

/** "just now", "3 h ago", "4 d ago" (how long ago, short). */
export function ago(from: number | null, now: number): string {
  if (from === null) return "";
  const h = Math.floor((now - from) / 3_600_000);
  if (h < 1) return "just now";
  if (h < 48) return `${h} h ago`;
  return `${Math.floor(h / 24)} d ago`;
}

/** Days a task is late ("3 d late"), from its due day and today ("YYYY-MM-DD"). */
export function lateWords(due: string, today: string): string {
  const d = Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${due}T12:00:00Z`)) / 86_400_000);
  return d >= 1 ? `${d} d late` : "Late";
}
