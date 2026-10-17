// Words every deployment page (Sites, Commission, Timeline, Unit, Wiring, Transit) says the same way:
// a unit's name where series mix, the two EMS states, a slot or plan position, and the note when a
// site's recorded status lags its units. Built on ui/human; the local parts are filed as kit requests
// in audit/requests.md and collapse into the kit's own helpers once it has them.

import { explainCode, term, unitName } from "../../ui/human";

/**
 * A unit's name that stays unique when series mix on one screen (a tab title, the Timeline's events): the
 * kit's `unitName(…, {distinct})`, "P3 #0001 · Live demo 2", "P3 #0001 · QR bench". Lists of one site's
 * units use the kit's `distinctUnitNames` instead (the tail only where two names collide).
 */
export function unitLabel(serialNo: string | null | undefined): string {
  if (!serialNo) return "";
  return unitName(serialNo, { distinct: true }) || serialNo;
}

/** The two EMS states, one pair of words on every deployment page (with a Term tooltip): the kit glossary's. */
export const EMS_TERMS = {
  enrolled: { name: "enrolled", label: term("enrolled")?.term ?? "Enrolled", def: term("enrolled")?.def ?? "The site's EMS has this unit on its list (an active EMS link)." },
  online: { name: "online_now", label: term("online_now")?.term ?? "Online now", def: term("online_now")?.def ?? "The site's EMS is reading this unit right now." },
} as const;

/** "Site still marked Planned": a site whose recorded status lags units already installed there. */
export function staleStageNote(status: string | null | undefined, installed: number): string | null {
  return status === "planned" && installed > 0 ? "Site still marked Planned" : null;
}

/**
 * A slot or plan position as the kit says it, without the site part: "Slot 6", "Block 0, row 0, spot 4".
 * One style on Sites, Commission, Timeline, Wiring and Unit (the kit owns the words and the numbering).
 */
export function slotWords(code: string | null | undefined): string | null {
  if (!code) return null;
  const tail = code.split("/").pop() ?? code;
  const grid = /(?:^|-)(B\d+-R\d+-C\d+)$/i.exec(tail)?.[1];
  const info = explainCode(grid ?? tail);
  if (info?.kind !== "position") return null;
  const short = info.short.replace(/\s*\(sim\)$/, "");
  return short.charAt(0).toUpperCase() + short.slice(1);
}
