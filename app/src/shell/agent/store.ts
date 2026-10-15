// State the pane, the overlay and the settings sections share:
//   - the chat (AgentState from `agent_chat_get` and the `agent` event),
//   - the drivers (the `driver` event), plus the runs that have finished, kept here so a card
//     stays where it happened after Rust lets the driver go,
//   - the settings (settings_get and the `settings` event),
//   - requests from commands and the pill to a pane that may not be mounted yet (reveal a card,
//     focus the composer), and the "open Settings at a section" event.

import { useEffect, useState, useSyncExternalStore } from "react";
import type { Settings, SettingsPatch } from "../../omega/settings";
import { agentApi } from "./api";
import { EMPTY_STATE, type AgentState, type DriverRun } from "./types";

// ---------- drivers ----------

export interface DriverSnapshot {
  /** Drivers Rust reports as live (acting or thinking), oldest first. */
  live: DriverRun[];
  /** Finished runs, oldest first. */
  ended: DriverRun[];
  /** Drivers the user stopped here, until the refusal runs out (30 s) or they are let back in. */
  stopped: ReadonlySet<string>;
}

const EMPTY_DRIVERS: DriverSnapshot = { live: [], ended: [], stopped: new Set() };
let snap: DriverSnapshot = EMPTY_DRIVERS;
const subs = new Set<() => void>();
let off: (() => void) | null = null;
const timers = new Map<string, ReturnType<typeof setTimeout>>();
/** How long Rust refuses a stopped agent's acting calls. */
const REFUSAL_MS = 30_000;

const bySince = (a: DriverRun, b: DriverRun) => a.since.localeCompare(b.since);
const emit = (next: DriverSnapshot) => {
  snap = next;
  subs.forEach((f) => f());
};

function finish(run: DriverRun, now: string, stopped: ReadonlySet<string>): DriverRun {
  const status = run.status && run.status !== "running" ? run.status : stopped.has(run.id) ? "stopped" : "ended";
  return { ...run, state: "ended", ended: run.ended ?? now, status };
}

/** Fold one `driver` event into the snapshot (exported for tests). */
export function applyDrivers(drivers: DriverRun[]) {
  const now = new Date().toISOString();
  const ended = new Map(snap.ended.map((r) => [r.id, r]));
  const live: DriverRun[] = [];
  const seen = new Set<string>();
  for (const d of drivers) {
    seen.add(d.id);
    if (d.state === "ended") ended.set(d.id, finish(d, now, snap.stopped));
    else {
      live.push(d);
      ended.delete(d.id); // the same driver back: it continues its card
    }
  }
  // A driver that disappeared from the list let go; keep its card with its last steps.
  for (const prev of snap.live) if (!seen.has(prev.id)) ended.set(prev.id, finish(prev, now, snap.stopped));
  emit({ live: live.sort(bySince), ended: [...ended.values()].sort(bySince), stopped: snap.stopped });
}

export const driverStore = {
  subscribe(fn: () => void) {
    subs.add(fn);
    if (!off) {
      let alive = true;
      const unlisten = agentApi.onDrivers((e) => applyDrivers(e.drivers));
      agentApi.drivers().then((e) => alive && applyDrivers(e.drivers), () => {});
      off = () => {
        alive = false;
        unlisten();
      };
    }
    return () => {
      subs.delete(fn);
      if (subs.size === 0 && off) {
        off();
        off = null;
      }
    };
  },
  get: () => snap,
  async stop(id: string) {
    const stopped = new Set(snap.stopped).add(id);
    emit({ ...snap, stopped });
    clearTimeout(timers.get(id));
    timers.set(id, setTimeout(() => driverStore.forget(id), REFUSAL_MS));
    await agentApi.driverStop(id);
  },
  async resume(id: string) {
    driverStore.forget(id);
    await agentApi.driverResume(id);
  },
  forget(id: string) {
    clearTimeout(timers.get(id));
    timers.delete(id);
    if (!snap.stopped.has(id)) return;
    const stopped = new Set(snap.stopped);
    stopped.delete(id);
    emit({ ...snap, stopped });
  },
  /** New chat: finished cards go with the conversation; live drivers stay. */
  clearEnded() {
    emit({ ...snap, ended: [] });
  },
  /** Tests only. */
  reset() {
    timers.forEach(clearTimeout);
    timers.clear();
    off?.();
    off = null;
    subs.clear();
    snap = EMPTY_DRIVERS;
  },
};

