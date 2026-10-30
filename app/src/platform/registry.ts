// Component refs → components (CONTRACT §3.1, §6.3–6.4): `builtin:<id>` and `os.<name>` register
// exactly; `plugin:` (the plugin runtime) registers a prefix resolver. Pages, SectionList and Customize read it.
import { lazy, useSyncExternalStore, type ComponentType, type LazyExoticComponent } from "react";
import type { FieldSchema } from "./types";

export type ComponentKind = "page" | "section" | "widget" | "command";

// Props differ per component (a page's, a section's, a widget's); callers know which they render.
export type AnyComponent = ComponentType<any>;

export interface ComponentEntry {
  kind: ComponentKind;
  load(): Promise<AnyComponent>;
  /** The palette's name for it ("Table", "Open requests"). */
  title?: string;
  /** Its props, as field schemas, for the "+ Add section" props form. */
  propsHint?: Record<string, FieldSchema>;
}

/** Resolves refs under a prefix (`plugin:` → the installed plugin's expose), or null when unknown. */
export type PrefixResolver = (ref: string) => ComponentEntry | null;

const exact = new Map<string, ComponentEntry>();
const prefixes = new Map<string, PrefixResolver>();
const listeners = new Set<() => void>();
let version = 0;

function changed() {
  version++;
  listeners.forEach((l) => l());
}

/** Registers `ref`; returns the unregister function. A second registration of a ref replaces the first. */
export function registerComponent(ref: string, entry: ComponentEntry): () => void {
  exact.set(ref, entry);
  changed();
  return () => {
    if (exact.get(ref) !== entry) return;
    exact.delete(ref);
    changed();
  };
}

export function registerPrefix(prefix: string, resolver: PrefixResolver): () => void {
  prefixes.set(prefix, resolver);
  changed();
  return () => {
    if (prefixes.get(prefix) !== resolver) return;
    prefixes.delete(prefix);
    changed();
  };
}

/** The exact registration, else the longest matching prefix's answer, else null. */
export function getComponent(ref: string): ComponentEntry | null {
  const hit = exact.get(ref);
  if (hit) return hit;
  let best: string | null = null;
  for (const p of prefixes.keys()) if (ref.startsWith(p) && (best === null || p.length > best.length)) best = p;
  return best === null ? null : (prefixes.get(best)?.(ref) ?? null);
}

/** Exact registrations (the component palette), optionally of one kind. */
export function listComponents(kind?: ComponentKind): { ref: string; entry: ComponentEntry }[] {
  return [...exact].filter(([, e]) => !kind || e.kind === kind).map(([ref, entry]) => ({ ref, entry }));
}

const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));

/** getComponent, re-rendering when registrations change (a plugin finishing its load). */
export function useComponent(ref: string | null): ComponentEntry | null {
  useSyncExternalStore(subscribe, () => version);
  return ref === null ? null : getComponent(ref);
}

const lazies = new WeakMap<ComponentEntry, LazyExoticComponent<AnyComponent>>();

/** One stable React.lazy per entry, so a re-render never remounts it. */
export function lazyComponent(entry: ComponentEntry): LazyExoticComponent<AnyComponent> {
  let c = lazies.get(entry);
  if (!c) lazies.set(entry, (c = lazy(async () => ({ default: await entry.load() }))));
  return c;
}
