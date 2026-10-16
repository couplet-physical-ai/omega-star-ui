// The vault's state for Settings › Passwords: the status (Rust's `vault` event) and the list of
// saved logins (read when the status changes). In a browser it is the desktop-only empty state.

import { useSyncExternalStore } from "react";
import { isDesktop } from "../../omega";
import { EMPTY_STATUS, vaultApi, type CopperInfo, type Listed, type VaultStatus } from "./api";

export interface VaultView {
  status: VaultStatus;
  logins: Listed[];
  copper: CopperInfo | null;
  /** Not the desktop app: nothing works here. */
  unavailable: boolean;
  /** Set only by tests (resetVaultForTests): actions only change this copy. */
  faked: boolean;
}

let view: VaultView = { status: EMPTY_STATUS, logins: [], copper: null, unavailable: !isDesktop, faked: false };
let started = false;
const listeners = new Set<() => void>();

export function setView(next: Partial<VaultView>) {
  view = { ...view, ...next };
  listeners.forEach((l) => l());
}

export async function reloadLogins() {
  if (view.faked || !isDesktop) return;
  setView({ logins: await vaultApi.list("") });
}

function start() {
  if (started) return;
  started = true;
  if (!isDesktop) return;
  vaultApi.status().then((status) => setView({ status }), () => {});
  reloadLogins().catch(() => {});
  vaultApi.copperInfo().then((copper) => setView({ copper }), () => {});
  vaultApi.onStatus((status) => {
    setView({ status });
    reloadLogins().catch(() => {});
  });
}

export function useVault(): VaultView {
  start();
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => view,
  );
}

/** Tests: replace the state outright. */
export function resetVaultForTests(next: Partial<VaultView>) {
  started = true;
  view = { status: EMPTY_STATUS, logins: [], copper: null, unavailable: false, faked: true, ...next };
  listeners.forEach((l) => l());
}
