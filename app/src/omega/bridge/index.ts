// The page bridge, window side (docs/agents.md › The page bridge). Rust emits `page_request`
// {id, op, args, tab}; we answer with invoke("page_response", {args: {id, ok, result?, error?}}).
//
// - op "tool": a page tool (client/app/src/pages/tools.ts) by name: {name, args}.
// - any other op: one registered with registerPageOp. DOM ops (./dom.ts: snapshot, text,
//   click, type, press, scroll, select, wait_for, screenshot) act on the target tab's pane in
//   the stage, never the shell; Jev registers jev_observe / jev_act from ./jev.ts.
// - If `tab` names a tab that isn't shown, it is selected first and we wait for its page to mount.
//
// In a plain browser there's no Rust: window.omega.page(op, args, tab) runs the same thing.

import { nextFrame } from "./frame";
import { useEffect, useRef } from "react";
import { omega, isDesktop } from "..";
import type { PageRef, Session, Tab } from "../types";
import { navHome, navTabIds } from "../ops";
import type { ToolCaller, ToolContext } from "../../pages/tools";

export interface PageOpContext {
  /** The tab the op targets (null when the op asked for no pane and none was named). */
  tab: Tab | null;
  /** The tab's pane element (`section.pane[data-tab-id]`), shown and mounted. */
  pane: HTMLElement | null;
  /** Helpers for ops that open or switch tabs. */
  tools: ToolContext;
}

export type PageOp = (args: Record<string, unknown>, ctx: PageOpContext) => unknown | Promise<unknown>;

interface Registered {
  fn: PageOp;
  /** Whether it needs a tab's pane (default true). */
  pane: boolean;
}

const ops = new Map<string, Registered>();

/** Make `name` callable as page_request {op: name}. `pane: false` for ops that don't touch a tab's DOM. */
export function registerPageOp(name: string, fn: PageOp, opts: { pane?: boolean } = {}) {
  ops.set(name, { fn, pane: opts.pane ?? true });
}

export const pageOps = () => [...ops.keys()];

// ---------- functions open pages expose ----------

type TabFn = (args: unknown) => unknown | Promise<unknown>;
const tabApis = new Map<string, Map<string, TabFn>>();
const tabApiWaiters = new Set<() => void>();

/**
 * An open page offers `name` to page tools (ToolContext.call), e.g. the CAD viewer's model
 * info or a canvas's read/apply. Returns the undo; call it on unmount.
 */
export function exposeTabApi(tabId: string, name: string, fn: TabFn): () => void {
  let m = tabApis.get(tabId);
  if (!m) tabApis.set(tabId, (m = new Map()));
  m.set(name, fn);
  tabApiWaiters.forEach((w) => w());
  return () => {
    const cur = tabApis.get(tabId);
    if (cur?.get(name) === fn) cur.delete(name);
    if (cur && !cur.size) tabApis.delete(tabId);
  };
}

/** React: exposeTabApi for as long as the component is mounted (fn may change freely). */
export function useTabApi(tabId: string, name: string, fn: TabFn) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => exposeTabApi(tabId, name, (a) => ref.current(a)), [tabId, name]);
}

async function callTabApi(tabId: string, name: string, args: unknown): Promise<unknown> {
  await showTab(tabId);
  const until = Date.now() + 15_000;
  for (;;) {
    const fn = tabApis.get(tabId)?.get(name);
    if (fn) return fn(args);
    if (Date.now() > until) throw new Error(`the page in tab ${tabId} didn't offer ${name} (is it still loading?)`);
    await new Promise<void>((r) => {
      const w = () => (tabApiWaiters.delete(w), r());
      tabApiWaiters.add(w);
      setTimeout(w, 100);
    });
  }
}

// ---------- tabs and panes ----------

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const frame = () => nextFrame();

const spaceOfTab = (s: Session, id: string) => s.spaces.find((sp) => sp.pinned.includes(id) || sp.tabs.includes(id));

export function activeTabId(s: Session): string | null {
  const sp = s.spaces.find((x) => x.id === s.activeSpace) ?? s.spaces[0];
  return sp?.activeTab ?? null;
}

