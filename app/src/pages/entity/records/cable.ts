// A cable run in words: "Unit C5 trench tap → Hive 1 power cable", where it is ("Block 0 · Row 0 · Unit C5"),
// and its lifecycle. Ends come from the mirror's functional locations (the Wiring page's names); a run the
// mirror doesn't know reads from its code: `run:unit:bx0:by0:r0:c5:Hive-1:power`.

import { mirror, type FunctionalLocation } from "../../../omega/data";
import { CLASS_LABEL, LIFECYCLE, type RawConnection, type RawFl } from "../../wiring/data";
import { nameOf } from "../../wiring/graph";

export interface RunCode {
  block: string;
  row: number;
  col: number;
  /** "Hive-1", "PCU", "TES": the far end in the run's own words. */
  end: string;
  /** "power", "control", "data", "ground". */
  purpose: string;
}

const RUN = /^run:unit:bx(\d+):by(\d+):r(\d+):c(\d+):([^:]+):([a-z_]+)$/i;

/** The parts of a design run code, or null when it isn't one. */
export function parseRunCode(code: string | null | undefined): RunCode | null {
  const m = RUN.exec((code ?? "").trim());
  if (!m) return null;
  return { block: `${m[1]}${m[2]}`, row: Number(m[3]), col: Number(m[4]), end: m[5], purpose: m[6].toLowerCase() };
}

/** "Hive-1" → "Hive 1", "PCU" → "PCU", "tap" → "trench tap". */
export const endWord = (e: string) => (/^tap$/i.test(e) ? "trench tap" : e.replace(/[-_]+/g, " ").replace(/^hive\b/i, "Hive"));

/** "Block 00 · Row 0 · Unit 5": the same words as the site's unit table (`positionWords`). */
export const runPlace = (r: RunCode) => `Block ${r.block} · Row ${r.row} · Unit ${r.col}`;

/** "LV power", "DC power", "control" in a sentence ("Control" capitalised only at the start). */
export function classWord(cls: string | null | undefined): string {
  const w = CLASS_LABEL[cls ?? ""] ?? (cls ?? "").replace(/_/g, " ");
  return /^[A-Z]{2}\b/.test(w) ? w : w.toLowerCase();
}

/** An end's name from the mirror ("Unit C5 · Hive 1"), or "" when the mirror doesn't have it. */
export function endName(id: string | null | undefined): string {
  const fl = mirror.row("functional_locations", id ?? null) as FunctionalLocation | null;
  if (!fl) return "";
  const byId = new Map<string, RawFl>();
  for (let cur: FunctionalLocation | null = fl, i = 0; cur && i < 8; i++) {
    byId.set(cur.id, cur);
    cur = mirror.row("functional_locations", cur.parent_id) as FunctionalLocation | null;
  }
  return nameOf(fl, byId);
}

/** Drop the unit both ends share: "Unit C5 · PCU" → "PCU" when the other end is in Unit C5 too. */
function shared(a: string, b: string): [string, string, string] {
  const [ua, ra] = a.split(" · ");
  const [ub, rb] = b.split(" · ");
  return ra && rb && ua === ub ? [ra, rb, ua] : [a, b, ""];
}

export interface RunWords {
  /** "PCU → Hive 1 power cable" */
  title: string;
  /** "Unit C5" / "Block 0 · Row 0 · Unit C5", or "" */
  place: string;
  from: string;
  to: string;
}

const PURPOSE: Record<string, string> = { power: "power", control: "control", data: "data", ground: "ground", fibre: "fibre" };

/** Title, place and end names of a run, from its two ends (mirror) or its code. */
type RunInput = Pick<RawConnection, "code" | "cable_class" | "from_functional_location_id" | "to_functional_location_id" | "from_port" | "to_port">;

/** The two ends in words and where the run is; a unit both ends share moves into the place. */
function runEnds(r: RunInput, code: RunCode | null): Omit<RunWords, "title"> {
  const from = endName(r.from_functional_location_id);
  const to = endName(r.to_functional_location_id);
  const place = code ? runPlace(code) : "";
  if (from && to) {
    const [a, b, unit] = shared(from, to);
    return { from: a, to: b, place: unit && !place ? unit : place };
  }
  if (!code) return { from, to, place };
  return { from: from || `Unit ${code.col} ${endWord(r.from_port || "tap")}`, to: to || endWord(code.end), place };
}

/** Title, place and end names of a run, from its two ends (mirror) or its code. */
export function runWords(r: RunInput): RunWords {
  const code = parseRunCode(r.code);
  const ends = runEnds(r, code);
  const what = (code && PURPOSE[code.purpose]) || classWord(r.cable_class);
  const title = ends.from && ends.to ? `${cap(ends.from)} → ${ends.to} ${what} cable` : `${cap(what)} cable run`;
  return { title, ...ends };
}

const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/** Where the run is in its lifecycle: index into planned → pulled → terminated → tested (-1: removed or unknown). */
export const stageOf = (status: string | null | undefined) => (LIFECYCLE as readonly string[]).indexOf(status ?? "");

/** What to record next on a run, in words, or null when it's tested or removed. */
export function nextRunStep(status: string | null | undefined): { verb: string; detail: string } | null {
  switch (status) {
    case "planned":
      return { verb: "Mark it pulled", detail: "once the cable is in the trench." };
    case "pulled":
      return { verb: "Mark it connected", detail: "once both ends are terminated." };
    case "terminated":
      return { verb: "Record its test", detail: "and attach the test file." };
    default:
      return null;
  }
}
