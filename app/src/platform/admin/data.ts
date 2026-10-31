// What the portal's tabs share, loaded once when it opens: the Bingo directory, the admin audiences (org + audience
// overlays) and every plugin with its audience. Each can be reloaded or replaced after a write.
import { useCallback, useEffect, useRef, useState } from "react";
import type { PluginDetail } from "../types";
import * as api from "./api";
import type { AdminAudience, Directory } from "./types";

export interface Loaded<T> {
  value: T | null;
  error: Error | null;
  loading: boolean;
  reload(): void;
  set(update: (v: T | null) => T | null): void;
}

const asError = (e: unknown): Error => (e instanceof Error ? e : new Error(String(e)));

export function useLoaded<T>(load: () => Promise<T>): Loaded<T> {
  const [value, setValue] = useState<T | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [loading, setLoading] = useState(true);
  const run = useRef(0);
  const fn = useRef(load);
  fn.current = load;
  const reload = useCallback(() => {
    const n = ++run.current;
    setLoading(true);
    fn.current().then(
      (v) => n === run.current && (setValue(v), setError(null), setLoading(false)),
      (e) => n === run.current && (setError(asError(e)), setLoading(false)),
    );
  }, []);
  useEffect(() => {
    reload();
    return () => void run.current++;
  }, [reload]);
  return { value, error, loading, reload, set: setValue };
}

/** Every plugin with its audience and install mode (one detail call each; a failed one keeps its summary). */
export async function loadPlugins(): Promise<PluginDetail[]> {
  const list = await api.plugins();
  return Promise.all(list.map((p) => api.plugin(p.id).then((d) => ({ ...p, ...d }), () => p as PluginDetail)));
}

export interface AdminData {
  directory: Loaded<Directory>;
  audiences: Loaded<AdminAudience[]>;
  plugins: Loaded<PluginDetail[]>;
}

export function useAdminData(): AdminData {
  return { directory: useLoaded(api.directory), audiences: useLoaded(api.audiences), plugins: useLoaded(loadPlugins) };
}

/** The audiences list with one entry put in (by overlay slug), as a write's answer comes back. */
export function withEntry(list: readonly AdminAudience[] | null, e: AdminAudience): AdminAudience[] {
  const rest = (list ?? []).filter((x) => x.overlay.slug !== e.overlay.slug);
  return [...rest, e];
}
