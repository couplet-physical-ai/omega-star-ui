// How the pane reaches Rust: the Tauri commands in app/src-tauri/src/agent.rs and the `agent`
// and `driver` events. In a plain browser (npm run dev:web) nothing is configured, so the pane
// shows its setup state and the settings sections keep edits in memory.

import { isDesktop } from "../../omega";
import { DEFAULT_SETTINGS, type Settings, type SettingsPatch, type SecretName } from "../../omega/settings";
import { EMPTY_STATE, type AgentState, type DriverEvent } from "./types";

type Unlisten = () => void;

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const core = await import("@tauri-apps/api/core");
  return core.invoke<T>(cmd, args);
}

async function listen<T>(name: string, fn: (payload: T) => void): Promise<Unlisten> {
  const event = await import("@tauri-apps/api/event");
  return event.listen<T>(name, (e) => fn(e.payload));
}

/** Subscribe to a Tauri event; returns an unlisten that is safe before the listener attached. */
function subscribe<T>(name: string, fn: (payload: T) => void): Unlisten {
  if (!isDesktop) return () => {};
  let off: Unlisten | null = null;
  let dead = false;
  listen<T>(name, fn).then((u) => (dead ? u() : (off = u)));
  return () => {
    dead = true;
    off?.();
  };
}

// Browser fallback state (memory only).
let webSettings: Settings = structuredClone(DEFAULT_SETTINGS);
const webListeners = new Set<(s: Settings) => void>();
const deepMerge = (a: Record<string, unknown>, b: Record<string, unknown>) => {
  const out: Record<string, unknown> = { ...a };
  for (const [k, v] of Object.entries(b)) {
    if (v && typeof v === "object" && !Array.isArray(v) && typeof out[k] === "object" && out[k])
      out[k] = deepMerge(out[k] as Record<string, unknown>, v as Record<string, unknown>);
    else out[k] = v;
  }
  return out;
};

const iso = (t: unknown): string => (typeof t === "number" ? new Date(t).toISOString() : typeof t === "string" ? t : new Date().toISOString());

/** Times as ISO strings; the tracker's `stopped` list folded into each driver's `status`. */
export function normalizeDrivers(e: DriverEvent & { stopped?: { id: string }[] }): DriverEvent {
  const stopped = new Set((e.stopped ?? []).map((s) => s.id));
  const drivers = (e.drivers ?? []).map((d) => ({
    ...d,
    since: iso(d.since),
    ended: d.ended === undefined ? undefined : iso(d.ended),
    status: d.status ?? (stopped.has(d.id) ? "stopped" : undefined),
    steps: (d.steps ?? []).map((s) => ({ ...s, at: iso(s.at), title: s.title ?? (s.tool && !s.tool.includes("_") && /\s/.test(s.tool) ? s.tool : undefined) })),
  }));
  return { drivers };
}

