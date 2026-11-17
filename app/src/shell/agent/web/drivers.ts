// Who is driving, in the browser: crates/omega-mcp/src/drivers.rs (DriverTracker) and the app's
// TrackerSink (app/src-tauri/src/agent.rs), ported. Every pane call goes through `call`, which
// refuses an acting call from a driver the person stopped (for 30 s, with the refusal text),
// makes a caller live from its first acting call until 30 s after its last, records each call as
// a step and emits the same `driver` payload: {drivers, stopped: [{id, until}], announce}, times
// in Unix ms (normalizeDrivers in ../api.ts turns them into ISO strings, as on desktop).

import { nativeDefs, type ToolOutput, type WebTool } from "./tools";

export const IDLE_MS = 30_000;
export const CONTINUE_MS = 180_000;
export const REFUSAL_MS = 30_000;
export const MAX_STEPS = 100;
export const REFUSAL_TEXT = "Stopped by the user in Omega Star: they took the app back. Do not retry; tell them what you were doing and wait until they ask you to continue.";
export const STATUS_TOOL = "omega_driver_status";

export type CallerKind = "mcp" | "pane" | "jev";
export interface Caller {
  id: string;
  name: string;
  kind: CallerKind;
}

export const paneCaller = (): Caller => ({ id: "agent-pane", name: "Agent", kind: "pane" });
export const jevCaller = (): Caller => ({ id: `jev:${crypto.randomUUID()}`, name: "Jev", kind: "jev" });

export interface Step {
  tool: string;
  reason?: string;
  element?: string;
  ok: boolean;
  error?: string;
  ms: number;
  at: number;
}

interface Driver {
  caller: Caller;
  since: number;
  lastAct: number;
  goal?: string;
  reason?: string;
  steps: Step[];
  acting: number;
  held: boolean;
}

export interface Registry {
  tools(): WebTool[];
  tool(name: string): WebTool | undefined;
  call(name: string, args: Record<string, unknown>, caller: Caller): Promise<ToolOutput | null>;
}

const argStr = (args: Record<string, unknown>, k: string) => {
  const v = args[k];
  return typeof v === "string" && v.trim() ? [...v.trim()].slice(0, 300).join("") : undefined;
};

export class DriverTracker {
  private live: Driver[] = [];
  private recent = new Map<string, { d: Driver; at: number }>();
  private stopped = new Map<string, number>();
  private sinks = new Set<(payload: DriverPayload) => void>();
  private stopHooks: ((c: Caller) => void)[] = [];
  private sweeper: ReturnType<typeof setInterval> | null = null;
  /** Tickets of pane/Jev calls in flight: their words for the step. */
  private tickets = new Map<number, string>();
  constructor(
    public registry: Registry,
    private now: () => number = Date.now,
  ) {}

  onChange(fn: (p: DriverPayload) => void): () => void {
    this.sinks.add(fn);
    return () => void this.sinks.delete(fn);
  }

  onStop(fn: (c: Caller) => void) {
    this.stopHooks.push(fn);
  }

  /** Sweep once a second while anything is live or stopped. */
  private tick() {
    if (this.sweeper !== null || typeof setInterval === "undefined") return;
    this.sweeper = setInterval(() => {
      this.sweep();
      if (!this.live.length && !this.stopped.size) {
        clearInterval(this.sweeper!);
        this.sweeper = null;
      }
    }, 1000);
  }

  tools(): WebTool[] {
    return [...this.registry.tools(), ...nativeDefs("drivers")];
  }

  snapshot(): DriverPayload {
    const now = this.now();
    return {
      drivers: this.live.map((d) => ({
        id: d.caller.id,
        name: d.caller.name,
        kind: d.caller.kind,
        state: d.acting > 0 ? "acting" : "thinking",
        since: d.since,
        announce: true,
        steps: d.steps.map((s) => ({ ...s })),
        ...(d.goal ? { goal: d.goal } : {}),
        ...(d.reason ? { reason: d.reason } : {}),
      })),
      stopped: [...this.stopped].filter(([, until]) => now < until).map(([id, until]) => ({ id, until })),
      announce: true,
    };
  }

  private emit() {
    const p = this.snapshot();
    this.sinks.forEach((s) => s(p));
    if (this.live.length || this.stopped.size) this.tick();
  }

  private ensureLive(c: Caller): Driver {
    const found = this.live.find((d) => d.caller.id === c.id);
    if (found) return found;
    const r = this.recent.get(c.id);
    this.recent.delete(c.id);
    const d: Driver = r && this.now() - r.at <= CONTINUE_MS ? r.d : { caller: { ...c }, since: this.now(), lastAct: this.now(), steps: [], acting: 0, held: false };
    d.caller.name = c.name;
    d.lastAct = this.now();
    this.live.push(d);
    return d;
  }

  private release(id: string): boolean {
    const i = this.live.findIndex((d) => d.caller.id === id);
    if (i < 0) return false;
    const [d] = this.live.splice(i, 1);
    d.acting = 0;
    d.held = false;
    this.recent.set(id, { d, at: this.now() });
    return true;
  }

  private push(d: Driver, s: Step) {
    if (s.reason) d.reason = s.reason;
    d.steps.push(s);
    while (d.steps.length > MAX_STEPS) d.steps.shift();
  }

  isStopped(id: string): boolean {
    const until = this.stopped.get(id);
    return until !== undefined && this.now() < until;
  }

