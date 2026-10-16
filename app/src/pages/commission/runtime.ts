// What the Commission and Sites pages need from the machine: which mode they run in (demo or
// live, from Settings › Connections), the transport for that mode, where the scan happens, and
// who/what is scanning.

import { isDesktop } from "../../omega";
import { devProxy, request } from "../../omega/connect";
import { isWebDeploy } from "../../omega/platform";
import { hasOmegastarKey, type Settings } from "../../omega/settings";
import type { GpsFix, ScanInfo } from "./contract";
import { demo, demoTransport } from "./demo";
import { ONLINE_WAIT, RELAY_WAIT, type Deps, type Mode, type Run, type Transport } from "./flow";

export const APP = "omega-star/0.1.0";

export const liveTransport: Transport = { mode: "live", call: request };

/**
 * A browser reaches Omegastar (the hosted app's session, or the dev proxy) but never the site EMS:
 * there the site relay enrolls a scanned unit and the page waits on Omegastar for it.
 */
export const viaRelay = (): boolean => !isDesktop && (isWebDeploy || !!devProxy()?.omegastar);

/** Is everything the live flow needs set up? Lists what's missing. */
export function liveGaps(s: Settings | null): string[] {
  if (viaRelay()) return [];
  if (!s) return ["settings"];
  const gaps: string[] = [];
  if (!isDesktop) gaps.push("the desktop app");
  if (!s.omegastar.url) gaps.push("Omegastar URL");
  if (!hasOmegastarKey(s)) gaps.push("Omegastar sign-in or key");
  if (!s.siteEms.url) gaps.push("site-EMS URL");
  if (s.siteEms.auth === "password") {
    if (!s.siteEms.email) gaps.push("site login email");
    if (!s.secrets.siteEmsPassword) gaps.push("site password");
  } else if (!s.secrets.siteEmsApiKey) gaps.push("site API key");
  return gaps;
}

/** demo or live, from Settings › Connections › Mode (auto: live once it's all set up). */
export function effectiveMode(s: Settings | null): Mode {
  const m = s?.commission.mode ?? "auto";
  if (m === "demo" || m === "live") return m;
  return liveGaps(s).length === 0 ? "live" : "demo";
}

export const transportFor = (mode: Mode): Transport => (mode === "demo" ? demoTransport : liveTransport);

const DEVICE_KEY = "omega.commission.device";
/** A touch screen in a browser (an iPad or phone at the unit) records as a phone; everything else as a desktop. */
export const deviceKind = (): "phone" | "desktop" =>
  !isDesktop && typeof navigator !== "undefined" && navigator.maxTouchPoints > 1 ? "phone" : "desktop";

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
 * else, in demo mode, near the demo site. Live with neither: no position, and a warning.
 */
export async function locate(run: Run, s: Settings | null, opts: { geoMs?: number } = {}): Promise<{ fix: GpsFix | null; note: string }> {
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
  if (run.mode === "demo") {
    const site = demo.sitePosition(run.resolved?.deployment.omegastar_site_id ?? null);
    if (site) {
      // A few metres off the site's centre, as a phone on the pad would read.
      const lat = +(site.lat + 0.00006).toFixed(6), lon = +(site.lon + 0.00011).toFixed(6);
      return { fix: { lat, lon, accuracy_m: 6.5, captured_at: now, source: "manual" }, note: "demo position on the site" };
    }
  }
  return { fix: null, note: "No position: location services are off and Settings has no default" };
}

export function depsFor(mode: Mode, s: Settings | null, relay = mode === "live" && viaRelay()): Deps {
  return {
    transport: transportFor(mode),
    locate: (run) => locate(run, s),
    operator: s?.commission.operator ?? null,
    device: device(),
    online: ONLINE_WAIT[mode],
    ...(relay ? { relay: RELAY_WAIT } : {}),
  };
}
