// tuesday.mine (My Tuesday): what's due for me, and what's late? My Tuesday items by due date: the due
// buckets as a stage strip, the late and today's groups open, one line per item; a picked stage groups
// by board. Items open in Tuesday (outside Omega Star). Edits (delegated only) sit in a row's ⋯ menu.
// Rules: ~/exowatt/reports/2026-10-19-omegastar-declutter/DESIGN.md §5 tuesday.mine. Model: buckets.ts.

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ExternalLink, MoreHorizontal, Search, SlidersHorizontal } from "lucide-react";
import {
  invalidateTuesday, itemUrl, stateBadge, useMyTuesdayItems, useTuesdayActions, useTuesdayStatus,
  type TuesdayItemPatch, type TuesdayLinkedItem, type TuesdayState,
} from "../../omega/tuesday";
import { mirror } from "../../omega/data";
import { GateSkeleton, SignInGate, useOsGate } from "../../shell/SignInGate";
import { openOutside } from "../../shell/external";
import { navLabel } from "../../shell/nav";
import { MenuButton, NoMatches, type MenuItemDef } from "../../ui/human";
import { Badge, Empty, ErrorLine, FlowPage, Group, PageHeader, Row, StageStrip, toneOf, type Mix } from "../../ui/flow";
import { describe as describeRow, ENTITIES, entityTypeOf, type EntityType } from "../entity/kinds";
import { openFromPage } from "../entity/open";
import type { LayoutNode } from "../../platform/layout/types";
import { SectionList, titleOf } from "../../platform/sections";
import type { PageProps } from "../types";
import { bucketOf, byBoard, byBucket, daysLate, dueText, lateBadge, stageCounts, BUCKETS, type Bucket, type ItemGroup } from "./buckets";
import { DueControl, EditNoteLine, StatusControl, useItemEdits, type Overlay } from "./ItemControls";
import { InboxSection } from "./Inbox";
import { useDebounced } from "./LinkExisting";
import { boardName, flipGroup, kindNoun, personLabel, statusText, statusTone } from "./words";
import "./tuesday.css";

/** `stage`: a due bucket or ""; `groups`: groups flipped from their default (comma list), so a link keeps them. */
interface View { stage: Bucket | ""; board: string; q: string; groups: string; done: boolean }
type SetView = (p: Record<string, string>) => void;

const TIP_RO = "Your Tuesday items, by due date. Read-only here: edit them in Tuesday.";
const TIP_RW = "Your Tuesday items, by due date. Change a status or due date from a row (hover it); anything else in Tuesday.";

const isBucket = (s: string | undefined): s is Bucket => !!s && (BUCKETS as readonly string[]).includes(s);

export default function MyTuesdayPage(props: PageProps) {
  const p = props.tab.page.params ?? {};
  const view: View = {
    stage: isBucket(p.stage) ? p.stage : "",
    board: p.board ?? "",
    q: p.q ?? "",
    groups: p.groups ?? "",
    done: p.done === "1" || p.show === "all",
  };
  const setParams = props.setParams;
  const set: SetView = useCallback((v) => setParams(v), [setParams]);
  const { open } = props;
  const spaceId = props.space.id;
  const openRecord = useCallback((t: EntityType, id: string) => void openFromPage(spaceId, t, id, open), [open, spaceId]);
  const gate = useOsGate();
  const tu = useTuesdayStatus(gate.show);
  const usable = gate.show && (tu.mode === "delegated" || tu.mode === "service");
  const q = useMyTuesdayItems(undefined, usable);
  const today = useMemo(() => new Date(), []);
  const overdue = (q.data?.items ?? []).filter((i) => bucketOf(i, today) === "overdue").length;
  return (
    <FlowPage className="tu-mine">
      <PageHeader
        title={navLabel("tuesday.mine", spaceId)}
        tip={usable && tu.canWrite ? TIP_RW : TIP_RO}
        badges={usable && overdue > 0 ? <Badge tone="warn" count={overdue} tip="Open items past their due date">overdue</Badge> : null}
        actions={
          tu.webUrl ? (
            <button type="button" className="btn" onClick={() => openOutside(tu.webUrl!)}>
              Open Tuesday <ExternalLink size={13} aria-label="opens outside Omega Star" />
            </button>
          ) : null
        }
      />
      <SignInGate skeleton={<GateSkeleton rows={8} />}>
        {usable ? <Mine tu={tu} q={q} view={view} set={set} today={today} openRecord={openRecord} /> : <Unusable tu={tu} />}
      </SignInGate>
    </FlowPage>
  );
}

