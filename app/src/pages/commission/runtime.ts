// What the Commission and Sites pages need from the machine: the live transport (they never show
// demo data; ./demo.ts is the tests' simulated Omegastar and site EMS), whether the site relay
// enrolls, where the scan happens, and who/what is scanning.

import { isDesktop } from "../../omega";
import { devBrowserReads, devProxy, request } from "../../omega/connect";
import { caps, isMobileApp, isWebDeploy } from "../../omega/platform";
import { hasOmegastarKey, type Settings } from "../../omega/settings";
import type { GpsFix, ScanInfo } from "./contract";
import { isDemoMode } from "../../demo/mode";
import { demo, demoTransport } from "./demo";
import { ONLINE_WAIT, RELAY_WAIT, type Deps, type Mode, type Run, type Transport } from "./flow";

export const APP = "omega-star/0.1.0";

/** `npm run dev` in a plain browser: Omegastar reads go through omega/connect's dev read path. */
export const devReads = devBrowserReads;

export const liveTransport: Transport = { mode: "live", call: request };

/**
 * Where the site relay enrolls a scanned unit and the page waits on Omegastar for it: browsers and
 * the mobile app cannot call a site EMS directly, and a desktop with no site EMS in Settings › Connections doesn't either.
 */
export const viaRelay = (s?: Settings | null): boolean =>
  caps.directSiteEms ? !!s && !s.siteEms.url : isMobileApp || isWebDeploy || !!devProxy()?.omegastar;

/** Is everything the live flow needs set up? Lists what's missing. */
export function liveGaps(s: Settings | null): string[] {
  // The offline demo workspace commissions against ./demo.ts (simulated Omegastar + site EMS): nothing to set up.
  if (isDemoMode()) return [];
  if (!isDesktop && viaRelay(s)) return [];
  if (!s) return ["settings"];
  const gaps: string[] = [];
  if (!isDesktop) gaps.push("the desktop app");
  if (!s.omegastar.url) gaps.push("Omega Star URL");
  if (!hasOmegastarKey(s)) gaps.push("Omegastar sign-in or key");
  if (viaRelay(s)) return gaps;
  if (!s.siteEms.url) gaps.push("site-EMS URL");
  if (s.siteEms.auth === "password") {
    if (!s.siteEms.email) gaps.push("site login email");
    if (!s.secrets.siteEmsPassword) gaps.push("site password");
  } else if (!s.secrets.siteEmsApiKey) gaps.push("site API key");
  return gaps;
}


const DEVICE_KEY = "omega.commission.device";
/** A mobile app or a touch screen in a browser (an iPad or phone at the unit) records as a phone. */
export const deviceKind = (): "phone" | "desktop" =>
  isMobileApp || (!isDesktop && typeof navigator !== "undefined" && navigator.maxTouchPoints > 1) ? "phone" : "desktop";

export function deviceId(): string {
  try {
    let id = localStorage.getItem(DEVICE_KEY);
    if (!id) {
      id = `${deviceKind()}-${Math.random().toString(36).slice(2, 8)}`;
      localStorage.setItem(DEVICE_KEY, id);
    }
    return id;
  } catch {
    return "desktop";
  }
}

export const device = (): ScanInfo["device"] => ({ kind: deviceKind(), id: deviceId(), app: isDesktop ? APP : `${APP} web` });

/** How long the locate step waits for location services: with a default position in Settings, and without. */
export const GEO_MS_WITH_DEFAULT = 1_500;
export const GEO_MS = 6_000;

/** The machine's own fix, if location services answer within `ms`. */
function geolocate(ms: number): Promise<GeolocationPosition | null> {
  const geo = typeof navigator !== "undefined" ? navigator.geolocation : undefined;
  if (!geo) return Promise.resolve(null);
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(null), ms + 500);
    try {
      geo.getCurrentPosition(
        (p) => {
          clearTimeout(t);
          resolve(p);
        },
        () => {
          clearTimeout(t);
          resolve(null);
        },
        { enableHighAccuracy: true, timeout: ms, maximumAge: 60_000 },
      );
    } catch {
      clearTimeout(t);
      resolve(null);
    }
  });
}

/**
 * Where the scan happens: location services (recorded with source "phone", the contract's name
 * for the scanning device's own fix), else the default position in Settings (source "manual"),
 * else no position, and a warning (GPS-FIX then stays open).
 */
export async function locate(_run: Run, s: Settings | null, opts: { geoMs?: number } = {}): Promise<{ fix: GpsFix | null; note: string }> {
  const now = new Date().toISOString();
  const g = s?.commission.gps;
  const hasDefault = !!g && g.lat !== null && g.lon !== null;
  // Location services that never answer (the macOS desktop webview has no location prompt, so the
  // request just waits) cost the whole wait on every scan: short when Settings has a fallback.
  const pos = await geolocate(opts.geoMs ?? (hasDefault ? GEO_MS_WITH_DEFAULT : GEO_MS));
  if (pos) {
    const { latitude: lat, longitude: lon, accuracy } = pos.coords;
    return { fix: { lat, lon, accuracy_m: Number.isFinite(accuracy) ? accuracy : null, captured_at: new Date(pos.timestamp || Date.now()).toISOString(), source: "phone" }, note: "from location services" };
  }
  if (hasDefault && g && g.lat !== null && g.lon !== null)
    return { fix: { lat: g.lat, lon: g.lon, accuracy_m: null, captured_at: now, source: "manual" }, note: "the default position in Settings" };
  return { fix: null, note: "No position: location services are off and Settings has no default" };
}

function demoFix(): { fix: GpsFix | null; note: string } {
  const p = demo.sitePosition(null);
  return p
    ? { fix: { lat: p.lat, lon: p.lon, accuracy_m: null, captured_at: new Date().toISOString(), source: "manual" }, note: "the demo site's position" }
    : { fix: null, note: "No position in the demo" };
}

export function depsFor(mode: Mode, s: Settings | null, relay = mode === "live" && viaRelay(s)): Deps {
  return {
    transport: mode === "demo" ? demoTransport : liveTransport,
    // The demo never asks for location: the run is stamped with the demo site's position.
    locate: mode === "demo" ? async () => demoFix() : (run) => locate(run, s),
    operator: s?.commission.operator ?? null,
    device: device(),
    online: ONLINE_WAIT[mode],
    ...(relay ? { relay: RELAY_WAIT } : {}),
  };
}
