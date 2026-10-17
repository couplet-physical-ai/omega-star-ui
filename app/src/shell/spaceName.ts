// One name per space (S22/S78). The catalog's `name` is the full name; where room is tight (the
// narrow bar, the chips' tooltips) the shell uses the plain short form below — "Procurement", not
// "Procure" — until spaces.json carries these names itself (requested in audit/requests.md).

import type { Space } from "../omega";

const SHORT: Record<string, string> = {
  procurement: "Procurement",
  manufacturing: "Manufacturing",
  rnd: "R&D",
  deployment: "Deployment",
  operations: "Operations",
  dodo: "Simulations",
};

/** `{full, short}`: the space's own name, and a short one that is still a word, not a verb. */
export function spaceName(sp: Pick<Space, "id" | "name">): { full: string; short: string } {
  const short = SHORT[sp.id];
  // A space someone renamed keeps their name everywhere.
  const renamed = short && !CATALOG_NAMES.has(sp.name);
  return { full: sp.name, short: renamed || !short ? sp.name : short };
}

const CATALOG_NAMES = new Set(["Procurement & Inventory", "Manufacturing", "R&D", "Deployment & Commissioning", "Continued Ops", "Simulations", ...Object.values(SHORT)]);
