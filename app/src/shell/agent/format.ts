// Small pure helpers the pane, the activity rows, the driver cards and the settings sections
// share: durations as a person reads them, tool names in words, the model tiers and which
// name each lane sends, and the empty pane's suggestions per page kind.

import type { Lane, ModelTier, Settings } from "../../omega/settings";
import { clock } from "../osFormat";
import type { DriverRun, DriverStep, KeysStatus } from "./types";

/** A step's duration: "380 ms", "1.4 s", "12 s", "1 min 12 s". No thousands separators. */
export function fmtMs(ms: number): string {
  const n = Math.max(0, Math.round(ms));
  if (n < 1000) return `${n} ms`;
  if (n < 10_000) return `${(n / 1000).toFixed(1)} s`;
  return fmtSpan(n / 1000);
}

/** A span of work in seconds: "4 s" (at least 1 s), "1 min", "1 min 12 s". */
export function fmtSpan(seconds: number): string {
  const t = Math.round(Math.max(seconds, 0));
  if (t < 60) return `${Math.max(t, 1)} s`;
  return t % 60 === 0 ? `${t / 60} min` : `${Math.floor(t / 60)} min ${t % 60} s`;
}

/** Milliseconds since an ISO time (0 for a bad one). */
export const since = (iso: string | undefined, now: number): number => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? Math.max(0, now - t) : 0;
};

