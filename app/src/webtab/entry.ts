// The page-side script Rust injects into every web tab's webview (built to public/webtab.js by
// scripts/build-webtab.mjs; handed to Rust by pages/web/webtab.ts). It gives a website the same
// page ops our own pages answer — the DOM ops (snapshot, text, click, type, press, scroll, select,
// wait_for, screenshot) and Jev's (jev_observe, jev_check, jev_act, jev_trail) — so page_* tools and
// Jev work on a web tab exactly as on a page. Rust calls `run` (fire and forget) and polls `take`.

import { registerDomOps } from "../omega/bridge/dom";
import { installJev } from "../omega/bridge/jev";
import type { PageOp, PageOpContext } from "../omega/bridge/index";
import type { ToolContext } from "../pages/toolTypes";

type Done = { done: true; ok: true; result: unknown } | { done: true; ok: false; error: string };

const ops = new Map<string, { fn: PageOp; pane: boolean }>();
const register = (name: string, fn: PageOp, opts: { pane?: boolean } = {}) => {
  ops.set(name, { fn, pane: opts.pane ?? true });
};
registerDomOps(register);
installJev(register);

const results = new Map<string, Done>();

const noTools = (): ToolContext => {
  const no = () => Promise.reject(new Error("not available inside a web tab"));
  return { session: no, findTab: no, ensureTab: no, open: no, show: no, page: no, call: no };
};

function context(meta: { title?: string; tabId?: string } = {}): PageOpContext {
  const url = location.href;
  const tab = {
    id: meta.tabId ?? "web",
    page: { kind: "web", params: { url } },
    title: meta.title || document.title || url,
    parent: null,
    createdAt: "",
    lastSeen: "",
  };
  return { tab, pane: document.body, tools: noTools() };
}

async function run(id: string, op: string, args: Record<string, unknown> | null, meta?: { title?: string; tabId?: string }) {
  try {
    const reg = ops.get(op);
    if (!reg) throw new Error(`no page op ${op} in a web tab`);
    const result = await reg.fn(args ?? {}, context(meta));
    results.set(id, { done: true, ok: true, result: result === undefined ? null : result });
  } catch (e) {
    results.set(id, { done: true, ok: false, error: e instanceof Error ? e.message : String(e) });
  }
}

function take(id: string): Done | null {
  const r = results.get(id);
  if (!r) return null;
  results.delete(id);
  return r;
}

declare global {
  interface Window {
    __omegaWebTab?: { run: typeof run; take: typeof take; ops(): string[] };
  }
}

window.__omegaWebTab = { run, take, ops: () => [...ops.keys()] };
