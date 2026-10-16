// window.omega: the only way the shell and pages reach the session and the machine.
// In the desktop app it calls the Rust commands; in a plain browser it runs ops.ts against
// localStorage, so everything still works (minus local tools and files).

import spacesJson from "../../../catalog/spaces.json";
import pagesJson from "../../../catalog/pages.json";
import { apply, initialSession, migrate, OpError } from "./ops";
import { applyPatch, DEFAULT_SETTINGS, SECRET_NAMES, settingsFrom, type SecretName, type Settings, type SettingsPatch } from "./settings";
import type { Catalog, Op, OpArgs, PageRef, Session, ToolResult } from "./types";
import { data } from "./data/client";
import { isWebDeploy, webCatalog } from "./platform";
import { demoRoute } from "../pages/p3demo/presentation";

export * from "./types";
export type { Settings, SettingsPatch, SecretName } from "./settings";
export { OpError };

const fullCatalog: Catalog = {
  spaces: spacesJson.spaces as Catalog["spaces"],
  pages: pagesJson.pages as Catalog["pages"],
  apps: pagesJson.apps as Catalog["apps"],
  pinnedSites: (spacesJson as { pinnedSites?: Catalog["pinnedSites"] }).pinnedSites ?? [],
  retiredPinnedSites: (spacesJson as { retiredPinnedSites?: string[] }).retiredPinnedSites ?? [],
};
/** What this build offers: the web build (omega/platform.ts) leaves out the EMS pages and Orb. */
export const catalog: Catalog = isWebDeploy ? webCatalog(fullCatalog) : fullCatalog;

export const isDesktop = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

type Listener = (s: Session) => void;

interface Backend {
  call<O extends Op>(op: O, args: OpArgs[O]): Promise<Session>;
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
const isolatedDemo = typeof window !== "undefined" && demoRoute(window.location.search) !== null;
const shellKey = isolatedDemo ? "omega-star.demo-shell.v1" : KEY;
const shellStorage = () => isolatedDemo ? sessionStorage : localStorage;

function webBackend(): Backend {
  const listeners = new Set<Listener>();
  let session: Session = (() => {
    try {
      const raw = shellStorage().getItem(shellKey);
      if (raw) return migrate(catalog, JSON.parse(raw));
    } catch {
      /* a broken store starts fresh */
    }
    return initialSession(catalog);
  })();
  const save = () => shellStorage().setItem(shellKey, JSON.stringify(session));
  save();
  // Another browser tab of the same dev server changed it.
  window.addEventListener("storage", (e) => {
    if (e.key !== shellKey || e.storageArea !== shellStorage() || !e.newValue) return;
    session = JSON.parse(e.newValue);
    listeners.forEach((l) => l(session));
  });
  const needsDesktop = () => Promise.reject(new Error("This needs the Omega Star desktop app."));
  return {
    async call(op, args) {
      session = apply(catalog, session, op, args);
      save();
      listeners.forEach((l) => l(session));
      return session;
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

export const omega = {
  catalog,
  isDesktop,
  call: backend.call,
  session: () => backend.call("session_get", {}),
  onSession: backend.listen,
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
      shellStorage().removeItem(shellKey);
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
