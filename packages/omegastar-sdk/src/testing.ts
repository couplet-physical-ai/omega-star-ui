// Test helpers for plugin authors (`@exowatt/omegastar-sdk/testing`): a complete in-memory host and a
// render helper that installs it, so plugin components run in Vitest exactly as they do in Omega Star.
import { act, useSyncExternalStore, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { FakeServer, type FakeAnswer, type FakeCall, type FakeCoreAnswer } from "./fake";
import type { HostV1 } from "./host";
import { createHostData } from "./kit";
import type { Actor, CoreBlob, HttpMethod, Navigator, OmegastarError, PageRef, PluginStorage, ToastOptions } from "./types";
import { SDK_VERSION } from "./version";

export { fakeId, type FakeAnswer, type FakeCall, type FakeCoreAnswer } from "./fake";

export interface FakeHostOptions {
  /** The signed-in person; default a fake "Test Person". Pass `null` for signed out. */
  actor?: Actor | null;
  /**
   * Config APIs by slug. Each name maps to an array (a collection's seed records) or an endpoint answer: a value
   * (called with GET) or a function `(args, {method, slug, name})` (called with POST unless `methods` says otherwise).
   */
  apis?: Record<string, Record<string, unknown[] | unknown | FakeAnswer>>;
  /** Core mirror tables by kind (`useTable`/`useRow`), e.g. `{ parts: [{ id, part_number, name }] }`. */
  tables?: Record<string, Record<string, unknown>[]>;
  /** What `usePluginSettings()` returns. */
  settings?: Record<string, unknown>;
  /** Core routes for `coreRequest`/`useCoreQuery`, keyed `"GET /serials"` (or just `"/serials"` for GET). */
  core?: Record<string, unknown | FakeCoreAnswer>;
  /** Method overrides per endpoint, keyed `"<slug>/<name>"`. */
  methods?: Record<string, HttpMethod>;
  theme?: "light" | "dark";
  appVersion?: string;
}

export type FakeNavigation =
  | { to: "page"; ref: PageRef }
  | { to: "record"; kind: string; id: string }
  | { to: "plugin"; pageId: string; params?: Record<string, string> };

/** A `HostV1` you can inspect and drive from a test. */
export interface FakeHost extends HostV1 {
  /** Every API and core call, in order, with the path the real host would request. */
  calls: FakeCall[];
  toasts: { text: string; opts?: ToastOptions }[];
  navigations: FakeNavigation[];
  /** What the plugin stored with `usePluginStorage()`. */
  storage: Map<string, unknown>;
  /** A collection's current records, newest first. */
  records(slug: string, collection: string): Record<string, unknown>[];
  /** Every file stored with `coreUpload` (or `host.coreUpload` in a test's setup), oldest first. */
  blobs(): CoreBlob[];
  /** Makes the next call whose `"METHOD /api/v1/…"` contains `match` (any call when omitted) fail with `error`. */
  failNext(error: OmegastarError, match?: string): void;
  /** Re-fetches mounted hooks of API `slug` (or of the core), as a write by someone else would. */
  invalidate(slug?: string): void;
  setTable(kind: string, rows: Record<string, unknown>[]): void;
  setSettings(settings: Record<string, unknown>): void;
  setTheme(theme: "light" | "dark"): void;
  setActor(actor: Actor | null): void;
}

export const TEST_ACTOR: Actor = {
  personId: "0190b3c4-0000-7000-8000-000000000001",
  email: "test.person@exowatt.com",
  name: "Test Person",
  roles: [],
  admin: false,
};

const NO_ROWS: Record<string, unknown>[] = [];

/** Reactive state for the fake's own hooks. */
class Box<T> {
  private subs = new Set<() => void>();
  constructor(public value: T) {}
  set = (v: T) => {
    this.value = v;
    this.subs.forEach((f) => f());
  };
  subscribe = (f: () => void) => (this.subs.add(f), () => void this.subs.delete(f));
  use = (): T => useSyncExternalStore(this.subscribe, () => this.value, () => this.value);
}

function fakeStorage(store: Map<string, unknown>): PluginStorage {
  return {
    get: <T>(k: string) => (store.has(k) ? (structuredClone(store.get(k)) as T) : null),
    set: (k, v) => void store.set(k, structuredClone(v)),
    remove: (k) => void store.delete(k),
  };
}

function fakeNavigator(log: FakeNavigation[]): Navigator {
  return {
    open: (ref) => void log.push({ to: "page", ref }),
    openRecord: (kind, id) => void log.push({ to: "record", kind, id }),
    openPluginPage: (pageId, params) => void log.push(params ? { to: "plugin", pageId, params } : { to: "plugin", pageId }),
  };
}

/** An in-memory host: config APIs with real list/CRUD semantics, mirror tables, settings, storage, theme. */
export function createFakeHost(opts: FakeHostOptions = {}): FakeHost {
  const actor = new Box<Actor | null>(opts.actor === undefined ? TEST_ACTOR : opts.actor);
  const tables = new Box<Record<string, Record<string, unknown>[]>>({ ...(opts.tables ?? {}) });
  const settings = new Box<Record<string, unknown>>({ ...(opts.settings ?? {}) });
  const theme = new Box<"light" | "dark">(opts.theme ?? "light");
  const server = new FakeServer((opts.apis ?? {}) as Record<string, Record<string, unknown>>, opts.core ?? {}, opts.methods ?? {}, () => actor.value);
  const data = createHostData(server);
  const toasts: FakeHost["toasts"] = [];
  const navigations: FakeNavigation[] = [];
  const storage = new Map<string, unknown>();
  const storageApi = fakeStorage(storage);
  const navigator = fakeNavigator(navigations);
  const rowsOf = (kind: string) => tables.value[kind] ?? tables.value[`${kind}s`] ?? NO_ROWS;
  return {
    v: 1,
    appVersion: opts.appVersion ?? "0.0.0-test",
    sdkVersion: SDK_VERSION,
    ...data,
    useActor: actor.use,
    useTable: <T>(kind: string) => (tables.use(), rowsOf(kind)) as unknown as readonly T[],
    useRow: <T>(kind: string, id: string | null) => (tables.use(), (rowsOf(kind).find((r) => r.id === id) ?? null) as T | null),
    useNavigate: () => navigator,
    usePluginSettings: <T>() => settings.use() as T,
    usePluginStorage: () => storageApi,
    useTheme: () => ({ theme: theme.use() }),
    toast: (text, o) => void toasts.push(o ? { text, opts: o } : { text }),
    calls: server.calls,
    toasts,
    navigations,
    storage,
    records: (slug, collection) => server.records(slug, collection),
    blobs: () => server.blobs(),
    failNext: (error, match) => server.failNext(error, match),
    setTable: (kind, rows) => tables.set({ ...tables.value, [kind]: rows }),
    setSettings: settings.set,
    setTheme: theme.set,
    setActor: actor.set,
  };
}

export interface RenderedWithHost<H extends HostV1 = HostV1> {
  container: HTMLElement;
  host: H;
  rerender(ui: ReactElement): void;
  /** Unmounts, removes the container and restores the previous host. */
  unmount(): void;
  /** Lets pending calls settle and React re-render (inside `act`). */
  flush(): Promise<void>;
  /** Retries `assertion` (flushing between tries) until it passes or `timeoutMs` (default 1000) runs out. */
  waitFor<T>(assertion: () => T, timeoutMs?: number): Promise<T>;
}

const g = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const tick = () => new Promise<void>((r) => setTimeout(r, 0));

async function flush(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 5; i++) await tick();
  });
}

async function waitFor<T>(assertion: () => T, timeoutMs = 1000): Promise<T> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    try {
      return assertion();
    } catch (e) {
      if (Date.now() > end) throw e;
      await flush();
    }
  }
}

/** Renders `ui` into a fresh container (in `document.body`) with `host` installed as Omega Star's host. */
export function renderWithHost<H extends HostV1 = FakeHost>(ui: ReactElement, host?: H): RenderedWithHost<H> {
  const h = (host ?? createFakeHost()) as H;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  const previous = globalThis.__OMEGASTAR_HOST__;
  globalThis.__OMEGASTAR_HOST__ = h;
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const render = (el: ReactElement) => act(() => root.render(el));
  render(ui);
  return {
    container,
    host: h,
    rerender: render,
    unmount() {
      act(() => root.unmount());
      container.remove();
      globalThis.__OMEGASTAR_HOST__ = previous;
    },
    flush,
    waitFor,
  };
}
