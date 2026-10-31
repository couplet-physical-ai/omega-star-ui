// Whether the admin portal is open in this window, and a pending ask for it (a /app/admin link or a reload) that
// opens only once `GET /platform/me` says the caller is a super admin. Everyone else never sees it.
import { useEffect, useRef, useSyncExternalStore } from "react";
import type { Op, OpArgs } from "../../omega/types";
import type { DeepLink } from "../../shell/deepLink";
import type { PlatformMe } from "../types";

/** The page kind links use for the portal (`/app/admin`, `/app/p/admin`, `omegastar://page/admin`). */
export const ADMIN_KIND = "admin";
/** A pending ask for the portal is dropped when `me` is still unknown after this long. */
export const REQUEST_TTL_MS = 20_000;

export const canAdmin = (me: PlatformMe | null | undefined): boolean => me?.can?.admin_portal === true;

export const adminLink = (): DeepLink => ({ kind: "page", page: { kind: ADMIN_KIND } });
export const isAdminLink = (l: DeepLink): boolean => l.kind === "page" && l.page.kind === ADMIN_KIND;

export interface AdminState {
  open: boolean;
  /** When a link asked for the portal (ms), until `me` answers. */
  requested: number | null;
}

let state: AdminState = { open: false, requested: null };
const listeners = new Set<() => void>();

function set(next: AdminState) {
  if (next.open === state.open && next.requested === state.requested) return;
  state = next;
  listeners.forEach((l) => l());
}

export const adminState = (): AdminState => state;

export function subscribeAdmin(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

export const openAdmin = (): void => set({ open: true, requested: null });
export const closeAdmin = (): void => set({ open: false, requested: null });
export const requestAdmin = (now = Date.now()): void => set({ open: state.open, requested: now });

export const useAdminState = (): AdminState => useSyncExternalStore(subscribeAdmin, adminState, adminState);
export const useAdminOpen = (): boolean => useAdminState().open;

export type Decision = "open" | "home" | "wait" | "drop";

/** What a pending ask becomes: open for a super admin, home for anyone else, and dropped if `me` never comes. */
export function decide(me: PlatformMe | null, requested: number, now: number): Decision {
  if (me) return canAdmin(me) ? "open" : "home";
  return now - requested > REQUEST_TTL_MS ? "drop" : "wait";
}

/** Settles a pending ask whenever `me` changes; `onHome` shows Home instead (quietly, no toast). */
export function useAdminRequest(me: PlatformMe | null, onHome: () => void): void {
  const { requested } = useAdminState();
  const home = useRef(onHome);
  home.current = onHome;
  useEffect(() => {
    if (requested === null) return;
    const settle = () => {
      const d = decide(me, requested, Date.now());
      if (d === "open") openAdmin();
      if (d === "home" || d === "drop") set({ open: false, requested: null });
      if (d === "home") home.current();
      return d;
    };
    if (settle() !== "wait") return;
    const t = setTimeout(settle, REQUEST_TTL_MS + 50);
    return () => clearTimeout(t);
  }, [me, requested]);
}

const NAV_OPS: ReadonlySet<string> = new Set(["tab_open", "tab_select", "tab_reopen", "space_select", "split_set"]);

/** A session `call` that closes the portal first when the op brings a page to the front (a row, ⌘K, a key). */
export function closingAdmin<R>(call: <O extends Op>(op: O, args: OpArgs[O]) => R): <O extends Op>(op: O, args: OpArgs[O]) => R {
  return <O extends Op>(op: O, args: OpArgs[O]) => {
    if (NAV_OPS.has(op) && (args as { activate?: boolean }).activate !== false) closeAdmin();
    return call(op, args);
  };
}

/** Tests: start closed with nothing pending. */
export const resetAdminRoute = (): void => set({ open: false, requested: null });
