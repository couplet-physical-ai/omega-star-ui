// "Track in Tuesday": create an item linked (relation `tracks`) to this entity, in a board and
// group the person picks (D3; the last choice is remembered per user).

import { useMemo, useState, type FormEvent } from "react";
import { useOsStatus } from "../../omega/data";
import {
  lastGroup, rememberGroup, STATUS_LABEL, STATUSES, useTuesdayBoards, type GroupChoice, type TuesdayActions, type TuesdayBoards,
  type TuesdayStatusValue,
} from "../../omega/tuesday";
import { PeopleList } from "./ItemControls";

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
  const [owner, setOwner] = useState(me ?? "");
  const [due, setDue] = useState("");
  const [status, setStatus] = useState<TuesdayStatusValue>("not_started");
  const [picked, setPicked] = useState<GroupChoice | null>(null);
  const choice = useMemo(() => picked ?? initialGroup(boards.data, lastGroup(me)), [picked, boards.data, me]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!choice || !title.trim()) return;
    rememberGroup(me, choice);
    const body = { title: title.trim(), group_id: choice.group_id, status, owner_email: owner.trim() || undefined, end_date: due || undefined };
    actions.createItem(body).then(onDone, () => {});
  };
  const ready = !!choice && !!title.trim() && !actions.pending;
  return { boards, title, setTitle, owner, setOwner, due, setDue, status, setStatus, choice, setPicked, submit, ready };
}

export function CreateItem({ defaultTitle, actions, onDone }: Props) {
  const f = useCreateForm(defaultTitle, actions, onDone);
  return (
    <form className="tu-form" onSubmit={f.submit} aria-label="Create a Tuesday item">
      <label className="tu-row"><span>Title</span><input className="field" value={f.title} onChange={(e) => f.setTitle(e.target.value)} required autoFocus /></label>
      {f.boards.error && !f.boards.data ? <p className="tu-note bad">Couldn't load your boards: {f.boards.error.message}</p> : null}
      <BoardRow boards={f.boards} choice={f.choice} pick={f.setPicked} />
      <div className="tu-row">
        <span>Owner</span>
        <input className="field" type="email" list="tu-people" aria-label="Owner email" value={f.owner} onChange={(e) => f.setOwner(e.target.value)} placeholder="you" />
        <PeopleList />
      </div>
      <div className="tu-row">
        <span>Due</span>
        <input className="field" type="date" aria-label="Due date" value={f.due} onChange={(e) => f.setDue(e.target.value)} />
        <select className="field" aria-label="Status" value={f.status} onChange={(e) => f.setStatus(e.target.value as TuesdayStatusValue)}>
          {STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
        </select>
      </div>
      <div className="tu-form-actions">
        <button type="button" className="btn ghost" onClick={onDone}>Cancel</button>
        <button type="submit" className="btn primary" disabled={!f.ready}>{actions.pending ? "Creating…" : "Create item"}</button>
      </div>
    </form>
  );
}

interface BoardRowProps {
  boards: ReturnType<typeof useTuesdayBoards>;
  choice: GroupChoice | null;
  pick(c: GroupChoice): void;
}

function BoardRow({ boards, choice, pick }: BoardRowProps) {
  const items = boards.data?.items ?? [];
  const board = items.find((b) => b.id === choice?.board_id);
  return (
    <div className="tu-row">
      <span>Board</span>
      <BoardSelect boards={boards} value={board?.id} pick={pick} />
      <select className="field" aria-label="Group" value={choice?.group_id ?? ""} onChange={(e) => board && pick({ board_id: board.id, group_id: Number(e.target.value) })} disabled={!board}>
        {board?.groups.map((g) => <option key={g.id} value={g.id}>{g.title}</option>)}
      </select>
    </div>
  );
}

function BoardSelect({ boards, value, pick }: Omit<BoardRowProps, "choice"> & { value: number | undefined }) {
  const items = boards.data?.items ?? [];
  const pickBoard = (id: number) => {
    const b = items.find((x) => x.id === id);
    if (b?.groups[0]) pick({ board_id: b.id, group_id: b.groups[0].id });
  };
  const empty = boards.loading ? "Loading boards…" : "No boards";
  return (
    <select className="field" aria-label="Board" value={value ?? ""} onChange={(e) => pickBoard(Number(e.target.value))} disabled={!boards.data}>
      {!boards.data && <option value="">{empty}</option>}
      {items.map((b) => <option key={b.id} value={b.id}>{b.title}</option>)}
    </select>
  );
}