export const agentApi = {
  isDesktop,

  /** The transcript and state as Rust has it (empty in a browser). */
  chat: (): Promise<AgentState> => (isDesktop ? invoke<AgentState>("agent_chat_get") : Promise.resolve(EMPTY_STATE)),
  ask: (text: string, withPage: boolean): Promise<void> =>
    isDesktop ? invoke("agent_ask", { args: { text, withPage } }) : Promise.reject(new Error("The agent runs in the desktop app.")),
  stop: (): Promise<void> => (isDesktop ? invoke("agent_stop") : Promise.resolve()),
  newChat: (): Promise<void> => (isDesktop ? invoke("agent_new_chat") : Promise.resolve()),
  reloadServers: (): Promise<void> => (isDesktop ? invoke("agent_servers_reload") : Promise.resolve()),
  /** Dev only: a made-up conversation (chat | running | driver | jev | empty). */
  seed: (scenario: string): Promise<void> => (isDesktop ? invoke("agent_seed", { args: { scenario } }) : Promise.resolve()),
  /** Settings › Intelligence › Test: one short ask on the lane in force; returns the model's own name or throws. */
  test: (): Promise<string> => (isDesktop ? invoke<string>("agent_test") : Promise.reject(new Error("Needs the desktop app."))),
  onState: (fn: (s: AgentState) => void): Unlisten => subscribe<AgentState>("agent", fn),

  // Drivers. Rust's tracker (omega-mcp) puts Unix milliseconds in `since` / `at`; the pane
  // keeps ISO strings, so both are accepted here.
  onDrivers: (fn: (e: DriverEvent) => void): Unlisten => subscribe<DriverEvent>("driver", (e) => fn(normalizeDrivers(e))),
  drivers: (): Promise<DriverEvent> =>
    isDesktop ? invoke<DriverEvent>("driver_list").then(normalizeDrivers, () => ({ drivers: [] })) : Promise.resolve({ drivers: [] }),
  /** Stop a driver: a Jev run ends before its next action; an MCP client or the pane is refused for 30 s. */
  driverStop: async (id: string): Promise<void> => {
    if (!isDesktop) return;
    try {
      await invoke("driver_stop", { args: { id } });
    } catch {
      // The driver tracker in omega-mcp may not be there yet: the pane's own runs stop here.
      await invoke("agent_stop");
    }
  },
  driverResume: (id: string): Promise<void> => (isDesktop ? invoke<void>("driver_resume", { args: { id } }).catch(() => undefined) : Promise.resolve()),

  // Copper Cloud
  cloudPair: (code: string): Promise<Settings> =>
    isDesktop ? invoke<Settings>("cloud_pair", { args: { code } }) : Promise.reject(new Error("Pairing needs the desktop app.")),
  cloudUnlink: (): Promise<Settings> => (isDesktop ? invoke<Settings>("cloud_unlink") : Promise.resolve(webSettings)),
  /** What the cloud provides and when it was last asked (never a key). */
  cloudStatus: (): Promise<{ provides: string[]; fetchedAt: string | null; outcome: string }> =>
    isDesktop ? invoke<{ provides: string[]; fetchedAt: string | null; outcome: string }>("cloud_status").catch(() => ({ provides: [], fetchedAt: null, outcome: "never" })) : Promise.resolve({ provides: [], fetchedAt: null, outcome: "never" }),
  cloudRefresh: (): Promise<void> => (isDesktop ? invoke<void>("cloud_refresh").catch(() => undefined) : Promise.resolve()),

  // Settings (the MCP workstream owns settings_get / settings_set / secret_set; same shape as settings.ts).
  settings: (): Promise<Settings> => (isDesktop ? invoke<Settings>("settings_get").catch(() => structuredClone(DEFAULT_SETTINGS)) : Promise.resolve(webSettings)),
  setSettings: async (patch: SettingsPatch): Promise<Settings> => {
    if (isDesktop) return invoke<Settings>("settings_set", { args: { patch } });
    webSettings = deepMerge(webSettings as unknown as Record<string, unknown>, patch as Record<string, unknown>) as unknown as Settings;
    webListeners.forEach((l) => l(webSettings));
    return webSettings;
  },
  setSecret: async (name: SecretName, value: string | null): Promise<void> => {
    if (isDesktop) return invoke("secret_set", { args: { name, value } });
    webSettings = { ...webSettings, secrets: { ...webSettings.secrets, [name]: !!value } };
    webListeners.forEach((l) => l(webSettings));
  },
  onSettings: (fn: (s: Settings) => void): Unlisten => {
    if (isDesktop) return subscribe<Settings>("settings", fn);
    webListeners.add(fn);
    return () => void webListeners.delete(fn);
  },
  mcpInfo: (): Promise<{ url: string; token: string } | null> => (isDesktop ? invoke<{ url: string; token: string }>("mcp_info").catch(() => null) : Promise.resolve(null)),
  /** Opens mcp.json in the system editor (writes an empty one first if needed). */
  openMcpJson: (): Promise<string> => (isDesktop ? invoke<string>("agent_open_mcp_json") : Promise.reject(new Error("Needs the desktop app."))),
};