/** The tab's pane if it is on screen. */
export function shownPane(tabId: string): HTMLElement | null {
  const css = typeof CSS !== "undefined" && CSS.escape ? CSS.escape(tabId) : tabId;
  const el = document.querySelector<HTMLElement>(`.stage .pane[data-tab-id="${css}"]`) ?? document.querySelector<HTMLElement>(`[data-tab-id="${css}"]`);
  if (!el || el.getAttribute("aria-hidden") === "true") return null;
  return el;
}

/** Whether the pane's page has rendered (not the Suspense placeholder). */
const mounted = (pane: HTMLElement) => !pane.querySelector(".page-loading") && pane.querySelector(".pane-body > *") !== null;

/** Select a tab if it isn't shown, then wait (≤ 10 s) for its page to mount. */
export async function showTab(tabId: string): Promise<HTMLElement> {
  let pane = shownPane(tabId);
  if (!pane) {
    const s = await omega.session();
    if (!s.tabsById[tabId]) throw new Error(`no tab ${tabId} (see omega_session)`);
    await omega.call("tab_select", { id: tabId });
  }
  const until = Date.now() + 10_000;
  for (;;) {
    pane = shownPane(tabId);
    if (pane && mounted(pane)) break;
    if (Date.now() > until) {
      if (pane) break; // shown but still loading; act on what's there
      throw new Error(`tab ${tabId} didn't come on screen`);
    }
    await sleep(40);
  }
  await frame();
  await frame();
  return pane;
}

const kindsOf = (k: string | string[]) => (Array.isArray(k) ? k : [k]);

async function findTab(kinds: string | string[], tab?: string): Promise<Tab | null> {
  const want = kindsOf(kinds);
  const s = await omega.session();
  if (tab) {
    const t = s.tabsById[tab];
    if (!t) throw new Error(`no tab ${tab} (see omega_session)`);
    if (!want.includes(t.page.kind)) throw new Error(`tab ${tab} is a ${t.page.kind} page, not ${want.join(" or ")}`);
    return t;
  }
  const active = activeTabId(s);
  if (active && want.includes(s.tabsById[active]?.page.kind)) return s.tabsById[active];
  const sp = s.spaces.find((x) => x.id === s.activeSpace);
  const of = (ids: string[]) =>
    ids
      .map((id) => s.tabsById[id])
      .filter((t): t is Tab => !!t && want.includes(t.page.kind))
      .sort((a, b) => (b.lastSeen ?? "").localeCompare(a.lastSeen ?? ""));
  const here = sp ? of([...sp.pinned, ...sp.tabs]) : [];
  if (here.length) return here[0];
  const all = of(Object.keys(s.tabsById));
  return all[0] ?? null;
}

async function openPage(page: PageRef, opts: { space?: string; activate?: boolean; title?: string } = {}): Promise<Tab> {
  const prev = await omega.session();
  const before = new Set(Object.keys(prev.tabsById));
  const s = await omega.call("tab_open", { page, space: opts.space, activate: opts.activate ?? true, title: opts.title });
  const id = Object.keys(s.tabsById).find((k) => !before.has(k));
  if (id) return s.tabsById[id];
  // A nav page has one tab (omega/ops.ts tab_open): it was shown, with exactly the params given.
  const home = navHome(omega.catalog, opts.space ?? prev.activeSpace, page);
  const sp = home ? s.spaces.find((x) => x.id === home) : undefined;
  const nav = sp ? navTabIds(omega.catalog, s, sp) : new Set<string>();
  const shown = [...nav].map((t) => s.tabsById[t]).find((t) => t?.page.kind === page.kind);
  if (!shown) throw new Error("the tab didn't open");
  return shown;
}

function toolContext(caller?: ToolCaller): ToolContext {
  const ctx: ToolContext = {
    caller,
    session: () => omega.session(),
    findTab,
    async ensureTab(kinds, tab, opts = {}) {
      const found = await findTab(kinds, tab);
      if (found) return found;
      const kind = kindsOf(kinds)[0];
      const def = omega.catalog.pages.find((p) => p.kind === kind);
      return openPage({ kind, params: { ...(def?.params ?? {}), ...(opts.params ?? {}) } }, { space: opts.space, activate: !!opts.show, title: opts.title });
    },
    open: openPage,
    show: showTab,
    page: (op, args, tabId) => runOp(op, (args ?? {}) as Record<string, unknown>, tabId ?? null, caller),
    call: callTabApi,
  };
  return ctx;
}

