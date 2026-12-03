// window.omega: the only way the shell and pages reach the session and the machine.
// In the desktop app it calls the Rust commands; in a plain browser it runs ops.ts against
// localStorage, so everything still works (minus local tools and files).

import spacesJson from "../../../catalog/spaces.json";
import pagesJson from "../../../catalog/pages.json";
import { apply, catalogProblems, initialSession, migrate, OpError } from "./ops";
import { applyPatch, DEFAULT_SETTINGS, SECRET_NAMES, settingsFrom, type SecretName, type Settings, type SettingsPatch } from "./settings";
import type { Catalog, Op, OpArgs, PageRef, Session, ToolResult } from "./types";
import { data } from "./data/client";
import { isMobileApp, isWebDeploy, MOBILE_HIDDEN_KINDS, webCatalog } from "./platform";

export * from "./types";
export type { Settings, SettingsPatch, SecretName } from "./settings";
export { OpError };

const fullCatalog: Catalog = {
  spaces: spacesJson.spaces as Catalog["spaces"],
  pages: pagesJson.pages as Catalog["pages"],
  apps: pagesJson.apps as Catalog["apps"],
  global: (spacesJson as { global?: Catalog["global"] }).global ?? [],
  retiredPinnedSites: (spacesJson as { retiredPinnedSites?: string[] }).retiredPinnedSites ?? [],
};
/** What this build offers: the web build (omega/platform.ts) leaves out the EMS pages and Orb. */
export const catalog: Catalog = isWebDeploy ? webCatalog(fullCatalog) : isMobileApp ? webCatalog(fullCatalog, MOBILE_HIDDEN_KINDS) : fullCatalog;

// ---------- the effective catalog (CONTRACT §6.2): this build's catalog as the layout arranges it ----------
// platform/layout/store.ts sets it; it is saved, so a reload reconciles with it and layout-added spaces survive.

const CATALOG_KEY = "omega-star.catalog.v1";

/** FNV-1a over the JSON: which build's catalog a saved effective catalog was made from. */
function fingerprint(c: Catalog): string {
  const text = JSON.stringify(c);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16);
}

/** The effective catalog saved by this build, if it is still sound; else this build's own. */
function savedCatalog(): Catalog {
  try {
    const raw = typeof localStorage === "undefined" ? null : localStorage.getItem(CATALOG_KEY);
    const saved = raw ? (JSON.parse(raw) as { base?: unknown; catalog?: Catalog }) : null;
    if (saved?.catalog && saved.base === fingerprint(catalog) && catalogProblems(saved.catalog).length === 0) return saved.catalog;
  } catch {
    /* unreadable: this build's */
  }
  return catalog;
}

function saveCatalog(c: Catalog) {
  try {
    if (c === catalog) localStorage.removeItem(CATALOG_KEY);
    else localStorage.setItem(CATALOG_KEY, JSON.stringify({ base: fingerprint(catalog), catalog: c }));
  } catch {
    /* private mode: this run only */
  }
}

let effective: Catalog = savedCatalog();
const catalogListeners = new Set<(c: Catalog) => void>();

/** The catalog the session ops use now (spaces, nav and pages as the layout arranges them). */
export const currentCatalog = (): Catalog => effective;

/** Calls `fn` with each new effective catalog; returns the unsubscribe. */
export function onCatalog(fn: (c: Catalog) => void): () => void {
  catalogListeners.add(fn);
  return () => void catalogListeners.delete(fn);
}

export const isDesktop = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

type Listener = (s: Session) => void;

interface Backend {
  call<O extends Op>(op: O, args: OpArgs[O]): Promise<Session>;
  /** Swap the catalog the ops use and reconcile the session with it (desktop: Rust's catalog_set). */
  setCatalog(c: Catalog): Promise<void>;
  listen(fn: Listener): () => void;
  tool(tool: string, args: string[], cwd?: string): Promise<ToolResult>;
  readFile(path: string): Promise<Uint8Array>;
  writeFile(path: string, bytes: Uint8Array): Promise<void>;
  mcpInfo(): Promise<{ url: string; token: string } | null>;
  settings: SettingsBackend;
}

