// The contract between the agent pane (this folder) and Rust (crates/omega-agent via
// app/src-tauri/src/agent.rs). Rust emits the `agent` event with an AgentState after every
// change; `agent_chat_get` returns the same shape. Driver cards and the pill read the `driver`
// event (docs/agents.md › Drivers).

export type Lane = "gateway" | "anthropic";
export type ModelTier = "haiku" | "sonnet" | "opus";

/** One thing in the transcript (Copper's Agent.Item). */
export interface AgentItem {
  id: string;
  kind: "user" | "assistant" | "tool" | "note" | "drive";
  /** The words; for a tool, its result summary ("goal: … \n→ first line"). */
  text: string;
  /** For a tool: its name (server tools are `server__tool`). */
  tool: string;
  ok: boolean;
  /** A step's duration. */
  ms: number;
  /** ISO time: when it landed; for a step, when it started. */
  at: string;
  /** The model's words on its way to a tool call: narration inside the activity, not the answer. */
  aside: boolean;
  /** A step still in flight. */
  running: boolean;
  /** A step as a person says it: "Read the page's text", "Jev: create a PO". */
  title: string;
  /** The driver run this item shows (a `drive` item, or a step that started a Jev run). */
  run?: string;
  /** What went partly wrong in a step that still ran; a failed step's first error line. */
  warning: string;
}

export interface ServerInfo {
  name: string;
  /** off · connecting · ready · failed: … */
  state: string;
  tools: number;
}

/** What the pane needs to draw, as Rust keeps it. */
export interface AgentState {
  items: AgentItem[];
  busy: boolean;
  /** "Thinking…", "Reading the page…", "" when idle. */
  status: string;
  /** The model name that is sent ("sonnet", "claude-sonnet-5-5"). */
  model: string;
  /** The model's own name from the last answer, if any. */
  answeredBy: string | null;
  tier: ModelTier;
  /** The lane in force (Omegastar's router key wins while it provides one). */
  lane: Lane;
  laneSource: "omegastar" | "local";
  /** A model is configured on the lane in force; otherwise the pane shows the setup state. */
  ready: boolean;
  /** Jev tools are available to the model (Settings › Jev on and a key in force). */
  jevReady: boolean;
  servers: ServerInfo[];
  /** mcp.json trouble, if any ("mcp.json is not JSON: …"). */
  serversTrouble: string | null;
  maxTurns: number;
  turnSource: "omegastar" | "local";
  /** Where chat.json and mcp.json live. */
  dataDir: string;
}

/** What Omegastar provides for model access (`intelligence_status`, the `intelligence` event). Never a key. */
export interface KeysStatus {
  signedIn: boolean;
  host: string | null;
  /** "router" (the gateway's key) and/or "jev". */
  provides: string[];
  /** When Omegastar last changed the keys. */
  updatedAt: string | null;
  /** When this machine last fetched them. */
  fetchedAt: string | null;
  /** never · cached · ok · ok (nothing provided) · signed out · "<code> (<status>)" · offline (…) · error (…) */
  outcome: string;
  maxTurns: number | null;
}

export const NO_KEYS: KeysStatus = { signedIn: false, host: null, provides: [], updatedAt: null, fetchedAt: null, outcome: "never", maxTurns: null };

export const EMPTY_STATE: AgentState = {
  items: [],
  busy: false,
  status: "",
  model: "sonnet",
  answeredBy: null,
  tier: "sonnet",
  lane: "gateway",
  laneSource: "local",
  ready: false,
  jevReady: false,
  servers: [],
  serversTrouble: null,
  maxTurns: 60,
  turnSource: "local",
  dataDir: "",
};

// Drivers (docs/agents.md). Rust emits `driver` {drivers: DriverRun[]} whenever anything changes.

export interface DriverStep {
  tool: string;
  /** The agent's own sentence about why (MCP `reason`), or the pane model's words. */
  reason?: string;
  element?: string;
  /** The step in words, when the driver gave one ("Clicking Submit"). */
  title?: string;
  ok: boolean;
  error?: string;
  ms: number;
  /** ISO time the step started. */
  at: string;
  /** Jev only: the operation chip and what it came to. */
  operation?: string;
  pageChanged?: boolean;
  probability?: number;
  text?: string;
  candidates?: string[];
}

export interface DriverRun {
  /** Stable per driver: the MCP session id, "agent-pane", "jev:<run id>". */
  id: string;
  /** "Claude Code", "Jev", "Agent". */
  name: string;
  kind: "mcp" | "pane" | "jev";
  /** acting: a call is in flight · thinking: between calls · ended: finished (how is in status/note). */
  state: "acting" | "thinking" | "ended";
  /** ISO time the run began. */
  since: string;
  /** ISO time it ended, once it has. */
  ended?: string;
  /** running · done · blocked · budget · error · stopped · ended (let go) */
  status?: string;
  note?: string;
  goal?: string;
  /** The latest thing the driver said about what it is doing. */
  reason?: string;
  /** For a Jev run started by someone: "for Claude Code". */
  byline?: string;
  /** The tab it works in. */
  tab?: { id: string; title: string } | null;
  steps: DriverStep[];
  /** Calls refused after Stop (shown on the card). */
  refused?: number;
}

export interface DriverEvent {
  drivers: DriverRun[];
}
