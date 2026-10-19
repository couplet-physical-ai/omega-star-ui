// Tuesday words for people: board names without the "[I] " tag, relations as sentences, owners by
// name, and the human part of an entity label ("Run-on: … · X04R1-SP-DRAIN-01").

import { mirror } from "../../omega/data";
import { statusLabel } from "../../omega/tuesday";
import { kindWord, looksLikeCode, personName } from "../../ui/human";

/** "[I] Exowatt Foundry" → "Exowatt Foundry" (the tag marks internal boards; it isn't part of the name). */
export const boardName = (b: string | null | undefined) => (b ?? "").replace(/^\s*\[[^\]]*\]\s*/, "").trim();

/** "Not started", "In progress"…, or "Not set" for an item with no status. */
export const statusText = (s: string | null | undefined) => (s ? statusLabel(s) : "Not set");

/** A status's tone: in progress is moving (info), not a warning; blocked is bad; done is ok. */
const STATUS_TONE: Record<string, string> = { in_progress: "info", blocked: "bad", done: "ok" };
export const statusTone = (s: string | null | undefined) => STATUS_TONE[s ?? ""] ?? "";

const RELATION: Record<string, string> = { tracks: "Tracks", related: "Related to", blocks: "Blocks", caused_by: "Caused by" };

/** A record kind inside a sentence: "fault", "installed unit", "NCR" (acronyms keep their capitals). */
export function kindNoun(kind: string): string {
  const l = kindWord(kind).label;
  return /^[A-Z0-9]{2,}\b/.test(l) ? l : l.charAt(0).toLowerCase() + l.slice(1);
}

/** The relation in the link-picker: "Tracks this fault", "Related", "Blocks this fault", "Caused by this fault". */
export function relationChoice(relation: string, kind: string): string {
  if (relation === "related") return "Related";
  return `${RELATION[relation] ?? relation} this ${kindNoun(kind)}`;
}

/** On a card: "Tracks this fault" for the record itself, "Tracks" when it is linked through a member (a chip follows). */
export function relationLabel(relation: string, kind: string, self: boolean): string {
  if (!self) return RELATION[relation] ?? relation;
  return relation === "related" ? "Related" : relationChoice(relation, kind);
}

/** The human title out of "title · code" (the code alone when that is all there is). */
export function humanPart(label: string): string {
  const parts = label.split(" · ").map((p) => p.trim()).filter(Boolean);
  return parts.find((p) => !looksLikeCode(p)) ?? parts[0] ?? "";
}

const SIM_TAIL = /\s*\((?:sim|simulated|simulation)\b[^)]*\)\s*$/i;

/** A new task's title: "Fix: <title>" for faults and NCRs, else the record's title (no "(simulated …)" tail). */
export function newTaskTitle(kind: string, label: string): string {
  const title = humanPart(label).replace(SIM_TAIL, "") || humanPart(label);
  return kind === "fault" || kind === "ncr" ? `Fix: ${title}` : title;
}

interface PersonRow { id: string; email: string; name: string; active?: boolean }
export const people = () => (mirror.rows("people") as unknown as PersonRow[]).filter((p) => p.email);

/** "Ada Lovelace" for a known person, "Purchasing" for a role inbox, "Hypergoose (bot)", "Unassigned" for nobody. */
export function personLabel(email: string | null | undefined): string {
  if (!email) return "Unassigned";
  const hit = people().find((p) => p.email.toLowerCase() === email.toLowerCase());
  if (hit?.name) return hit.name;
  return personName(email);
}

/** An email from what was typed: an email as is, or a known person's exact name; null when neither. */
export function resolvePerson(text: string): string | null {
  const t = text.trim();
  if (!t) return null;
  if (t.includes("@")) return t;
  return people().find((p) => p.name.toLowerCase() === t.toLowerCase())?.email ?? null;
}

const flipped = (groups: string) => new Set(groups.split(",").filter(Boolean));

/** Toggle one key in a comma list (tab param `groups`: the groups flipped from their default open state). */
export function flipGroup(groups: string, key: string): string {
  const set = flipped(groups);
  if (set.has(key)) set.delete(key);
  else set.add(key);
  return [...set].join(",");
}