// ---------- running a request ----------

async function runOp(op: string, args: Record<string, unknown>, tab: string | null, caller?: ToolCaller): Promise<unknown> {
  if (op === "tool") {
    const { toolByName } = await import("../../pages/tools");
    const name = String(args.name ?? "");
    const tool = toolByName(name);
    if (!tool) throw new Error(`no page tool named ${name}`);
    const a = (args.args && typeof args.args === "object" ? args.args : {}) as Record<string, unknown>;
    return tool.run(a, toolContext(caller));
  }
  if (op === "tools") {
    const { toolList } = await import("../../pages/tools");
    return { tools: toolList(), ops: pageOps() };
  }
  const reg = ops.get(op);
  if (!reg) throw new Error(`no page op ${op}`);
  const tools = toolContext(caller);
  if (!reg.pane) {
    const t = tab ? (await omega.session()).tabsById[tab] ?? null : null;
    return reg.fn(args, { tab: t, pane: null, tools });
  }
  const s = await omega.session();
  const id = tab ?? activeTabId(s);
  if (!id) throw new Error("no tab is open in this space; open a page first (omega_open_page)");
  const t = s.tabsById[id];
  if (!t) throw new Error(`no tab ${id} (see omega_session)`);
  if (!spaceOfTab(s, id)) throw new Error(`tab ${id} isn't in any space`);
  const pane = await showTab(id);
  // A web tab's page lives in a native child webview: the same op runs inside it (pages/web).
  if (t.page.kind === "web" && isDesktop) {
    const { webtabs } = await import("../../pages/web/webtab");
    return webtabs.op(id, op, args, t.title);
  }
  return reg.fn(args, { tab: t, pane, tools });
}

export interface PageRequest {
  id: string;
  op: string;
  args?: Record<string, unknown>;
  tab?: string | null;
  caller?: ToolCaller;
}

export interface PageResponse {
  id: string;
  ok: boolean;
  result?: unknown;
  error?: string;
}

export async function handleRequest(req: PageRequest): Promise<PageResponse> {
  try {
    const result = await runOp(req.op, req.args ?? {}, req.tab ?? null, req.caller);
    return { id: req.id, ok: true, result: result === undefined ? null : result };
  } catch (e) {
    return { id: req.id, ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

// ---------- start ----------

let started: Promise<void> | null = null;

/** Register the DOM ops, answer Rust's page requests, and report the page tools. Once; later calls wait for it. */
export function startBridge(): Promise<void> {
  started ??= start();
  return started;
}

/**
 * Run a page op or page tool in this window, as Rust's page_request would, saying who asks
 * (the web build's agent pane and Jev: shell/agent/web). Starts the bridge first.
 */
export async function pageRequest(op: string, args: Record<string, unknown>, tab: string | null, caller?: ToolCaller): Promise<unknown> {
  await startBridge();
  return runOp(op, args, tab, caller);
}

async function start() {
  const dom = await import("./dom");
  dom.registerDomOps(registerPageOp);
  window.omega.page = (op: string, args: Record<string, unknown> = {}, tab?: string) => runOp(op, args, tab ?? null);
  if (!isDesktop) return;
  const [{ invoke }, { listen }] = await Promise.all([import("@tauri-apps/api/core"), import("@tauri-apps/api/event")]);
  await listen<PageRequest>("page_request", async (ev) => {
    const res = await handleRequest(ev.payload);
    try {
      await invoke("page_response", { args: res });
    } catch (e) {
      // A result that doesn't serialize: say so instead of leaving Rust waiting.
      await invoke("page_response", { args: { id: res.id, ok: false, error: `the answer couldn't be sent: ${String(e)}` } }).catch(() => {});
    }
  });
  const { toolList } = await import("../../pages/tools");
  await invoke("page_tools_set", { args: { tools: toolList() } });
}
