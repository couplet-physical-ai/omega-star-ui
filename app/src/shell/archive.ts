// Copper's Today archive, scheduled: tabs under the line that nobody has looked at for
// Settings › Tabs › Archive Today after are closed into the reopen list (session_sweep, in
// omega-core, which never touches pinned pages, bookmarks or what is on screen). Runs shortly
// after launch, every half hour, and whenever the space changes, as Copper does.

import { useCallback, useEffect, useRef } from "react";
import { omega, type Op, type OpArgs, type Session } from "../omega";
import { archiveHours, DEFAULT_SETTINGS } from "../omega/settings";

export const SWEEP_AT_LAUNCH_MS = 2000;
export const SWEEP_EVERY_MS = 30 * 60 * 1000;

type Call = <O extends Op>(op: O, args: OpArgs[O]) => Promise<Session | null>;

export function useArchiveSweep(session: Session | null, call: Call) {
  const hours = useRef(archiveHours(DEFAULT_SETTINGS.tabs.archiveAfter));
  useEffect(() => {
    let alive = true;
    omega.settings.get().then((s) => alive && (hours.current = archiveHours(s.tabs?.archiveAfter ?? "24h")), () => {});
    const off = omega.settings.onChange((s) => (hours.current = archiveHours(s.tabs?.archiveAfter ?? "24h")));
    return () => {
      alive = false;
      off();
    };
  }, []);
  const sweep = useCallback(() => {
    if (hours.current > 0) void call("session_sweep", { maxAgeHours: hours.current });
  }, [call]);
  const ready = !!session;
  useEffect(() => {
    if (!ready) return;
    const t = setTimeout(sweep, SWEEP_AT_LAUNCH_MS);
    const i = setInterval(sweep, SWEEP_EVERY_MS);
    return () => {
      clearTimeout(t);
      clearInterval(i);
    };
  }, [ready, sweep]);
  const active = session?.activeSpace;
  const first = useRef(true);
  useEffect(() => {
    if (!active) return;
    if (first.current) {
      first.current = false; // launch is covered above
      return;
    }
    sweep();
  }, [active, sweep]);
}
