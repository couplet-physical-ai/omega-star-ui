import type { Stage } from "./session";

export const STAGES: Stage[] = ["planned", "registered", "enrolled", "online", "commissioned"];
export const LABELS: Record<Stage, string> = {
  planned: "Ready to scan", registered: "Registered", enrolled: "EMS linked", online: "Online", commissioned: "Commissioned",
};
export const NEXT: Partial<Record<Stage, { title: string; detail: string }>> = {
  registered: { title: "Enroll in demo EMS", detail: "Create the simulated EMS identity and link it to this P3." },
  enrolled: { title: "Confirm demo connection", detail: "Record the simulated EMS handshake and online check." },
  online: { title: "Complete commissioning", detail: "Sign off the demo checklist and release this unit to operations." },
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function demoRoute(search: string): { session?: string; view: "display" | "controller" } | null {
  const q = new URLSearchParams(search);
  const session = q.get("p3demo");
  if (session !== "new" && (!session || !UUID.test(session))) return null;
  return { ...(session === "new" ? {} : { session }), view: q.get("view") === "controller" ? "controller" : "display" };
}

export function demoAppBase(origin: string, base: string, desktopServer?: string): string {
  if (desktopServer) return new URL("/app/", desktopServer).href;
  if (/^https?:\/\//.test(origin) && !origin.includes("tauri.localhost")) return origin + base;
  return "https://omegastar.exowatt.com/app/";
}

export function demoUrl(id: string, view: "display" | "controller", base = demoAppBase(location.origin, import.meta.env.BASE_URL)): string {
  const url = new URL(base);
  url.search = new URLSearchParams({ p3demo: id, view }).toString();
  url.hash = "";
  return url.href;
}

export function time(at: string): string {
  return new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}
