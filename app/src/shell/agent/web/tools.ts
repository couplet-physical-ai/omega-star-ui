// The web pane's tools: the native registry's tools that a browser can serve, with the same names,
// schemas and descriptions. Definitions come from client/docs/agent-tools.json (generated from the
// Rust providers by crates/omega-agent/tests/tool_defs.rs) and, for the few app tools, are copied
// from app/src-tauri (web/tools.test.ts checks them against the Rust source). Calls run here:
// session ops through window.omega (omega/ops.ts), settings through omega.settings, page ops and
// page tools through the in-process page bridge, Jev through ./jev.ts. NATIVE_ONLY says which
// native tools a browser can't serve, and why.

import agentTools from "../../../../../docs/agent-tools.json";
import { omega, OpError, type Catalog, type PageRef, type Session, type Space, type Tab } from "../../../omega";
import { navHome, navSpace, navTabIds, newId } from "../../../omega/ops";
import type { Caller } from "./drivers";

export interface WebTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  acts: boolean;
}

export type Part = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
export interface ToolOutput {
  content: Part[];
  isError: boolean;
}

export const out = {
  text: (text: string): ToolOutput => ({ content: [{ type: "text", text }], isError: false }),
  json: (v: unknown): ToolOutput => out.text(JSON.stringify(v ?? null)),
  error: (text: string): ToolOutput => ({ content: [{ type: "text", text }], isError: true }),
};

/** A provider claims the names it serves; `call` is null for a name it doesn't. */
export interface Provider {
  tools(): WebTool[];
  call(name: string, args: Record<string, unknown>, caller: Caller): Promise<ToolOutput> | null;
}

type NativeDef = WebTool & { provider: string };
const NATIVE = (agentTools as { tools: NativeDef[] }).tools;
/** The native definitions of one Rust provider (session, settings, page, pageTools, drivers, jev). */
export const nativeDefs = (provider: string): WebTool[] =>
  NATIVE.filter((d) => d.provider === provider).map(({ name, description, inputSchema, acts }) => ({ name, description, inputSchema, acts }));

/** Native tools the browser doesn't serve, and why (the pane and Settings › Agents say so). */
export const NATIVE_ONLY: Record<string, string> = {
  omega_secret_set: "secrets live in the desktop app's keychain; the browser stores none",
  omega_update_status: "app updates: the web app is always the latest on reload",
  omega_update_check: "app updates: the web app is always the latest on reload",
  omega_update_install: "app updates: the web app is always the latest on reload",
  omega_update_snooze: "app updates: the web app is always the latest on reload",
  omega_update_setup: "app updates: the web app is always the latest on reload",
  omega_update_latest: "app updates: the web app is always the latest on reload",
  omega_update_download_installer: "app updates: the web app is always the latest on reload",
  omega_account_status: "the Bingo picture and account keys live in the desktop app",
  omega_account_refresh: "the Bingo picture and account keys live in the desktop app",
  omega_account_sign_in: "the Bingo picture and account keys live in the desktop app",
  omega_account_sign_out: "the Bingo picture and account keys live in the desktop app",
  omega_vault_list: "saved passwords live in the desktop app's keychain or vault",
  omega_vault_status: "saved passwords live in the desktop app's keychain or vault",
  omega_vault_connect_copper: "saved passwords live in the desktop app's keychain or vault",
  omega_autofill: "saved passwords live in the desktop app's keychain or vault",
  omega_sign_in: "saved passwords live in the desktop app's keychain or vault",
  omegastar_sign_in: "in a browser, sign-in is the server's Google SSO page (you are signed in already)",
  omegastar_sign_in_cancel: "in a browser, sign-in is the server's Google SSO page (you are signed in already)",
  omegastar_sign_out: "in a browser, sign-out is the server's page and would end the agent with it",
  omega_agent_servers: "your own MCP servers (mcp.json) run on your computer, in the desktop app",
  omega_agent_servers_reload: "your own MCP servers (mcp.json) run on your computer, in the desktop app",
  agent_pane: "a dev-only hook of the desktop app (OMEGA_STAR_DEV_SEED=1) for scripts driving its window",
};

export { NATIVE_ONLY_NOTE } from "../format";

// ---------- shared shapes ----------

const str = (v: unknown) => (typeof v === "string" ? v : undefined);
const withoutReason = (args: Record<string, unknown>) => {
  const { reason: _r, ...rest } = args;
  void _r;
  return rest;
};

