// A Tuesday item's status, owner and due date: read-only words, or controls when Omega Star acts as
// you (delegated) and the item is a store node. Nothing writes until you choose or press Save.

import { useCallback, useState, type FocusEvent, type KeyboardEvent } from "react";
import { ChevronDown } from "lucide-react";
import { dueWords, STATUS_LABEL, STATUSES, type TuesdayActions, type TuesdayItem, type TuesdayItemPatch } from "../../omega/tuesday";
import { errorText, SavedNote } from "../../ui/human";
import { Menu } from "./Menu";
import { people, personLabel, resolvePerson, statusText, statusTone } from "./words";

export interface ControlProps {
  item: TuesdayItem;
  /** Omit (or pass null) for read-only. */
  onPatch?: ((patch: TuesdayItemPatch) => void) | null;
  today?: Date;
  /** Start in the editing form (opened from a menu); `onDone` when it closes either way. */
  autoEdit?: boolean;
  onDone?(): void;
}

const editable = (p: ControlProps) => !!p.onPatch && p.item.kind === "node" && p.item.state === "ok";

export function StatusControl(p: ControlProps) {
  const tone = statusTone(p.item.status);
  const text = statusText(p.item.status);
  if (!editable(p)) return <span className={`pill ${tone}`}>{text}</span>;
  const items = STATUSES.map((s) => ({ key: s, label: STATUS_LABEL[s], checked: p.item.status === s, onSelect: () => s !== p.item.status && p.onPatch!({ status: s }) }));
  return (
    <Menu label={`Status: ${text}`} buttonClass={`pill tu-status ${tone}`} items={items} button={<>{text}<ChevronDown size={12} aria-hidden /></>} />
  );
}

export function DueControl(p: ControlProps) {
  const today = p.today ?? new Date();
  const due = dueWords(p.item, today);
  const [editing, setOpen] = useState(!!p.autoEdit);
  const setEditing = (on: boolean) => (setOpen(on), !on && p.onDone?.());
  if (!editable(p)) return <span className={`tu-due${due.late ? " late" : ""}`}>{due.text}</span>;
  if (!editing) {
    return (
      <button type="button" className={`tu-due tu-link${due.late ? " late" : ""}`} aria-label={`Due date: ${due.text}. Change`} onClick={() => setEditing(true)}>
        {p.item.end_date ? due.text : "Set due date"}
      </button>
    );
  }
  return <DueForm value={p.item.end_date?.slice(0, 10) ?? ""} onSave={(v) => (setEditing(false), v && v !== p.item.end_date?.slice(0, 10) && p.onPatch!({ end_date: v }))} onCancel={() => setEditing(false)} />;
}

/** Blur outside the little form cancels it; Enter saves, Escape cancels. */
function useInlineForm(onCancel: () => void) {
  const onBlur = (e: FocusEvent<HTMLElement>) => !e.currentTarget.contains(e.relatedTarget as Node | null) && onCancel();
  const keys = (save: () => void) => (e: KeyboardEvent) => {
    if (e.key === "Enter") (e.preventDefault(), save());
    else if (e.key === "Escape") (e.preventDefault(), onCancel());
  };
  return { onBlur, keys };
}

function DueForm({ value, onSave, onCancel }: { value: string; onSave(v: string): void; onCancel(): void }) {
  const [v, setV] = useState(value);
  const f = useInlineForm(onCancel);
  return (
    <span className="tu-inline-form" onBlur={f.onBlur} onKeyDown={f.keys(() => onSave(v))}>
      <input className="field" type="date" aria-label="Due date" autoFocus value={v} onChange={(e) => setV(e.target.value)} />
      <button type="button" className="btn" disabled={!v} onClick={() => onSave(v)}>Save</button>
      <button type="button" className="btn ghost" onClick={onCancel}>Cancel</button>
    </span>
  );
}

/** "Ada Lovelace" when the owner is a known person, "Purchasing" for a role inbox, else "Unassigned". */
export const ownerName = personLabel;

export function OwnerControl(p: ControlProps) {
  const [editing, setOpen] = useState(!!p.autoEdit);
  const setEditing = (on: boolean) => (setOpen(on), !on && p.onDone?.());
  if (!editable(p)) return <span className="tu-owner">{personLabel(p.item.owner_email)}</span>;
  if (!editing) {
    return (
      <button type="button" className="tu-owner tu-link" aria-label={`Owner: ${personLabel(p.item.owner_email)}. Change`} onClick={() => setEditing(true)}>
        {personLabel(p.item.owner_email)}
      </button>
    );
  }
  const save = (email: string) => (setEditing(false), email !== p.item.owner_email && p.onPatch!({ owner_email: email }));
  return <OwnerForm initial={p.item.owner_email ? personLabel(p.item.owner_email) : ""} onSave={save} onCancel={() => setEditing(false)} />;
}

function OwnerForm({ initial, onSave, onCancel }: { initial: string; onSave(email: string): void; onCancel(): void }) {
  const [v, setV] = useState(initial);
  const [bad, setBad] = useState(false);
  const f = useInlineForm(onCancel);
  const save = () => {
    const email = resolvePerson(v);
    if (email) onSave(email);
    else setBad(true);
  };
  return (
    <span className="tu-inline-form" onBlur={f.onBlur} onKeyDown={f.keys(save)}>
      <input className="field tu-owner-input" aria-label="Owner" aria-invalid={bad} list="tu-people" placeholder="Name or email" autoFocus value={v} onChange={(e) => (setV(e.target.value), setBad(false))} />
      <PeopleList />
      <button type="button" className="btn" onClick={save}>Save</button>
      <button type="button" className="btn ghost" onClick={onCancel}>Cancel</button>
      {bad && <span className="tu-field-error" role="alert">Pick someone from the list, or type an email.</span>}
    </span>
  );
}