type SettingsListener = (s: Settings) => void;

interface SettingsBackend {
  get(): Promise<Settings>;
  set(patch: SettingsPatch): Promise<Settings>;
  setSecret(name: SecretName, value: string | null): Promise<Settings>;
  onChange(fn: SettingsListener): () => void;
}

const toB64 = (b: Uint8Array) => {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
};
const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

function desktopBackend(): Backend {
  const core = import("@tauri-apps/api/core");
  const event = import("@tauri-apps/api/event");
  const invoke = async <T>(cmd: string, args?: Record<string, unknown>) => (await core).invoke<T>(cmd, args);
  return {
    call: (op, args) => invoke<Session>(op, { args }),
    setCatalog: async (c) => void (await invoke<Session>("catalog_set", { args: { catalog: c } })),
    listen(fn) {
      let off: (() => void) | null = null;
      let dead = false;
      event.then((e) =>
        e.listen<Session>("session", (ev) => fn(ev.payload)).then((u) => (dead ? u() : (off = u))),
      );
      return () => {
        dead = true;
        off?.();
      };
    },
    tool: (tool, args, cwd) => invoke<ToolResult>("tool_run", { args: { tool, args, cwd } }),
    readFile: async (path) => fromB64(await invoke<string>("file_read", { args: { path } })),
    writeFile: async (path, bytes) => void (await invoke("file_write", { args: { path, base64: toB64(bytes) } })),
    mcpInfo: () => invoke("mcp_info"),
    settings: {
      get: () => invoke<Settings>("settings_get"),
      set: (patch) => invoke<Settings>("settings_set", { args: { patch } }),
      setSecret: (name, value) => invoke<Settings>("secret_set", { args: { name, value } }),
      onChange(fn) {
        let off: (() => void) | null = null;
        let dead = false;
        event.then((e) => e.listen<Settings>("settings", (ev) => fn(ev.payload)).then((u) => (dead ? u() : (off = u))));
        return () => {
          dead = true;
          off?.();
        };
      },
    },
  };
}

const SETTINGS_KEY = "omega-star.settings.v1";

/** Settings in localStorage; secrets in memory only (never written anywhere). */
function webSettings(): SettingsBackend {
  const listeners = new Set<SettingsListener>();
  const secrets = new Map<SecretName, string>();
  const load = (): Settings => {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (raw) return settingsFrom(JSON.parse(raw));
    } catch {
      /* a broken store starts from the defaults */
    }
    return structuredClone(DEFAULT_SETTINGS);
  };
  let current = load();
  const withSecrets = (): Settings => ({
    ...current,
    secrets: Object.fromEntries(SECRET_NAMES.map((n) => [n, secrets.has(n)])) as Settings["secrets"],
  });
  const changed = () => {
    const { secrets: _omit, ...saved } = current;
    void _omit;
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(saved));
    } catch {
      /* private mode: this run only */
    }
    const s = withSecrets();
    listeners.forEach((l) => l(s));
    return s;
  };
  if (typeof window !== "undefined")
    window.addEventListener("storage", (e) => {
      if (e.key !== SETTINGS_KEY) return;
      current = load();
      const s = withSecrets();
      listeners.forEach((l) => l(s));
    });
  return {
    get: async () => withSecrets(),
    async set(patch) {
      current = applyPatch(current, patch);
      return changed();
    },
    async setSecret(name, value) {
      if (!SECRET_NAMES.includes(name)) throw new Error(`no secret ${name}; secrets: ${SECRET_NAMES.join(", ")}`);
      if (value) secrets.set(name, value);
      else secrets.delete(name);
      return changed();
    },
    onChange(fn) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
  };
}

const KEY = "omega-star.session.v1";

