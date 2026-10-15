// The commission run of each Commission tab, shared by the page and its tools (./tools.ts), so a
// run an agent starts plays out on the page step by step, and a run a person starts is what
// commission_status reports. Kept in memory while it runs and saved to the page store
// ("deploy.commission/<tab id>": the current run and a short history) as it goes.

import { useEffect, useState } from "react";
import { store } from "../../omega/store";
import type { Settings } from "../../omega/settings";
import { advance, newRun, STEP_IDS, summary, type Deps, type Mode, type Run, type RunSummary, type StepId } from "./flow";
import { depsFor } from "./runtime";

export const KIND = "deploy.commission";
export const storeKey = (tabId: string) => `${KIND}/${tabId}`;
const HISTORY = 20;

export interface CommissionDoc {
  v: 1;
  current: Run | null;
  history: RunSummary[];
}

const EMPTY: CommissionDoc = { v: 1, current: null, history: [] };

interface Slot {
  doc: CommissionDoc;
  loaded: boolean;
  busy: boolean;
  subs: Set<() => void>;
  saveTimer?: ReturnType<typeof setTimeout>;
}

const slots = new Map<string, Slot>();

function slot(tabId: string): Slot {
  let s = slots.get(tabId);
  if (!s) slots.set(tabId, (s = { doc: EMPTY, loaded: false, busy: false, subs: new Set() }));
  return s;
}

function normalise(raw: unknown): CommissionDoc {
  const d = raw as Partial<CommissionDoc> | undefined;
  if (!d || d.v !== 1) return EMPTY;
  const cur = d.current && typeof d.current === "object" && (d.current as Run).v === 1 ? (d.current as Run) : null;
  // A run saved mid-step (the window closed) shows that step as interrupted, ready to retry.
  if (cur)
    for (const id of STEP_IDS)
      if (cur.steps[id]?.status === "running")
        cur.steps[id] = { ...cur.steps[id], status: "fail", error: { status: 0, code: "interrupted", message: "Interrupted before it finished", hint: "Retry; it is safe, every step is idempotent." } };
  return { v: 1, current: cur, history: Array.isArray(d.history) ? d.history.slice(0, HISTORY) : [] };
}

/** The tab's doc (loaded once from the store). */
export async function load(tabId: string): Promise<CommissionDoc> {
  const s = slot(tabId);
  if (!s.loaded) {
    s.doc = normalise(await store.get(storeKey(tabId)).catch(() => undefined));
    s.loaded = true;
    notify(tabId);
  }
  return s.doc;
}

function notify(tabId: string) {
  for (const f of slot(tabId).subs) f();
}

function persist(tabId: string, now = false) {
  const s = slot(tabId);
  clearTimeout(s.saveTimer);
  const write = () => store.set(storeKey(tabId), s.doc).catch(() => {});
  if (now) void write();
  else s.saveTimer = setTimeout(write, 300);
}

function setDoc(tabId: string, doc: CommissionDoc, saveNow = false) {
  const s = slot(tabId);
  s.doc = doc;
  notify(tabId);
  persist(tabId, saveNow);
}

const withHistory = (doc: CommissionDoc, run: Run): CommissionDoc => {
  const sum = summary(run);
  return { ...doc, current: run, history: [sum, ...doc.history.filter((h) => h.id !== run.id)].slice(0, HISTORY) };
};

export const isBusy = (tabId: string) => slot(tabId).busy;

async function drive(tabId: string, run: Run, deps: Deps, single: boolean): Promise<Run> {
  const s = slot(tabId);
  if (s.busy) throw Object.assign(new Error("A run is already in progress on this tab"), { code: "busy" });
  s.busy = true;
  setDoc(tabId, { ...s.doc, current: run });
  try {
    const out = await advance(run, deps, (r) => setDoc(tabId, { ...slot(tabId).doc, current: r }), { single });
    return out;
  } finally {
    s.busy = false;
    const latest = slot(tabId).doc.current;
    if (latest) setDoc(tabId, withHistory(slot(tabId).doc, latest), true);
  }
}

export interface RunOptions {
  mode: Mode;
  settings: Settings | null;
  /** One step, then stop (Step through). */
  single?: boolean;
  /** For tests. */
  deps?: Deps;
}

/** Start a new run for `qr` (parse first, then the rest unless single). */
export async function start(tabId: string, qr: string, o: RunOptions): Promise<Run> {
  await load(tabId);
  return drive(tabId, newRun(qr, o.mode), o.deps ?? depsFor(o.mode, o.settings), !!o.single);
}

/** Carry on the current run: retry a failed step, or take the next one. */
export async function resume(tabId: string, o: Omit<RunOptions, "mode">): Promise<Run> {
  const doc = await load(tabId);
  if (!doc.current) throw Object.assign(new Error("Nothing to continue: scan a QR first"), { code: "no_run" });
  const cur = doc.current;
  return drive(tabId, cur, o.deps ?? depsFor(cur.mode, o.settings), !!o.single);
}

/** Run again from `step` (that step and the ones after it are reset). */
export async function rerunFrom(tabId: string, step: StepId, o: Omit<RunOptions, "mode">): Promise<Run> {
  const doc = await load(tabId);
  if (!doc.current) throw Object.assign(new Error("Nothing to re-run"), { code: "no_run" });
  const from = STEP_IDS.indexOf(step);
  const run: Run = {
    ...doc.current,
    finishedAt: undefined,
    steps: Object.fromEntries(
      STEP_IDS.map((id, i) => [id, i < from ? doc.current!.steps[id] : { ...doc.current!.steps[id], status: "idle", error: undefined, note: undefined, facts: [], warnings: [], ms: undefined }]),
    ) as Run["steps"],
  };
  return drive(tabId, run, o.deps ?? depsFor(run.mode, o.settings), !!o.single);
}

/** Put the page back to its empty state (history stays). */
export function clear(tabId: string) {
  const s = slot(tabId);
  if (s.busy) return;
  setDoc(tabId, { ...s.doc, current: null }, true);
}

/** Forget what's in memory (another window or a tool wrote the store). */
export async function reload(tabId: string) {
  const s = slot(tabId);
  if (s.busy) return;
  s.loaded = false;
  await load(tabId);
}

/** The tab's doc and whether a run is in flight, kept current. */
export function useCommission(tabId: string): { doc: CommissionDoc; busy: boolean; loaded: boolean } {
  const [, tick] = useState(0);
  useEffect(() => {
    const s = slot(tabId);
    const f = () => tick((n) => n + 1);
    s.subs.add(f);
    void load(tabId);
    return () => {
      s.subs.delete(f);
    };
  }, [tabId]);
  const s = slot(tabId);
  return { doc: s.doc, busy: s.busy, loaded: s.loaded };
}
