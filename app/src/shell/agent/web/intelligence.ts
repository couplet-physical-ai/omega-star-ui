// Model access in the web app: crates/omega-agent/src/intelligence.rs (lanes, tiers, floating
// gateway names, the keys in force) and omegastar.rs (GET /api/v1/intelligence with the
// signed-in person's session), ported for the browser. Keys live in this module's memory only:
// never localStorage, IndexedDB or a log. The Jev key is dropped as soon as it is read: Jev
// goes through the same-origin proxy (POST /api/v1/intelligence/jev), which adds it there.

import type { Settings } from "../../../omega/settings";
import type { KeysStatus, Lane, ModelTier } from "../types";

export const DEFAULT_GATEWAY_URL = "https://llm.dev.example.internal";
export const DEFAULT_JEV_ENDPOINT = "https://api.typesafe.ai/v1/systemone";
export const DEFAULT_JEV_MODEL = "jev-latest";
export const OMEGASTAR = "omegastar";
/** Ask again every 30 minutes; after a failure or a missing key, at most once a minute. */
export const INTERVAL_MS = 30 * 60_000;
export const RETRY_MS = 60_000;
export const REQUEST_TIMEOUT_MS = 15_000;

const TIERS: ModelTier[] = ["haiku", "sonnet", "opus"];
const FAMILY = /^(?:claude-)?(?:\d+(?:[.-]\d+)*-)?(haiku|sonnet|opus)(?:-\d+(?:[.-]\d+)*)?(?:-latest)?$/;

/** Without phi's `exowatt/` provider prefix. */
export function unprefixed(raw: string): string {
  const name = raw.trim();
  return name.toLowerCase().startsWith("exowatt/") ? name.slice("exowatt/".length) : name;
}

/** The tier a Claude model name belongs to, however it is spelled; null for any other name. */
export function family(raw: string): ModelTier | null {
  let name = unprefixed(raw).toLowerCase();
  if (name.startsWith("anthropic/")) name = name.slice("anthropic/".length);
  const m = FAMILY.exec(name);
  return m && TIERS.includes(m[1] as ModelTier) ? (m[1] as ModelTier) : null;
}

/** What the gateway is sent for a name: the floating alias for any spelling of a tier. */
export const gatewayName = (raw: string) => family(raw) ?? unprefixed(raw);

/** What Omegastar provides, read leniently. `jev` says a Jev key exists; the key itself is not kept. */
export interface Provided {
  routerKey: string | null;
  routerUrl: string | null;
  jev: boolean;
  jevEndpoint: string | null;
  jevModel: string | null;
  maxTurns: number | null;
  updatedAt: string | null;
  host: string | null;
  fetchedAt: string | null;
}

const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** The server's body (`{jev:{key,endpoint,model}, router:{key,url}, agent:{max_turns}, updated_at}`); null when not an object. */
export function parseProvided(body: unknown): Provided | null {
  const o = obj(body);
  if (!o) return null;
  const jev = obj(o.jev);
  const router = obj(o.router);
  const turns = obj(o.agent)?.max_turns;
  return {
    routerKey: text(router?.key),
    routerUrl: text(router?.url),
    jev: !!text(jev?.key),
    jevEndpoint: text(jev?.endpoint),
    jevModel: text(jev?.model),
    maxTurns: typeof turns === "number" && Number.isInteger(turns) && turns >= 1 && turns <= 500 ? turns : null,
    updatedAt: text(o.updated_at),
    host: null,
    fetchedAt: null,
  };
}

/** The parts that carry a key: `router`, `jev`. Never the key itself. */
export const provides = (p: Provided | null): string[] => (p ? [...(p.routerKey ? ["router"] : []), ...(p.jev ? ["jev"] : [])] : []);

const isEmpty = (p: Provided) => !provides(p).length && !p.jevEndpoint && !p.jevModel && !p.routerUrl && p.maxTurns === null;

