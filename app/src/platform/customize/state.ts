// Whether Customize mode is on in this window and whose layout it edits (CONTRACT §6.5). Imports nothing of the
// platform, so the layout hooks (useTabs, useColumns) and the page tools can read it without an import cycle.
import { useSyncExternalStore } from "react";

/** Whose layout a Customize session edits: mine, the org overlay (admins), or an overlay the caller owns. */
export type CustomizeTarget = { kind: "me" } | { kind: "org" } | { kind: "overlay"; slug: string };

export interface CustomizeState {
  active: boolean;
  target: CustomizeTarget;
}

const ME: CustomizeTarget = { kind: "me" };
let state: CustomizeState = { active: false, target: ME };
const listeners = new Set<() => void>();

export const customizeState = (): CustomizeState => state;

export function subscribeCustomize(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

const sameTarget = (a: CustomizeTarget, b: CustomizeTarget) => a.kind === b.kind && (a.kind !== "overlay" || a.slug === (b as { slug: string }).slug);

function set(next: CustomizeState) {
  if (next.active === state.active && sameTarget(next.target, state.target)) return;
  state = next;
  listeners.forEach((l) => l());
}

let starts = 0;
/** Counts startCustomize calls, so a Done still saving doesn't switch off a Customize just started again. */
export const customizeStarts = (): number => starts;

/** Turns Customize on (or switches what it edits while on). */
export function startCustomize(target: CustomizeTarget = ME): void {
  starts++;
  set({ active: true, target });
}

/** Turns Customize off; the session saves what is still waiting first (./session.ts listens). */
export function stopCustomize(): void {
  set({ active: false, target: state.target });
}

const active = () => state.active;

/** True while Customize mode is on in this window. */
export function useCustomizing(): boolean {
  return useSyncExternalStore(subscribeCustomize, active, active);
}

export function useCustomizeState(): CustomizeState {
  return useSyncExternalStore(subscribeCustomize, customizeState, customizeState);
}

/** The store's name for a target: `me`, `org` or the overlay's slug. */
export const layoutTargetOf = (t: CustomizeTarget): string => (t.kind === "overlay" ? t.slug : t.kind);

/** A tool's or the store's target back as a CustomizeTarget. */
export const customizeTargetOf = (t: string): CustomizeTarget => (t === "me" ? ME : t === "org" ? { kind: "org" } : { kind: "overlay", slug: t });