/** "page_snapshot" → "Page snapshot"; "feads__list_issues" → "feads: list issues". */
export function plainTool(tool: string): string {
  if (!tool) return "Step";
  const i = tool.indexOf("__");
  if (i > 0) return `${tool.slice(0, i)}: ${tool.slice(i + 2).replace(/_/g, " ")}`;
  const s = tool.replace(/_/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const VERBS: Record<string, string> = {
  CLICK: "Clicked",
  SELECT: "Chose",
  SCROLL: "Scrolled",
  WAIT: "Waited for",
  GO: "Opened",
  TYPE: "Typed into",
  KEY: "Pressed",
  READ: "Read",
  OBSERVE: "Read the page",
};

/** A driver's step in words: its own title, else a Jev move, else the tool and its element. */
export function stepWords(s: DriverStep): string {
  if (s.title) return s.title;
  if (s.operation) {
    const op = s.operation.toUpperCase();
    if (op === "DONE") return "Said it is done";
    if (op === "BLOCKED") return "Said it is blocked";
    if (op === "TYPE_TEXT") return `Typed${s.text ? ` “${s.text}”` : ""}${s.element ? ` into ${s.element}` : ""}`;
    const verb = VERBS[op] ?? op.charAt(0) + op.slice(1).toLowerCase();
    return s.element ? `${verb} ${s.element}` : verb;
  }
  return s.element ? `${plainTool(s.tool)} · ${s.element}` : plainTool(s.tool);
}

/** How a run stands in one line: "Driving · 3 calls", "Done — Found 3", "Let go · 7 calls". */
export function statusLine(run: DriverRun, stoppedByYou: boolean): string {
  const n = run.steps.length;
  const word = run.kind === "jev" ? "action" : "call";
  const count = `${n} ${word}${n === 1 ? "" : "s"}`;
  const said = (head: string) => (run.note ? `${head} — ${run.note}` : head);
  if (run.state !== "ended") {
    if (run.kind === "jev") return `Running · ${count}`;
    return run.state === "acting" ? `Driving · ${count}` : `Thinking · ${count}`;
  }
  switch (run.status) {
    case "done":
      return said("Done");
    case "blocked":
      return said("Blocked");
    case "budget":
      return said("Out of steps");
    case "error":
      return said("Error");
    case "stopped":
      return stoppedByYou || !run.note ? "Stopped by you" : run.note;
    default:
      return `Let go · ${count}`;
  }
}

/** Whether a run ended badly enough to say so in --bad. */
export const runFailed = (run: DriverRun) => run.state === "ended" && (run.status === "error" || run.status === "blocked");

// ---------- models ----------

export const TIERS: { id: ModelTier; title: string; blurb: string }[] = [
  { id: "haiku", title: "Haiku", blurb: "Fastest, for quick lookups and small edits" },
  { id: "sonnet", title: "Sonnet", blurb: "Balanced, for most questions and tasks" },
  { id: "opus", title: "Opus", blurb: "Most capable, for long or tricky work" },
];
export const tierTitle = (t: ModelTier) => TIERS.find((x) => x.id === t)?.title ?? t;

export const LANES: { id: Lane; title: string }[] = [
  { id: "gateway", title: "Omegastar" },
  { id: "anthropic", title: "My Anthropic key" },
];

/** The model name sent for a tier on a lane. */
export function sentName(s: Settings, lane: Lane, tier: ModelTier): string {
  return lane === "anthropic" ? s.agent.modelNames.anthropic[tier] : s.agent.modelNames.gateway[tier];
}

/** "Sends sonnet on the gateway", "Sends claude-sonnet-5-5 on Anthropic". */
export function sendsLine(s: Settings, lane: Lane, tier: ModelTier): string {
  return `Sends ${sentName(s, lane, tier)} on ${lane === "anthropic" ? "Anthropic" : "the gateway"}`;
}

/** Why Omegastar's keys aren't here, by the first words of the outcome. */
const WAITING: Record<string, string> = {
  never: "Asking Omegastar…",
  cached: "Provided by Omegastar",
  "signed out": "Sign in with Exowatt SSO to get the keys",
  ok: "Omegastar provides no keys for this account yet",
  sso_required: "Sign in with Exowatt SSO; a pasted key doesn't get keys",
  person_required: "This sign-in isn't linked to a person in Omegastar",
  exowatt_only: "Omegastar provides keys to @exowatt.com accounts only",
  sso_not_configured: "Omegastar's SSO isn't set up on this server",
};

/** "Provided by Omegastar · updated 10:42", or why not. Never a key. */
export function keysLine(k: KeysStatus): string {
  const when = k.updatedAt ?? k.fetchedAt;
  if (k.provides.length) return when ? `Provided by Omegastar · updated ${clock(when)}` : "Provided by Omegastar";
  return WAITING[k.outcome.split(" (")[0]] ?? `Not provided yet · ${k.outcome}`;
}

export const hostOf = (url: string | null | undefined): string => {
  if (!url) return "";
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

// ---------- suggestions ----------

/** What the empty pane offers, keyed by page-kind prefix (the longest prefix wins). */
const SUGGESTIONS: Record<string, string[]> = {
  "procurement.orders": [
    "Which requests are waiting for approval?",
    "Which POs are still waiting to be received?",
    "Sum up the open POs by vendor",
  ],
  "procurement.inbound": ["What's expected this week?", "Which lots are quarantined, and why?", "How much of this PO's part is in the warehouse?"],
  "inventory.": ["Which items are below reorder?", "Summarise this sheet", "What did we use most this month?"],
  "mfg.sheet": ["Summarise this sheet", "Which rows are missing a value?", "Which items are below reorder?"],
  "ops.board": ["What's in progress this week?", "Which cards are overdue?", "Sum up the board by site"],
  "deploy.connections": ["Which runs still have no cable spec?", "Sum up the cable by class", "What is simulated here?"],
  "deploy.transit": ["Which trucks are running late?", "Which ETAs come from the plan, not GPS?", "When does each P3 arrive?"],
  "deploy.timeline": ["What's due in the next two weeks?", "Which milestones are late?", "Summarise this timeline"],
  "cad.": ["What am I looking at?", "List the parts in this model", "Summarise this page"],
  "orb.": ["What am I looking at?", "What would the plan change?", "Summarise this page"],
  "emu.": ["What am I looking at?", "What stands out right now?", "Summarise this page"],
  canvas: ["Sum up this board", "Group these notes by theme", "Add a sticky for each next step"],
};
const GENERIC = ["Summarise this page", "What can I do here?", "List the main things on this page"];

export function suggestionsFor(kind: string | null | undefined): string[] {
  if (!kind) return ["Which tabs do I have open?", "What can you do in Omega Star?", "Open the purchase orders"];
  let best: string | null = null;
  for (const k of Object.keys(SUGGESTIONS)) if (kind.startsWith(k) && (!best || k.length > best.length)) best = k;
  return best ? SUGGESTIONS[best] : GENERIC;
}
