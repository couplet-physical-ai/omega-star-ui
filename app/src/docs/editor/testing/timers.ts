// Timers the editor's own code starts (setTimeout, setInterval, requestAnimationFrame, requestIdleCallback) must not
// outlive what started them: after a test unmounts what it rendered, none may still be pending (setup.ts checks).
type Pending = Map<unknown, string>;
type Fn = (...args: never[]) => unknown;

const pending: Pending = new Map();
/** Editor source, not tests or this folder; `?` and `:line` stay so the report points at the line. */
const OURS = /src[\\/]docs[\\/]editor[\\/](?!testing[\\/]|dev[\\/])[^\s)]*?(?<!\.test)\.tsx?(?:\?[^:\s)]*)?:\d+/;

/** The frame that called the timer function, when it is editor code (the stack's own frames are skipped). */
function callerOf(): string | null {
  const lines = (new Error().stack ?? "").split("\n").slice(3, 4);
  const m = lines[0] ? OURS.exec(lines[0]) : null;
  return m ? m[0].replace(/\?[^:]*/, "") : null;
}

function wrap(start: string, stop: string): void {
  const g = globalThis as unknown as Record<string, Fn>;
  const set = g[start];
  const clear = g[stop];
  if (typeof set !== "function" || typeof clear !== "function") return;
  g[start] = function (this: unknown, fn: unknown, ...rest: unknown[]) {
    const at = callerOf();
    let id: unknown;
    const run = typeof fn === "function" ? (...a: unknown[]) => (start !== "setInterval" && pending.delete(id), (fn as Fn)(...(a as never[]))) : fn;
    id = (set as (...a: unknown[]) => unknown).call(this, run, ...rest);
    if (at) pending.set(id, at);
    return id;
  } as Fn;
  g[stop] = function (this: unknown, id: unknown) {
    pending.delete(id);
    return (clear as (...a: unknown[]) => unknown).call(this, id);
  } as Fn;
}

export function trackTimers(): void {
  for (const [start, stop] of [["setTimeout", "clearTimeout"], ["setInterval", "clearInterval"], ["requestAnimationFrame", "cancelAnimationFrame"], ["requestIdleCallback", "cancelIdleCallback"]]) wrap(start, stop);
}

/** Editor timers still pending, by where they were started; forgets them (one report per leak). */
export function leakedTimers(): string[] {
  const out = [...new Set(pending.values())].sort();
  pending.clear();
  return out;
}
