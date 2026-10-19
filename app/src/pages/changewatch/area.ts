// Activity's strip: where a change happened (the space its record type lives in) and whether a person
// made it. Areas partition record types; People overlaps them (a person's lot change counts in both).

import type { ChangeEvent } from "../../omega/changewatch/types";

export type Area = "procurement" | "manufacturing" | "deployment" | "operations" | "dodo";
export const AREAS: readonly Area[] = ["procurement", "manufacturing", "deployment", "operations", "dodo"];
/** The strip's keys (`stage=` in the tab params): the areas, then people. */
export type StageKey = Area | "people";
export const STAGE_KEYS: readonly StageKey[] = [...AREAS, "people"];

export const AREA_NAME: Record<StageKey, string> = {
  procurement: "Procurement",
  manufacturing: "Manufacturing",
  deployment: "Deployment",
  operations: "Operations",
  dodo: "Simulations",
  people: "People",
};

export const AREA_HINT: Record<StageKey, string> = {
  procurement: "Parts, lots, stock and purchase orders",
  manufacturing: "Builds, work orders, checks and quality issues",
  deployment: "Shipments, sites, installs and commissioning",
  operations: "Faults and live links to running sites",
  dodo: "Simulation machines and robots checking in",
  people: "Changes people made, or had an app or AI agent make for them",
};

/** Record type → its space. Types in no space (people, apps, keys, documents…) count only under People / everything. */
export const AREA_TYPES: Record<Area, readonly string[]> = {
  procurement: ["part", "part_revision", "lot", "stock_move", "bom_line", "purchase_order", "purchase_order_line", "vendor", "supplier", "location"],
  manufacturing: ["serial", "work_order", "step_execution", "measurement", "genealogy_event", "ncr", "station", "tool", "tool_calibration", "qualification", "scan", "traveler"],
  deployment: ["site", "installed_asset", "commissioning", "shipment", "vehicle", "vehicle_position", "connection", "functional_location", "provisioning"],
  operations: ["fault", "ems_link"],
  dodo: ["machine", "scene", "robot"],
};

const BY_TYPE = new Map<string, Area>(AREAS.flatMap((a) => AREA_TYPES[a].map((t) => [t, a] as const)));

export const areaOfType = (type: string): Area | null => BY_TYPE.get(type) ?? null;
export const areaOf = (e: ChangeEvent): Area | null => areaOfType(e.entity_type);
export const isArea = (v: unknown): v is Area => typeof v === "string" && (AREAS as readonly string[]).includes(v);
export const isStageKey = (v: unknown): v is StageKey => v === "people" || isArea(v);

/** The tab params a reused filter clears (q, type, who…), so a link shows exactly its own view. */
const VIEW_KEYS = ["stage", "space", "op", "type", "actor", "who", "scenario", "q", "hide", "entity"] as const;

/**
 * Params that open Activity on one space's changes (`area` = a space id; any other, e.g. "rnd", = everything),
 * every other filter cleared. `stage=` is the strip and the shell's nav param, so the Activity tab is reused.
 */
export function activityParams(area?: string | null, extra: Record<string, string> = {}): Record<string, string> {
  const out: Record<string, string> = Object.fromEntries(VIEW_KEYS.map((k) => [k, ""]));
  if (isArea(area)) out.stage = area;
  return { ...out, ...extra };
}

const FAILED = /^(fail|failed|failure|aborted)$/i;

/** A fault raised: Operations' attention badge. */
export const isNewFault = (e: ChangeEvent) => e.entity_type === "fault" && (e.op === "add" || /\.(created|raised|opened)$/.test(e.action));

/** A commissioning that failed: Deployment's attention badge. */
export function isFailedCommissioning(e: ChangeEvent): boolean {
  if (e.entity_type !== "commissioning") return false;
  if (e.facts?.pass === false || FAILED.test(e.facts?.result ?? "")) return true;
  return e.changes.some((c) => /^(status|result)$/.test(c.field) && typeof c.to === "string" && FAILED.test(c.to));
}

export interface AreaCounts {
  areas: Record<Area, number>;
  people: number;
  faults: number;
  failed: number;
}

/** Changes per area and by people; `isHuman` is the model's (passed in to keep this file leaf-only). */
export function areaCounts(events: readonly ChangeEvent[], isHuman: (e: ChangeEvent) => boolean): AreaCounts {
  const areas: Record<Area, number> = { procurement: 0, manufacturing: 0, deployment: 0, operations: 0, dodo: 0 };
  let people = 0;
  let faults = 0;
  let failed = 0;
  for (const e of events) {
    const a = areaOf(e);
    if (a) areas[a]++;
    if (isHuman(e)) people++;
    if (isNewFault(e)) faults++;
    else if (isFailedCommissioning(e)) failed++;
  }
  return { areas, people, faults, failed };
}
