// A unit named only by its serial number (a lot's `case` / `for_serial` attrs): the chip opens it once
// the server knows the number; until then (or if it doesn't) the number reads as plain words.

import { useQuery, type Page } from "../../../omega/data";
import { explainCode } from "../../../ui/human";
import { EntityChip } from "../parts";

/** "X04R1-P3-SIM-0088/frame-kit" → "X04R1-P3-SIM-0088"; plain serials pass through. */
export const serialOfCase = (v: unknown): string | null => {
  if (typeof v !== "string" || !v.trim()) return null;
  return v.split("/")[0].trim() || null;
};

export function SerialNo({ no }: { no: string }) {
  const q = useQuery<Page<{ id: string; serial_no: string }>>("/serials", { serial_no: no, limit: 1 }, { types: ["serials"], maxAgeMs: 300_000 });
  const hit = q.data?.items?.[0];
  const short = explainCode(no)?.short;
  if (hit) return <EntityChip type="serial" id={hit.id} label={short ?? no} title={`${no} · open unit`} />;
  return <span title={no}>{short ?? no}</span>;
}
