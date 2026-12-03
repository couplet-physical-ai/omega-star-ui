export const DEMO_STORAGE_KEY = "omega-star.demo.v1";

/** Storage access is guarded so tests, SSR and privacy-restricted browser contexts stay safe. */
export function isDemoMode(): boolean {
  try {
    return typeof localStorage !== "undefined" && localStorage.getItem(DEMO_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function persistDemoMode(enabled: boolean): void {
  try {
    if (enabled) localStorage.setItem(DEMO_STORAGE_KEY, "1");
    else localStorage.removeItem(DEMO_STORAGE_KEY);
  } catch {
    // The rest of the demo is still isolated in memory for this page lifetime.
  }
}
