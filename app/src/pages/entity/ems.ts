// The EMS console for a site (or for the site an EMS-linked serial reports under). Omegastar
// and EMS sit side by side; this only opens EMS's own page.

import { mirror, type EmsLink, type Row } from "../../omega/data";
import type { EntityType } from "./kinds";

export const EMS_CONSOLE = "https://cloud-ems.dev.example.internal/site-console";

/** A site's EMS console (live, through cloud-EMS's tunnel), or null without an EMS site id. */
export const consoleUrl = (emsSiteId: string | null | undefined) => (emsSiteId ? `${EMS_CONSOLE}/${encodeURIComponent(emsSiteId)}/` : null);

function linkedSite(serialId: unknown): string | null {
  const links = mirror.rows("ems_links") as unknown as EmsLink[];
  return links.find((l) => l.serial_id === serialId && l.active)?.ems_site_id ?? null;
}

export function emsUrlOf(type: EntityType, row: Row): string | null {
  const r = row as unknown as Record<string, unknown>;
  if (type === "site") return consoleUrl(r.ems_site_id as string | null);
  if (type === "serial") return consoleUrl(linkedSite(r.id));
  if (type === "commissioning" || type === "installed_asset") return consoleUrl(linkedSite(r.serial_id));
  return null;
}
