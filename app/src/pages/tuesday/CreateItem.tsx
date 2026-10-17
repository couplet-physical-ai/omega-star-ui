// "New task": create a Tuesday task linked (relation `tracks`) to this record, in the board and
// list the person picks (D3; the last choice is remembered per user). Every field is labelled.

import { useMemo, useState, type FormEvent } from "react";
import { OsError, useOsStatus } from "../../omega/data";
import {
  lastGroup, rememberGroup, STATUS_LABEL, STATUSES, useTuesdayBoards, type GroupChoice, type TuesdayActions, type TuesdayBoards,
  type TuesdayStatusValue,
} from "../../omega/tuesday";
import { errorText } from "../../ui/human";
import { PeopleList } from "./ItemControls";
import { boardName, personLabel, resolvePerson } from "./words";

/** The group to preselect: last used (if still writable), the server default, else the first. */
export function initialGroup(boards: TuesdayBoards | undefined, last: GroupChoice | null): GroupChoice | null {
  const all = (boards?.items ?? []).flatMap((b) => b.groups.map((g) => ({ board_id: b.id, group_id: g.id })));
  const has = (id: number | null | undefined) => all.find((c) => c.group_id === id) ?? null;
  return has(last?.group_id) ?? has(boards?.default_group_id) ?? all[0] ?? null;
}

interface Props {
  defaultTitle: string;
  actions: TuesdayActions;
  onDone(): void;
}

function useCreateForm(defaultTitle: string, actions: TuesdayActions, onDone: () => void) {
  const me = useOsStatus().account?.email ?? null;
  const boards = useTuesdayBoards();
  const [title, setTitle] = useState(defaultTitle);
  const [owner, setOwner] = useState(me ? personLabel(me) : "");
  const [due, setDue] = useState("");
  const [status, setStatus] = useState<TuesdayStatusValue>("not_started");
  const [picked, setPicked] = useState<GroupChoice | null>(null);
  const [error, setError] = useState<{ field?: "owner"; text: string } | null>(null);
  const choice = useMemo(() => picked ?? initialGroup(boards.data, lastGroup(me)), [picked, boards.data, me]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!choice || !title.trim()) return;
    const email = owner.trim() ? resolvePerson(owner) : null;
    if (owner.trim() && !email) return setError({ field: "owner", text: "Pick someone from the list, or type an email." });
    setError(null);
    rememberGroup(me, choice);
    const body = { title: title.trim(), group_id: choice.group_id, status, owner_email: email ?? undefined, end_date: due || undefined };
    actions.createItem(body).then(onDone, (err: unknown) => {
      actions.clearError();
      const w = errorText(err, { writing: true });
      setError({ text: `Couldn't create the task: ${w.title.toLowerCase()}. ${w.fix}` });
    });
  };
  const ready = !!choice && !!title.trim() && !actions.pending;
  return { boards, title, setTitle, owner, setOwner, due, setDue, status, setStatus, choice, setPicked, submit, ready, error, me };
}

export function CreateItem({ defaultTitle, actions, onDone }: Props) {
  const f = useCreateForm(defaultTitle, actions, onDone);
  const ownerBad = f.error?.field === "owner";
  return (
    <form className="tu-form" onSubmit={f.submit} aria-label="New Tuesday task">
      <label className="tu-row"><span>Title</span><input className="field" value={f.title} onChange={(e) => f.setTitle(e.target.value)} required autoFocus /></label>
      <BoardRows boards={f.boards} choice={f.choice} pick={f.setPicked} />
      {f.boards.error && !f.boards.data ? <p className="tu-note bad" role="alert">{boardsError(f.boards.error)}</p> : null}
      <label className="tu-row">
        <span>Owner</span>
        <input className="field" list="tu-people" aria-invalid={ownerBad} placeholder="Name or email" value={f.owner} onChange={(e) => f.setOwner(e.target.value)} />
        <PeopleList me={f.me} />
      </label>
      {ownerBad && <p className="tu-note bad" role="alert">{f.error!.text}</p>}
      <label className="tu-row"><span>Due</span><input className="field" type="date" value={f.due} onChange={(e) => f.setDue(e.target.value)} /></label>
      <label className="tu-row">
        <span>Status</span>
        <select className="field" value={f.status} onChange={(e) => f.setStatus(e.target.value as TuesdayStatusValue)}>
          {STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
        </select>
      </label>
      {f.error && !ownerBad && <p className="tu-note bad" role="alert">{f.error.text}</p>}
      <div className="tu-form-actions">
        <button type="button" className="btn ghost" onClick={onDone}>Cancel</button>
        <button type="submit" className="btn primary" disabled={!f.ready}>{actions.pending ? "Creating…" : "Create task"}</button>
      </div>
    </form>
  );
}

/** Why the board list didn't load, in words (a 409 here means "not signed in as you", not an edit clash). */
function boardsError(err: unknown): string {
  if (err instanceof OsError && err.code === "requires_delegation") return "Creating tasks from here needs you signed in as yourself.";
  return `Couldn't load your boards: ${errorText(err).title.toLowerCase()}.`;
}

interface BoardRowProps {
  boards: ReturnType<typeof useTuesdayBoards>;
  choice: GroupChoice | null;
  pick(c: GroupChoice): void;
}

function BoardRows({ boards, choice, pick }: BoardRowProps) {
  const items = boards.data?.items ?? [];
  const board = items.find((b) => b.id === choice?.board_id);
  const pickBoard = (id: number) => {
    const b = items.find((x) => x.id === id);
    if (b?.groups[0]) pick({ board_id: b.id, group_id: b.groups[0].id });
  };
  const empty = boards.loading ? "Loading boards…" : "No boards";
  return (
    <>
      <label className="tu-row">
        <span>Board</span>
        <select className="field" value={board?.id ?? ""} onChange={(e) => pickBoard(Number(e.target.value))} disabled={!boards.data}>
          {!boards.data && <option value="">{empty}</option>}
          {items.map((b) => <option key={b.id} value={b.id}>{boardName(b.title) || b.title}</option>)}
        </select>
      </label>
      <label className="tu-row">
        <span>List</span>
        <select className="field" value={choice?.group_id ?? ""} onChange={(e) => board && pick({ board_id: board.id, group_id: Number(e.target.value) })} disabled={!board}>
          {board?.groups.map((g) => <option key={g.id} value={g.id}>{g.title}</option>)}
        </select>
      </label>
    </>
  );
}