export const useDrivers = () => useSyncExternalStore(driverStore.subscribe, driverStore.get);

export const findRun = (d: DriverSnapshot, id: string | undefined) =>
  id ? (d.live.find((r) => r.id === id) ?? d.ended.find((r) => r.id === id)) : undefined;

// ---------- the chat ----------

/** The chat as Rust has it, kept current from the `agent` event. */
export function useAgentState(): [AgentState, (fn: (s: AgentState) => AgentState) => void] {
  const [state, setState] = useState<AgentState>(EMPTY_STATE);
  useEffect(() => {
    let alive = true;
    let evented = false;
    const unlisten = agentApi.onState((s) => {
      evented = true;
      if (alive) setState(s);
    });
    agentApi.chat().then((s) => alive && !evented && setState(s), () => {});
    return () => {
      alive = false;
      unlisten();
    };
  }, []);
  return [state, setState];
}

// ---------- settings ----------

/** Settings (null until loaded), kept current from the `settings` event, and a patcher. */
export function useSettings(): [Settings | null, (patch: SettingsPatch) => Promise<void>] {
  const [settings, setSettings] = useState<Settings | null>(null);
  useEffect(() => {
    let alive = true;
    const unlisten = agentApi.onSettings((s) => alive && setSettings(s));
    agentApi.settings().then((s) => alive && setSettings((cur) => cur ?? s), () => {});
    return () => {
      alive = false;
      unlisten();
    };
  }, []);
  const patch = async (p: SettingsPatch) => {
    const next = await agentApi.setSettings(p);
    if (next) setSettings(next);
  };
  return [settings, patch];
}

// ---------- clocks ----------

/** Date.now(), ticking once a second while `active`. */
export function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active]);
  return active ? now : Date.now();
}

// ---------- requests to the pane ----------

export const REVEAL_EVENT = "omega:agent-reveal";
export const FOCUS_EVENT = "omega:agent-focus";
export const OPEN_SETTINGS_EVENT = "omega:open-settings";

/** What a command or the pill asked of the pane before it mounted; the pane takes it on mount. */
export const pending: { reveal: { id: string | null } | null; focus: { withPage: boolean } | null } = { reveal: null, focus: null };

/** Scroll the pane to a driver's card (null: the newest card). */
export function requestReveal(id: string | null) {
  pending.reveal = { id };
  window.dispatchEvent(new CustomEvent(REVEAL_EVENT, { detail: { id } }));
}

/** Focus the composer; withPage puts the page in front of the question (⌘⇧E). */
export function requestFocus(withPage = false) {
  pending.focus = { withPage };
  window.dispatchEvent(new CustomEvent(FOCUS_EVENT, { detail: { withPage } }));
}

/**
 * Open Settings at a section ("intelligence" | "agents" | "jev" | "cloud").
 *
 * There is no cross-module API for this yet. The settings dialog (owned by the shell) should
 * listen for the window CustomEvent "omega:open-settings" ({detail: {section}}) and call
 * preventDefault() to claim it. If nothing on window claims it, the same event is dispatched on
 * document as a fallback, so a listener attached there works too (and a listener on both never
 * sees it twice once it claims the first).
 */
export function openSettings(section: string) {
  const claimed = !window.dispatchEvent(new CustomEvent(OPEN_SETTINGS_EVENT, { detail: { section }, cancelable: true }));
  if (!claimed) document.dispatchEvent(new CustomEvent(OPEN_SETTINGS_EVENT, { detail: { section }, cancelable: true }));
}
