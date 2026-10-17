// tuesday.mine ("My Tuesday tasks"): my Tuesday tasks by due date with the records they're linked
// to; the inbox strip on top, then counts, board filters and search. Edits need delegation.

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronRight, ExternalLink, Eye, ListOrdered, RefreshCw, Search } from "lucide-react";
import {
  DUE_LABEL, groupByDue, invalidateTuesday, itemUrl, stateBadge, useMyTuesdayItems, useTuesdayActions, useTuesdayStatus,
  type DueBucket, type TuesdayActions, type TuesdayItemPatch, type TuesdayLinkedItem, type TuesdayState,
} from "../../omega/tuesday";
import { Empty, IconButton, NoMatches, Problem, Segmented } from "../../ui/human";
import { GateSkeleton, SignInGate } from "../../shell/SignInGate";
import { entityTypeOf, type EntityType } from "../entity/kinds";
import { openFromPage } from "../entity/open";
import { EntityChip, EntityNav } from "../entity/parts";
import type { PageProps } from "../types";
import { DueControl, EditNoteLine, StatusControl, useItemEdits, type Overlay } from "./ItemControls";
import { InboxStrip } from "./Inbox";
import { useDebounced } from "./LinkExisting";
import { boardName, flipGroup, groupOpen } from "./words";
import "../entity/entity.css";
import "./tuesday.css";

type Show = "open" | "all";
/** `groups`: the due groups folded or opened against their default (comma list), so a link keeps them. */
interface View { show: Show; board: string; q: string; groups: string }
type SetView = (p: Partial<Record<keyof View, string>>) => void;

export default function MyTuesdayPage(props: PageProps) {
  const open = props.open;
  const spaceId = props.space.id;
  const nav = useMemo(
    () => ({
      open: (t: EntityType, i: string) => void openFromPage(spaceId, t, i, open),
      openUrl: (url: string) => open({ kind: "app", params: { url } }),
    }),
    [open, spaceId],
  );
  const p = props.tab.page.params ?? {};
  const view: View = { show: p.show === "all" ? "all" : "open", board: p.board ?? "", q: p.q ?? "", groups: p.groups ?? "" };
  const setParams = props.setParams;
  const set: SetView = useCallback((v) => setParams(v), [setParams]);
  return (
    <div className="page ent-page tu-mine">
      <EntityNav.Provider value={nav}>
        <SignInGate skeleton={<div className="page-pad"><GateSkeleton rows={10} /></div>}>
          <Mine view={view} set={set} openUrl={nav.openUrl} />
        </SignInGate>
      </EntityNav.Provider>
    </div>
  );
}

interface MineProps {
  view: View;
  set: SetView;
  openUrl(url: string): void;
}

function Mine({ view, set, openUrl }: MineProps) {
  const tu = useTuesdayStatus();
  const usable = tu.mode === "delegated" || tu.mode === "service";
  return (
    <>
      <div className="toolbar tu-toolbar">
        <ListOrdered size={16} className="tu-toolbar-ico" aria-hidden />
        <h1 className="title">My Tuesday tasks</h1>
        <span className="spacer" />
        {usable && <ShowControls show={view.show} set={set} />}
        {tu.webUrl && <button type="button" className="btn ghost" aria-label="Open Tuesday" onClick={() => openUrl(tu.webUrl!)}><ExternalLink size={14} aria-hidden /> <span className="tu-open-word">Open Tuesday</span></button>}
      </div>
      <div className="page-pad tu-mine-pad">
        <p className="tu-lede">Your tasks from the Tuesday planner, by due date: overdue first, then this week and later.</p>
        {usable && !tu.canWrite && tu.hint && <p className="tu-readonly"><Eye size={14} aria-hidden /> {tu.hint}</p>}
        {usable ? <MineBody tu={tu} view={view} set={set} openUrl={openUrl} /> : <Unusable tu={tu} />}
      </div>
    </>
  );
}

function ShowControls({ show, set }: { show: Show; set: SetView }) {
  const options = [{ value: "open" as const, label: "Open" }, { value: "all" as const, label: "All" }];
  return (
    <>
      <Segmented label="Show" size="sm" options={options} value={show} onChange={(v) => set({ show: v })} />
      <IconButton icon={RefreshCw} label="Refresh" onClick={invalidateTuesday} />
    </>
  );
}

