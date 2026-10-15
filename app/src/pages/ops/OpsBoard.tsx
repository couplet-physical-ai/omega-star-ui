import { useEffect, useMemo, useRef, useState } from "react";
import type { DragEvent, FormEvent, KeyboardEvent } from "react";
import {
  Bot,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clock,
  MapPin,
  Plus,
  Repeat,
  RotateCcw,
  Trash2,
  User,
  X,
} from "lucide-react";
import type { PageProps } from "../types";
import { isDesktop } from "../../omega";
import { devProxy } from "../../omega/connect";
import { debounce, store } from "../../omega/store";
import { useSettings } from "../../shell/agent/store";
import LiveBoard from "./LiveBoard";
import { boardSource } from "./live";
import { useStoreReload } from "../../omega/storeEvents";
import {
  STATUSES,
  STATUS_LABEL,
  SAMPLE_SITES,
  assigneesOf,
  columnIndexOf,
  dueState,
  emptyBoard,
  filterCards,
  fmtHours,
  formatDue,
  groupByStatus,
  isRobotName,
  moveCard,
  newId,
  normalise,
  removeCard,
  seedBoard,
  sitesOf,
  stepStatus,
  storeKey,
  sumHours,
  summarise,
  todayISO,
  upsertCard,
} from "./board";
import type { BoardData, OpsCard, Status, WhoFilter } from "./board";
import "./OpsBoard.css";

type Editing = { card: OpsCard; isNew: boolean } | null;

/** Omegastar's faults and work orders once Settings › Connections has it, else the tab's own board. */
export default function OpsBoard(props: PageProps) {
  const [settings] = useSettings();
  if (!isDesktop && !devProxy() && settings?.commission.mode !== "live") return <StoredBoard {...props} />;
  if (!settings)
    return (
      <div className="page ops-board">
        <div className="page-pad muted">Loading board…</div>
      </div>
    );
  return boardSource(settings) === "live" ? <LiveBoard {...props} settings={settings} /> : <StoredBoard {...props} />;
}

