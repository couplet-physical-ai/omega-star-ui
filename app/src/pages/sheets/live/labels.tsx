// Small live labels for ids the mirror may not hold: lots (only active ones are mirrored),
// serials (never mirrored) and who did something (people / agents).

import { useQuery, useRow, type Lot, type Serial } from "../../../omega/data";

const short = (id: string) => `#${id.slice(-6)}`;

/** A lot's code: from the mirror, else fetched once (old lots leave the mirror after 30 days). */
export function LotCode({ id }: { id: string }) {
  const lot = useRow("lots", id);
  const q = useQuery<Lot>(lot ? null : `/lots/${id}`, undefined, { maxAgeMs: 600_000 });
  return <>{lot?.lot_code ?? q.data?.lot_code ?? short(id)}</>;
}

/** A serial number (serials are queried, not mirrored). */
export function SerialNo({ id }: { id: string }) {
  const q = useQuery<Serial>(`/serials/${id}`, undefined, { maxAgeMs: 600_000 });
  return <>{q.data?.serial_no ?? short(id)}</>;
}

/** "Lot LOT-…" / "Serial SN-…" for a stock level's tracking. */
export function Tracking({ lotId, serialId }: { lotId: string | null; serialId: string | null }) {
  if (serialId)
    return (
      <span className="mono">
        <SerialNo id={serialId} />
      </span>
    );
  if (lotId)
    return (
      <span className="mono">
        <LotCode id={lotId} />
      </span>
    );
  return <span className="muted">untracked</span>;
}

/** A person's name, else their email's local part (some rows only have the email). */
const personLabel = (p: { name?: string | null; email?: string | null } | null | undefined) => p?.name || p?.email?.split("@")[0] || undefined;

/** A person's name, or an agent's (the person wins when both are set). */
export function Who({ personId, agentId }: { personId: string | null; agentId?: string | null }) {
  const person = personLabel(useRow("people", personId));
  const agent = useRow("agents", agentId)?.name;
  const names = [agent, person].filter(Boolean).join(" for ");
  if (names) return <>{names}</>;
  const id = personId || agentId;
  return <span className="muted">{id ? short(id) : "—"}</span>;
}
