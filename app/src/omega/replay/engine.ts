// The replay clock: where the page is in time, the real event instants it can step between, and
// play / pause / seek / next. Pure helpers here; ReplayRoot holds the state.

import { cellTime } from "../../ui/human/format";
import { msOf } from "./asOf";
import type { ReplayParams } from "./params";

export interface Span {
  /** The first instant shown (ms). */
  start: number;
  /** The last instant replay runs to (ms). */
  end: number;
}

/** Where a replay starts and stops: from/to, else the explicit steps, else asOf → now. */
export function windowOf(p: ReplayParams, oldest: string | null, now: number): Span {
  const first = p.steps.length ? msOf(p.steps[0]) : NaN;
  const last = p.steps.length ? msOf(p.steps[p.steps.length - 1]) : NaN;
  const start = [msOf(p.from), msOf(p.asOf), first, msOf(oldest)].find((t) => !Number.isNaN(t)) ?? now;
  const end = [msOf(p.to), last].find((t) => !Number.isNaN(t)) ?? now;
  return { start, end: Math.max(start, end) };
}

/** Index of the last instant at or before `t` in ascending `ms` (-1 if none). */
export function lastAtOrBefore(ms: readonly number[], t: number): number {
  let lo = 0;
  let hi = ms.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (ms[mid] <= t) (found = mid), (lo = mid + 1);
    else hi = mid - 1;
  }
  return found;
}

/**
 * The instant the page renders at for clock `t`: the newest real event at or before it (so a
 * continuous clock re-renders only when something happened), else `t` itself.
 */
export function effectiveAt(instants: readonly number[], t: number): number {
  const i = lastAtOrBefore(instants, t);
  return i < 0 ? t : instants[i];
}

/** The kit's cell time, "Oct 15, 07:30" (the zone named only when &tz= pins one): "Oct 15, 16:30 Asia/Tokyo". */
export function asOfLabel(t: number, tz?: string | null): string {
  if (Number.isNaN(t)) return "";
  const s = cellTime(t, tz ? { zone: tz } : {});
  return tz ? `${s} ${tz}` : s;
}

export interface ReplayState {
  /** History and the steps are loaded; the instant can be trusted. */
  ready: boolean;
  /** The clock (ISO). */
  asOf: string;
  /** The instant the page renders at (ISO): the newest real event at or before the clock. */
  at: string;
  /** The last `at` the page finished rendering (ISO); equal to `at` once the DOM shows it. */
  renderedAt: string | null;
  playing: boolean;
  /** Index into `steps` of the last step at or before the clock (-1 before the first). */
  index: number;
  steps: string[];
  from: string;
  to: string;
  done: boolean;
  mode: "step" | "speed";
  /** data-present-card names pulsed (or slid in) since the instant last moved. */
  changed: string[];
}

export interface ReplayApi {
  seek(iso: string): ReplayState;
  next(): ReplayState;
  prev(): ReplayState;
  play(): ReplayState;
  pause(): ReplayState;
  state(): ReplayState;
  /** Resolves once the page has committed and painted the current instant (renderedAt === at). */
  settled(): Promise<ReplayState>;
}

declare global {
  interface Window {
    __omegaReplay?: ReplayApi;
  }
}
