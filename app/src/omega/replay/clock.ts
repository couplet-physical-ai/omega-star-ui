// The clock and zone a serial page's times read in replay / present mode: "… ago" counts from the
// as-of instant (not the wall clock), and &tz= (an IANA zone) formats every date (default: local).

import { useContext, useEffect } from "react";
import { AsOfContext } from "./context";
import { validZone } from "./params";

let zone: string | undefined;

/** The zone dates format in (undefined: the browser's). */
export const displayZone = (): string | undefined => zone;

export function setDisplayZone(tz: string | null | undefined) {
  zone = validZone(tz) ?? undefined;
}

/** Replay / present roots pin &tz= for their page; it applies before the children render. */
export function useDisplayZone(tz: string | null | undefined) {
  if (zone !== (validZone(tz) ?? undefined)) setDisplayZone(tz);
  useEffect(() => {
    setDisplayZone(tz);
    return () => setDisplayZone(null);
  }, [tz]);
}

/** "Now" for relative times: the as-of instant on a replayed page, else the wall clock. */
export function useNow(): number {
  const a = useContext(AsOfContext);
  return a ? a.at : Date.now();
}
