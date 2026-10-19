// Lifetimes and Now lines for the non-serial record types (DESIGN §5 os.entity table): pure, from the row
// and the counts a module already has, so they are testable without a page.

import type { Commissioning, Fault, InstalledAsset, Lot, Ncr, PartRevision, Site, WorkOrder } from "../../../omega/data";
import type { LifeStage } from "../../../ui/flow";
import { count, statusWord } from "../../../ui/human";
import type { LifeSpec } from "../sections/types";

const life = (stages: LifeStage[], current: string | null): LifeSpec => ({ stages, current });

// ---------- lot: Expected → Received → Ready → Used ----------

export function lotLife(r: Pick<Lot, "status" | "received_at" | "created_at"> & { updated_at?: string | null }): LifeSpec {
  const held = r.status === "quarantined";
  const scrapped = r.status === "scrapped";
  const stages: LifeStage[] = [
    { key: "expected", label: "Expected", date: r.created_at },
    { key: "received", label: "Received", date: r.received_at },
    held ? { key: "ready", label: "On hold", state: "problem" } : { key: "ready", label: "Ready" },
    // Used up or scrapped is the lot's last change: that is when.
    scrapped ? { key: "used", label: "Scrapped", state: "skipped", date: r.updated_at ?? null } : { key: "used", label: "Used", date: r.status === "consumed" ? (r.updated_at ?? null) : null },
  ];
  const at: Record<string, string> = { expected: "expected", received: "received", quarantined: "ready", released: "ready", consumed: "used", scrapped: "used" };
  return life(stages, at[r.status] ?? null);
}

// ---------- part revision: Draft → Released → Obsolete ----------

export function revisionLife(r: Pick<PartRevision, "status" | "released_at" | "created_at">): LifeSpec {
  return life(
    [
      { key: "draft", label: "Draft", date: r.created_at },
      { key: "released", label: "Released", date: r.released_at },
      { key: "obsolete", label: "Obsolete" },
    ],
    r.status,
  );
}

// ---------- work order: Not started → In build → Done ----------

const STUCK_MS = 24 * 3600_000;

/** In build for over a day with no finish: worth a look. */
export const isStuck = (r: Pick<WorkOrder, "status" | "started_at">, now = Date.now()) =>
  r.status === "in_progress" && !!r.started_at && now - Date.parse(r.started_at) > STUCK_MS;

export function workOrderLife(r: Pick<WorkOrder, "status" | "started_at" | "completed_at" | "created_at">, now = Date.now()): LifeSpec {
  const stuck = isStuck(r, now);
  const cancelled = r.status === "cancelled";
  const stages: LifeStage[] = [
    // "Planned" (done once the build starts), never a ticked "Not started".
    // A record filed after the build began (backfilled) has no planning date worth showing.
    { key: "open", label: "Planned", date: r.created_at && !(r.started_at && r.created_at > r.started_at) ? r.created_at : null },
    { key: "in_progress", label: stuck ? "Stuck" : "In build", date: r.started_at, ...(stuck ? { state: "problem" as const } : {}) },
    cancelled ? { key: "complete", label: "Cancelled", state: "skipped" } : { key: "complete", label: "Done", date: r.completed_at },
  ];
  return life(stages, cancelled ? "complete" : r.status);
}

// ---------- commissioning: Started → Checks → Passed (problem: Failed) ----------

export const checksPassed = (r: Pick<Commissioning, "checklist">) => r.checklist.filter((c) => c.status === "pass").length;

export function commissioningLife(r: Pick<Commissioning, "status" | "checklist" | "created_at" | "completed_at">): LifeSpec {
  const n = r.checklist.length;
  const failed = r.status === "failed";
  return life(
    [
      { key: "started", label: "Started", date: r.created_at },
      { key: "checks", label: "Checks", note: n ? `${checksPassed(r)} of ${n}` : undefined },
      failed ? { key: "done", label: "Failed", state: "problem", date: r.completed_at } : { key: "done", label: "Passed", date: r.completed_at },
    ],
    r.status === "open" ? "checks" : "done",
  );
}

/** "3 of 4 passed" (the Now line and the Checks section's badge). */
export const checksWords = (r: Pick<Commissioning, "checklist">) => (r.checklist.length ? `${checksPassed(r)} of ${r.checklist.length} passed` : "No checks");

// ---------- installed asset: Installed → Commissioned → Removed ----------

/** A date that has happened (a simulation can stamp an install weeks ahead): a stepper never shows a future day. */
const past = (d: string | null | undefined, now = Date.now()) => (d && Date.parse(d) <= now ? d : null);

