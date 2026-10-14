// Reading what the orb CLI says. Pure functions, tested against real output captured from the
// Orb repo's examples (fixtures/).
//
// - `orb plan DIR` has no --json: it prints a Terraform-style text plan (docs/pipeline.md).
//   Orb Studio parses that text too; this is the same grammar.
// - `orb apply DIR --json` prints JSON Lines events (docs/cli-json.md): start, stage, progress,
//   log, warning, artifact, error, done. Its `plan` stage carries the plan's lines and counts.
// - Capture reconciliation (docs/capture/PLAN.md R-008) will add per-element statuses
//   ok / drift / missing / unexplained / unverified; lines in that shape are parsed as well.

export type PlanOp = "+" | "~" | "-";
export type ReconcileStatus = "ok" | "drift" | "missing" | "unexplained" | "unverified";

export interface PlanChange {
  op: PlanOp;
  /** "part.go2_hip", "site.austin_office", "capture office-scan" */
  address: string;
  /** the bracketed note after the address: "4 fixtures", "sha256:aab661f3b260, Scaniverse" */
  summary?: string;
  type: string;
  name: string;
  details: { key: string; from?: string; to?: string }[];
}

export interface ReconcileLine {
  status: ReconcileStatus;
  address: string;
  detail?: string;
}

export interface PlanSeam {
  name: string;
  dir: string;
  notes: string[];
}

export interface SourceLocation {
  file: string;
  line: number;
  col: number;
}

export interface Diagnostic {
  message: string;
  location?: SourceLocation;
}

export interface Plan {
  noChanges: boolean;
  changes: PlanChange[];
  reconcile: ReconcileLine[];
  counts: { add: number; change: number; destroy: number };
  seams: PlanSeam[];
  errors: Diagnostic[];
  warnings: Diagnostic[];
}

export const STATUS_SYMBOL: Record<ReconcileStatus, string> = {
  ok: "=",
  drift: "~",
  missing: "-",
  unexplained: "+",
  unverified: "?",
};

const emptyPlan = (): Plan => ({
  noChanges: false,
  changes: [],
  reconcile: [],
  counts: { add: 0, change: 0, destroy: 0 },
  seams: [],
  errors: [],
  warnings: [],
});

/** "parts.orb:86:26: unit mismatch" → location + message. */
export function parseLocation(text: string): Diagnostic {
  const m = /^((?:[A-Za-z]:)?[^:\n]+\.orb):(\d+)(?::(\d+))?:\s*(.*)$/.exec(text.trim());
  if (!m) return { message: text.trim() };
  return { message: m[4], location: { file: m[1], line: Number(m[2]), col: Number(m[3] ?? 1) } };
}

function changeLine(op: PlanOp, rest: string): PlanChange {
  // A capture address uses a space ("capture office-scan (sha256:…)"), others a dot.
  const open = rest.indexOf(" (");
  const address = open >= 0 && rest.endsWith(")") ? rest.slice(0, open) : rest;
  const summary = open >= 0 && rest.endsWith(")") ? rest.slice(open + 2, -1) : undefined;
  const sep = address.search(/[. ]/);
  return {
    op,
    address,
    summary,
    type: sep > 0 ? address.slice(0, sep) : address,
    name: sep > 0 ? address.slice(sep + 1) : address,
    details: [],
  };
}

const RECONCILE_RE = /^\s*(ok|drift|missing|unexplained|unverified)\b:?\s+(\S.*)$/;

/** Feed lines one at a time; shared by the text plan and the JSON `plan` stage's `changes`. */
function planLines(plan: Plan, lines: string[]) {
  let cur: PlanChange | null = null;
  let seam: PlanSeam | null = null;
  for (const raw of lines) {
    const line = raw.replace(/\r$/, "");
    const t = line.trim();
    if (!t) continue;
    let m: RegExpExecArray | null;
    if (/^No changes\./.test(t)) {
      plan.noChanges = true;
      continue;
    }
    if (/^The Orb will make these changes/.test(t)) continue;
    if ((m = /^Plan: (\d+) to add, (\d+) to change, (\d+) to destroy/.exec(t))) {
      plan.counts = { add: +m[1], change: +m[2], destroy: +m[3] };
      cur = null;
      continue;
    }
    if ((m = /^error:\s*(.*)$/.exec(t))) {
      plan.errors.push(parseLocation(m[1]));
      continue;
    }
    if ((m = /^warning:\s*(.*)$/.exec(t))) {
      plan.warnings.push(parseLocation(m[1]));
      continue;
    }
    if ((m = /^seam (\S+) -> (.+?)\/?$/.exec(t))) {
      seam = { name: m[1], dir: m[2], notes: [] };
      plan.seams.push(seam);
      cur = null;
      continue;
    }
    if (seam && /^\s{4,}\S/.test(line) && !/^\s+[+~-] /.test(line)) {
      seam.notes.push(t);
      continue;
    }
    if ((m = /^\s{0,4}([+~-]) (.+)$/.exec(line))) {
      cur = changeLine(m[1] as PlanOp, m[2].trim());
      plan.changes.push(cur);
      seam = null;
      continue;
    }
    if ((m = RECONCILE_RE.exec(line))) {
      const rest = m[2];
      const colon = rest.indexOf(": ");
      plan.reconcile.push({
        status: m[1] as ReconcileStatus,
        address: colon >= 0 ? rest.slice(0, colon) : rest,
        detail: colon >= 0 ? rest.slice(colon + 2) : undefined,
      });
      cur = null;
      continue;
    }
    if (cur && (m = /^\s{5,}([^:]+): (.*)$/.exec(line))) {
      const v = m[2];
      const arrow = v.indexOf(" -> ");
      if (v === "(changed)") cur.details.push({ key: m[1].trim() });
      else if (arrow >= 0) cur.details.push({ key: m[1].trim(), from: v.slice(0, arrow), to: v.slice(arrow + 4) });
      else cur.details.push({ key: m[1].trim(), to: v });
      continue;
    }
    // An error line without the "error:" prefix (orb prints "error: …" on stderr; keep others visible).
    if (parseLocation(t).location) plan.errors.push(parseLocation(t));
  }
}

