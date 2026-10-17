// Small live labels for ids the mirror may not hold: lots (only active ones are mirrored),
// serials (never mirrored) and who did something (people / agents).

import { useQuery, useRow, type Lot, type Serial } from "../../../omega/data";
import { Code, Who as HumanWho, type ActorInput } from "../../../ui/human";
import { unitNameOf, unitOfCode } from "./places";

export { unitOfCode };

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

function CodeLabel({ code, noun }: { code: string; noun: string }) {
  const unit = unitOfCode(code);
  const self = noun === "Unit" ? unitNameOf(code) : "";
  return (
    <span className="lt-track">
      <span className="lt-track-what">{self || (unit ? `${noun} for ${unit}` : noun)}</span>
      <Code value={code} truncate="middle" />
    </span>
  );
}

/** "Batch for P3 #0094 [X04R1-…-005E-00A1]": a stock level's tracking, words first, the code as a chip. */
export function TrackingLabel({ lotId, serialId }: { lotId: string | null; serialId: string | null }) {
  const lot = useRow("lots", lotId);
  const lq = useQuery<Lot>(lotId && !lot ? `/lots/${lotId}` : null, undefined, { maxAgeMs: 600_000 });
  const sq = useQuery<Serial>(serialId ? `/serials/${serialId}` : null, undefined, { maxAgeMs: 600_000 });
  if (serialId) return sq.data?.serial_no ? <CodeLabel code={sq.data.serial_no} noun="Unit" /> : <span className="muted">Unit</span>;
  const code = lot?.lot_code ?? lq.data?.lot_code;
  if (lotId) return code ? <CodeLabel code={code} noun="Batch" /> : <span className="muted">Batch</span>;
  return <span className="muted">Not tracked by batch</span>;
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

/** The actor an audit row's ids name, as the human layer reads it ("Manufacturing simulation · for Ada"). */
export function useActor(personId: string | null, agentId?: string | null): ActorInput | null {
  const person = useRow("people", personId);
  const agent = useRow("agents", agentId ?? null);
  const personText = personLabel(person) ?? null;
  if (agent) return { kind: "agent", name: agent.name, onBehalfOf: personText, agentKind: agent.kind };
  if (personText) return { kind: "person", name: personText };
  return null;
}

/** Who did it, with an avatar: the kit's Who over audit ids (nothing when neither id resolves). */
export function ActorWho({ personId, agentId, compact }: { personId: string | null; agentId?: string | null; compact?: boolean }) {
  const actor = useActor(personId, agentId);
  return actor ? <HumanWho actor={actor} compact={compact} /> : null;
}
