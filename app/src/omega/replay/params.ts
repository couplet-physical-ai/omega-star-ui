// Replay / presentation query parameters for a serial page: `?asOf=` (one instant), `?replay=1`
// (animate between real event instants) and `?present=1` (presentation density). Read-only views.
// The web shell rewrites the URL as tabs change (shell/share/addressBar.ts), so boot.ts captures them first.

export interface ReplayParams {
  /** Render as of this instant (ISO). */
  asOf: string | null;
  replay: boolean;
  from: string | null;
  to: string | null;
  /** Continuous clock: simulated seconds per real second (else step mode). */
  speed: number | null;
  /** Explicit instants to step through (else every real event between from and to). */
  steps: string[];
  /** Step mode: ms per instant. */
  dwell: number;
  autoplay: boolean;
  present: boolean;
  /** Cards to show in present mode, in order (pill, rail, builtfrom, installed, commissioning, timeline, lots). */
  focus: string[];
  theme: "dark" | "light" | null;
  /** Present mode zoom (1.5 to 2 reads well). */
  scale: number;
  /** Show the small "As of … · replay" tag. */
  tag: boolean;
  /** &tz=: the IANA zone every date on the page formats in ("UTC"); null: the browser's. */
  tz: string | null;
}

export interface ReplayTarget {
  type: string;
  id: string;
}

export const DEFAULT_DWELL = 1500;
export const DEFAULT_SCALE = 1.6;
export const CARD_NAMES = ["header", "pill", "rail", "builtfrom", "installed", "commissioning", "timeline", "lots"] as const;

type Source = { get(k: string): string | null };

const iso = (v: string | null): string | null => {
  if (!v) return null;
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
};
const num = (v: string | null): number | null => {
  const n = v === null || v === "" ? NaN : Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};
/** An IANA zone the browser knows ("UTC", "America/Chicago"), else null. */
export function validZone(tz: string | null | undefined): string | null {
  if (!tz) return null;
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: tz }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

const flag = (v: string | null) => v === "1" || v === "true" || v === "yes";
const list = (v: string | null) => (v ?? "").split(",").map((s) => s.trim()).filter(Boolean);

/** The params a URL query (or a tab's params) asks for; null when none of asOf / replay / present is on. */
export function parseReplayParams(src: Source): ReplayParams | null {
  const replay = flag(src.get("replay"));
  const present = flag(src.get("present"));
  const asOf = iso(src.get("asOf") ?? src.get("asof"));
  if (!replay && !present && !asOf) return null;
  const steps = list(src.get("steps")).map(iso).filter((s): s is string => !!s).sort();
  const theme = src.get("theme");
  return {
    asOf,
    replay,
    from: iso(src.get("from")),
    to: iso(src.get("to")),
    speed: num(src.get("speed")),
    steps,
    dwell: num(src.get("dwell")) ?? DEFAULT_DWELL,
    autoplay: src.get("autoplay") !== "0" && src.get("autoplay") !== "false",
    present,
    focus: list(src.get("focus")).map((s) => s.toLowerCase()),
    theme: theme === "dark" || theme === "light" ? theme : null,
    scale: num(src.get("scale")) ?? DEFAULT_SCALE,
    tag: src.get("tag") !== "0",
    tz: validZone(src.get("tz")),
  };
}

/** Params from a tab's own params (desktop: os.entity params carry them the same way). */
export function paramsFromRecord(r: Record<string, string> | undefined): ReplayParams | null {
  if (!r) return null;
  return parseReplayParams({ get: (k) => (typeof r[k] === "string" ? r[k] : null) });
}

const WEB_ENTITY = /^(?:\/app)?\/e\/([a-z_]+)\/([0-9a-f-]{36})\/?$/i;

/** The record a web URL names (/app/e/{type}/{id}); replay params only apply to that record. */
export function targetOf(pathname: string): ReplayTarget | null {
  const m = WEB_ENTITY.exec(pathname);
  return m ? { type: m[1].toLowerCase(), id: m[2].toLowerCase() } : null;
}

let boot: { params: ReplayParams; target: ReplayTarget | null } | null = null;
/** The tab the boot URL opened (the first that asked); "" once released by Back to now. */
let owner: string | null = null;

/** Snapshot the page URL once, before the shell rewrites it. */
export function captureBootParams(loc: { pathname: string; search: string } | undefined = typeof window === "undefined" ? undefined : window.location) {
  if (!loc || boot) return boot;
  const params = parseReplayParams(new URLSearchParams(loc.search));
  boot = params ? { params, target: targetOf(loc.pathname) } : null;
  return boot;
}

export const bootParams = () => boot;
/** Tests. */
export const resetBootParams = () => void ((boot = null), (owner = null));
/** Back to now: the boot URL's instant no longer applies to any tab. */
export const releaseBootParams = () => void (owner = "");

/**
 * The replay params for one entity tab: its own params first, else the URL it was opened from. The URL's
 * params belong to the one tab it opened (`tabId`); later tabs of the same record show today.
 */
export function replayParamsFor(type: string, id: string, tabParams?: Record<string, string>, tabId?: string): ReplayParams | null {
  const own = paramsFromRecord(tabParams);
  const b = boot;
  const mine = !!b && (!b.target || (b.target.type === type && b.target.id === id.toLowerCase()));
  if (mine && tabId && owner === null) owner = tabId;
  if (own) return own;
  if (!b || !mine) return null;
  return !tabId || owner === tabId ? b.params : null;
}
