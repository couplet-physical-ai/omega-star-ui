// How the update pill and Settings › Updates reach Rust (app/src-tauri/src/updates.rs over
// crates/omega-update): the update_* commands and the `updates` event. Updates come from
// Omegastar's signed feed on every OS (Homebrew on macOS while signed out). In a plain browser
// there is no Rust, so the status says updates are for the desktop app (the pill can still be
// forced for screenshots, see ./state.ts).

import { isDesktop } from "../../omega";

export type UpdatePhase = "idle" | "checking" | "installing" | "ready" | "restarting" | "failed";

/** Exactly what omega-update's `UpdateStatus` serialises (and `omega_update_status` returns). */
export interface UpdateStatus {
  platform: "macos" | "linux" | "windows" | "web";
  /** This copy updates itself: the signed feed (an installed bundle), or Homebrew on macOS. */
  supported: boolean;
  /** The signed feed is on in this build. */
  feed: boolean;
  /** Where latest / the staged update came from. */
  via: "feed" | "brew" | "none";
  /** The feed's update, downloaded and verified, waiting for Relaunch to Update. */
  staged: string | null;
  /** The last feed check was skipped quietly: nobody is signed in to Omegastar. */
  signedOut: boolean;
  /** When latest was published (RFC 3339). */
  pubDate: string | null;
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
  feed: false,
  via: "none",
  staged: null,
  signedOut: false,
  pubDate: null,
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

/** One file of a release (GET /api/v1/client/updates/latest). */
export interface ReleaseFile {
  file: string;
  url: string;
  sha256: string;
  size: number;
  signature?: string;
}

/** The newest release, as Omegastar lists it. */
export interface LatestRelease {
  version: string;
  pub_date: string | null;
  notes: string | null;
  platforms: Record<string, ReleaseFile>;
  installers: Record<string, ReleaseFile>;
}

/** Settings › Updates' "Latest release" (Rust's LatestInfo). */
export interface LatestInfo {
  /** This computer's key: darwin-aarch64, linux-x86_64, windows-x86_64. */
  platformKey: string | null;
  /** Null before the first release. */
  release: LatestRelease | null;
  /** The manual installer for this computer, if the release has one. */
  installer: ReleaseFile | null;
  signedOut: boolean;
  error: string | null;
}

/** Where Download put the installer (its SHA-256 matched the release's). */
export interface SavedInstaller {
  path: string;
  file: string;
  version: string;
  sha256: string;
  size: number;
}

const WEB_LATEST: LatestInfo = { platformKey: null, release: null, installer: null, signedOut: false, error: null };

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const core = await import("@tauri-apps/api/core");
  return core.invoke<T>(cmd, args);
}

const web = <T,>(v: T) => Promise.resolve(v);

export const updatesApi = {
  status: (): Promise<UpdateStatus> => (isDesktop ? invoke<UpdateStatus>("update_status") : web(WEB_STATUS)),
  check: (): Promise<UpdateStatus> => (isDesktop ? invoke<UpdateStatus>("update_check") : web(WEB_STATUS)),
  /** The feed: download and verify. Homebrew: download and install. Never relaunches. */
  install: (): Promise<UpdateStatus> => (isDesktop ? invoke<UpdateStatus>("update_install") : web(WEB_STATUS)),
  /** Switch a manual install to the cask (brew tap + brew install --cask --force). */
  setup: (): Promise<UpdateStatus> => (isDesktop ? invoke<UpdateStatus>("update_setup") : web(WEB_STATUS)),
  /** Relaunch to Update: only ever from a person's click. Installs the staged update and restarts. */
  restart: (): Promise<void> => (isDesktop ? invoke<void>("update_restart") : Promise.resolve()),
  snooze: (on: boolean): Promise<UpdateStatus> => (isDesktop ? invoke<UpdateStatus>("update_snooze", { args: { on } }) : web(WEB_STATUS)),
  openLog: (): Promise<void> => (isDesktop ? invoke<void>("update_open_log") : Promise.resolve()),
  /** GET /client/updates/latest: the newest release and this computer's installer. */
  latest: (): Promise<LatestInfo> => (isDesktop ? invoke<LatestInfo>("update_latest") : web(WEB_LATEST)),
  /** Save this computer's installer to Downloads (checked against its SHA-256). */
  downloadInstaller: (): Promise<SavedInstaller> =>
    isDesktop ? invoke<SavedInstaller>("update_download_installer") : Promise.reject(new Error("Downloads are for the desktop app.")),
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