function Unusable({ tu }: { tu: TuesdayState }) {
  if (tu.mode === "loading") return <GateSkeleton rows={6} />;
  return <Empty>My Tuesday isn't available. {tu.hint}</Empty>;
}

interface MineProps {
  tu: TuesdayState;
  q: ReturnType<typeof useMyTuesdayItems>;
  view: View;
  set: SetView;
  today: Date;
  openRecord(t: EntityType, id: string): void;
}

function Mine({ tu, q, view, set, today, openRecord }: MineProps) {
  const actions = useTuesdayActions(null, null);
  const writable = tu.canWrite ? actions : null;
  const [over, overlay] = useOverlay(q.data);
  const edits = useItemEdits(writable, overlay);
  const items = useMemo(() => (q.data?.items ?? []).map((i) => (over[i.id] ? { ...i, ...over[i.id] } : i)), [q.data, over]);
  const f = useFiltered(items, view, today);
  const groups = useMemo(
    () => (view.stage ? byBoard(f.shown.filter((i) => bucketOf(i, today) === view.stage), today, view.stage, view.groups) : byBucket(f.shown, today, view.groups)),
    [f.shown, today, view.stage, view.groups],
  );
  const ctx: RowCtx = { tu, edits, today, openRecord, byBoard: !!view.stage };
  if (!q.data && q.loading) return <GateSkeleton rows={8} />;
  if (!q.data && q.error) return <ErrorLine error={q.error} what="your Tuesday items" onRetry={invalidateTuesday} />;
  // Sections in layout order (CONTRACT §6.3); the list's due buckets are sections of `buckets`.
  const render: Record<string, (node: LayoutNode) => ReactNode> = {
    strip: () => (
      <>
        <StageStrip
          label="Items by due date"
          noun="item"
          stages={f.stages.map((s) => ({ key: s.key, label: s.label, hint: s.hint, count: s.count, attention: s.blocked || undefined, attentionLabel: "blocked", attentionTone: "bad" as const }))}
          value={view.stage || null}
          onSelect={(k) => set({ stage: k ?? "", groups: "" })}
          noClear
          tools={<Tools view={view} set={set} boards={f.boards} />}
        />
        {edits.last && (
          <div className="tu-flash">
            <EditNoteLine key={edits.last.at} item={edits.last.item} note={edits.notes[edits.last.item.id]} edits={edits} prefix={`“${edits.last.item.title}”: `} />
          </div>
        )}
      </>
    ),
    buckets: () => <List groups={groups} view={view} set={set} ctx={ctx} total={f.base.length} />,
    inbox: (node) => <InboxSection tu={tu} actions={writable} title={titleOf(node, "Inbox")} />,
  };
  return (
    <div className="tu-body">
      <SectionList address={PAGE} render={render} />
    </div>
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

/** Done items only when asked; board and search narrow the rows; the strip counts what's left. */
function useFiltered(items: TuesdayLinkedItem[], view: View, today: Date) {
  return useMemo(() => {
    const base = view.done ? items : items.filter((i) => i.status !== "done");
    const counts = new Map<string, number>();
    for (const i of base) {
      const b = boardName(i.board);
      if (b) counts.set(b, (counts.get(b) ?? 0) + 1);
    }
    const shown = base.filter((i) => (!view.board || boardName(i.board) === view.board) && matches(i, view.q.trim()));
    const boards = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    return { base, boards, shown, stages: stageCounts(shown, today, view.done) };
  }, [items, view.done, view.board, view.q, today]);
}

/** Search stays a field; board and done items sit in one Filter menu (the list refreshes itself, 30 s). */
function Tools({ view, set, boards }: { view: View; set: SetView; boards: [string, number][] }) {
  const [text, setText] = useSearch(view.q, set);
  const board = (name: string, label: string, n?: number, separator?: boolean): MenuItemDef => ({
    key: `b:${name}`, label, hint: n === undefined ? undefined : String(n), checked: view.board === name, separator, onSelect: () => set({ board: name }),
  });
  const items: MenuItemDef[] = [
    board("", "All boards"),
    ...boards.map(([name, n]) => board(name, name, n)),
    { key: "done", label: "Show done items", checked: view.done, separator: true, onSelect: () => set({ done: view.done ? "" : "1", show: "" }) },
  ];
  const on = (view.board ? 1 : 0) + (view.done ? 1 : 0);
  return (
    <div className="tu-tools">
      {view.stage && <button type="button" className="btn ghost tu-showall" onClick={() => set({ stage: "", groups: "" })}>Show all dates</button>}
      <label className="tu-search">
        <Search aria-hidden />
        <input className="field" type="search" placeholder="Search items" aria-label="Search items" value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      <MenuButton
        label={on ? `Filter, ${on} on` : "Filter"}
        menuLabel="Filter"
        align="end"
        buttonClass={`btn ghost tu-filter${on ? " on" : ""}`}
        button={<><SlidersHorizontal size={14} aria-hidden /> Filter{on ? <Badge count={on} plain /> : null}</>}
        items={items}
      />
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

interface ListProps {
  groups: ItemGroup<TuesdayLinkedItem>[];
  view: View;
  set: SetView;
  ctx: RowCtx;
  total: number;
}

function List({ groups, view, set, ctx, total }: ListProps) {
  if (!total) {
    const action = view.done ? undefined : <button type="button" className="btn ghost" onClick={() => set({ done: "1" })}>Show done items</button>;
    return <Empty good={!view.done} action={action}>{view.done ? "You don't own any Tuesday items." : "Nothing open on your plate."}</Empty>;
  }
  const narrowed = !!(view.board || view.q.trim());
  if (!groups.length) {
    if (narrowed) return <NoMatches what="No item" hidden={total} onClear={() => set({ board: "", q: "" })} />;
    return <Empty good>Nothing {STAGE_WORD[view.stage || "none"]}.</Empty>;
  }
  const group = (g: ItemGroup<TuesdayLinkedItem>, label = g.label) => (
    <Group
      key={g.key}
      label={label}
      count={g.items.length}
      mix={groupMix(g, ctx)}
      attention={g.key === "overdue"}
      open={g.open}
      onOpenChange={() => set({ groups: flipGroup(view.groups, g.key) })}
    >
      <Rows items={g.items} ctx={ctx} />
    </Group>
  );
  // By due date, the buckets follow the layout (order, hidden, names); by board, the data's order.
  const byKey = new Map(groups.map((g) => [g.key, g]));
  const bucket = (node: LayoutNode) => {
    const g = byKey.get(node.id);
    return g ? group(g, titleOf(node, g.label)) : null;
  };
  return (
    <div className="f-glist tu-list" role="region" aria-label={view.stage ? "Items by board" : "Items by due date"}>
      {view.stage ? groups.map((g) => group(g)) : <SectionList address={`${PAGE}/section:buckets`} render={Object.fromEntries(BUCKETS.map((b) => [b, bucket]))} />}
    </div>
  );
}

const PAGE = "page:tuesday.mine";

const ROW_CAP = 12;

/** A long group shows its first rows and "Show all N" (the kit's GroupedList cap, for hand-built groups). */
function Rows({ items, ctx }: { items: TuesdayLinkedItem[]; ctx: RowCtx }) {
  const [all, setAll] = useState(false);
  const over = items.length > ROW_CAP + 2;
  return (
    <>
      <ul className="f-rows">
        {(over && !all ? items.slice(0, ROW_CAP) : items).map((it) => <ItemRow key={`${it.kind}:${it.id}`} item={it} ctx={ctx} />)}
      </ul>
      {over && (
        <button type="button" className="btn ghost f-rows-more" aria-expanded={all} onClick={() => setAll((v) => !v)}>
          {all ? "Show fewer" : `Show all ${items.length}`}
        </button>
      )}
    </>
  );
}

const STAGE_WORD: Record<Bucket, string> = { overdue: "is overdue", today: "is due today", week: "is due this week", later: "is due later", none: "is without a due date", done: "is done yet" };

function groupMix(g: ItemGroup<TuesdayLinkedItem>, ctx: RowCtx): Mix[] {
  if (!ctx.byBoard || !g.late) {
    const blocked = g.items.filter((i) => i.status === "blocked").length;
    return blocked ? [{ label: "blocked", count: blocked, tone: "bad" }] : [];
  }
  return [{ label: "late", count: g.late, tone: "warn" }];
}

interface RowCtx {
  tu: TuesdayState;
  edits: ReturnType<typeof useItemEdits>;
  today: Date;
  openRecord(t: EntityType, id: string): void;
  /** Rows sit in board groups (a stage is picked), so the board isn't the fact. */
  byBoard: boolean;
}

/** "Alpine" for a linked site: the record's human name from the mirror, else its kind. */
function recordName(t: EntityType, id: string): string {
  const table = ENTITIES[t].mirror;
  const d = table ? describeRow(t, mirror.row(table, id) as never) : null;
  return d?.title || d?.code || ENTITIES[t].label;
}

function ItemRow({ item, ctx }: { item: TuesdayLinkedItem; ctx: RowCtx }) {
  const [editing, setEditing] = useState<"" | "due">("");
  const url = itemUrl(item, ctx.tu.webUrl);
  const view = { ...item, state: item.state || "ok" };
  const onPatch = ctx.edits.patch && view.kind === "node" && view.state === "ok" ? (p: TuesdayItemPatch) => ctx.edits.patch!(view, p) : null;
  const late = daysLate(item, ctx.today);
  const b = bucketOf(item, ctx.today);
  const board = boardName(item.board);
  const state = stateBadge(view.state);
  const badge = late ? (
    <Badge tone="warn" plain tip={`Was due ${dueText(item, ctx.today)}`}>{lateBadge(late)}</Badge>
  ) : state ? (
    <Badge tone={toneOf(state.tone)} plain>{state.label}</Badge>
  ) : item.status && item.status !== "not_started" ? (
    <Badge tone={toneOf(statusTone(item.status))} plain>{statusText(item.status)}</Badge>
  ) : null;
  const fact = rowFact(item, b, late, board, ctx);
  const hint = [board, statusText(item.status), personLabel(item.owner_email), linkWords(item), url ? "Opens in Tuesday" : ""].filter(Boolean).join(" · ");
  return (
    <li className={`tu-item${item.status === "done" ? " is-done" : ""}`}>
      <Row
        title={item.title}
        badge={badge}
        fact={fact}
        hint={hint}
        external={!!url}
        onOpen={url ? () => openOutside(url) : undefined}
        actions={
          editing === "due" && onPatch ? (
            <DueControl item={view} onPatch={onPatch} today={ctx.today} autoEdit onDone={() => setEditing("")} />
          ) : (
            <>
              {onPatch && <StatusControl item={view} onPatch={onPatch} />}
              <RowMenu item={item} onPatch={onPatch} onDue={() => setEditing("due")} ctx={ctx} />
            </>
          )
        }
      />
      <EditNoteLine item={view} note={ctx.edits.notes[item.id]} edits={ctx.edits} errorsOnly />
    </li>
  );
}

/** One fact that the group or the picked stage doesn't already say: the board, else the due day. */
export function rowFact(item: Pick<TuesdayLinkedItem, "end_date" | "status">, b: Bucket, late: number, board: string, ctx: Pick<RowCtx, "byBoard" | "today">): string {
  if (late) return ctx.byBoard ? dueText(item, ctx.today) : board;
  if (b === "today" || b === "none") return ctx.byBoard ? "" : board;
  return dueText(item, ctx.today);
}

const linkWords = (item: TuesdayLinkedItem) => {
  const n = item.links.length;
  return n ? `Linked to ${n} record${n === 1 ? "" : "s"}` : "";
};

/** ⋯: change due date (delegated), the linked records, Open in Tuesday. */
function RowMenu({ item, onPatch, onDue, ctx }: { item: TuesdayLinkedItem; onPatch: ((p: TuesdayItemPatch) => void) | null; onDue(): void; ctx: RowCtx }) {
  const url = itemUrl(item, ctx.tu.webUrl);
  const records = item.links.flatMap((l) => {
    const t = entityTypeOf(l.entity_type);
    return t ? [{ t, id: l.entity_id, key: l.link_id }] : [];
  });
  const items: MenuItemDef[] = [
    ...(onPatch ? [{ key: "due", label: item.end_date ? "Change due date…" : "Set due date…", onSelect: onDue }] : []),
    ...records.map((r, i): MenuItemDef => ({ key: `r:${r.key}`, label: `Open ${kindNoun(r.t)} ${recordName(r.t, r.id)}`, separator: i === 0 && !!onPatch, onSelect: () => ctx.openRecord(r.t, r.id) })),
    ...(url ? [{ key: "open", label: "Open in Tuesday ↗", separator: !!onPatch || records.length > 0, onSelect: () => openOutside(url) }] : []),
  ];
  if (!onPatch && !records.length) return null;
  return <MenuButton label={`More for “${item.title}”`} menuLabel={item.title} align="end" buttonClass="btn ghost icon tu-more" button={<MoreHorizontal size={14} aria-hidden />} items={items} />;
}
