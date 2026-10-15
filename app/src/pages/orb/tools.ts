// Page tools for Orb (kind "orb.studio"): run the orb CLI's plan and apply on a project folder,
// exactly as OrbPage.tsx does (`orb plan . [--seam X]`, `orb apply . --json [--seam X]`, in the
// project folder), and answer the parsed result (./events.ts) rather than raw output.
//
// The project is `path` (a folder or one of its .orb files), else the folder of the Orb tab
// (its `dir` param). They run on the files on disk: edits not yet saved in an open Orb tab are
// not seen (the page keeps its buffers in memory).

import { omega } from "../../omega";
import { TAB_ARG, type PageTool, type ToolContext } from "../tools";
import { dirName } from "../cad/formats";
import { isToolMissing, parseEvents, parsePlanText, seamArgs, SEAMS, summarize, type Diagnostic, type Plan, type RunSummary } from "./events";

const KIND = "orb.studio";
const kinds = [KIND];
const MAX_CHANGES = 200;

/** What the page says when there is no orb (OrbPage › InstallCard). */
export const ORB_MISSING =
  "The orb CLI isn't installed. Install Orb Studio and the orb CLI with Homebrew (Apple-silicon Mac, macOS 12+): " +
  'gh auth setup-git; export HOMEBREW_GITHUB_API_TOKEN="$(gh auth token)"; ' +
  "brew tap exowatt-labs/orb https://github.com/Exowatt-Labs/homebrew-orb.git; brew install --cask orb-studio. " +
  "Then check with `orb --version` and `orb doctor`.";
export const ORB_NEEDS_DESKTOP = "Plan and Apply need the Omega Star desktop app (they run the orb CLI in the project folder).";

interface Target {
  tab?: string;
  dir: string;
  seam: string;
}

function optStr(v: unknown, name: string): string | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  if (typeof v !== "string") throw new Error(`${name} must be a string`);
  return v;
}

/** The project folder (and seam) a call works on. */
export async function target(args: Record<string, unknown>, ctx: ToolContext): Promise<Target> {
  const path = optStr(args.path, "path")?.trim();
  const tabArg = optStr(args.tab, "tab");
  const seamArg = optStr(args.seam, "seam");
  if (seamArg !== undefined && !SEAMS.includes(seamArg)) throw new Error(`seam must be one of ${SEAMS.join(", ")}`);
  const t = path && !tabArg ? null : await ctx.findTab(KIND, tabArg);
  let dir: string;
  if (path && !/^(\/|~[\\/]|[A-Za-z]:[\\/]|\\\\)/.test(path)) throw new Error(`path must be absolute (got ${path})`);
  if (path) dir = /\.orb$/i.test(path) ? dirName(path) : path.replace(/(.)[\\/]+$/, "$1");
  else {
    if (!t) throw new Error(`No Orb tab is open; pass path (an Orb project folder or one of its .orb files).`);
    dir = t.page.params?.dir ?? "";
    if (!dir) throw new Error(`The Orb tab ${t.id} has no project folder open (it shows the sample, or nothing); pass path.`);
  }
  if (!dir) throw new Error("path must name a project folder or one of its .orb files");
  return { tab: t?.id, dir, seam: seamArg ?? t?.page.params?.seam ?? "" };
}