function fillCounts(plan: Plan) {
  const c = plan.counts;
  if (!c.add && !c.change && !c.destroy && plan.changes.length) {
    for (const ch of plan.changes) {
      if (ch.op === "+") c.add++;
      else if (ch.op === "~") c.change++;
      else c.destroy++;
    }
  }
  if (!plan.changes.length && !plan.errors.length && !plan.reconcile.length) plan.noChanges = true;
}

/** `orb plan DIR` output (stdout, then stderr). */
export function parsePlanText(text: string): Plan {
  const plan = emptyPlan();
  planLines(plan, text.split("\n"));
  fillCounts(plan);
  return plan;
}

// ---------- JSON events ----------

export interface OrbEvent {
  event: "start" | "stage" | "progress" | "log" | "warning" | "artifact" | "error" | "done" | string;
  cmd: string;
  stage: string;
  message: string;
  files: string[];
  t: number;
  [k: string]: unknown;
}

/** JSON Lines → events; anything that isn't an event (a stray print) is skipped. */
export function parseEvents(stdout: string): OrbEvent[] {
  const out: OrbEvent[] = [];
  for (const line of stdout.split("\n")) {
    const s = line.trim();
    if (!s.startsWith("{")) continue;
    try {
      const e = JSON.parse(s) as Partial<OrbEvent>;
      if (e && typeof e.event === "string")
        out.push({ cmd: "", stage: "", message: "", t: 0, ...e, files: Array.isArray(e.files) ? e.files : [] } as OrbEvent);
    } catch {
      /* not JSON */
    }
  }
  return out;
}

export interface SeamOutput {
  seam: string;
  main?: string;
  files: string[];
  seconds?: number;
  message: string;
}

export interface RunSummary {
  cmd: string;
  ok: boolean;
  elapsed?: number;
  plan: Plan | null;
  outputs: SeamOutput[];
  error?: { stage: string } & Diagnostic;
  warnings: string[];
  logs: string[];
  /** every file any artifact listed (done.files) */
  files: string[];
  /** the stages begun, in order */
  stages: string[];
}

/** What an `orb apply --json` (or run/export) stream amounts to. */
export function summarize(events: OrbEvent[], exitCode?: number): RunSummary {
  const s: RunSummary = { cmd: events[0]?.cmd ?? "", ok: false, plan: null, outputs: [], warnings: [], logs: [], files: [], stages: [] };
  let done = false;
  for (const e of events) {
    switch (e.event) {
      case "stage":
        s.stages.push(e.stage);
        if (e.stage === "plan" && Array.isArray(e.changes)) {
          const plan = emptyPlan();
          planLines(plan, e.changes as string[]);
          const c = e.counts as Record<string, number> | undefined;
          if (c) plan.counts = { add: c["+"] ?? 0, change: c["~"] ?? 0, destroy: c["-"] ?? 0 };
          fillCounts(plan);
          s.plan = plan;
        }
        break;
      case "artifact":
        s.outputs.push({
          seam: typeof e.seam === "string" ? e.seam : e.stage.replace(/^seam:/, ""),
          main: typeof e.main === "string" ? e.main : e.files[0],
          files: e.files,
          seconds: typeof e.seconds === "number" ? e.seconds : undefined,
          message: e.message,
        });
        break;
      case "warning":
        s.warnings.push(e.message);
        break;
      case "log":
        if (e.message) s.logs.push(e.message);
        break;
      case "error":
        s.error = { stage: e.stage, ...parseLocation(e.message) };
        break;
      case "done":
        done = true;
        s.ok = e.ok === true;
        s.elapsed = typeof e.elapsed_s === "number" ? e.elapsed_s : e.t;
        s.files = e.files.length ? e.files : s.outputs.flatMap((o) => o.files);
        break;
    }
  }
  if (!done) {
    s.ok = exitCode === 0 && !s.error;
    s.files = s.outputs.flatMap((o) => o.files);
  }
  return s;
}

// ---------- the tool itself ----------

/** True when the failure means "there is no orb here" rather than "orb said no". */
export function isToolMissing(err: unknown, result?: { code: number; stderr: string; stdout?: string }): boolean {
  const NOT_FOUND = /not found|no such file|cannot find|is not recognized|not installed|needs the omega star desktop|not allow|ENOENT/i;
  if (err) return NOT_FOUND.test(String((err as Error)?.message ?? err));
  if (!result) return false;
  if (result.code === 127 || result.code === 9009) return true; // sh / cmd.exe: command not found
  return !result.stdout?.trim() && NOT_FOUND.test(result.stderr) && !/\.orb:\d+/.test(result.stderr);
}

/** `--seam X` flags for a choice in the seam menu ("" = the project's own seam blocks). */
export function seamArgs(seam: string): string[] {
  return seam ? ["--seam", seam] : [];
}

/** The seams the menu offers (docs/pipeline.md › Seams; emu: docs/emu.md). */
export const SEAMS = ["mujoco", "isaac", "glb", "usd", "step", "minecraft", "emu", "all"];
