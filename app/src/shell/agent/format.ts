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

/** Tools whose names don't read as words on their own. */
const TOOL_WORDS: Record<string, string> = {
  page_snapshot: "Read the page",
  page_click: "Click",
  page_type: "Type",
  page_screenshot: "Look at the page",
  page_scroll: "Scroll",
  omega_tab_open: "Open a tab",
  omega_tab_close: "Close a tab",
  omega_tab_select: "Switch tab",
  omega_space_select: "Switch space",
  jev_run: "Hand Jev a goal",
  jev_observe: "Read the page",
  jev_extract: "Read values from the page",
};
/** Servers whose names have a proper spelling. */
const SERVER_WORDS: Record<string, string> = { feads: "Feads", github: "GitHub", slack: "Slack", linear: "Linear", notion: "Notion", omega: "Omega Star" };

const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "page_snapshot" → "Read the page"; "inventory_query" → "Inventory query"; "feads__list_issues" → "Feads: list issues". */
export function plainTool(tool: string): string {
  if (!tool) return "Step";
  if (TOOL_WORDS[tool]) return TOOL_WORDS[tool];
  const i = tool.indexOf("__");
  if (i > 0) {
    const server = tool.slice(0, i);
    return `${SERVER_WORDS[server.toLowerCase()] ?? sentence(server.replace(/[_-]/g, " "))}: ${tool.slice(i + 2).replace(/_/g, " ")}`;
  }
  return sentence(tool.replace(/_/g, " "));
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
  HOVER: "Pointed at",
  BACK: "Went back",
  REFRESH: "Reloaded",
};

/** A driver's step in words: its own title, else a Jev move, else the tool and its element. */
export function stepWords(s: DriverStep): string {
  if (s.title) return s.title;
  if (s.operation) {
    const op = s.operation.toUpperCase();
    if (op === "DONE") return "Said it is done";
    if (op === "BLOCKED") return "Said it is blocked";
    if (op === "TYPE_TEXT") return `Typed${s.text ? ` “${s.text}”` : ""}${s.element ? ` into ${s.element}` : ""}`;
    const verb = VERBS[op] ?? sentence(op.toLowerCase().replace(/_/g, " "));
    return s.element ? `${verb} ${s.element}` : verb;
  }
  return s.element ? `${plainTool(s.tool)} · ${s.element}` : plainTool(s.tool);
}

/** How a run stands in one line: "Working · 3 steps", "Done — Found 3", "Stopped by you". */
export function statusLine(run: DriverRun, stoppedByYou: boolean): string {
  const n = run.steps.length;
  const count = `${n} ${n === 1 ? "step" : "steps"}`;
  const said = (head: string) => (run.note ? `${head} — ${run.note}` : head);
  if (run.state !== "ended") return `Working · ${count}`;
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
      return `Finished · ${count}`;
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
  { id: "gateway", title: "Exowatt (default)" },
  { id: "anthropic", title: "My Anthropic key" },
];

/** The tiers by what they're good for; the model's own name is the small print. */
export const SPEED: Record<ModelTier, string> = { haiku: "Fast", sonnet: "Balanced", opus: "Most capable" };

/** What the agent can't do in a browser (Settings › Agents, the web system prompt's companion). */
export const NATIVE_ONLY_NOTE =
  "In a browser the agent has every Omega Star tool except the ones that need your computer: local files and the orb CLI, app updates, saved passwords, and your own MCP servers from mcp.json. Those are in the desktop app.";

/** The empty pane in a browser: what it can't reach from here. */
export const WEB_PANE_NOTE = "In a browser it can't use local files, the orb CLI or your own MCP servers; the desktop app can.";

/** Why the own-key lane is desktop-only. */
export const OWN_KEY_DESKTOP_ONLY =
  "Your own Anthropic key works in the desktop app only: in a browser it would have to be kept in the page's storage, where any script on the page could read it.";

/** Whose access the agent uses, in words: "Using Exowatt's access", "Using your Anthropic key". */
export const accessLine = (lane: Lane) => (lane === "anthropic" ? "Using your Anthropic key" : "Using Exowatt's access");

/** The model name sent for a tier on a lane. */
export function sentName(s: Settings, lane: Lane, tier: ModelTier): string {
  return lane === "anthropic" ? s.agent.modelNames.anthropic[tier] : s.agent.modelNames.gateway[tier];
}

/** "Sends sonnet on the gateway", "Sends claude-sonnet-5-5 on Anthropic". */
export function sendsLine(s: Settings, lane: Lane, tier: ModelTier): string {
  return `Sends ${sentName(s, lane, tier)} on ${lane === "anthropic" ? "Anthropic" : "the gateway"}`;
}

/** Why access isn't ready, by the first words of the outcome. */
const WAITING: Record<string, string> = {
  never: "Checking for access…",
  cached: "Ready, from your Exowatt sign-in",
  "signed out": "Sign in to get access",
  ok: "Waiting for access from Exowatt",
  sso_required: "Sign in with Google to get access",
  person_required: "Your sign-in isn't linked to a person at Exowatt yet",
  exowatt_only: "Only for @exowatt.com accounts",
  sso_not_configured: "Sign-in isn't set up on this server",
};

/** "Ready, from your Exowatt sign-in · updated 10:42", or why not, in words. Never a key. */
export function keysLine(k: KeysStatus): string {
  const when = k.updatedAt ?? k.fetchedAt;
  if (k.provides.length) return when ? `Ready, from your Exowatt sign-in · updated ${clock(when)}` : "Ready, from your Exowatt sign-in";
  const head = k.outcome.split(" (")[0];
  if (WAITING[head]) return WAITING[head];
  if (/offline|reach|network|timeout/i.test(k.outcome)) return "Offline: can't check for access";
  return "Waiting for access from Exowatt";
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
  "procurement.zip": ["What's waiting on my approval in Zip?", "Which of my Zip requests are still open?", "Has my last Zip PO been received?"],
  "inventory.": ["Which items are below reorder?", "Summarise this sheet", "What did we use most this month?"],
  "mfg.sheet": ["Summarise this sheet", "Which rows are missing a value?", "Which items are below reorder?"],
  "ops.board": ["What's in progress this week?", "Which cards are overdue?", "Sum up the board by site"],
  "ops.ems": ["Which sites are red, and why?", "Which sites are at risk on their SLA?", "Which sites send heartbeats only?"],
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
