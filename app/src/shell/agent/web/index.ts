// The agent pane's brain in the web build, wired like app/src-tauri/src/agent.rs: one registry
// (session, settings, the page bridge, page tools, the app's tools, Jev) behind one driver
// tracker, the agent loop, Jev, and Omegastar's keys. ../api.ts calls into this when there is no
// Tauri; the pane, the driver overlay and the settings sections stay the same code.

import { omega } from "../../../omega";
import { DEPLOYED_BASE, WEB_BASE } from "../../../omega/data/web";
import { isWebDeploy } from "../../../omega/platform";
import { DEFAULT_SETTINGS, type Settings } from "../../../omega/settings";
import type { AgentState, KeysStatus } from "../types";
import { AppTools } from "./appTools";
import { localChatStore, WebAgent, type ChatStore, type TabInfo } from "./agent";
import { DriverTracker, paneCaller, type Caller, type DriverPayload } from "./drivers";
import { effective, WebKeys } from "./intelligence";
import { WebJev } from "./jev";
import type { Net } from "./model";
import { out, PageTools, PageToolsProvider, SessionTools, SettingsTools, WebRegistry, type PageRun, type ToolOutput } from "./tools";

export interface RuntimeOpts {
  fetch?: typeof fetch;
  base?: string;
  store?: ChatStore;
  /** Runs a page op in this window (default: omega/bridge pageRequest). */
  page?: PageRun;
  /** Start the keys' timer (default true; tests ask by hand). */
  startKeys?: boolean;
  /** The clock the keys' once-a-minute retry reads (tests move it). */
  now?: () => number;
}

export type Runtime = ReturnType<typeof createRuntime>;

async function bridgeRun(op: string, args: Record<string, unknown>, tab: string | null, caller: Caller): Promise<unknown> {
  const { pageRequest } = await import("../../../omega/bridge");
  return pageRequest(op, args, tab, caller);
}

async function activeTab(): Promise<TabInfo | null> {
  const s = await omega.session();
  const sp = s.spaces.find((x) => x.id === s.activeSpace);
  const t = sp?.activeTab ? s.tabsById[sp.activeTab] : undefined;
  return t ? { id: t.id, title: t.title, kind: t.page.kind } : null;
}

export function createRuntime(opts: RuntimeOpts = {}) {
  const fetcher: typeof fetch = opts.fetch ?? ((...a) => fetch(...a));
  const base = opts.base ?? (isWebDeploy ? DEPLOYED_BASE : WEB_BASE);
  const net: Net = { fetch: fetcher };
  const page = opts.page ?? bridgeRun;
  let settings: Settings = structuredClone(DEFAULT_SETTINGS);
  const keys = new WebKeys({ fetch: fetcher, base, now: opts.now });
  const states = new Set<(s: AgentState) => void>();
  const eff = () => effective(settings, keys.get());

  const pageTools = new PageToolsProvider(page);
  const jev = new WebJev({
    fetch: fetcher,
    base,
    net,
    eff,
    settings: () => settings,
    get tracker() {
      return tracker;
    },
    nudge: () => void keys.nudge(),
    activeTab,
    page: (op, args, tab) => page(op, args, tab, paneCaller()),
  });
  const host = {
    keysStatus: () => keys.status(),
    keysRefresh: async () => {
      await keys.refresh();
      agent.announce();
      return keys.status();
    },
    test: () => agent.test(),
    chat: () => agent.state(),
    ask: (text: string, withPage: boolean) => agent.ask(text, withPage),
    stop: () => stop(),
    newChat: () => newChat(),
    pageContext: () => settings.agent.pageContext,
  };
  const registry = new WebRegistry([new SessionTools(), new SettingsTools(), new PageTools(page), pageTools, new AppTools(host), jev]);
  const tracker = new DriverTracker(registry);
  const call = async (name: string, args: Record<string, unknown>, caller: Caller): Promise<ToolOutput> => (await tracker.call(name, args, caller)) ?? out.error(`no tool named ${name}`);
  const agent = new WebAgent({
    net,
    keys,
    settings: () => settings,
    tracker,
    tools: () => tracker.tools(),
    call: (name, args) => call(name, args, paneCaller()),
    activeTab,
    pageText: (tab) => page("text", {}, tab, paneCaller()),
    store: opts.store ?? localChatStore(),
    emit: (s) => states.forEach((f) => f(s)),
  });

  const stop = () => {
    agent.stop();
    jev.cancelRunsOf(paneCaller().id);
  };
  const newChat = () => {
    agent.clear();
    jev.cancelRunsOf(paneCaller().id);
  };
  // Stop on the pane's card ends its question (and the Jev runs it handed out).
  tracker.onStop((c) => {
    if (c.id === paneCaller().id) stop();
  });
  keys.onChange(() => agent.announce());

  const ready = (async () => {
    settings = await omega.settings.get();
    omega.settings.onChange((s) => {
      settings = s;
      agent.announce();
    });
    const follow = (st: { account: { personId: string | null; email: string } | null } | null) => agent.setPerson(st?.account?.personId ?? st?.account?.email ?? null);
    omega.data.onStatus(follow);
    follow(await omega.data.status().catch(() => null));
    const { toolList } = await import("../../../pages/tools");
    pageTools.set(toolList());
  })().catch(() => undefined);
  if (opts.startKeys !== false) keys.start();

  return {
    ready,
    agent,
    keys,
    tracker,
    registry,
    jev,
    chat: () => agent.state(),
    ask: (text: string, withPage: boolean) => agent.ask(text, withPage),
    stop: async () => stop(),
    newChat: async () => newChat(),
    test: () => agent.test(),
    onState(fn: (s: AgentState) => void) {
      states.add(fn);
      return () => void states.delete(fn);
    },
    drivers: (): DriverPayload => tracker.snapshot(),
    onDrivers: (fn: (p: DriverPayload) => void) => tracker.onChange(fn),
    driverStop: async (id: string) => {
      if (!tracker.stop(id) && id === paneCaller().id) stop();
    },
    driverResume: async (id: string) => void tracker.resume(id),
    keysStatus: (): KeysStatus => keys.status(),
    keysRefresh: host.keysRefresh,
    onKeys: (fn: (k: KeysStatus) => void) => keys.onStatus(fn),
    /** Who calls from outside the pane in tests (an MCP-like caller). */
    call,
  };
}

let runtime: Runtime | null = null;

/** The one runtime of this window, made on first use. */
export function webRuntime(): Runtime {
  runtime ??= createRuntime();
  return runtime;
}
