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

export function CreateItem({ defaultTitle, actions, onDone }: Props) {
  const me = useOsStatus().account?.email ?? null;
  const boards = useTuesdayBoards();
  const [title, setTitle] = useState(defaultTitle);
  const [owner, setOwner] = useState(me ?? "");
  const [due, setDue] = useState("");
  const [status, setStatus] = useState<TuesdayStatusValue>("not_started");
  const [picked, setPicked] = useState<GroupChoice | null>(null);
  const choice = useMemo(() => picked ?? initialGroup(boards.data, lastGroup(me)), [picked, boards.data, me]);
  const board = boards.data?.items.find((b) => b.id === choice?.board_id);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!choice || !title.trim()) return;
    rememberGroup(me, choice);
    const body = { title: title.trim(), group_id: choice.group_id, status, owner_email: owner.trim() || undefined, end_date: due || undefined };
    actions.createItem(body).then(onDone, () => {});
  };
  const pickBoard = (id: number) => {
    const b = boards.data?.items.find((x) => x.id === id);
    if (b?.groups[0]) setPicked({ board_id: b.id, group_id: b.groups[0].id });
  };

  return (
    <form className="tu-form" onSubmit={submit} aria-label="Create a Tuesday item">
      <label className="tu-row"><span>Title</span><input className="field" value={title} onChange={(e) => setTitle(e.target.value)} required autoFocus /></label>
      {boards.error && !boards.data ? <p className="tu-note bad">Couldn't load your boards: {boards.error.message}</p> : null}
      <div className="tu-row">
        <span>Board</span>
        <select className="field" aria-label="Board" value={choice?.board_id ?? ""} onChange={(e) => pickBoard(Number(e.target.value))} disabled={!boards.data}>
          {!boards.data && <option value="">{boards.loading ? "Loading boards…" : "No boards"}</option>}
          {boards.data?.items.map((b) => <option key={b.id} value={b.id}>{b.title}</option>)}
        </select>
        <select className="field" aria-label="Group" value={choice?.group_id ?? ""} onChange={(e) => choice && setPicked({ board_id: choice.board_id, group_id: Number(e.target.value) })} disabled={!board}>
          {board?.groups.map((g) => <option key={g.id} value={g.id}>{g.title}</option>)}
        </select>
      </div>
      <div className="tu-row">
        <span>Owner</span>
        <input className="field" type="email" list="tu-people" aria-label="Owner email" value={owner} onChange={(e) => setOwner(e.target.value)} placeholder="you" />
        <PeopleList />
      </div>
      <div className="tu-row">
        <span>Due</span>
        <input className="field" type="date" aria-label="Due date" value={due} onChange={(e) => setDue(e.target.value)} />
        <select className="field" aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value as TuesdayStatusValue)}>
          {STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
        </select>
      </div>
      <div className="tu-form-actions">
        <button type="button" className="btn ghost" onClick={onDone}>Cancel</button>
        <button type="submit" className="btn primary" disabled={!choice || !title.trim() || actions.pending}>{actions.pending ? "Creating…" : "Create item"}</button>
      </div>
    </form>
  );
}