/** The `reason` property every tool takes (omega-mcp provider.rs). */
const REASON = { type: "string", description: "One short sentence: what you are doing and why. Shown to the person on the driver card; never acted on." };

/** Rust's with_reason: an object schema with an optional `reason`. */
export function withReason(schema: unknown): Record<string, unknown> {
  const s: Record<string, unknown> = schema && typeof schema === "object" && !Array.isArray(schema) ? { ...(schema as Record<string, unknown>) } : { type: "object" };
  s.type ??= "object";
  const props = (s.properties && typeof s.properties === "object" ? { ...(s.properties as Record<string, unknown>) } : {}) as Record<string, unknown>;
  props.reason ??= REASON;
  s.properties = props;
  return s;
}

/** Rust's Tool::new. */
export const tool = (name: string, description: string, properties: Record<string, unknown>, required: string[], acts: boolean): WebTool => ({
  name,
  description,
  inputSchema: withReason({ type: "object", properties, required, additionalProperties: false }),
  acts,
});

/** What the window answered, as tool content (page.rs output_of). */
export function outputOf(result: unknown): ToolOutput {
  if (typeof result === "string") return out.text(result);
  if (result === null || result === undefined) return out.text("ok");
  const o = result as Record<string, unknown>;
  if (typeof o === "object" && typeof o.png === "string") {
    const { png, ...meta } = o;
    const parts: Part[] = [{ type: "image", data: png as string, mimeType: "image/png" }];
    if (Object.keys(meta).length) parts.push({ type: "text", text: JSON.stringify(meta) });
    return { content: parts, isError: false };
  }
  return out.json(result);
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

// ---------- the session (omega-mcp tools.rs + session.rs) ----------

const RETIRED: Record<string, string> = Object.fromEntries(
  nativeDefs("session")
    .filter((d) => d.description.endsWith("Nothing changed."))
    .map((d) => [d.name, d.description]),
);

function tabLine(s: Session, id: string, nav: Set<string>): Record<string, unknown> {
  const t = s.tabsById[id];
  if (!t) return { id };
  const o: Record<string, unknown> = { id, kind: t.page.kind, title: t.title };
  const p = t.page.params;
  if (p && Object.keys(p).length) {
    const raw = JSON.stringify(p);
    o.params = raw.length <= 160 ? p : `(${Object.keys(p).length} keys; omega_session full:true for them)`;
  }
  if (t.parent) o.parent = t.parent;
  if (nav.has(id)) o.nav = true;
  return o;
}

/** The compact view of a session agents get back. */
export function summary(catalog: Catalog, s: Session): Record<string, unknown> {
  const active = s.spaces.find((sp) => sp.id === s.activeSpace);
  return {
    activeSpace: s.activeSpace,
    activeTab: active?.activeTab ?? null,
    sidebarHidden: s.sidebarHidden,
    spaces: s.spaces.map((sp) => {
      const nav = navTabIds(catalog, s, sp);
      return { id: sp.id, name: sp.name, activeTab: sp.activeTab, split: sp.split, tabs: [...sp.pinned, ...sp.tabs].map((id) => tabLine(s, id, nav)) };
    }),
    closed: s.closed.length,
  };
}

const named = (v: string, id: string, title: string) => v.toLowerCase() === id.toLowerCase() || v.toLowerCase() === title.toLowerCase();
type Params = Record<string, string>;
interface Target {
  kind: string;
  title: string;
  params: Params;
}

function target(catalog: Catalog, args: Record<string, unknown>): Target | ToolOutput {
  const app = str(args.app);
  if (app !== undefined) {
    const a = catalog.apps.find((x) => named(app, x.id, x.title));
    if (!a) return out.error(`no app ${JSON.stringify(app)}; apps: ${catalog.apps.map((x) => x.id).join(", ")}`);
    if (a.page) return { kind: a.page, title: a.title, params: {} };
    return { kind: "app", title: a.title, params: { app: a.id, url: a.url } };
  }
  const kind = str(args.kind);
  if (kind === undefined) return out.error("give kind (a page kind) or app (an app id); see omega_catalog");
  const p = catalog.pages.find((x) => named(kind, x.kind, x.title));
  if (!p) return out.error(`no page kind ${JSON.stringify(kind)}; kinds: ${catalog.pages.map((x) => x.kind).join(", ")}`);
  return { kind: p.kind, title: p.title, params: { ...(p.params ?? {}) } };
}

function explicitParams(args: Record<string, unknown>): Params | ToolOutput {
  const outp: Params = {};
  const p = args.params;
  if (p && typeof p === "object" && !Array.isArray(p))
    for (const [k, v] of Object.entries(p)) {
      if (typeof v !== "string") return out.error(`params.${k} must be a string`);
      outp[k] = v;
    }
  return outp;
}

const navTabOf = (catalog: Catalog, s: Session, sp: Space, kind: string) => [...navTabIds(catalog, s, sp)].find((id) => s.tabsById[id]?.page.kind === kind) ?? null;

function samePage(s: Session, sp: Space, kind: string, params: Params): string | null {
  const same = (t: Tab | undefined) => !!t && t.page.kind === kind && Object.entries(params).every(([k, v]) => t.page.params?.[k] === v);
  return [...sp.pinned, ...sp.tabs].find((id) => same(s.tabsById[id])) ?? null;
}

const isOut = (v: unknown): v is ToolOutput => !!v && typeof v === "object" && "isError" in v && "content" in v;

export class SessionTools implements Provider {
  private defs = nativeDefs("session");
  private names = new Set(this.defs.map((d) => d.name));

  tools() {
    return this.defs;
  }

  call(name: string, args: Record<string, unknown>): Promise<ToolOutput> | null {
    if (!this.names.has(name)) return null;
    return this.run(name, args).catch((e) => out.error(errText(e)));
  }

  private async run(name: string, args: Record<string, unknown>): Promise<ToolOutput> {
    if (name === "omega_open_page") return this.openPage(args);
    if (name === "omega_web_open") return this.webOpen(args);
    if (name === "omega_easel_new") return this.easelNew(args);
    if (name === "omega_easel_rename") return this.easelRename(args);
    if (name === "omega_session") return out.json(args.full === true ? await omega.session() : summary(omega.catalog, await omega.session()));
    if (name === "omega_catalog") return out.json(omega.catalog);
    if (RETIRED[name]) return out.json({ changed: false, note: RETIRED[name] });
    return this.op(name.slice("omega_".length), withoutReason(args));
  }

  /** One session op: applied, answered with the summary and what it created. */
  private async op(op: string, args: Record<string, unknown>): Promise<ToolOutput> {
    const prev = await omega.session();
    const before = new Set(Object.keys(prev.tabsById));
    const spacesBefore = new Set(prev.spaces.map((x) => x.id));
    let s: Session;
    try {
      s = await omega.call(op as never, args as never);
    } catch (e) {
      return out.error(errText(e));
    }
    const v = summary(omega.catalog, s);
    const created = Object.keys(s.tabsById).filter((k) => !before.has(k));
    if (created.length) v.createdTabs = created;
    const newSpaces = s.spaces.map((x) => x.id).filter((k) => !spacesBefore.has(k));
    if (newSpaces.length) v.createdSpaces = newSpaces;
    return out.json(v);
  }

  /** tab_open, answering the summary with createdTabs, or shownTab when a nav page's one tab was shown. */
  private async applyOpen(open: { page: PageRef; space: string; parent?: string | null; activate: boolean; title?: string; new?: boolean }): Promise<ToolOutput> {
    const prev = await omega.session();
    const before = new Set(Object.keys(prev.tabsById));
    const catalog = omega.catalog;
    const home = navHome(catalog, open.space ?? prev.activeSpace, open.page);
    let next: Session;
    try {
      next = await omega.call("tab_open", open);
    } catch (e) {
      return out.error(e instanceof OpError || e instanceof Error ? e.message : String(e));
    }
    const v = summary(catalog, next);
    const id = Object.keys(next.tabsById).find((k) => !before.has(k));
    if (id) v.createdTabs = [id];
    else {
      const sp = home ? next.spaces.find((x) => x.id === home) : undefined;
      const shown = sp ? navTabOf(catalog, next, sp, open.page.kind) : null;
      if (shown) v.shownTab = shown;
    }
    return out.json(v);
  }

  private async showExisting(id: string, activate: boolean): Promise<ToolOutput> {
    try {
      const next = activate ? await omega.call("tab_select", { id }) : await omega.session();
      return out.json({ ...summary(omega.catalog, next), shownTab: id });
    } catch (e) {
      return out.error(errText(e));
    }
  }

  private async openPage(args: Record<string, unknown>): Promise<ToolOutput> {
    const catalog = omega.catalog;
    const s = await omega.session();
    const t = target(catalog, args);
    if (isOut(t)) return t;
    const explicit = explicitParams(args);
    if (isOut(explicit)) return explicit;
    const params = { ...t.params, ...explicit };
    const space = str(args.space) ?? (t.kind === "app" ? s.activeSpace : (navSpace(catalog, s.activeSpace, t.kind) ?? s.activeSpace));
    const sp = s.spaces.find((x) => x.id === space);
    if (!sp) return out.error(`no space ${space}; see omega_session`);
    const activate = typeof args.activate === "boolean" ? args.activate : true;
    const title = str(args.title) ?? t.title;
    const page = (p: Params): PageRef => (Object.keys(p).length ? { kind: t.kind, params: p } : { kind: t.kind });
    const home = navHome(catalog, space, page(params));
    if (home) {
      const h = s.spaces.find((x) => x.id === home);
      const open = !!h && navTabOf(catalog, s, h, t.kind) !== null;
      return this.applyOpen({ page: page(open ? explicit : params), space, parent: null, activate, title });
    }
    if (args.new !== true) {
      const id = samePage(s, sp, t.kind, params);
      if (id) return this.showExisting(id, activate);
    }
    return this.applyOpen({ page: page(params), space, parent: null, activate, title, ...(args.new === true ? { new: true } : {}) });
  }

  private async webOpen(args: Record<string, unknown>): Promise<ToolOutput> {
    const url = str(args.url)?.trim();
    if (!url) return out.error("give url: an http(s) URL");
    if (!(url.startsWith("http://") || url.startsWith("https://"))) return out.error(`only http(s) urls open in a web tab, not ${JSON.stringify(url)}`);
    const s = await omega.session();
    const space = str(args.space) ?? s.activeSpace;
    const sp = s.spaces.find((x) => x.id === space);
    if (!sp) return out.error(`no space ${space}; see omega_session`);
    const activate = typeof args.activate === "boolean" ? args.activate : true;
    if (args.new !== true) {
      const existing = [...sp.pinned, ...sp.tabs].find((id) => s.tabsById[id]?.page.kind === "web" && s.tabsById[id]?.page.params?.url === url);
      if (existing) return this.showExisting(existing, activate);
    }
    const title = str(args.title)?.trim() || undefined;
    return this.applyOpen({ page: { kind: "web", params: { url } }, space, parent: str(args.parent) ?? null, activate, title, ...(args.new === true ? { new: true } : {}) });
  }

  private async easelNew(args: Record<string, unknown>): Promise<ToolOutput> {
    const s = await omega.session();
    const space = str(args.space) ?? s.activeSpace;
    if (!s.spaces.some((x) => x.id === space)) return out.error(`no space ${space}; see omega_session`);
    const name = str(args.name)?.trim() || "Untitled easel";
    const activate = typeof args.activate === "boolean" ? args.activate : true;
    return this.applyOpen({ page: { kind: "canvas", params: { doc: newId("c") } }, space, parent: null, activate, title: name });
  }

  private async easelRename(args: Record<string, unknown>): Promise<ToolOutput> {
    const tab = str(args.tab);
    const name = str(args.name)?.trim();
    if (!tab || !name) return out.error("give tab (the easel's tab id) and name");
    const t = (await omega.session()).tabsById[tab];
    if (!t) return out.error(`no tab ${tab}; see omega_session`);
    if (t.page.kind !== "canvas") return out.error(`tab ${tab} is a ${t.page.kind} page, not an easel`);
    try {
      return out.json(summary(omega.catalog, await omega.call("tab_update", { id: tab, title: name })));
    } catch (e) {
      return out.error(errText(e));
    }
  }
}

// ---------- settings (omega-mcp settings.rs) over omega.settings ----------

const AGENT_LOCKED: [string, string][] = [["passwords", "agentAccess"]];

export class SettingsTools implements Provider {
  private defs = nativeDefs("settings").filter((d) => !NATIVE_ONLY[d.name]);

  tools() {
    return this.defs;
  }

  call(name: string, args: Record<string, unknown>): Promise<ToolOutput> | null {
    if (!this.defs.some((d) => d.name === name)) return null;
    return this.run(name, args).catch((e) => out.error(errText(e)));
  }

  private async run(name: string, args: Record<string, unknown>): Promise<ToolOutput> {
    if (name === "omega_settings_get") return out.json({ ...(await omega.settings.get()), secretsStore: "memory" });
    if (name === "omega_secret_status") return out.json({ secrets: (await omega.settings.get()).secrets, secretsStore: "memory" });
    const patch = withoutReason(args);
    if (!Object.keys(patch).length) return out.error('nothing to change: pass e.g. {"appearance": {"theme": "dark"}}');
    for (const [group, key] of AGENT_LOCKED) {
      const g = patch[group];
      if (g && typeof g === "object" && key in (g as object))
        return out.error(`${group}.${key}: only the person changes this, in Settings › Passwords (agents can't give themselves access to saved accounts)`);
    }
    return out.json({ ...(await omega.settings.set(patch as never)), secretsStore: "memory" });
  }
}

// ---------- the page in front and the pages' own tools (omega-mcp page.rs) ----------

/** Runs a page op or page tool in this window, as the desktop's page_request would. */
export type PageRun = (op: string, args: Record<string, unknown>, tab: string | null, caller: Caller) => Promise<unknown>;

export class PageTools implements Provider {
  private defs = nativeDefs("page");
  private ops = new Map(this.defs.map((d) => [d.name, PAGE_OPS[d.name] ?? d.name]));
  constructor(private run: PageRun) {}

  tools() {
    return this.defs;
  }

  call(name: string, args: Record<string, unknown>, caller: Caller): Promise<ToolOutput> | null {
    const op = this.ops.get(name);
    if (!op) return null;
    const rest = withoutReason(args);
    const tab = name.startsWith("omega_") ? null : (str(rest.tab) || null);
    delete rest.tab;
    return this.run(op, rest, tab, caller).then(outputOf, (e) => out.error(errText(e)));
  }
}

/** Tool name → page op (omega-mcp page.rs defs). */
export const PAGE_OPS: Record<string, string> = {
  page_snapshot: "snapshot",
  page_text: "text",
  page_click: "click",
  page_type: "type",
  page_press_key: "press",
  page_scroll: "scroll",
  page_select_option: "select",
  page_screenshot: "screenshot",
  omega_commands: "commands",
  omega_command_run: "command",
  omega_open_link: "open_link",
  omega_connection_test: "connection_test",
  page_wait_for: "wait_for",
};

interface PageToolDef {
  name: string;
  description: string;
  inputSchema: unknown;
  acts: boolean;
  kinds: string[];
}

const reserved = (n: string) => !n || n.startsWith("omega_") || n.startsWith("page_") || n.startsWith("jev_");

export class PageToolsProvider implements Provider {
  private list: PageToolDef[] = [];
  private head = nativeDefs("pageTools").filter((d) => d.name === "page_tools");
  constructor(private run: PageRun) {}

  /** The window's page tools (pages/tools.ts toolList()), as page_tools_set takes them. */
  set(list: PageToolDef[]) {
    const seen = new Set<string>();
    this.list = list.filter((t) => !reserved(t.name) && !seen.has(t.name) && (seen.add(t.name), true));
  }

  tools(): WebTool[] {
    return [...this.head, ...this.list.map((t) => ({ name: t.name, description: t.description, inputSchema: withReason(t.inputSchema), acts: t.acts }))];
  }

  call(name: string, args: Record<string, unknown>, caller: Caller): Promise<ToolOutput> | null {
    if (name === "page_tools")
      return Promise.resolve(
        out.json({
          tools: this.list.map((t) => ({ name: t.name, kinds: t.kinds, acts: t.acts, description: t.description })),
          note: "Page tools work on a page's stored data whether or not its tab is open; prefer them to clicking. Each takes an optional tab id.",
        }),
      );
    if (!this.list.some((t) => t.name === name)) return null;
    return this.run("tool", { name, args: withoutReason(args) }, null, caller).then(outputOf, (e) => out.error(errText(e)));
  }
}

/** The registry: providers in order, later ones win a name clash (as ToolRegistry). */
export class WebRegistry {
  constructor(private providers: Provider[]) {}

  tools(): WebTool[] {
    const outl: WebTool[] = [];
    for (const p of this.providers)
      for (const t of p.tools()) {
        const i = outl.findIndex((x) => x.name === t.name);
        if (i >= 0) outl.splice(i, 1);
        outl.push(t);
      }
    return outl;
  }

  tool(name: string) {
    return this.tools().find((t) => t.name === name);
  }

  async call(name: string, args: Record<string, unknown>, caller: Caller): Promise<ToolOutput | null> {
    for (const p of [...this.providers].reverse()) {
      const f = p.call(name, args, caller);
      if (f) return f;
    }
    return null;
  }
}
