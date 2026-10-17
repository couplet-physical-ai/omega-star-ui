// Links from the journey to the records it names: a unit, a lot, a site, a part. Built on the entity nav
// (the same context entity pages use), so a click reuses the record's open tab or opens a child tab.

import type { ReactNode } from "react";
import { Code } from "../../../ui/human";
import type { EntityType } from "../kinds";
import { useEntityNav } from "../parts";

/** Text that opens a record; plain text when the id is unknown. */
export function RecordLink({ type, id, children, title, className }: { type: EntityType; id: string | null | undefined; children: ReactNode; title?: string; className?: string }) {
  const nav = useEntityNav();
  if (!id) return <span className={className}>{children}</span>;
  return (
    <button type="button" className={`jr-link${className ? ` ${className}` : ""}`} onClick={() => nav.open(type, id)} title={title}>
      {children}
    </button>
  );
}

/** The last two dash parts of a lot code: "X04R1-E280-6894-0001-00A2" → "0001-00A2" (the whole code on hover and in the copy). */
export const lotTail = (code: string) => code.split("-").slice(-2).join("-");

/** A lot as a small chip that opens it: "Lot 0001-00A2"; the full code in the tooltip. */
export function LotChip({ id, code }: { id?: string | null; code: string }) {
  return (
    <RecordLink type="lot" id={id} title={`Lot ${code} · open the lot`} className="jr-chip">
      Lot {lotTail(code)}
    </RecordLink>
  );
}

/** A code with no record to open (bill of lading, EMS id): the kit's chip, copy on click. */
export const CodeChip = ({ value, short }: { value: string | null | undefined; short?: boolean }) => (value ? <Code value={value} short={short} truncate="middle" /> : null);
