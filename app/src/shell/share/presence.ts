// The signed-in desktop app tells Omegastar it is installed (POST /me/desktop-apps: platform, version),
// on sign-in and twice a day after, so the web app knows to try links here first.

import { browserPlatform, type Platform } from "./handoff";

export const REPORT_EVERY_MS = 12 * 3600_000;

export interface DesktopReport {
  platform: Platform;
  version: string;
}

/** What to report, or null where there is nothing to say (an unknown platform or version). */
export function desktopReport(ua: string, version: string | null | undefined): DesktopReport | null {
  const platform = browserPlatform(ua);
  const v = (version ?? "").trim();
  return platform && /^[0-9A-Za-z.+-]{1,40}$/.test(v) ? { platform, version: v } : null;
}

let stop: (() => void) | null = null;

/** Desktop only: report while signed in (now, then every REPORT_EVERY_MS). Failures stay quiet. */
export async function startPresence(): Promise<void> {
  if (stop) return;
  const [{ getVersion }, { data }] = await Promise.all([import("@tauri-apps/api/app"), import("../../omega/data/client")]);
  let timer: number | null = null;
  const report = async () => {
    const body = desktopReport(navigator.userAgent, await getVersion());
    if (body) await data.write("POST", "/me/desktop-apps", body);
  };
  const go = () => void report().catch(() => {});
  const follow = (signedIn: boolean) => {
    if (signedIn && timer === null) (go(), (timer = window.setInterval(go, REPORT_EVERY_MS)));
    if (!signedIn && timer !== null) (clearInterval(timer), (timer = null));
  };
  const unsub = data.onStatus((s) => follow(s.signedIn));
  void data.status().then((s) => follow(s.signedIn), () => {});
  stop = () => (unsub(), follow(false), (stop = null));
}

/** The `handoff` nonce a browser put on an omegastar:// link (8-64 of [A-Za-z0-9_-]), or null. */
export function handoffNonce(url: unknown): string | null {
  if (typeof url !== "string") return null;
  return /[?&]handoff=([A-Za-z0-9_-]{8,64})(?:[&#]|$)/.exec(url)?.[1] ?? null;
}

/** Desktop: tell the server this app opened the browser's link, so that browser knows the app answers.
 * Retries for a cold start that isn't signed in yet; failures stay quiet. */
export async function answerHandoff(nonce: string, tries = 8, every = 1500): Promise<boolean> {
  const [{ getVersion }, { data }] = await Promise.all([import("@tauri-apps/api/app"), import("../../omega/data/client")]);
  const body = desktopReport(navigator.userAgent, await getVersion());
  if (!body) return false;
  for (let i = 0; i < tries; i++) {
    const ok = await data.write("POST", "/me/desktop-apps", { ...body, handoff: nonce }).then(() => true, () => false);
    if (ok) return true;
    await new Promise((r) => setTimeout(r, every));
  }
  return false;
}
