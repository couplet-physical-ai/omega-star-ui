// The record's human title and code chip: the type module's title, else the kit's humanTitle with the
// part name / serial number the mirror knows, else a typed placeholder. Never a UUID.

import { mirror, type Row } from "../../../omega/data";
import { codeOf, displayName, humanTitle, type TitleContext } from "../../../ui/human";
import { describe, ENTITIES, type EntityType } from "../kinds";
import type { TypeModule } from "../sections/types";
import { siteTitle } from "../records/text";

type AnyRow = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v : "");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-/i;

/** Part name (lots, serials, revisions, work orders) for humanTitle. */
export function titleContext(type: EntityType, row: Row, serialNo?: string | null): TitleContext {
  const r = row as unknown as AnyRow;
  const revPart = (mirror.row("part_revisions", str(r.part_revision_id) || null) as { part_id?: string } | null)?.part_id;
  const partId = str(r.part_id) || (type === "work_order" ? revPart : "") || "";
  const partName = str((mirror.row("parts", partId || null) as { name?: string } | null)?.name) || null;
  return { partName, serialNo: serialNo ?? null };
}

/** The chip's code: the kit's, else the type's own (skipping placeholders like "Fault"). */
export function recordCode(type: EntityType, row: Row): string | null {
  const c = codeOf(type, row as unknown as AnyRow) || describe(type, row).code;
  return c && c !== ENTITIES[type].label && !UUID.test(c) ? c : null;
}

const SIM_TAIL = /\s*\((?:sim|simulated)\b[^)]*\)/gi;
const REV = /\s*\brev\s+(\S+)/i;

/** A revision people can say: a content-hash revision by its first six hex ("SIM-BOS-368aa539…-0" → "368aa5"), else as given. */
export function revWords(rev: string): string {
  // Seven or more hex (or six and an ellipsis) with a digit among them: "SIM-b1e0b763" → "b1e0b7".
  const h = rev.match(/(?:^|[^0-9a-z])([0-9a-f]{6})([0-9a-f]*)(…)?/i);
  return h && (h[2].length > 0 || h[3]) && /\d/.test(h[1] + h[2]) ? h[1].toLowerCase() : rev;
}

/**
 * A title people read: no "(simulated …)" anywhere (the badge says it), a hash revision as "rev 368aa5", and a
 * leading site code as its name: "X04R1-SITE-SIM-MIDEAST-01 balance-of-system kit (simulated) rev SIM-BOS-368aa5…-0"
 * → "Balance-of-system kit for Middle East 01 · rev 368aa5".
 */
export function humanizeTitle(t: string): string {
  const plain = t.replace(SIM_TAIL, "").trim();
  // A hash revision moves to the end, after the name the kit reads ("… kit for Middle East 01 site · rev 368aa5").
  const rev = plain.match(REV);
  const hashed = rev && revWords(rev[1]) !== rev[1];
  const s = (hashed ? plain.replace(REV, "") : plain).replace(/\s+·\s+·/g, " ·").trim();
  const name = displayName(s) || s;
  return hashed ? `${name} · rev ${revWords(rev[1])}` : name;
}

export function recordTitle(type: EntityType, row: Row, mod: Pick<TypeModule, "title">, ctx: TitleContext): string {
  const own = mod.title?.(row);
  if (own) return humanizeTitle(own);
  const t = humanTitle(type, row as unknown as AnyRow, ctx);
  if (t && !UUID.test(t)) return humanizeTitle(t);
  const d = describe(type, row);
  return humanizeTitle(d.title || d.code || `Unnamed ${ENTITIES[type].label.toLowerCase()}`);
}

/**
 * A tab title for a record the mirror already holds ("Frame + brackets kit for P3 #0088"), without
 * rendering its page; null when it isn't mirrored (serials, documents) — the page sets it on load.
 */
export function mirroredTitle(type: EntityType, id: string): string | null {
  const table = ENTITIES[type]?.mirror;
  if (!table) return null;
  const row = mirror.row(table as never, id) as Row | null;
  if (!row) return null;
  // A site reads the same on a chip as on its own page ("Omega Star live demo site").
  const t = recordTitle(type, row, type === "site" ? { title: (r) => siteTitle((r as { name?: string }).name) || null } : {}, titleContext(type, row));
  return t && !t.startsWith("Unnamed ") ? t : null;
}