function webBackend(): Backend {
  const listeners = new Set<Listener>();
  let session: Session = (() => {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) return migrate(effective, JSON.parse(raw));
    } catch {
      /* a broken store starts fresh */
    }
    return initialSession(effective);
  })();
  const save = () => localStorage.setItem(KEY, JSON.stringify(session));
  save();
  // Another browser tab of the same dev server changed it.
  window.addEventListener("storage", (e) => {
    if (e.key !== KEY || !e.newValue) return;
    session = JSON.parse(e.newValue);
    listeners.forEach((l) => l(session));
  });
  const needsDesktop = () => Promise.reject(new Error("This needs the Omega Star desktop app."));
  return {
    async call(op, args) {
      session = apply(effective, session, op, args);
      save();
      listeners.forEach((l) => l(session));
      return session;
    },
    async setCatalog(c) {
      const next = migrate(c, session);
      if (JSON.stringify(next) === JSON.stringify(session)) return;
      session = next;
      save();
      listeners.forEach((l) => l(session));
    },
    listen(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    tool: needsDesktop,
    readFile: needsDesktop,
    writeFile: needsDesktop,
    mcpInfo: async () => null,
    settings: webSettings(),
  };
}

const backend: Backend = isDesktop ? desktopBackend() : webBackend();

/** What the backend was last told (JSON): the first call always reaches it, later ones only on a change. */
let sent: string | null = null;

/** Makes `next` the catalog the ops use and reconciles the session with it; refused when catalogProblems objects. */

export async function setCatalog(next: Catalog): Promise<void> {
  const text = JSON.stringify(next);
  if (text === sent) return;
  const problems = catalogProblems(next);
  if (problems.length) throw new Error(`That catalog can't be used: ${problems.join("; ")}`);
  if (text === JSON.stringify(catalog)) next = catalog;
  if (next !== effective && text !== JSON.stringify(effective)) {
    effective = next;
    saveCatalog(next);
    catalogListeners.forEach((l) => l(next));
  }
  sent = text;
  try {
    await backend.setCatalog(next);
  } catch (e) {
    sent = null;
    throw e;
  }
}

export const omega = {
  /** The effective catalog (currentCatalog); `catalog` (the export) is this build's own. */
  get catalog(): Catalog {
    return effective;
  },
  isDesktop,
  call: backend.call,
  session: () => backend.call("session_get", {}),
  onSession: backend.listen,
  /**
   * Open a page the way the sidebar does (tab_open, omega/ops.ts): a nav page (Dashboard, Inventory,
   * Work orders…) goes to its one tab where its nav lists it, with params showing exactly that view;
   * a record (a lot, a canvas doc) opens a new tab in `space` (default: the active one).
   */
  open: (page: PageRef, opts: Omit<OpArgs["tab_open"], "page"> = {}) => backend.call("tab_open", { page, ...opts }),
  tool: backend.tool,
  readFile: backend.readFile,
  writeFile: backend.writeFile,
  mcpInfo: backend.mcpInfo,
  /**
   * Settings (docs/agents.md › Settings): get(), set(patch) (deep merge; unknown keys refused,
   * numbers clamped; returns the new settings), onChange(fn) (the `settings` event, also for
   * changes agents make), setSecret(name, value | null) (write-only; settings say which are set).
   */
  settings: backend.settings,
  /**
   * The shared Omegastar backend (docs/omegastar-ui.md): status, sign-in, mirror, deltas,
   * query, write. Pages use the hooks in ./data instead.
   */
  data,
  /** Run a page op or page tool here, as Rust's page_request would (set once the bridge starts). */
  page: undefined as undefined | ((op: string, args?: Record<string, unknown>, tab?: string) => Promise<unknown>),
  /** Forget the browser fallback's session (Settings › Reset). No-op on desktop. */
  resetLocal() {
    if (!isDesktop) {
      localStorage.removeItem(KEY);
      location.reload();
    }
  },
};

declare global {
  interface Window {
    omega: typeof omega;
  }
}
if (typeof window !== "undefined") window.omega = omega;

// The page bridge: answers Rust's page_request and reports the page tools (omega/bridge).
// Loaded after the first paint's modules, and never under test.
if (typeof window !== "undefined" && import.meta.env?.MODE !== "test")
  setTimeout(() => void import("./bridge").then((b) => b.startBridge()).catch((e) => console.error("[bridge]", e)), 0);
