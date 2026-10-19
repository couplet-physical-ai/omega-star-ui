// A P3's life on the Unit page: the six P3_LIFE steps (Parts → Build → Ship → Install → Commission →
// Operate), each done / now / not yet, with the day it got there under it. From the serial's status, its
// commissioning and its journey; nothing here reads the site EMS.

import type { LifeStage } from "../../ui/flow";
import { P3_LIFE } from "../../ui/flow";
import { day } from "../../ui/human";
import { STATUS_STAGE, type StageId } from "../entity/lifecycle";
import type { UnitRecord } from "./data";

/** Statuses that mean a stage is under way, not finished (built, tested, shipped, installed are finished). */
const UNDER_WAY = new Set(["planned", "in_build", "in_transit", "in_deployment", "operating"]);
const ORDER = P3_LIFE.map((s) => s.key as StageId);

const ms = (s: string | null | undefined) => (s ? Date.parse(s) : NaN);
const earliest = (xs: (string | null | undefined)[]) => {
  const ok = xs.filter((x): x is string => !!x && Number.isFinite(ms(x)));
  return ok.length ? ok.reduce((a, b) => (ms(a) <= ms(b) ? a : b)) : null;
};
const latest = (xs: (string | null | undefined)[]) => {
  const ok = xs.filter((x): x is string => !!x && Number.isFinite(ms(x)));
  return ok.length ? ok.reduce((a, b) => (ms(a) >= ms(b) ? a : b)) : null;
};

/** "Nov 2" this year, "Nov 2, 2027" otherwise: the Lifetime's own day words. */
const monthDay = (d: string, now: number) => day(d).replace(new RegExp(`, ${new Date(now).getFullYear()}$`), "");

type Rec = Pick<UnitRecord, "serial" | "commissioning" | "journey" | "ems">;

/** The day each step was reached, when the record says. */
export function lifeDates(rec: Rec): Partial<Record<StageId, string>> {
  const j = rec.journey ?? null;
  const fitted = (j?.units ?? []).filter((u) => u.depth > 0).map((u) => u.installed_at);
  const out: Partial<Record<StageId, string>> = {};
  const build = rec.serial.manufactured_on ?? latest(fitted);
  const parts = earliest(fitted);
  const ship = earliest((j?.moves ?? []).filter((m) => m.kind === "ship").map((m) => m.at));
  const install = earliest((j?.installs ?? []).map((i) => i.from));
  const commission = rec.commissioning?.status === "complete" ? rec.commissioning.completed_at : null;
  const operate = rec.serial.status === "operating" ? (j?.status_since ?? null) : null;
  if (parts) out.procure = parts;
  if (build) out.build = build;
  if (ship) out.ship = ship;
  if (install) out.deploy = install;
  if (commission) out.commission = commission;
  if (operate) out.operate = operate;
  return out;
}

/**
 * The steps with their states. The status says how far it got; commissioning refines Install/Commission
 * (an open run is "now", a failed one "needs a look"); a date after `now` is a problem ("Future date").
 */
export function unitLife(rec: Rec, now = Date.now()): { stages: LifeStage[]; current: StageId | null } {
  const status = rec.serial.status;
  let at: StageId | null = STATUS_STAGE[status] ?? null;
  let under = UNDER_WAY.has(status);
  const comm = rec.commissioning;
  // An installed unit with a commissioning run is in Commission (finished once the run completes).
  if (status === "installed" && comm) {
    at = "commission";
    under = comm.status !== "complete";
  }
  const reach = at ? ORDER.indexOf(at) : -1;
  const dates = lifeDates(rec);
  // Only the first step dated after today is flagged; later ones just show their (future) day.
  let flagged = false;
  const stages = P3_LIFE.map((s): LifeStage => {
    const i = ORDER.indexOf(s.key as StageId);
    const date = dates[s.key as StageId] ?? null;
    const state = i < reach || (i === reach && !under) ? "done" : i === reach ? "current" : "upcoming";
    const base: LifeStage = { ...s, state, date: state === "upcoming" ? null : date };
    if (s.key === "commission" && comm && i <= reach) {
      if (comm.status === "failed") return { ...base, state: "problem", note: "Failed", hint: "Its last commissioning run failed: the record says which check." };
      if (comm.status !== "complete") return { ...base, state: "current", note: "In progress" };
    }
    if (date && state !== "upcoming" && ms(date) > now && !flagged) {
      flagged = true;
      // The day stays visible ("Nov 2 · future"): "Future date" alone hides which date is off.
      return { ...base, state: "problem", note: `${monthDay(date, now)} · future`, hint: "Dated after today: a simulation clock runs ahead, or the date is wrong." };
    }
    if (s.key === "procure" && state !== "upcoming" && !date) {
      const n = (rec.journey?.units ?? []).filter((u) => u.depth > 0).length;
      if (n) return { ...base, note: `${n} part${n === 1 ? "" : "s"}` };
    }
    return base;
  });
  return { stages, current: stages.find((s) => s.state === "current")?.key as StageId | undefined ?? null };
}
