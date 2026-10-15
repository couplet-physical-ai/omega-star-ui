// How the update pill and Settings › Updates reach Rust (app/src-tauri/src/updates.rs over
// crates/omega-update): the update_* commands and the `updates` event. In a plain browser there
// is no Rust, so the status says updates are for the desktop app (the pill can still be forced
// for screenshots, see ./state.ts).

import { isDesktop } from "../../omega";

export type UpdatePhase = "idle" | "checking" | "installing" | "ready" | "restarting" | "failed";

/** Exactly what omega-update's `UpdateStatus` serialises (and `omega_update_status` returns). */
export interface UpdateStatus {
  platform: "macos" | "linux" | "windows" | "web";
  /** Only macOS updates itself (through the Homebrew cask). */
  supported: boolean;
  /** The running version. */
  current: string;
  /** cask: installed with `brew install --cask omega-star`; manual: a dmg or a dev build. */
  source: "cask" | "manual" | "unsupported";
  /** The cask's installed version, per brew. */
  installed: string | null;
  brew: string | null;
  tapped: boolean;
  latest: string | null;
  /** latest is newer than current. */
  available: boolean;
  phase: UpdatePhase;
  progress: number | null;
  step: string | null;
  error: string | null;
  failedStep: "check" | "install" | "restart" | "setup" | null;
  warning: string | null;
  checkedAt: string | null;
  notes: string | null;
  releaseUrl: string | null;
  /** Remind Me Later: the version put off until the next launch. */
  snoozed: string | null;
  logFile: string;
  setupCommand: string;
  /** What the last restart left behind. */
  outcome: { ok: boolean; detail: string; at: string } | null;
}

export const SETUP_COMMAND = "brew tap Exowatt-ExoDyne/omega-star && brew install --cask --force omega-star";

/** The browser's stand-in: nothing to update here. */
export const WEB_STATUS: UpdateStatus = {
  platform: "web",
  supported: false,
  current: "dev",
  source: "unsupported",
  installed: null,
  brew: null,
  tapped: false,
  latest: null,
  available: false,
  phase: "idle",
  progress: null,
  step: null,
  error: null,
  failedStep: null,
  warning: null,
  checkedAt: null,
  notes: null,
  releaseUrl: null,
  snoozed: null,
  logFile: "",
  setupCommand: SETUP_COMMAND,
  outcome: null,
};

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const core = await import("@tauri-apps/api/core");
  return core.invoke<T>(cmd, args);
}

const web = <T,>(v: T) => Promise.resolve(v);

export const updatesApi = {
  status: (): Promise<UpdateStatus> => (isDesktop ? invoke<UpdateStatus>("update_status") : web(WEB_STATUS)),
  check: (): Promise<UpdateStatus> => (isDesktop ? invoke<UpdateStatus>("update_check") : web(WEB_STATUS)),
  /** Download and install through Homebrew; never relaunches. */
  install: (): Promise<UpdateStatus> => (isDesktop ? invoke<UpdateStatus>("update_install") : web(WEB_STATUS)),
  /** Switch a manual install to the cask (brew tap + brew install --cask --force). */
  setup: (): Promise<UpdateStatus> => (isDesktop ? invoke<UpdateStatus>("update_setup") : web(WEB_STATUS)),
  /** Restart to Update: only ever from a person's click. Quits; a waiter opens the new one. */
  restart: (): Promise<void> => (isDesktop ? invoke<void>("update_restart") : Promise.resolve()),
  snooze: (on: boolean): Promise<UpdateStatus> => (isDesktop ? invoke<UpdateStatus>("update_snooze", { args: { on } }) : web(WEB_STATUS)),
  openLog: (): Promise<void> => (isDesktop ? invoke<void>("update_open_log") : Promise.resolve()),
  onStatus(fn: (s: UpdateStatus) => void): () => void {
    if (!isDesktop) return () => {};
    let off: (() => void) | null = null;
    let dead = false;
    import("@tauri-apps/api/event").then((e) =>
      e.listen<UpdateStatus>("updates", (ev) => fn(ev.payload)).then((u) => (dead ? u() : (off = u))),
    );
    return () => {
      dead = true;
      off?.();
    };
  },
};
