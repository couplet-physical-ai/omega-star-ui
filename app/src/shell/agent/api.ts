// How the pane reaches its brain. Desktop: the Tauri commands in app/src-tauri/src/agent.rs and the
// `agent` and `driver` events. Web (the production build and npm run dev:web): the same loop,
// tools, driver tracker, Jev and keys ported to TypeScript in ./web, loaded on first use.
// Settings are omega.settings on web (localStorage; secrets in memory only).

import { isDemoMode } from "../../demo/mode";
import { isDesktop, omega } from "../../omega";
import { caps } from "../../omega/platform";
import { DEFAULT_SETTINGS, type Settings, type SettingsPatch, type SecretName } from "../../omega/settings";
import { EMPTY_STATE, NO_KEYS, type AgentState, type DriverEvent, type KeysStatus } from "./types";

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

/** The web runtime (./web), made on first use. */
const web = () => import("./web").then((m) => m.webRuntime());

/** Subscribe to the web runtime; returns an unsubscribe that is safe before it loaded. */
function webSubscribe(on: (rt: Awaited<ReturnType<typeof web>>) => Unlisten): Unlisten {
  let off: Unlisten | null = null;
  let dead = false;
  void web().then((rt) => {
    if (!dead) off = on(rt);
  });
  return () => {
    dead = true;
    off?.();
  };
}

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

  /** The transcript and state (desktop: Rust's; web: ./web's). */
  chat: (): Promise<AgentState> => (isDemoMode() ? Promise.resolve(structuredClone(EMPTY_STATE)) : isDesktop ? invoke<AgentState>("agent_chat_get") : web().then((rt) => rt.chat())),
  ask: (text: string, withPage: boolean): Promise<void> => (isDemoMode() ? Promise.reject(new Error("AI features aren't available in the offline demo workspace.")) : isDesktop ? invoke("agent_ask", { args: { text, withPage } }) : web().then((rt) => rt.ask(text, withPage))),
  stop: (): Promise<void> => (isDemoMode() ? Promise.resolve() : isDesktop ? invoke("agent_stop") : web().then((rt) => rt.stop())),
  newChat: (): Promise<void> => (isDemoMode() ? Promise.resolve() : isDesktop ? invoke("agent_new_chat") : web().then((rt) => rt.newChat())),

  /** mcp.json servers run in the desktop app; there are none in a browser. */
  reloadServers: (): Promise<void> => (isDemoMode() ? Promise.resolve() : caps.localMcp ? invoke("agent_servers_reload") : Promise.resolve()),
  /** Settings › Intelligence › Test: one short ask on the lane in force; returns the model's own name or throws. */
  test: (): Promise<string> => (isDemoMode() ? Promise.reject(new Error("AI features aren't available in the offline demo workspace.")) : isDesktop ? invoke<string>("agent_test") : web().then((rt) => rt.test())),
  onState: (fn: (s: AgentState) => void): Unlisten => (isDemoMode() ? () => void fn : isDesktop ? subscribe<AgentState>("agent", fn) : webSubscribe((rt) => rt.onState(fn))),

  // Drivers. The tracker (omega-mcp on desktop, ./web/drivers.ts on web) puts Unix milliseconds in
  // `since` / `at`; the pane keeps ISO strings, so both are accepted here.
  onDrivers: (fn: (e: DriverEvent) => void): Unlisten =>
    isDemoMode() ? () => void fn : isDesktop ? subscribe<DriverEvent>("driver", (e) => fn(normalizeDrivers(e))) : webSubscribe((rt) => rt.onDrivers((e) => fn(normalizeDrivers(e as unknown as DriverEvent)))),
  drivers: (): Promise<DriverEvent> =>
    isDemoMode() ? Promise.resolve({ drivers: [] }) : isDesktop
      ? invoke<DriverEvent>("driver_list").then(normalizeDrivers, () => ({ drivers: [] }))
      : web().then((rt) => normalizeDrivers(rt.drivers() as unknown as DriverEvent)),
  /** Stop a driver: a Jev run ends before its next action; an MCP client or the pane is refused for 30 s. */
  driverStop: async (id: string): Promise<void> => {
    if (isDemoMode()) return;
    if (!isDesktop) return web().then((rt) => rt.driverStop(id));
    try {
      await invoke("driver_stop", { args: { id } });
    } catch {
      // The driver tracker in omega-mcp may not be there yet: the pane's own runs stop here.
      await invoke("agent_stop");
    }
  },
  driverResume: (id: string): Promise<void> => (isDemoMode() ? Promise.resolve() : isDesktop ? invoke<void>("driver_resume", { args: { id } }).catch(() => undefined) : web().then((rt) => rt.driverResume(id))),

  // Omegastar's model and Jev keys: what is provided and when, never a key.
  intelligenceStatus: (): Promise<KeysStatus> =>
    isDemoMode() ? Promise.resolve(NO_KEYS) : isDesktop ? invoke<KeysStatus>("intelligence_status").catch(() => NO_KEYS) : web().then((rt) => rt.keysStatus(), () => NO_KEYS),
  /** Settings › Intelligence › Check now. */
  intelligenceRefresh: (): Promise<KeysStatus> => (isDemoMode() ? Promise.resolve(NO_KEYS) : isDesktop ? invoke<KeysStatus>("intelligence_refresh") : web().then((rt) => rt.keysRefresh())),
  onIntelligence: (fn: (s: KeysStatus) => void): Unlisten => (isDemoMode() ? () => void fn : isDesktop ? subscribe<KeysStatus>("intelligence", fn) : webSubscribe((rt) => rt.onKeys(fn))),

  // Settings (the MCP workstream owns settings_get / settings_set / secret_set; same shape as settings.ts).
  settings: (): Promise<Settings> => (isDemoMode() ? Promise.resolve(structuredClone(DEFAULT_SETTINGS)) : isDesktop ? invoke<Settings>("settings_get").catch(() => structuredClone(DEFAULT_SETTINGS)) : omega.settings.get()),
  setSettings: async (patch: SettingsPatch): Promise<Settings> => (isDemoMode() ? structuredClone(DEFAULT_SETTINGS) : isDesktop ? invoke<Settings>("settings_set", { args: { patch } }) : omega.settings.set(patch)),
  setSecret: async (name: SecretName, value: string | null): Promise<void> => {
    if (isDemoMode()) throw new Error("Credentials aren't available in the offline demo workspace.");
    if (isDesktop) return invoke("secret_set", { args: { name, value } });
    await omega.settings.setSecret(name, value);
  },
  onSettings: (fn: (s: Settings) => void): Unlisten => (isDemoMode() ? () => void fn : isDesktop ? subscribe<Settings>("settings", fn) : omega.settings.onChange(fn)),
  mcpInfo: (): Promise<{ url: string; token: string } | null> => (isDemoMode() ? Promise.resolve(null) : caps.localMcp ? invoke<{ url: string; token: string }>("mcp_info").catch(() => null) : Promise.resolve(null)),
  /** Opens mcp.json in the system editor (writes an empty one first if needed). */
  openMcpJson: (): Promise<string> => (isDemoMode() ? Promise.reject(new Error("MCP servers aren't available in the offline demo workspace.")) : caps.localMcp ? invoke<string>("agent_open_mcp_json") : Promise.reject(new Error("Needs the desktop app."))),
};
