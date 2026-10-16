// A Tuesday item's status, owner and due date: read-only words, or inline controls when
// Omegastar acts as you (delegated) and the item is a store node (tasks can't be patched here).

import { useState, type KeyboardEvent } from "react";
import { mirror } from "../../omega/data";
import { dueLabel, isoDay, STATUS_LABEL, STATUSES, statusLabel, statusTone, type TuesdayItem, type TuesdayItemPatch } from "../../omega/tuesday";

export interface ControlProps {
  item: TuesdayItem;
  /** Omit (or pass null) for read-only. */
  onPatch?: ((patch: TuesdayItemPatch) => void) | null;
  today?: Date;
}

const editable = (p: ControlProps) => !!p.onPatch && p.item.kind === "node" && p.item.state === "ok";

export function StatusControl(p: ControlProps) {
  const tone = statusTone(p.item.status);
  if (!editable(p)) return <span className={`pill ${tone}`}>{statusLabel(p.item.status)}</span>;
  return (
    <select
      className={`tu-status ${tone}`}
      aria-label="Status"
      value={p.item.status ?? ""}
      onChange={(e) => p.onPatch!({ status: e.target.value as TuesdayItemPatch["status"] })}
    >
      {!p.item.status && <option value="">No status</option>}
      {STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
    </select>
  );
}

export function DueControl(p: ControlProps) {
  const today = p.today ?? new Date();
  const overdue = !!p.item.end_date && p.item.status !== "done" && p.item.end_date.slice(0, 10) < isoDay(today);
  if (!editable(p)) return <span className={`tu-due${overdue ? " late" : ""}`}>{dueLabel(p.item.end_date, today)}</span>;
  return (
    <label className={`tu-due-edit${overdue ? " late" : ""}`} title="Due date">
      <span className="tu-due-text">{dueLabel(p.item.end_date, today)}</span>
      <input type="date" aria-label="Due date" value={p.item.end_date?.slice(0, 10) ?? ""} onChange={(e) => e.target.value && p.onPatch!({ end_date: e.target.value })} />
    </label>
  );
}

/** "Ada Lovelace" when the owner is a known person, else the email. */
export function ownerName(email: string | null | undefined): string {
  if (!email) return "Unassigned";
  const people = mirror.rows("people") as unknown as { email: string; name: string }[];
  return people.find((p) => p.email.toLowerCase() === email.toLowerCase())?.name || email;
}

export function OwnerControl(p: ControlProps) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  if (!editable(p)) return <span className="tu-owner">{ownerName(p.item.owner_email)}</span>;
  if (!editing)
    return (
      <button type="button" className="tu-owner tu-link" onClick={() => (setValue(p.item.owner_email ?? ""), setEditing(true))} title="Change owner">
        {ownerName(p.item.owner_email)}
      </button>
    );
  const commit = () => {
    setEditing(false);
    const v = value.trim();
    if (v && v !== p.item.owner_email) p.onPatch!({ owner_email: v });
  };
  const onKey = (e: KeyboardEvent) => (e.key === "Enter" ? commit() : e.key === "Escape" && setEditing(false));
  return (
    <>
      <input className="field tu-owner-input" type="email" aria-label="Owner email" list="tu-people" autoFocus value={value} onChange={(e) => setValue(e.target.value)} onBlur={commit} onKeyDown={onKey} />
      <PeopleList />
    </>
  );
}

/** Emails of the people Omegastar knows, for owner fields. */
export function PeopleList() {
  const people = mirror.rows("people") as unknown as { id: string; email: string; name: string; active: boolean }[];
  return (
    <datalist id="tu-people">
      {people.filter((x) => x.active !== false && x.email).map((x) => <option key={x.id} value={x.email}>{x.name}</option>)}
    </datalist>
  );
}