/** The people Omega Star knows, by name (the email beside it), you first, for owner fields. */
export function PeopleList({ me }: { me?: string | null }) {
  const mine = (x: { email: string }) => !!me && x.email.toLowerCase() === me.toLowerCase();
  const list = people().filter((x) => x.active !== false).sort((a, b) => Number(mine(b)) - Number(mine(a)) || a.name.localeCompare(b.name));
  return (
    <datalist id="tu-people">
      {list.map((x) => <option key={x.id} value={x.name || x.email}>{mine(x) ? `You · ${x.email}` : x.name ? x.email : ""}</option>)}
    </datalist>
  );
}

/** What happened to the last edit of one item: "Saved · Undo", or the error next to it. */
/** The kit's "Retry." lead; the note's own Try again button already says it. */
const RETRY_LEAD = /^Retry(?: in a moment)?\.\s*/;

export type EditNote = { kind: "saved"; text: string; undo?: TuesdayItemPatch } | { kind: "error"; title: string; fix: string; patch: TuesdayItemPatch };

const without = <T,>(m: Record<number, T>, id: number) => {
  const { [id]: _, ...rest } = m;
  return rest;
};

/** The values a patch replaces, so Undo can put them back (a date can't be cleared, so no Undo then). */
function previous(item: TuesdayItem, p: TuesdayItemPatch): TuesdayItemPatch | undefined {
  if (p.status) return item.status ? { status: item.status as TuesdayItemPatch["status"] } : undefined;
  if (p.owner_email) return item.owner_email ? { owner_email: item.owner_email } : undefined;
  return p.end_date && item.end_date ? { end_date: item.end_date.slice(0, 10) } : undefined;
}

export interface Overlay {
  apply(id: number, p: TuesdayItemPatch): void;
  drop(id: number): void;
}

/** "Status: Done", "Due: Oct 30", "Owner: Ada Lovelace". */
function changeWords(p: TuesdayItemPatch): string {
  if (p.status) return `Status: ${STATUS_LABEL[p.status] ?? p.status}`;
  if (p.owner_email) return `Owner: ${personLabel(p.owner_email)}`;
  return `Due: ${dueWords({ end_date: p.end_date ?? null, status: null }, new Date()).text}`;
}

/** Item edits with a note per item: shown at once, "Saved · Undo" when Tuesday agrees, the error beside the item when not. */
export function useItemEdits(actions: TuesdayActions | null, overlay?: Overlay) {
  const [notes, setNotes] = useState<Record<number, EditNote>>({});
  const [last, setLast] = useState<{ item: TuesdayItem; at: number } | null>(null);
  const clear = useCallback((id: number) => setNotes((n) => without(n, id)), []);
  const run = (item: TuesdayItem, p: TuesdayItemPatch, undo: TuesdayItemPatch | undefined, text: string) => {
    if (!actions) return;
    overlay?.apply(item.id, p);
    clear(item.id);
    actions.patchItem(item.id, p).then(
      () => {
        setNotes((n) => ({ ...n, [item.id]: { kind: "saved", text: `${text} · ${changeWords(p)}`, undo } }));
        setLast({ item, at: Date.now() });
      },
      (e: unknown) => {
        overlay?.drop(item.id);
        actions.clearError();
        const w = errorText(e, { what: "this task", writing: true });
        setNotes((n) => ({ ...n, [item.id]: { kind: "error", title: `Couldn't save the change: ${w.title.charAt(0).toLowerCase()}${w.title.slice(1)}`, fix: w.fix.replace(RETRY_LEAD, ""), patch: p } }));
      },
    );
  };
  const patch = actions ? (item: TuesdayItem, p: TuesdayItemPatch) => run(item, p, previous(item, p), "Saved") : null;
  const undo = (item: TuesdayItem, p: TuesdayItemPatch) => run(item, p, undefined, "Undone");
  return { notes, patch, undo, clear, last };
}

interface NoteProps {
  item: TuesdayItem;
  note: EditNote | undefined;
  edits: ReturnType<typeof useItemEdits>;
  /** Errors only (the saved note is shown elsewhere, e.g. above a list the item may leave). */
  errorsOnly?: boolean;
  /** Prefix for the saved note, e.g. the task title when it isn't beside it. */
  prefix?: string;
}

/** The note under an item after an edit. */
export function EditNoteLine({ item, note, edits, errorsOnly, prefix }: NoteProps) {
  const id = item.id;
  const clear = edits.clear;
  const done = useCallback(() => clear(id), [clear, id]);
  if (!note || (errorsOnly && note.kind === "saved")) return null;
  if (note.kind === "saved") {
    const undo = note.undo;
    return <SavedNote className="tu-edit-note" text={`${prefix ?? ""}${note.text}`} onUndo={undo ? () => edits.undo(item, undo) : undefined} onDone={done} />;
  }
  return (
    <div className="tu-row-error" role="alert">
      <span><strong>{note.title}.</strong> {note.fix}</span>
      <button type="button" className="btn ghost" onClick={() => edits.patch?.(item, note.patch)}>Try again</button>
      <button type="button" className="btn ghost" onClick={() => edits.clear(item.id)}>Dismiss</button>
    </div>
  );
}
