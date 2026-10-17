// Who made a record, in a phrase for a lede: the simulation by name when a simulation wrote it
// ("the site prep simulation"), else the person or agent ("Felipe Arce").

import { describeActor, scenarioInfo, scenarioOf } from "../../../ui/human";
import { actorOf } from "../Activity";

/** "Site prep simulation" → "site prep simulation"; "Middle East …" and "Omega Star …" keep their capitals. */
export const lowerName = (s: string) => (/^[A-Z][a-z]+ [a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);

/** "the site prep simulation", "Felipe Arce", "Felipe Arce via Omega Star live demo", "" when nobody is recorded. */
export function madeBy(row: { person_id?: string | null; agent_id?: string | null }): string {
  const sc = scenarioInfo(scenarioOf(row));
  if (sc) return `the ${lowerName(sc.name)}`;
  const a = describeActor(actorOf(row.person_id, row.agent_id));
  if (a.primary === "System" || a.primary === "Omega Star") return "";
  const lead = a.kind === "sim" && /simulation$/i.test(a.primary) ? `the ${lowerName(a.primary)}` : a.primary;
  return a.via ? `${lead}, ${a.via}` : lead;
}