function Unusable({ tu }: { tu: TuesdayState }) {
  if (tu.mode === "loading") return <GateSkeleton rows={6} />;
  return (
    <div className="ent-section tu-unusable">
      <h2>My Tuesday isn't available</h2>
      <p className="muted">{tu.hint}</p>
    </div>
  );
}

function MineBody({ tu, view, set, openUrl }: { tu: TuesdayState; view: View; set: SetView; openUrl(url: string): void }) {
  const actions = useTuesdayActions(null, null);
  const writable = tu.canWrite ? actions : null;
  return (
    <>
      <InboxStrip tu={tu} actions={writable} openUrl={openUrl} />
      <MyItems tu={tu} view={view} set={set} actions={writable} openUrl={openUrl} />
    </>
  );
}

/** Edits shown at once and dropped when the next answer arrives (or the write fails). */
function useOverlay(reset: unknown): [Record<number, TuesdayItemPatch>, Overlay] {
  const [over, setOver] = useState<Record<number, TuesdayItemPatch>>({});
  useEffect(() => setOver({}), [reset]);
  const overlay = useMemo<Overlay>(() => ({
    apply: (id, p) => setOver((o) => ({ ...o, [id]: { ...o[id], ...p } })),
    drop: (id) => setOver(({ [id]: _, ...rest }) => rest),
  }), []);
  return [over, overlay];
}

const matches = (it: TuesdayLinkedItem, q: string) => !q || `${it.title} ${boardName(it.board)}`.toLowerCase().includes(q.toLowerCase());

function useFiltered(items: TuesdayLinkedItem[], view: View) {
  return useMemo(() => {
    const base = view.show === "open" ? items.filter((i) => i.status !== "done") : items;
    const counts = new Map<string, number>();
    for (const i of base) if (boardName(i.board)) counts.set(boardName(i.board), (counts.get(boardName(i.board)) ?? 0) + 1);
    const shown = base.filter((i) => (!view.board || boardName(i.board) === view.board) && matches(i, view.q.trim()));
    return { base, counts, shown };
  }, [items, view.show, view.board, view.q]);
}

interface ItemsProps {
  tu: TuesdayState;
  view: View;
  set: SetView;
  actions: TuesdayActions | null;
  openUrl(url: string): void;
}

function MyItems({ tu, view, set, actions, openUrl }: ItemsProps) {
  const q = useMyTuesdayItems();
  const [over, overlay] = useOverlay(q.data);
  const edits = useItemEdits(actions, overlay);
  const today = useMemo(() => new Date(), []);
  const items = useMemo(() => (q.data?.items ?? []).map((i) => (over[i.id] ? { ...i, ...over[i.id] } : i)), [q.data, over]);
  const f = useFiltered(items, view);
  const groups = useMemo(() => groupByDue(f.shown, today), [f.shown, today]);
  if (!q.data && q.loading) return <GateSkeleton rows={8} />;
  if (!q.data && q.error) return <Problem error={q.error} what="your Tuesday tasks" onRetry={invalidateTuesday} />;
  if (!f.base.length) return <EmptyMine all={view.show === "all"} onShowAll={() => set({ show: "all" })} />;
  return (
    <>
      <Triage view={view} set={set} counts={f.counts} total={f.base.length} groups={groups} />
      {edits.last && <EditNoteLine key={edits.last.at} item={edits.last.item} note={edits.notes[edits.last.item.id]} edits={edits} prefix={`“${edits.last.item.title}”: `} />}
      {!groups.length && <NoMatches what="No task" hidden={f.base.length} onClear={() => set({ board: "", q: "" })} />}
      {groups.map((g) => (
        <Group key={g.bucket} bucket={g.bucket} count={g.items.length} open={groups.length === 1 || groupOpen(view.groups, g.bucket)} onToggle={() => set({ groups: flipGroup(view.groups, g.bucket) })}>
          {g.items.map((it) => (
            <MyRow key={`${it.kind}:${it.id}`} item={it} webUrl={tu.webUrl} edits={edits} openUrl={openUrl} today={today} />
          ))}
        </Group>
      ))}
    </>
  );
}

function EmptyMine({ all, onShowAll }: { all: boolean; onShowAll(): void }) {
  const action = all ? undefined : <button type="button" className="btn" onClick={onShowAll}>Show done tasks too</button>;
  return (
    <Empty title={all ? "You don't own any Tuesday tasks" : "Nothing open on your plate"} action={action}>
      Tasks you own in Tuesday show up here, with the Omega Star records they're linked to.
    </Empty>
  );
}