export function installedLife(r: Pick<InstalledAsset, "valid_from" | "valid_to">, cx: Pick<Commissioning, "status" | "completed_at"> | null, now = Date.now()): LifeSpec {
  const done = cx?.status === "complete";
  const commission: LifeStage = cx?.status === "failed"
    ? { key: "commissioned", label: "Commission", state: "problem", note: "Failed" }
    : { key: "commissioned", label: "Commissioned", date: done ? cx?.completed_at : null, ...(r.valid_to && !done ? { state: "skipped" as const } : {}) };
  const stages: LifeStage[] = [{ key: "installed", label: "Installed", date: past(r.valid_from, now) }, commission, { key: "removed", label: "Removed", date: past(r.valid_to, now) }];
  return life(stages, r.valid_to ? "removed" : done || cx ? "commissioned" : "installed");
}

// ---------- quality: NCR and fault ----------

export function ncrLife(r: Pick<Ncr, "status" | "created_at" | "closed_at" | "disposition">): LifeSpec {
  return life(
    [
      { key: "open", label: "Open", date: r.created_at },
      { key: "review", label: "In review" },
      { key: "dispositioned", label: "Decided" },
      { key: "closed", label: "Closed", date: r.closed_at },
    ],
    r.status,
  );
}

export function faultLife(r: Pick<Fault, "status" | "occurred_at" | "acknowledged_at" | "closed_at">): LifeSpec {
  return life(
    [
      { key: "open", label: "Found", date: r.occurred_at },
      { key: "acknowledged", label: "Acknowledged", date: r.acknowledged_at },
      { key: "closed", label: "Closed", date: r.closed_at },
    ],
    r.status,
  );
}

// ---------- site: Planned → Building → Commissioning → Operating ----------

const SITE_STAGES = ["planned", "constructing", "commissioning", "operating"] as const;

export interface SiteProgress {
  installed: number;
  commissioned: number;
  /** Units online in the site EMS, and installed ones commissioned or under way but not online yet (the fleet's facts, as the Dashboard and Sites count them). */
  online?: number;
  notOnlineYet?: number;
  /** First unit in, first commissioning finished (ISO). */
  firstInstall?: string | null;
  firstCommissioned?: string | null;
}

/** Where the site is as its units show it, never behind its record (same rule as the Deployment dashboard). */
export function siteStageFrom(status: string, p: SiteProgress): string {
  const r = (SITE_STAGES as readonly string[]).indexOf(status);
  if (r < 0) return status;
  const fromUnits = !p.installed ? 0 : p.online ? 3 : (p.notOnlineYet ?? p.commissioned) ? 2 : 1;
  return SITE_STAGES[Math.max(r, fromUnits)];
}

const SITE_LABEL: Record<string, string> = { planned: "Planned", constructing: "Building", commissioning: "Commissioning", operating: "Operating" };

/** The record lags its units: "Still marked Planned", in the header pill's own word (null when it doesn't). */
export function siteLag(status: string, p: SiteProgress): string | null {
  const stage = siteStageFrom(status, p);
  return stage !== status && SITE_LABEL[status] ? `Still marked ${statusWord("site", status).label || SITE_LABEL[status]}` : null;
}

export function siteLife(r: Pick<Site, "status" | "created_at">, p: SiteProgress): LifeSpec | null {
  if (r.status === "decommissioned") return null;
  const stage = siteStageFrom(r.status, p);
  const lag = siteLag(r.status, p);
  // A date after a later stage's (a simulation's install clock runs ahead) or still to come isn't shown: no stepper reads Dec 7 → Oct 15.
  const later = (d: string | null | undefined, next: string | null | undefined, now: number) => (d && Date.parse(d) <= now && (!next || d <= next) ? d : null);
  const now = Date.now();
  const firstCommissioned = later(p.firstCommissioned, null, now);
  const dates: Record<string, string | null | undefined> = { planned: r.created_at, constructing: later(p.firstInstall, firstCommissioned, now), commissioning: firstCommissioned };
  const stages: LifeStage[] = SITE_STAGES.map((k) => ({
    key: k, label: SITE_LABEL[k], date: dates[k] ?? null,
    ...(k === stage && lag ? { state: "problem" as const, hint: lag } : {}),
  }));
  return life(stages, stage);
}

/** "4 units, 3 commissioned · 1 open fault"; "Nothing installed · 3 open findings". */
export function siteNowText(c: { installed: number; commissioned: number; openFaults: number }, faultNoun = "fault"): string {
  const units = c.installed ? `${count(c.installed, "unit")}, ${c.commissioned >= c.installed ? "all commissioned" : `${c.commissioned} commissioned`}` : "Nothing installed";
  return c.openFaults ? `${units} · ${count(c.openFaults, `open ${faultNoun}`)}` : units;
}

// ---------- cable run: Planned → Pulled → Connected → Tested ----------

const RUN_LABEL: Record<string, string> = { planned: "Planned", pulled: "Pulled", terminated: "Connected", tested: "Tested" };

export function connectionLife(status: string): LifeSpec | null {
  if (status === "removed") return null;
  return life(Object.entries(RUN_LABEL).map(([key, label]) => ({ key, label })), RUN_LABEL[status] ? status : null);
}
