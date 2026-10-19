// The Dashboard's plan logic: catalog lookups (app structure) and the space's live content from
// Omegastar (goals, profile, milestones, machines; omega-star src/areas/workspace). Nothing here
// is content: every goal, owner, milestone and machine status comes from the server.

import type { Catalog, CatalogSpace } from "../../omega/types";
import type { Id, Machine, Milestone, Person, SpaceGoal, SpaceProfile } from "../../omega/data";
import { isHiddenKind } from "../../omega/platform";
import { machineOnline } from "./dash";

// ---------- catalog lookups ----------

export const catalogSpace = (c: Catalog, id: string): CatalogSpace | undefined => c.spaces.find((s) => s.id === id);

/** Goals that have a page doing them: the goal links there (a goal's title, however it's typed). */
export interface GoalLink {
  label: string;
  kind: string;
  params?: Record<string, string>;
}
const GOAL_LINKS: Record<string, GoalLink> = {
  "enrollment → ems": { label: "One-scan commissioning", kind: "deploy.commission", params: { guide: "1" } },
};
export function goalLink(text: string): GoalLink | null {
  const k = text.trim().toLowerCase().replace(/\s*(->|=>|→)\s*/g, " → ").replace(/\s+/g, " ");
  const link = GOAL_LINKS[k];
  return link && !isHiddenKind(link.kind) ? link : null;
}

// ---------- goals (workspace.space_goals) ----------

const byPosition = (a: SpaceGoal, b: SpaceGoal) => a.position - b.position || a.id.localeCompare(b.id);

/** A space's goals in list order. */
export const goalsOf = (rows: readonly SpaceGoal[], spaceId: string): SpaceGoal[] =>
  rows.filter((g) => g.space_id === spaceId).sort(byPosition);

export const progress = (goals: readonly SpaceGoal[]) => ({ done: goals.filter((g) => g.status === "done").length, total: goals.length });

/** Where a new goal goes: after the last one. */
export const nextPosition = (goals: readonly SpaceGoal[]) => goals.reduce((m, g) => Math.max(m, g.position), 0) + 1;

// ---------- profile, milestones, machines ----------

export const profileOf = (rows: readonly SpaceProfile[], spaceId: string): SpaceProfile | null =>
  rows.find((p) => p.space_id === spaceId) ?? null;

/** Oldest first: the space's story so far, planned steps last. */
export const milestonesOf = (rows: readonly Milestone[], spaceId: string): Milestone[] =>
  rows.filter((m) => m.space_id === spaceId).sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));

/** Reporting now first, then robots before sim hosts, each by name. */
export const machinesOf = (rows: readonly Machine[], spaceId: string, now = Date.now()): Machine[] =>
  rows
    .filter((m) => m.space_id === spaceId)
    .sort(
      (a, b) =>
        Number(machineOnline(b, now)) - Number(machineOnline(a, now)) ||
        (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === "robot" ? -1 : 1),
    );

/** A person's display name (Bingo-synced name, else their email), or null when unknown. */
export function personName(people: ReadonlyMap<Id, Person>, id: Id | null): string | null {
  const p = id ? people.get(id) : undefined;
  return p ? p.name || p.email : null;
}

/** A catalog space's one-line purpose (catalog/spaces.json `purpose`): its Dashboard's tip until the owner writes a summary. */
export const spacePurpose = (s: CatalogSpace | undefined): string => {
  const v = (s as { purpose?: unknown } | undefined)?.purpose;
  return typeof v === "string" ? v : "";
};

/** "2026-10-08" → "8 Oct" */
export function shortDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  return `${d} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1]}`;
}