const COUNT_WORDS: [DueBucket, string][] = [["overdue", "overdue"], ["week", "due this week"], ["later", "due later"], ["none", "no due date"]];

interface TriageProps {
  view: View;
  set: SetView;
  counts: Map<string, number>;
  total: number;
  groups: { bucket: DueBucket; items: unknown[] }[];
}

/** Counts by due date, the board filter and search. */
function Triage({ view, set, counts, total, groups }: TriageProps) {
  const [text, setText] = useSearch(view.q, set);
  const n = (b: DueBucket) => groups.find((g) => g.bucket === b)?.items.length ?? 0;
  const boards = [{ value: "", label: "All boards", count: total }, ...[...counts].sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ value: name, label: name, count }))];
  return (
    <div className="tu-triage">
      <div className="tu-triage-top">
        <p className="tu-counts" aria-live="polite">
          {COUNT_WORDS.filter(([b]) => b !== "later" || n(b)).map(([b, w]) => (
            <span key={b} className={`tu-count is-${b}`}><strong>{n(b)}</strong> {w}</span>
          ))}
        </p>
        <label className="tu-search">
          <Search size={14} aria-hidden />
          <input className="field" type="search" placeholder="Search tasks" aria-label="Search tasks" value={text} onChange={(e) => setText(e.target.value)} />
        </label>
      </div>
      {counts.size > 1 && <Segmented label="Board" size="sm" options={boards} value={view.board} onChange={(v) => set({ board: v })} />}
    </div>
  );
}

/** The search box text, written to `q` once typing pauses; a Clear from elsewhere empties the box. */
function useSearch(value: string, set: SetView) {
  const [text, setText] = useState(value);
  const sent = useRef(value);
  const q = useDebounced(text);
  useEffect(() => {
    if (q !== sent.current) (sent.current = q), set({ q });
  }, [q, set]);
  useEffect(() => {
    if (value !== sent.current) (sent.current = value), setText(value);
  }, [value]);
  return [text, setText] as const;
}

interface GroupProps { bucket: DueBucket; count: number; open: boolean; onToggle(): void; children: ReactNode }

function Group({ bucket, count, open, onToggle, children }: GroupProps) {
  const id = `tu-group-${bucket}`;
  return (
    <section className={`ent-section tu-group is-${bucket}`} aria-labelledby={`${id}-h`}>
      <header>
        <h2 id={`${id}-h`}>
          <button type="button" className="tu-group-toggle" aria-expanded={open} aria-controls={id} onClick={onToggle}>
            <ChevronRight size={14} aria-hidden className="tu-chev" />
            {DUE_LABEL[bucket]}
          </button>
        </h2>
        <span className="ent-count">{count}</span>
        {bucket === "overdue" && open && <span className="tu-sort muted">Most recently due first</span>}
      </header>
      {open && <ul className="tu-rows" id={id}>{children}</ul>}
    </section>
  );
}

interface RowProps {
  item: TuesdayLinkedItem;
  webUrl: string | null;
  edits: ReturnType<typeof useItemEdits>;
  openUrl(url: string): void;
  today: Date;
}

function MyRow({ item, webUrl, edits, openUrl, today }: RowProps) {
  const url = itemUrl(item, webUrl);
  const badge = stateBadge(item.state);
  const view = { ...item, state: item.state || "ok" };
  const onPatch = edits.patch ? (p: TuesdayItemPatch) => edits.patch!(view, p) : null;
  const board = boardName(item.board);
  return (
    <li className={`tu-row-item${item.status === "done" ? " is-done" : ""}`}>
      <StatusControl item={view} onPatch={onPatch} />
      <div className="tu-row-main">
        <button type="button" className="tu-title" disabled={!url} title={url ? "Open in Tuesday" : undefined} onClick={() => url && openUrl(url)}>{item.title}</button>
        <div className="tu-row-sub">
          {board && <span className="muted" title={item.board ?? undefined}>{board}</span>}
          {badge && <span className={`pill ${badge.tone}`}>{badge.label}</span>}
          {item.links.map((l) => {
            const t = entityTypeOf(l.entity_type);
            return t ? <EntityChip key={l.link_id} type={t} id={l.entity_id} /> : null;
          })}
        </div>
        <EditNoteLine item={view} note={edits.notes[item.id]} edits={edits} errorsOnly />
      </div>
      <DueControl item={view} onPatch={onPatch} today={today} />
    </li>
  );
}