function web(s: string | null): string | null {
  const v = (s ?? "").trim();
  try {
    const u = new URL(v);
    return (u.protocol === "http:" || u.protocol === "https:") && u.hostname ? v.replace(/\/+$/, "") : null;
  } catch {
    return null;
  }
}

const custom = (value: string, standard: string) => !!value.trim() && value.trim().replace(/^\/+|\/+$/g, "") !== standard.replace(/^\/+|\/+$/g, "");

/** The keys and names in force for one call (Rust's Effective), gateway lane only in a browser. */
export interface Effective {
  lane: Lane;
  laneSource: "omegastar" | "local";
  localLane: Lane;
  tier: ModelTier;
  gatewayKey: string;
  gatewayUrl: string;
  gatewayNames: Record<ModelTier, string>;
  anthropicNames: Record<ModelTier, string>;
  jevProvided: boolean;
  jevModel: string;
  jevEnabled: boolean;
  maxTurns: number;
  turnSource: "omegastar" | "local";
}

export function effective(s: Settings, p: Provided | null): Effective {
  const a = s.agent;
  const key = p?.routerKey ?? "";
  const url = key ? web(p?.routerUrl ?? null) : null;
  const gatewayUrl = url ?? (custom(a.gatewayUrl, DEFAULT_GATEWAY_URL) ? a.gatewayUrl.trim().replace(/\/+$/, "") : DEFAULT_GATEWAY_URL);
  const jevModel = custom(s.jev.model, DEFAULT_JEV_MODEL) ? s.jev.model.trim() : (p?.jevModel ?? DEFAULT_JEV_MODEL);
  return {
    lane: key ? "gateway" : a.lane,
    laneSource: key ? OMEGASTAR : "local",
    localLane: a.lane,
    tier: a.model,
    gatewayKey: key,
    gatewayUrl,
    gatewayNames: a.modelNames.gateway,
    anthropicNames: a.modelNames.anthropic,
    jevProvided: !!p?.jev,
    jevModel,
    jevEnabled: s.jev.enabled,
    maxTurns: p?.maxTurns ?? Math.min(500, Math.max(1, Math.round(a.maxTurns))),
    turnSource: p?.maxTurns ? OMEGASTAR : "local",
  };
}

/** The gateway can be asked. The Anthropic lane never can in a browser (its key stays on the desktop). */
export const gatewayReady = (e: Effective) => !!e.gatewayKey && !!web(e.gatewayUrl);
export const modelReady = (e: Effective) => e.lane === "gateway" && gatewayReady(e);
/** Jev can be asked: Settings › Jev on and Omegastar provides a Jev key (used server-side). */
export const jevReady = (e: Effective) => e.jevEnabled && e.jevProvided;

/** The name a tier is sent as on the lane in force. */
export function nameFor(e: Effective, tier: ModelTier): string {
  if (e.lane === "anthropic") {
    const named = (e.anthropicNames[tier] ?? "").trim();
    return named ? unprefixed(named) : tier;
  }
  const named = (e.gatewayNames[tier] ?? "").trim();
  return named ? gatewayName(named) : tier;
}

export const modelName = (e: Effective) => nameFor(e, e.tier);

/** Why the pane is not ready, in words. */
export function setupHint(e: Effective): string {
  return e.localLane === "anthropic"
    ? "Your own Anthropic key works in the desktop app only; in the browser the agent uses Exowatt's access (Settings › Intelligence)."
    : "Omegastar hasn't provided a model key yet (Settings › Intelligence).";
}

// ---------- the keys (omegastar.rs) ----------

export interface KeysDeps {
  /** fetch for the same-origin API (tests pass a mock). */
  fetch: typeof fetch;
  /** "/api/v1" in the web build, "/os-api" under the dev proxy. */
  base: string;
  now?: () => number;
}

function errorCode(body: unknown): string {
  const o = obj(body);
  const e = o?.error;
  const code = typeof e === "string" ? e : text(obj(e)?.code);
  return code || "none";
}

