// The overview's logic: catalog lookups (app structure) and the space's live content from
// Omegastar (goals, profile, milestones, machines; omega-star src/areas/workspace). Nothing here
// is content: every goal, owner, milestone and machine status comes from the server.

import type { Catalog, CatalogApp, CatalogPage, CatalogSpace } from "../../omega/types";
import type { Id, Machine, Milestone, Person, SpaceGoal, SpaceProfile } from "../../omega/data";
import { isHiddenKind } from "../../omega/platform";
import { ago, MACHINE_STALE_MS, machineOnline } from "./dash";

// ---------- catalog lookups ----------

export const catalogSpace = (c: Catalog, id: string): CatalogSpace | undefined => c.spaces.find((s) => s.id === id);

/** The generic kinds: the overview itself, an internal app's frame, a web tab (those come from bookmarks and the field). */
const GENERIC = new Set(["space.home", "app", "web"]);

/** Pages suggested for this space (not the overview itself, not the generic app or web page). */
export function pagesFor(c: Catalog, spaceId: string): CatalogPage[] {
  return c.pages.filter((p) => !GENERIC.has(p.kind) && (p.spaces.includes(spaceId) || p.spaces.includes("*")));
}

/** Every other page (any page opens in any space). */
export function otherPages(c: Catalog, spaceId: string): CatalogPage[] {
  const mine = new Set(pagesFor(c, spaceId).map((p) => p.kind));
  return c.pages.filter((p) => !GENERIC.has(p.kind) && !mine.has(p.kind));
}

export const appsFor = (c: Catalog, spaceId: string): CatalogApp[] =>
  c.apps.filter((a) => a.spaces.includes(spaceId) || a.spaces.includes("*"));

export const otherApps = (c: Catalog, spaceId: string): CatalogApp[] =>
  c.apps.filter((a) => !a.spaces.includes(spaceId) && !a.spaces.includes("*"));

/** The four lifecycles in order, for the rail. */
export const lifecycles = (c: Catalog): CatalogSpace[] =>
  c.spaces.filter((s) => s.lifecycle).sort((a, b) => a.lifecycle!.localeCompare(b.lifecycle!));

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

export { MACHINE_STALE_MS as STALE_MS };

export interface MachineState {
  label: string;
  tone: "ok" | "warn" | "bad" | "";
  /** When it last reported, for the title. */
  seen: string | null;
}

const STATUS: Record<string, Omit<MachineState, "seen">> = {
  online: { label: "Online", tone: "ok" },
  busy: { label: "Busy", tone: "ok" },
  fault: { label: "Fault", tone: "bad" },
  offline: { label: "Offline", tone: "" },
};

const clockOf = (iso: string, now: number) => {
  const d = new Date(iso);
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return d.toDateString() === new Date(now).toDateString() ? time : `${d.toLocaleDateString([], { month: "short", day: "numeric" })}, ${time}`;
};

/** What the last heartbeat said, unless it is too old to trust: "Online", "Offline since 5:52 PM", "Never connected". */
export function machineState(m: Pick<Machine, "status" | "last_heartbeat_at">, now: number): MachineState {
  if (!m.last_heartbeat_at) return { label: "Never connected", tone: "", seen: null };
  const seen = ago(m.last_heartbeat_at, now);
  if (now - Date.parse(m.last_heartbeat_at) > MACHINE_STALE_MS) return { label: `Offline since ${clockOf(m.last_heartbeat_at, now)}`, tone: "", seen };
  return { ...(STATUS[m.status] ?? { label: m.status, tone: "" }), seen };
}

/** "2 of 3 sim computers online · robots not connected yet": the machines in one line. */
export function machineSummary(machines: readonly Machine[], now: number): string {
  const part = (kind: string, one: string, many: string, up: string, none: string) => {
    const ms = machines.filter((m) => m.kind === kind);
    if (!ms.length) return "";
    const n = ms.filter((m) => machineOnline(m, now)).length;
    if (!n) return `${ms.length === 1 ? `the ${one}` : many} ${none}`;
    return `${n} of ${ms.length} ${ms.length === 1 ? one : many} ${up}`;
  };
  const s = [part("sim_host", "sim computer", "sim computers", "online", "not online"), part("robot", "robot", "robots", "connected", "not connected yet")].filter(Boolean).join(" · ");
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : "";
}

/** A catalog space's one-line purpose (catalog/spaces.json `purpose`): its Overview lede until the owner writes a summary. */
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
