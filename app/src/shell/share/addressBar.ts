// The web app's address bar follows the focused tab (history.replaceState: no reload, no history
// entries), so a reload or a copied address comes back to the same view. Paused while a handoff is up.

import { useEffect, useState } from "react";
import type { Session } from "../../omega/types";
import { addressFor } from "./linkFor";
import { focusedTab } from "./copy";
import { isHandoffPending, onHandoffSettled } from "./handoff";

/** The address (path + query, under `base`) for what the session shows now. */
export function addressOf(s: Session | null | undefined, base: string): string | null {
  if (!s) return null;
  const tab = focusedTab(s);
  return tab ? addressFor(tab.page, base, s.activeSpace) : base.replace(/\/?$/, "/");
}

/** Browsers only (the web app and dev servers); the desktop app has no address bar. */
export function useAddressSync(session: Session | null, opts: { enabled: boolean; base: string }) {
  const [tick, setTick] = useState(0);
  useEffect(() => onHandoffSettled(() => setTick((n) => n + 1)), []);
  const want = opts.enabled ? addressOf(session, opts.base) : null;
  useEffect(() => {
    if (!want || isHandoffPending()) return;
    // A Docs page's anchor (#h-…) is part of its address; other views never write a fragment.
    const now = location.pathname + location.search + (want.includes("#") ? location.hash : "");
    if (now !== want) history.replaceState(history.state, "", want);
  }, [want, tick]);
}