/** Omegastar's keys for the browser: memory only, asked at start, every 30 min, and again when a call finds one refused. */
export class WebKeys {
  private provided: Provided | null = null;
  private outcome = "never";
  private transient = false;
  private lastAsked = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private inflight: Promise<Provided | null> | null = null;
  private listeners = new Set<(k: KeysStatus) => void>();
  private changed = new Set<() => void>();
  private signedIn = true;
  constructor(private deps: KeysDeps) {}

  get(): Provided | null {
    return this.provided;
  }

  status(): KeysStatus {
    const p = this.provided;
    return { signedIn: this.signedIn, host: p?.host ?? null, provides: provides(p), updatedAt: p?.updatedAt ?? null, fetchedAt: p?.fetchedAt ?? null, outcome: this.outcome, maxTurns: p?.maxTurns ?? null };
  }

  onStatus(fn: (k: KeysStatus) => void): () => void {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }

  /** Runs when what is provided changed (the pane redraws its setup state). */
  onChange(fn: () => void): () => void {
    this.changed.add(fn);
    return () => void this.changed.delete(fn);
  }

  private now = () => (this.deps.now ?? Date.now)();

  /** Ask now, then every 30 minutes (sooner after a failure). */
  start() {
    if (this.timer !== null) return;
    const loop = async () => {
      await this.refresh();
      const wait = this.transient && !this.provided ? RETRY_MS : INTERVAL_MS;
      this.timer = setTimeout(loop, wait);
    };
    this.timer = setTimeout(loop, 0);
  }

  stopTimer() {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  /** A call found a key missing or refused: ask again, at most once a minute. */
  nudge(): Promise<Provided | null> {
    if (this.inflight) return this.inflight;
    if (this.lastAsked && this.now() - this.lastAsked < RETRY_MS) return Promise.resolve(this.provided);
    return this.refresh();
  }

  /** GET /intelligence once. A network failure or 5xx keeps what was known. */
  refresh(): Promise<Provided | null> {
    this.inflight ??= this.ask().finally(() => (this.inflight = null));
    return this.inflight;
  }

  private async ask(): Promise<Provided | null> {
    this.lastAsked = this.now();
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), REQUEST_TIMEOUT_MS);
    let res: Response;
    try {
      res = await this.deps.fetch(`${this.deps.base}/intelligence`, { headers: { Accept: "application/json" }, credentials: "same-origin", cache: "no-store", signal: ctl.signal });
    } catch (e) {
      const why = ctl.signal.aborted ? "Omegastar didn't answer in time" : "can't reach Omegastar";
      void e;
      return this.keep(`offline (${why})`);
    } finally {
      clearTimeout(t);
    }
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    return this.answered(res.status, body);
  }

  private answered(status: number, body: unknown): Provided | null {
    if (status === 200) return this.took(body);
    if (status === 401) {
      this.signedIn = false;
      return this.settle("signed out (401)", null, false);
    }
    if (status === 403 || status === 404 || status === 503) return this.settle(`${errorCode(body)} (${status})`, null, false);
    return this.keep(`error (${status})`);
  }

  private took(body: unknown): Provided | null {
    const p = parseProvided(body);
    this.signedIn = true;
    if (!p || isEmpty(p)) return this.settle("ok (nothing provided)", null, false);
    p.host = typeof location === "undefined" ? null : location.host;
    p.fetchedAt = new Date(this.now()).toISOString();
    return this.settle("ok", p, false);
  }

  private keep(outcome: string): Provided | null {
    return this.settle(outcome, this.provided, true);
  }

  private settle(outcome: string, p: Provided | null, transient: boolean): Provided | null {
    const moved = JSON.stringify(this.provided) !== JSON.stringify(p);
    this.provided = p;
    this.outcome = outcome;
    this.transient = transient;
    const s = this.status();
    this.listeners.forEach((l) => l(s));
    if (moved) this.changed.forEach((f) => f());
    return p;
  }
}
