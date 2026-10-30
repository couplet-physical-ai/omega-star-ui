// A Customize session's gestures (CONTRACT §6.5): each one's ops show at once (applyLocalOps), gestures within
// 800 ms save together (saveOps), a failed save reverts them and says why. Undo takes back the last gesture.
import { useSyncExternalStore } from "react";
import { asConnectError } from "../../omega/connect";
import { showToast } from "../host/toast";
import { currentLayout } from "../layout/hooks";
import { applyLocalOps, resetMyLayout, saveOps } from "../layout/store";
import type { LayoutOp } from "../layout/types";
import { inverseOps } from "./ops";
import { customizeStarts, customizeState, layoutTargetOf, stopCustomize, subscribeCustomize } from "./state";

export const SAVE_DEBOUNCE_MS = 800;

interface Entry {
  target: string;
  ops: LayoutOp[];
  label: string;
  /** Worked out before the gesture: what Undo saves once the gesture has been sent. */
  inverse: LayoutOp[];
  revert: () => void;
  sent: boolean;
}

export interface SaveError {
  message: string;
  hint: string;
}

export interface SessionView {
  /** A save is on its way. */
  saving: boolean;
  /** Gestures shown but not sent yet. */
  waiting: number;
  error: SaveError | null;
  /** What Undo would take back ("Hid Stock"), or null. */
  undo: string | null;
}

let batch: Entry[] = [];
let history: Entry[] = [];
let timer: ReturnType<typeof setTimeout> | undefined;
let chain: Promise<void> = Promise.resolve();
let inflight = 0;
let error: SaveError | null = null;
const listeners = new Set<() => void>();
let view: SessionView = { saving: false, waiting: 0, error: null, undo: null };

function emit() {
  view = { saving: inflight > 0, waiting: batch.length, error, undo: history.at(-1)?.label ?? null };
  listeners.forEach((l) => l());
}

const subscribe = (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn));
const read = () => view;

/** The banner's view of the session: saving, waiting, the last error, what Undo takes back. */
export function useSession(): SessionView {
  return useSyncExternalStore(subscribe, read, read);
}

export const sessionView = (): SessionView => view;

function schedule() {
  clearTimeout(timer);
  timer = setTimeout(() => void flush(), SAVE_DEBOUNCE_MS);
}

/** Shows `ops` at once on the target being customized and queues them for the next save. */
export function perform(ops: readonly LayoutOp[], label: string, undoable = true): void {
  if (!ops.length) return;
  const target = layoutTargetOf(customizeState().target);
  const entry: Entry = { target, ops: [...ops], label, inverse: inverseOps(currentLayout(), ops), revert: () => {}, sent: false };
  entry.revert = applyLocalOps(target, entry.ops);
  batch.push(entry);
  if (undoable) history.push(entry);
  error = null;
  schedule();
  emit();
}

const note = (sent: readonly Entry[]) => `Customize: ${sent.map((e) => e.label).join("; ")}`.slice(0, 500);

async function saveGroup(target: string, sent: Entry[]) {
  try {
    await saveOps(target, sent.flatMap((e) => e.ops), note(sent));
  } catch (e) {
    sent.forEach((x) => x.revert());
    history = history.filter((x) => !sent.includes(x));
    const c = asConnectError(e);
    error = { message: c.message, hint: c.hint };
    if (!customizeState().active) showToast(`Your layout change wasn't saved: ${c.message}`, { tone: "bad" });
  }
}

/** Sends what waits at the moment the save starts (the store drops every pending op of a target it saves). */
async function saveWaiting() {
  const sent = batch;
  batch = [];
  if (!sent.length) return;
  sent.forEach((e) => (e.sent = true));
  inflight++;
  emit();
  try {
    for (const target of new Set(sent.map((e) => e.target))) await saveGroup(target, sent.filter((e) => e.target === target));
  } finally {
    inflight--;
    emit();
  }
}

/** Saves now instead of after the pause; resolves when every save so far has finished. */
export function flush(): Promise<void> {
  clearTimeout(timer);
  timer = undefined;
  chain = chain.then(saveWaiting);
  return chain;
}

/** Takes back the last gesture: unsent, it is simply dropped; sent, its inverse ops are saved. */
export function undo(): void {
  const last = history.pop();
  if (!last) return;
  if (!last.sent) {
    last.revert();
    batch = batch.filter((e) => e !== last);
    if (!batch.length) clearTimeout(timer);
    emit();
    return;
  }
  // History is cleared on a target switch, so the inverse goes to the target the gesture was saved to.
  if (last.inverse.length) perform(last.inverse, `Undid: ${last.label}`, false);
  else emit();
}

/** Done: saves what waits, then leaves Customize, unless the save failed (the error stays on screen). */
export async function finish(): Promise<boolean> {
  const started = customizeStarts();
  error = null;
  emit();
  await flush();
  if (error) return false;
  if (customizeStarts() === started) stopCustomize();
  return true;
}

/** Reset (Just me): drops unsaved gestures, then clears my person overlay. */
export async function resetMine(): Promise<boolean> {
  clearTimeout(timer);
  batch.forEach((e) => e.revert());
  batch = [];
  history = [];
  error = null;
  emit();
  await chain;
  try {
    await resetMyLayout();
    return true;
  } catch (e) {
    const c = asConnectError(e);
    error = { message: c.message, hint: c.hint };
    return false;
  } finally {
    emit();
  }
}

export function dismissError(): void {
  error = null;
  emit();
}

// A new target or leaving Customize: what waits is saved where it was made, and Undo starts over.
let was = { active: customizeState().active, target: layoutTargetOf(customizeState().target) };
subscribeCustomize(() => {
  const now = { active: customizeState().active, target: layoutTargetOf(customizeState().target) };
  const changed = now.active !== was.active || now.target !== was.target;
  if (changed && (!now.active || now.target !== was.target)) {
    void flush();
    history = [];
    if (now.active) error = null;
    emit();
  }
  was = now;
});

/** Tests: forget everything between cases. */
export function resetSessionForTests(): void {
  clearTimeout(timer);
  batch = [];
  history = [];
  error = null;
  inflight = 0;
  chain = Promise.resolve();
  emit();
}
