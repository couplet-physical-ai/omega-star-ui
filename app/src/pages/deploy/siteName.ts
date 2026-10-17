// A site as people call it, for the deployment pages (Timeline, Wiring & cables): the name without
// the producers' "(sim)" / "(simulated site prep)" / "(mideast-deployment-sim/X04R1)" tails (a
// SimBadge says that once), and the simulation it came from for the badge's tooltip.
// The name is the kit's siteName (one name per site on every page); the rest reads the sim tail.

import { isSimulated, scenarioOf, siteName as kitSiteName } from "../../ui/human";

export interface SiteLike {
  id?: string;
  code: string;
  name: string;
  status?: string;
  attrs?: unknown;
}

const TAIL = /^(.*?)\s*[([]\s*([^)\]]*)\s*[)\]]\s*$/;
const SIM_WORDS = /\bsim(?:ulated|ulation)?\b|-sim\b/i;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)+(?:\/[A-Za-z0-9-]+)?$/;

/** The scenario slug a site name carries in its tail ("… (mideast-deployment-sim/X04R1)"), if any. */
function tailSlug(name: string): string | null {
  const m = TAIL.exec(name);
  if (!m) return null;
  const inner = m[2].trim().replace(/^scenario\s+/i, "");
  return SLUG.test(inner) ? inner : null;
}

/**
 * A site as people call it: the kit's `siteName` (ui/human), so Sites, Timeline, Wiring, Transit, Unit
 * and the Overview give one site one name ("Middle East deployment site", "Austin Lighthouse - Nucleus").
 */
export function siteName(s: Pick<SiteLike, "code" | "name"> | null | undefined): string {
  if (!s) return "";
  const n = kitSiteName(s);
  return n ? n.charAt(0).toUpperCase() + n.slice(1) : s.code;
}

/** The simulation a site belongs to (for SimBadge's tooltip): the slug in its name first, then attrs.scenario. */
export function siteScenario(s: SiteLike | null | undefined): string | null {
  if (!s) return null;
  return tailSlug(s.name ?? "") ?? scenarioOf(s);
}

/** Made-up site: attrs, a sim code, or a "(sim…)" tail on the name. */
export function siteIsSim(s: SiteLike | null | undefined): boolean {
  if (!s) return false;
  return isSimulated(s) || SIM_WORDS.test(TAIL.exec(s.name ?? "")?.[2] ?? "");
}