  /** The person's Stop: release the driver, refuse its acting calls for 30 s, tell the hooks. */
  stop(id: string): boolean {
    const caller = this.live.find((d) => d.caller.id === id)?.caller ?? this.recent.get(id)?.d.caller;
    this.release(id);
    this.stopped.set(id, this.now() + REFUSAL_MS);
    if (caller) this.stopHooks.forEach((h) => h(caller));
    this.emit();
    return !!caller;
  }

  resume(id: string): boolean {
    const was = this.stopped.delete(id);
    this.emit();
    return was;
  }

  begin(c: Caller, goal?: string) {
    this.stopped.delete(c.id);
    const d = this.ensureLive(c);
    d.held = true;
    d.goal = goal;
    this.emit();
  }

  step(c: Caller, s: Step) {
    const d = this.ensureLive(c);
    d.lastAct = this.now();
    this.push(d, s);
    this.emit();
  }

  setActing(c: Caller, acting: boolean) {
    const d = this.ensureLive(c);
    d.acting = acting ? 1 : 0;
    d.lastAct = this.now();
    this.emit();
  }

  end(c: Caller) {
    if (this.release(c.id)) this.emit();
  }

  /** Call a tool for `caller`; null when there is no such tool. */
  async call(name: string, args: Record<string, unknown>, caller: Caller): Promise<ToolOutput | null> {
    if (name === STATUS_TOOL) return { content: [{ type: "text", text: JSON.stringify(this.snapshot()) }], isError: false };
    const tool = this.registry.tool(name);
    if (!tool) return this.registry.call(name, args, caller);
    const acts = tool.acts;
    const reason = argStr(args, "reason");
    const element = argStr(args, "element");
    if (acts && this.isStopped(caller.id)) return { content: [{ type: "text", text: REFUSAL_TEXT }], isError: true };
    let tracked: boolean;
    if (acts) {
      const d = this.ensureLive(caller);
      d.acting++;
      d.lastAct = this.now();
      if (reason) d.reason = reason;
      tracked = true;
      this.emit();
    } else tracked = this.live.some((d) => d.caller.id === caller.id);
    const at = this.now();
    const out = await this.registry.call(name, args, caller);
    if (tracked) {
      const err = out?.isError ? out.content.find((c) => c.type === "text")?.text : undefined;
      const s: Step = { tool: name, ok: !!out && !out.isError, ms: this.now() - at, at, ...(reason ? { reason } : {}), ...(element ? { element } : {}), ...(err !== undefined ? { error: [...err].slice(0, 300).join("") } : {}) };
      if (!this.isStopped(caller.id)) {
        const d = this.ensureLive(caller);
        if (acts) {
          d.acting = Math.max(0, d.acting - 1);
          d.lastAct = this.now();
        }
        this.push(d, s);
      }
      this.emit();
    }
    return out;
  }

  /** Release drivers idle for 30 s and forget old ones. */
  sweep(): boolean {
    const now = this.now();
    const idle = this.live.filter((d) => !d.held && d.acting === 0 && now - d.lastAct >= IDLE_MS).map((d) => d.caller.id);
    idle.forEach((id) => this.release(id));
    for (const [id, r] of this.recent) if (now - r.at > CONTINUE_MS) this.recent.delete(id);
    const before = this.stopped.size;
    for (const [id, until] of this.stopped) if (now >= until) this.stopped.delete(id);
    const changed = idle.length > 0 || this.stopped.size !== before;
    if (changed) this.emit();
    return changed;
  }

  // ---------- the sink the pane and Jev report through (TrackerSink) ----------

  sinkBegin(c: Caller, goal?: string, byline?: string) {
    this.begin(c, goal && byline ? `${goal} · ${byline}` : goal);
  }

  /** A call begins outside the registry (a Jev phase): the refusal text when stopped. */
  began(c: Caller, args: Record<string, unknown>, title: string, acts: boolean): number | string {
    if (acts && this.isStopped(c.id)) return REFUSAL_TEXT;
    if (acts) this.setActing(c, true);
    let ticket = this.now();
    while (this.tickets.has(ticket)) ticket++;
    const element = typeof args.element === "string" ? args.element : "";
    this.tickets.set(ticket, element ? `${title} · ${element}` : title);
    return ticket;
  }

  ended(c: Caller, ticket: number, ok: boolean, error?: string, title?: string) {
    const began = this.tickets.get(ticket) ?? "";
    this.tickets.delete(ticket);
    this.step(c, { tool: title ?? began, ok, ms: Math.max(0, this.now() - ticket), at: ticket, ...(error ? { error } : {}) });
    this.setActing(c, false);
  }

  /** The run is over: how it ended is its last row (Jev, or with a note), then released. */
  finish(c: Caller, status: string, note: string) {
    const [word, ok] = FINISH[status] ?? ["Ended", true];
    if (c.kind === "jev" || note) this.step(c, { tool: note ? `${word} — ${note}` : word, ok, ms: 0, at: this.now() });
    this.end(c);
  }
}

const FINISH: Record<string, [string, boolean]> = {
  done: ["Done", true],
  blocked: ["Blocked", false],
  budget: ["Out of budget", false],
  error: ["Error", false],
  stopped: ["Stopped by you", true],
};

export interface DriverPayload {
  drivers: {
    id: string;
    name: string;
    kind: CallerKind;
    state: "acting" | "thinking";
    since: number;
    announce: boolean;
    steps: Step[];
    goal?: string;
    reason?: string;
  }[];
  stopped: { id: string; until: number }[];
  announce: boolean;
}
