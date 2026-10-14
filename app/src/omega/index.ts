// window.omega: the only way the shell and pages reach the session and the machine.
// In the desktop app it calls the Rust commands; in a plain browser it runs ops.ts against
// localStorage, so everything still works (minus local tools and files).

import spacesJson from "../../../catalog/spaces.json";
import pagesJson from "../../../catalog/pages.json";
import { apply, initialSession, OpError } from "./ops";
import type { Catalog, Op, OpArgs, PageRef, Session, ToolResult } from "./types";

export * from "./types";
export { OpError };

export const catalog: Catalog = {
  spaces: spacesJson.spaces as Catalog["spaces"],
  pages: pagesJson.pages as Catalog["pages"],
  apps: pagesJson.apps as Catalog["apps"],
};

export const isDesktop = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

type Listener = (s: Session) => void;

interface Backend {
  call<O extends Op>(op: O, args: OpArgs[O]): Promise<Session>;
  listen(fn: Listener): () => void;
  tool(tool: string, args: string[], cwd?: string): Promise<ToolResult>;
  readFile(path: string): Promise<Uint8Array>;
  writeFile(path: string, bytes: Uint8Array): Promise<void>;
  mcpInfo(): Promise<{ url: string; token: string } | null>;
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
  };
}

const KEY = "omega-star.session.v1";

function webBackend(): Backend {
  const listeners = new Set<Listener>();
  let session: Session = (() => {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) return JSON.parse(raw) as Session;
    } catch {
      /* a broken store starts fresh */
    }
    return initialSession(catalog);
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
