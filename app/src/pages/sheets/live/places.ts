// Names before codes for the live sheets: a location's and a part's name in words (sim markers and
// leading codes stripped; the Simulated badge says it once), the run a sim code belongs to, and
// locations grouped by their top-level site for a name-first picker.

import type { Location, Part } from "../../../omega/data";
import { explainCode, isSimulated, shortenCodes } from "../../../ui/human";
import { unitSeries } from "../../../ui/human/helpers";

const SIM_PAREN = /\s*\((?:sim|simulated)\b[^)]*\)/gi;
const LEAD_CODE = /^[A-Z0-9]+(?:-[A-Z0-9]+){2,}\s+(?=[a-z])/;
const RUN = /^(X\d{2}R\d+|LIVE\d+|CWT\d+|QRS\d+|NEB\d+)-/;

const capital = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/** "(shipping, simulated)" → "(shipping)", "(simulated cable spec)" → "", "a -> b" → "a → b". */
export function cleanName(name: string): string {
  return name
    .replace(/\(([^)]*?),\s*simulated\)/gi, "($1)")
    .replace(SIM_PAREN, "")
    .replace(/\s*->\s*/g, " → ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/** The simulation run a code belongs to ("X04R1-MFG-SIM-ST-SHIP" → "X04R1"), else "". */
export const runOf = (code: string | null | undefined) => (code ? RUN.exec(code)?.[1] ?? "" : "");

/** A run code in words, the same as every page's unit names: LIVE0 → "Live demo 0", X04R1 → "Middle East". */
export const runWords = (run: string | null | undefined): string => (run ? unitSeries(`${run}-P3-SIM-0001`) || `Run ${run}` : "");

/** "Rack slot A8U", "Yard lane 1" (its site's code dropped; the picker groups by site), else the code. */
export function placeName(l: Pick<Location, "code" | "name"> | null | undefined, id = ""): string {
  if (!l) return id ? `Location #${id.slice(-6)}` : "Unknown location";
  const raw = l.name?.trim() ?? "";
  if (!raw) return explainCode(l.code)?.short ?? l.code;
  const trimmed = raw.replace(LEAD_CODE, "");
  return capital(cleanName(shortenCodes(trimmed))) || l.code;
}

/** A part's name in words: "Wiring harness kit" for "Wiring harness kit (sim)" (the badge says sim). */
export function partName(p: Pick<Part, "part_number" | "name"> | null | undefined): string {
  if (!p) return "Unknown part";
  // A sim kit's one name comes from its part number (the kit's PART_WORDS: "Controls + sensors kit"), so
  // Inbound, Inventory, ChangeWatch and the Overview say the same (R1 #35, requests.md c2-kit line 182).
  const known = explainCode(p.part_number);
  if (known?.kind === "part" && known.short && known.short !== p.part_number && / kit\b/i.test(known.short)) return known.short.replace(/ \(sim\)$/, "");
  const n = cleanName(shortenCodes(p.name ?? ""));
  return n || explainCode(p.part_number)?.short.replace(/ \(sim\)$/, "") || p.part_number;
}

/** "Austin warehouse" / "P3 line · Middle East": the top-level location a place sits in (the Sim badge says sim). */
export function rootOf(l: Location, byId: Map<string, Location>): Location {
  let cur = l;
  for (let i = 0; i < 12 && cur.parent_id; i++) {
    const up = byId.get(cur.parent_id);
    if (!up) break;
    cur = up;
  }
  return cur;
}

export function siteLabel(root: Location): string {
  const run = runOf(root.code);
  const name = capital(cleanName(root.name.replace(/\s*\([a-z-]+\)$/i, "")).replace(/^simulated\s+/i, "")) || root.code;
  return run && !name.includes(run) ? `${name} · ${runWords(run)}` : name;
}

export interface PlaceOption {
  id: string;
  name: string;
  code: string;
  group: string;
  sim: boolean;
  /** Lowercased name, code and group, for the picker's search. */
  text: string;
}

/** Every location, name-first, grouped by its top-level site (real sites first, then sims by run). */
export function placeOptions(locations: readonly Location[]): PlaceOption[] {
  const byId = new Map(locations.map((l) => [l.id, l]));
  const out = locations.map((l) => {
    const root = rootOf(l, byId);
    const group = root.id === l.id && !l.parent_id && !locations.some((k) => k.parent_id === l.id) ? "Other places" : siteLabel(root);
    const name = placeName(l);
    const sim = isSimulated({ code: l.code, name: l.name }) || !!runOf(l.code) || /simulated/i.test(l.name);
    return { id: l.id, name, code: l.code, group, sim, text: `${name}\u0001${l.code}\u0001${group}`.toLowerCase() };
  });
  return out.sort((a, b) => +a.sim - +b.sim || a.group.localeCompare(b.group, undefined, { numeric: true }) || a.name.localeCompare(b.name, undefined, { numeric: true }));
}

/** The unit a sim batch / serial code is for ("P3 #0094"), else "". */
export function unitOfCode(code: string | null | undefined): string {
  const info = code ? explainCode(code) : null;
  if (!info || (info.kind !== "lot" && info.kind !== "serial")) return "";
  const parts = info.short.split(" · ");
  return parts.length > 1 ? parts[parts.length - 1] : "";
}

/** "P3 #0006" when a serial code names a whole unit (not a part of one), else "". */
export function unitNameOf(code: string | null | undefined): string {
  const info = code ? explainCode(code) : null;
  return info?.kind === "serial" && /^[A-Z][\w-]* #\d+$/.test(info.short) ? info.short : "";
}
