// Pages that load with plain GETs (At a glance, Sites, Unit) follow Omegastar through the mirror's
// change feed: any change to the types they show reloads them, at most once per quiet period.

import { mirror } from "./mirror";

/** What a P3 commissioning moves: the scan, the provisioning, the checklist, the EMS link, the install. */
export const COMMISSIONING_TYPES = ["serials", "provisionings", "scans", "commissionings", "ems_links", "installed_assets"] as const;

/** Call `fn` once `ms` after a burst of changes to any of `types`; returns the unsubscribe. */
export function followTypes(types: readonly string[], fn: () => void, ms = 1_500): () => void {
  mirror.start();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const kick = () => {
    if (timer !== undefined) return;
    timer = setTimeout(() => {
      timer = undefined;
      fn();
    }, ms);
  };
  const offs = types.map((t) => mirror.subscribe(t, kick));
  return () => {
    clearTimeout(timer);
    offs.forEach((off) => off());
  };
}