function StoredBoard({ tab, space }: PageProps) {
  const key = storeKey(tab.id);
  const today = todayISO();
  const [data, setData] = useState<BoardData | null>(null);
  const [site, setSite] = useState("all");
  const [who, setWho] = useState<WhoFilter>("all");
  const [editing, setEditing] = useState<Editing>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [overCol, setOverCol] = useState<Status | null>(null);
  const loaded = useRef(false);
  const [reloads, setReloads] = useState(0);
  const reloading = useRef(false);

  const save = useMemo(
    () =>
      debounce((k: string, d: BoardData) => {
        store.set(k, d).catch(() => {
          /* storage unavailable: the board still works for this session */
        });
      }, 400),
    [],
  );

  // load (seed when absent or unreadable); again when someone else (a page tool) changes it
  useEffect(() => {
    let live = true;
    loaded.current = false;
    Promise.resolve()
      .then(() => store.get(key))
      .then(
        (raw) => normalise(raw) ?? seedBoard(),
        () => seedBoard(),
      )
      .then((d) => {
        if (!live) return;
        loaded.current = true;
        setData(d);
      });
    return () => {
      live = false;
    };
  }, [key, reloads]);

  // save on change (not the data a reload just brought in: that would echo it back)
  useEffect(() => {
    if (!loaded.current || !data) return;
    if (reloading.current) {
      reloading.current = false;
      return;
    }
    save(key, data);
  }, [data, key, save]);
  useEffect(() => () => save.flush(), [save]);
  useStoreReload(key, () => {
    save.cancel?.();
    reloading.current = true;
    setReloads((n) => n + 1);
  });

  const cards = data?.cards ?? [];
  const visible = useMemo(() => filterCards(cards, { site, who }), [cards, site, who]);
  const cols = useMemo(() => groupByStatus(visible), [visible]);
  const sites = useMemo(() => {
    const s = sitesOf(cards);
    return data?.sample ? [...new Set([...SAMPLE_SITES, ...s])].sort((a, b) => a.localeCompare(b)) : s;
  }, [cards, data?.sample]);
  const summary = useMemo(() => summarise(visible, today), [visible, today]);

  const setCards = (fn: (c: OpsCard[]) => OpsCard[]) =>
    setData((d) => (d ? { ...d, cards: fn(d.cards) } : d));

  const move = (id: string, to: Status, index?: number) => setCards((c) => moveCard(c, id, to, index));

  // ---------- drag and drop ----------
  const onDragStart = (e: DragEvent, id: string) => {
    setDragId(id);
    e.dataTransfer.effectAllowed = "move";
    try {
      e.dataTransfer.setData("text/plain", id);
    } catch {
      /* some webviews refuse; dragId state is the fallback */
    }
  };
  const draggedId = (e: DragEvent) => {
    let id = "";
    try {
      id = e.dataTransfer.getData("text/plain");
    } catch {
      /* ignore */
    }
    return id && cards.some((c) => c.id === id) ? id : dragId;
  };
  const onDragOver = (e: DragEvent, status: Status) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    if (overCol !== status) setOverCol(status);
  };
  const endDrag = () => {
    setDragId(null);
    setOverCol(null);
  };
  const onDropColumn = (e: DragEvent, status: Status) => {
    e.preventDefault();
    const id = draggedId(e);
    if (id) move(id, status);
    endDrag();
  };
  const onDropCard = (e: DragEvent, status: Status, beforeId: string) => {
    e.preventDefault();
    e.stopPropagation();
    const id = draggedId(e);
    if (id && id !== beforeId) move(id, status, columnIndexOf(cards, status, beforeId, id));
    endDrag();
  };

  // ---------- editing ----------
  const startNew = (status: Status = "planned") =>
    setEditing({
      isNew: true,
      card: {
        id: newId(),
        title: "",
        site: site !== "all" ? site : (sites[0] ?? ""),
        due: today,
        assignee: "",
        assigneeKind: who === "robot" ? "robot" : "human",
        status,
      },
    });
  const commit = (card: OpsCard) => {
    setCards((c) => upsertCard(c, card));
    setEditing(null);
  };
  const del = (id: string) => {
    setCards((c) => removeCard(c, id));
    setEditing(null);
  };
  const reset = () => {
    if (data && !data.sample && data.cards.length && !confirmSafe("Replace this board with the sample data?")) return;
    setData(seedBoard());
    setSite("all");
  };
  const clear = () => {
    if (data?.cards.length && !confirmSafe("Remove every card from this board?")) return;
    setData(emptyBoard());
    setSite("all");
  };

  if (!data) {
    return (
      <div className="page ops-board">
        <div className="page-pad muted">Loading board…</div>
      </div>
    );
  }

  return (
    <div className="page ops-board">
      <div className="page-pad ops-pad">
        <header className="page-head ops-head">
          <div className="ops-head-text">
            <div className="eyebrow">{space.name}</div>
            <h1>O&amp;M board</h1>
            <p className="sub">Recurring operations work by site: lens cleaning, inspections, repairs.</p>
          </div>
          <div className="ops-head-actions">
            {data.sample && <span className="pill accent">Sample data</span>}
            <button className="btn" onClick={reset} title="Replace the board with the sample tasks">
              <RotateCcw /> Reset to sample
            </button>
            <button className="btn" onClick={clear} title="Remove every card">
              <Trash2 /> Clear
            </button>
            <button className="btn primary" onClick={() => startNew()}>
              <Plus /> Add task
            </button>
          </div>
        </header>

        {data.sample && (
          <div className="ops-banner" role="note">
            Sample data: the sites, people and tasks here are made up to show the board. Clear it to start your own.
          </div>
        )}

        <div className="ops-filters">
          <label className="ops-filter">
            <span className="eyebrow">Site</span>
            <select className="field" aria-label="Filter by site" value={site} onChange={(e) => setSite(e.target.value)}>
              <option value="all">All sites</option>
              {sites.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
          <div className="ops-seg" role="group" aria-label="Filter by assignee">
            {(
              [
                ["all", "All"],
                ["human", "People"],
                ["robot", "Robots"],
              ] as [WhoFilter, string][]
            ).map(([v, label]) => (
              <button key={v} className={`btn ghost${who === v ? " on" : ""}`} aria-pressed={who === v} onClick={() => setWho(v)}>
                {v === "human" && <User />}
                {v === "robot" && <Bot />}
                {label}
              </button>
            ))}
          </div>
          <div className="ops-summary muted">
            <span>{summary.open} open</span>
            {summary.overdue > 0 && <span className="pill bad">{summary.overdue} overdue</span>}
            <span title="Estimated open hours by robots">
              <Bot /> {fmtHours(summary.robotHours)}
            </span>
            <span title="Estimated open hours by people">
              <User /> {fmtHours(summary.humanHours)}
            </span>
          </div>
        </div>

        {cards.length === 0 ? (
          <div className="empty ops-empty">
            <h2>No tasks yet</h2>
            <p>Add the recurring work for each site, or load the sample board to see how it works.</p>
            <div className="ops-empty-actions">
              <button className="btn primary" onClick={() => startNew()}>
                <Plus /> Add task
              </button>
              <button className="btn" onClick={reset}>
                <RotateCcw /> Load sample
              </button>
            </div>
          </div>
        ) : (
          <div className="ops-cols">
            {STATUSES.map((status) => (
              <section
                key={status}
                className={`ops-col${overCol === status ? " over" : ""}`}
                aria-label={`${STATUS_LABEL[status]} column`}
                data-status={status}
                onDragOver={(e) => onDragOver(e, status)}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOverCol(null);
                }}
                onDrop={(e) => onDropColumn(e, status)}
              >
                <header className="ops-col-head">
                  <span className={`ops-dot ${status}`} />
                  <h2>{STATUS_LABEL[status]}</h2>
                  <span className="ops-count" aria-label={`${cols[status].length} cards`}>
                    {cols[status].length}
                  </span>
                  <span className="ops-col-hours muted">{sumHours(cols[status]) > 0 && fmtHours(sumHours(cols[status]))}</span>
                  <button className="btn ghost icon" aria-label={`Add task to ${STATUS_LABEL[status]}`} onClick={() => startNew(status)}>
                    <Plus />
                  </button>
                </header>
                <div className="ops-col-body">
                  {cols[status].map((card) => (
                    <TaskCard
                      key={card.id}
                      card={card}
                      today={today}
                      dragging={dragId === card.id}
                      onOpen={() => setEditing({ card, isNew: false })}
                      onMove={(to) => move(card.id, to)}
                      onDragStart={(e) => onDragStart(e, card.id)}
                      onDragEnd={endDrag}
                      onDrop={(e) => onDropCard(e, status, card.id)}
                    />
                  ))}
                  {cols[status].length === 0 && <div className="ops-col-empty">Drop tasks here</div>}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>

      {editing && (
        <EditDialog
          card={editing.card}
          isNew={editing.isNew}
          sites={sites}
          assignees={assigneesOf(cards)}
          onSave={commit}
          onDelete={() => del(editing.card.id)}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function confirmSafe(msg: string): boolean {
  try {
    return typeof window.confirm === "function" ? window.confirm(msg) : true;
  } catch {
    return true;
  }
}

// ---------- card ----------

interface TaskCardProps {
  card: OpsCard;
  today: string;
  dragging: boolean;
  onOpen(): void;
  onMove(to: Status): void;
  onDragStart(e: DragEvent): void;
  onDragEnd(): void;
  onDrop(e: DragEvent): void;
}

function TaskCard({ card, today, dragging, onOpen, onMove, onDragStart, onDragEnd, onDrop }: TaskCardProps) {
  const due = dueState(card, today);
  const prev = stepStatus(card.status, -1);
  const next = stepStatus(card.status, 1);
  const robot = card.assigneeKind === "robot";
  const onKey = (e: KeyboardEvent) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onOpen();
    } else if (e.altKey && e.key === "ArrowLeft" && prev) {
      e.preventDefault();
      onMove(prev);
    } else if (e.altKey && e.key === "ArrowRight" && next) {
      e.preventDefault();
      onMove(next);
    }
  };
  return (
    <article
      className={`ops-card${dragging ? " dragging" : ""}${card.status === "done" ? " done" : ""}`}
      draggable
      tabIndex={0}
      role="button"
      aria-label={`${card.title}, ${card.site || "no site"}. Open to edit`}
      data-card-id={card.id}
      onClick={onOpen}
      onKeyDown={onKey}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragOver={(e) => e.preventDefault()}
      onDrop={onDrop}
    >
      <div className="ops-card-title">{card.title}</div>
      <div className="ops-card-meta">
        {card.site && (
          <span>
            <MapPin /> {card.site}
          </span>
        )}
        <span className={`ops-due ${due}`} title={due === "overdue" ? "Overdue" : due === "soon" ? "Due soon" : undefined}>
          <Calendar /> {formatDue(card.due, today)}
        </span>
      </div>
      <div className="ops-card-foot">
        <span className={`ops-who ${robot ? "robot" : "human"}`} title={robot ? "Robot" : "Person"}>
          {robot ? <Bot aria-label="Robot" /> : <User aria-label="Person" />}
          {card.assignee || "Unassigned"}
        </span>
        {card.recurrence && (
          <span className="ops-tag" title="Recurrence">
            <Repeat /> {card.recurrence}
          </span>
        )}
        {card.hours !== undefined && (
          <span className="ops-tag" title="Estimated hours">
            <Clock /> {fmtHours(card.hours)}
          </span>
        )}
        <span className="ops-move">
          <button
            className="btn ghost icon"
            disabled={!prev}
            aria-label={prev ? `Move ${card.title} to ${STATUS_LABEL[prev]}` : "Already in the first column"}
            title={prev ? `Move to ${STATUS_LABEL[prev]}` : undefined}
            onClick={(e) => {
              e.stopPropagation();
              if (prev) onMove(prev);
            }}
          >
            <ChevronLeft />
          </button>
          <button
            className="btn ghost icon"
            disabled={!next}
            aria-label={next ? `Move ${card.title} to ${STATUS_LABEL[next]}` : "Already in the last column"}
            title={next ? `Move to ${STATUS_LABEL[next]}` : undefined}
            onClick={(e) => {
              e.stopPropagation();
              if (next) onMove(next);
            }}
          >
            <ChevronRight />
          </button>
        </span>
      </div>
    </article>
  );
}

// ---------- edit dialog ----------

interface EditDialogProps {
  card: OpsCard;
  isNew: boolean;
  sites: string[];
  assignees: string[];
  onSave(c: OpsCard): void;
  onDelete(): void;
  onClose(): void;
}

function EditDialog({ card, isNew, sites, assignees, onSave, onDelete, onClose }: EditDialogProps) {
  const [f, setF] = useState({
    title: card.title,
    site: card.site,
    due: card.due,
    assignee: card.assignee,
    assigneeKind: card.assigneeKind,
    status: card.status,
    recurrence: card.recurrence ?? "",
    hours: card.hours !== undefined ? String(card.hours) : "",
  });
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((p) => ({ ...p, [k]: v }));
  const titleRef = useRef<HTMLInputElement>(null);
  useEffect(() => titleRef.current?.focus(), []);

  const hoursNum = f.hours.trim() === "" ? undefined : Number(f.hours);
  const valid = f.title.trim() !== "" && (hoursNum === undefined || (Number.isFinite(hoursNum) && hoursNum >= 0));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    const out: OpsCard = {
      id: card.id,
      title: f.title.trim(),
      site: f.site.trim(),
      due: f.due,
      assignee: f.assignee.trim(),
      assigneeKind: f.assigneeKind,
      status: f.status,
    };
    if (f.recurrence.trim()) out.recurrence = f.recurrence.trim();
    if (hoursNum !== undefined) out.hours = hoursNum;
    onSave(out);
  };

  return (
    <div
      className="ops-scrim"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
      onKeyDown={(e) => e.key === "Escape" && onClose()}
    >
      <form className="ops-dialog" role="dialog" aria-modal="true" aria-label={isNew ? "Add task" : "Edit task"} onSubmit={submit}>
        <header className="ops-dialog-head">
          <h2>{isNew ? "Add task" : "Edit task"}</h2>
          <button type="button" className="btn ghost icon" aria-label="Close" onClick={onClose}>
            <X />
          </button>
        </header>
        <div className="ops-form">
          <label className="wide">
            <span>Title</span>
            <input
              ref={titleRef}
              className="field"
              value={f.title}
              placeholder="e.g. Hive lens cleaning"
              onChange={(e) => set("title", e.target.value)}
            />
          </label>
          <label>
            <span>Site</span>
            <input className="field" list="ops-sites" value={f.site} onChange={(e) => set("site", e.target.value)} />
            <datalist id="ops-sites">
              {sites.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          </label>
          <label>
            <span>Due</span>
            <input className="field" type="date" value={f.due} onChange={(e) => set("due", e.target.value)} />
          </label>
          <label>
            <span>Assignee</span>
            <input
              className="field"
              list="ops-assignees"
              value={f.assignee}
              placeholder="Person or robot"
              onChange={(e) => {
                const v = e.target.value;
                setF((p) => ({ ...p, assignee: v, assigneeKind: isRobotName(v) ? "robot" : p.assigneeKind }));
              }}
            />
            <datalist id="ops-assignees">
              {assignees.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          </label>
          <label>
            <span>Assignee type</span>
            <select
              className="field"
              value={f.assigneeKind}
              onChange={(e) => set("assigneeKind", e.target.value as OpsCard["assigneeKind"])}
            >
              <option value="human">Person</option>
              <option value="robot">Robot</option>
            </select>
          </label>
          <label>
            <span>Status</span>
            <select className="field" value={f.status} onChange={(e) => set("status", e.target.value as Status)}>
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABEL[s]}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>Recurrence</span>
            <input
              className="field"
              value={f.recurrence}
              placeholder="e.g. every 2 weeks"
              onChange={(e) => set("recurrence", e.target.value)}
            />
          </label>
          <label>
            <span>Estimated hours</span>
            <input
              className="field"
              type="number"
              min={0}
              step={0.5}
              value={f.hours}
              onChange={(e) => set("hours", e.target.value)}
            />
          </label>
        </div>
        <footer className="ops-dialog-foot">
          {!isNew && (
            <button type="button" className="btn ops-danger" onClick={onDelete}>
              <Trash2 /> Delete
            </button>
          )}
          <span className="spacer" />
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={!valid}>
            {isNew ? "Add task" : "Save"}
          </button>
        </footer>
      </form>
    </div>
  );
}