async function runOrb(args: string[], cwd: string) {
  if (!omega.isDesktop) throw new Error(ORB_NEEDS_DESKTOP);
  let r;
  try {
    r = await omega.tool("orb", args, cwd);
  } catch (e) {
    if (isToolMissing(e)) throw new Error(ORB_MISSING);
    throw new Error(`orb ${args[0]} failed: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (isToolMissing(null, r)) throw new Error(ORB_MISSING);
  return r;
}

const tail = (s: string, lines = 30) => s.trimEnd().split("\n").slice(-lines).join("\n");

const diag = (d: Diagnostic) => (d.location ? { message: d.message, file: d.location.file, line: d.location.line, col: d.location.col } : { message: d.message });

/** A plan, compact for an agent. */
export function planOut(p: Plan) {
  const out: Record<string, unknown> = { noChanges: p.noChanges, counts: p.counts };
  if (p.changes.length) {
    out.changes = p.changes.slice(0, MAX_CHANGES).map((c) => {
      const o: Record<string, unknown> = { op: c.op, address: c.address };
      if (c.summary) o.summary = c.summary;
      if (c.details.length) o.details = c.details;
      return o;
    });
    if (p.changes.length > MAX_CHANGES) out.moreChanges = p.changes.length - MAX_CHANGES;
  }
  if (p.reconcile.length) out.reconcile = p.reconcile;
  if (p.seams.length) out.seams = p.seams;
  if (p.errors.length) out.errors = p.errors.map(diag);
  if (p.warnings.length) out.warnings = p.warnings.map(diag);
  return out;
}

export function applyOut(s: RunSummary) {
  const out: Record<string, unknown> = { ok: s.ok };
  if (s.elapsed !== undefined) out.elapsedSeconds = s.elapsed;
  if (s.plan) out.plan = planOut(s.plan);
  if (s.outputs.length) out.outputs = s.outputs.map((o) => ({ seam: o.seam, main: o.main, files: o.files, seconds: o.seconds, message: o.message || undefined }));
  if (s.files.length) out.files = s.files;
  if (s.error) out.error = { stage: s.error.stage, ...diag(s.error) };
  if (s.warnings.length) out.warnings = s.warnings;
  if (s.stages.length) out.stages = s.stages;
  if (s.logs.length) out.logs = s.logs.slice(-20);
  return out;
}

const PATH_ARG = {
  type: "string",
  description: "An Orb project folder, or one of its .orb files (its folder is the project). Default: the project open in the Orb tab.",
};
const SEAM_ARG = {
  type: "string",
  enum: SEAMS,
  description: "Only this seam (--seam). Default: the seam chosen in the Orb tab, else the project's own seam blocks.",
};

const head = (t: Target) => ({ ...(t.tab ? { tab: t.tab } : {}), dir: t.dir, ...(t.seam ? { seam: t.seam } : {}) });

export const orbTools: PageTool[] = [
  {
    name: "orb_plan",
    description:
      "Runs `orb plan` on an Orb project and returns the parsed plan: {dir, ok, counts: {add, change, destroy}, changes: [{op: + ~ -, address, summary?, details?}], errors: [{message, file?, line?, col?}], warnings, reconcile?, seams?}. " +
      "Changes nothing; files are read from disk, so save edits first. Errors carry the .orb file and line.",
    inputSchema: {
      type: "object",
      properties: { path: PATH_ARG, tab: TAB_ARG, seam: SEAM_ARG },
      additionalProperties: false,
    },
    acts: false,
    kinds,
    async run(args, ctx) {
      const t = await target(args, ctx);
      const cli = ["plan", ".", ...seamArgs(t.seam)];
      const r = await runOrb(cli, t.dir);
      const plan = parsePlanText(`${r.stdout}\n${r.stderr}`);
      const ok = r.code === 0 && !plan.errors.length;
      const out: Record<string, unknown> = { ...head(t), command: `orb ${cli.join(" ")}`, ok, exit: r.code, ...planOut(plan) };
      if (!ok) out.stderr = tail(r.stderr || r.stdout);
      return out;
    },
  },
  {
    name: "orb_apply",
    description:
      "Runs `orb apply --json` on an Orb project: compiles it, plans, and has each seam write its outputs (MuJoCo, glTF, USD, STEP…). " +
      "Returns {dir, ok, plan, outputs: [{seam, main, files}], files, error?: {stage, message, file?, line?}, warnings}; files are paths relative to the project folder. " +
      "It writes files on disk; files are read from disk, so save edits first. Run orb_plan first to see what it will do.",
    inputSchema: {
      type: "object",
      properties: { path: PATH_ARG, tab: TAB_ARG, seam: SEAM_ARG },
      additionalProperties: false,
    },
    acts: true,
    kinds,
    async run(args, ctx) {
      const t = await target(args, ctx);
      const cli = ["apply", ".", "--json", ...seamArgs(t.seam)];
      const r = await runOrb(cli, t.dir);
      const ev = parseEvents(r.stdout);
      const s = summarize(ev, r.code);
      if (!ev.length && r.code !== 0) s.error = { stage: "apply", message: r.stderr.trim() || `orb exited with ${r.code}` };
      const out: Record<string, unknown> = { ...head(t), command: `orb ${cli.join(" ")}`, exit: r.code, ...applyOut(s) };
      if (!s.ok && r.stderr.trim()) out.stderr = tail(r.stderr);
      return out;
    },
  },
];
