// An in-memory backend for tests (and page tests in the next wave): drive status, mirror,
// deltas and resets by hand; answer queries and writes with functions you pass.

import { OsError, type DataBackend, type QueryOpts, type WriteOpts } from "./backend";
import { SIGNED_OUT, type OsDelta, type OsMirror, type OsStatus, type QueryParams } from "./types";

export interface FakeCall {
  method: string;
  path: string;
  body?: unknown;
  query?: QueryParams;
  opts?: WriteOpts | QueryOpts;
}

export interface FakeData extends DataBackend {
  calls: FakeCall[];
  current: OsStatus;
  mirrorValue: OsMirror;
  setStatus(patch: Partial<OsStatus>): void;
  emitDelta(d: OsDelta): void;
  emitReset(mirror?: OsMirror): void;
  onQuery: (path: string, q?: QueryParams) => unknown | Promise<unknown>;
  onWrite: (method: string, path: string, body?: unknown, opts?: WriteOpts) => unknown | Promise<unknown>;
}

export const signedInStatus = (patch: Partial<OsStatus> = {}): OsStatus => ({
  ...SIGNED_OUT,
  serverUrl: "https://omegastar.test",
  signedIn: true,
  account: { email: "ada@exowatt.com", name: "Ada Lovelace", personId: "p-ada" },
  via: "oauth",
  online: true,
  seq: 1,
  lastSyncAt: "2026-10-15T10:42:00Z",
  ...patch,
});

export function fakeData(init: { status?: OsStatus; mirror?: OsMirror } = {}): FakeData {
  const fns = { status: new Set<(s: OsStatus) => void>(), delta: new Set<(d: OsDelta) => void>(), reset: new Set<() => void>() };
  const on = <T>(set: Set<T>) => (fn: T) => (set.add(fn), () => void set.delete(fn));
  const f: FakeData = {
    calls: [],
    current: init.status ?? { ...SIGNED_OUT },
    mirrorValue: init.mirror ?? { seq: 0, entities: {} },
    setStatus(patch) {
      f.current = { ...f.current, ...patch };
      fns.status.forEach((fn) => fn(f.current));
    },
    emitDelta: (d) => fns.delta.forEach((fn) => fn(d)),
    emitReset(m) {
      if (m) f.mirrorValue = m;
      fns.reset.forEach((fn) => fn());
    },
    onQuery: () => null,
    onWrite: () => null,
    status: async () => f.current,
    onStatus: on(fns.status),
    signIn: async () => f.setStatus(signedInStatus()),
    cancelSignIn: async () => {},
    signInWithKey: async (key) => {
      if (!key.startsWith("os_")) throw new OsError("Not an Omegastar key", 401);
      f.setStatus(signedInStatus({ via: "personal" }));
    },
    signOut: async () => f.setStatus({ ...SIGNED_OUT, serverUrl: f.current.serverUrl }),
    mirror: async () => f.mirrorValue,
    onDelta: on(fns.delta),
    onReset: on(fns.reset),
    query: async <T>(path: string, query?: QueryParams, opts?: QueryOpts) => {
      f.calls.push({ method: "GET", path, query, opts });
      return (await f.onQuery(path, query)) as T;
    },
    write: async <T>(method: string, path: string, body?: unknown, opts?: WriteOpts) => {
      f.calls.push({ method, path, body, opts });
      return (await f.onWrite(method, path, body, opts)) as T;
    },
    syncNow: async () => void f.calls.push({ method: "SYNC", path: "" }),
    clearCache: async () => void f.calls.push({ method: "CLEAR", path: "" }),
  };
  return f;
}
