import { useEffect, useMemo, useRef, useState } from "react";
import { CalendarRange, Plus, Trash2, X } from "lucide-react";
import { debounce, store } from "../../omega/store";
import { useStoreReload } from "../../omega/storeEvents";
import type { PageProps } from "../types";
import {
  DAY,
  LABEL_MAX,
  bands,
  fmtDay,
  layoutBand,
  localDay,
  normaliseDoc,
  normaliseMilestone,
  parseDay,
  prettyDay,
  prettyRange,
  seedDoc,
  sortMilestones,
  storeKey,
  STATUSES,
  ZOOMS,
  type Milestone,
  type Scale,
  type Status,
  type Zoom,
} from "./timeline";
import "./TimelinePage.css";

const LANE = 30;
const ZOOM_LABEL: Record<Zoom, string> = { week: "Week", quarter: "Quarter", all: "All" };
const STATUS_LABEL: Record<Status, string> = { done: "Done", planned: "Planned", proposed: "Proposed" };

interface Draft {
  id?: string;
  title: string;
  start: string;
  end: string;
  status: Status;
  owner: string;
  note: string;
}

const toDraft = (m: Milestone): Draft => ({
  id: m.id,
  title: m.title,
  start: m.start,
  end: m.end ?? "",
  status: m.status,
  owner: m.owner ?? "",
  note: m.note ?? "",
});

export default function TimelinePage({ tab, space, setParams }: PageProps) {
  const key = storeKey(tab.id);
  const today = localDay();
  const zp = tab.page.params?.zoom as Zoom | undefined;
  const zoom: Zoom = zp && ZOOMS.includes(zp) ? zp : "all";

  const [items, setItems] = useState<Milestone[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState("");
  const [armDelete, setArmDelete] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const dirty = useRef(false);
  const [reloads, setReloads] = useState(0);

  // Load (seed when absent or unreadable); again when someone else (a page tool) changes it.
  useEffect(() => {
    let alive = true;
    Promise.resolve()
      .then(() => store.get(key))
      .then((raw) => normaliseDoc(raw) ?? seedDoc())
      .catch(() => seedDoc())
      .then((d) => alive && setItems(d.milestones));
    return () => {
      alive = false;
    };
  }, [key, reloads]);

  // Autosave (debounced) after edits; flush on unmount.
  const save = useMemo(
    () =>
      debounce((k: string, ms: Milestone[]) => {
        Promise.resolve()
          .then(() => store.set(k, { v: 1, milestones: ms }))
          .then(() => setSaveFailed(false))
          .catch(() => setSaveFailed(true));
      }, 400),
    [],
  );
  useEffect(() => {
    if (items && dirty.current) save(key, items);
  }, [items, key, save]);
  useEffect(() => () => save.flush(), [save]);
  useStoreReload(key, () => {
    // Their write wins: drop our pending autosave and don't echo the reload back.
    save.cancel?.();
    dirty.current = false;
    setReloads((n) => n + 1);
  });

  const update = (fn: (ms: Milestone[]) => Milestone[]) => {
    dirty.current = true;
    setItems((ms) => (ms ? fn(ms) : ms));
  };

  const openNew = () => {
    setSelected(null);
    setError("");
    setArmDelete(false);
    setDraft({ title: "", start: fmtDay(today), end: "", status: "planned", owner: "", note: "" });
  };
  const openEdit = (m: Milestone) => {
    setSelected(m.id);
    setError("");
    setArmDelete(false);
    setDraft(toDraft(m));
  };
  const close = () => {
    setDraft(null);
    setError("");
    setArmDelete(false);
  };

  const commit = () => {
    if (!draft) return;
    if (!draft.title.trim()) return setError("Give the milestone a title.");
    const s = parseDay(draft.start);
    if (s === null) return setError("Start needs a date.");
    if (draft.end) {
      const e = parseDay(draft.end);
      if (e === null) return setError("End is not a valid date.");
      if (e < s) return setError("End is before start.");
    }
    const m = normaliseMilestone({ ...draft, id: draft.id });
    if (!m) return setError("That milestone is not valid.");
    update((ms) => (draft.id && ms.some((x) => x.id === draft.id) ? ms.map((x) => (x.id === m.id ? m : x)) : [...ms, m]));
    setSelected(m.id);
    close();
  };

  const remove = () => {
    if (!draft?.id) return;
    if (!armDelete) return setArmDelete(true);
    const id = draft.id;
    update((ms) => ms.filter((x) => x.id !== id));
    setSelected(null);
    close();
  };

  const view = useMemo(() => (items ? bands(items, today) : null), [items, today]);
  const sorted = useMemo(() => (items ? sortMilestones(items) : []), [items]);

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft((d) => (d ? { ...d, [k]: v } : d));

  return (
    <div className="page tl">
      <div className="toolbar">
        <CalendarRange size={16} className="tl-ico" />
        <span className="title">Deployment timeline</span>
        <div className="tl-seg" role="group" aria-label="Zoom">
          {ZOOMS.map((z) => (
            <button
              key={z}
              className={`btn ghost${z === zoom ? " on" : ""}`}
              aria-pressed={z === zoom}
              onClick={() => setParams({ zoom: z })}
            >
              {ZOOM_LABEL[z]}
            </button>
          ))}
        </div>
        <div className="spacer" />
        {saveFailed && <span className="pill warn">Not saved</span>}
        <button className="btn primary" onClick={openNew}>
          <Plus /> Add milestone
        </button>
      </div>

      <div className="page-pad tl-pad">
        <div className="page-head">
          <div>
            <div className="eyebrow">{space.name}</div>
            <h1>Deployment timeline</h1>
            <p className="sub">Milestones from first flight to a 10 MW site</p>
          </div>
        </div>

        <div className={`tl-main${draft ? " with-panel" : ""}`}>
          <div className="tl-charts">
            {!view ? (
              <div className="card muted">Loading milestones…</div>
            ) : (
              <>
                {zoom !== "quarter" && (
                  <Band
                    name="So far"
                    detail={`Daily · ${prettyDay(view.daily.from)} – ${prettyDay(view.daily.to - DAY)}`}
                    scale={view.daily}
                    items={view.sofar}
                    today={today}
                    selected={selected}
                    onPick={openEdit}
                  />
                )}
                {zoom !== "week" && (
                  <Band
                    name="Road ahead"
                    detail="Quarterly · proposed milestones are from the Exec Summary"
                    scale={view.quarterly}
                    items={view.ahead}
                    today={today}
                    selected={selected}
                    onPick={openEdit}
                  />
                )}
                <div className="tl-legend muted">
                  <span><i className="tl-key done" /> Done</span>
                  <span><i className="tl-key planned" /> Planned</span>
                  <span><i className="tl-key proposed" /> Proposed</span>
                  <span><i className="tl-key today" /> Today</span>
                </div>
              </>
            )}
          </div>

          {draft && (
            <aside
              className="card tl-panel"
              aria-label={draft.id ? "Edit milestone" : "New milestone"}
              onKeyDown={(e) => {
                if (e.key === "Escape") close();
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) commit();
              }}
            >
              <div className="tl-panel-head">
                <strong>{draft.id ? "Edit milestone" : "New milestone"}</strong>
                <button className="btn ghost icon" aria-label="Close" onClick={close}>
                  <X />
                </button>
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  commit();
                }}
              >
                <label>
                  <span>Title</span>
                  <input className="field" autoFocus value={draft.title} onChange={(e) => set("title", e.target.value)} />
                </label>
                <div className="tl-row">
                  <label>
                    <span>Start</span>
                    <input className="field" type="date" value={draft.start} onChange={(e) => set("start", e.target.value)} />
                  </label>
                  <label>
                    <span>End (optional)</span>
                    <input className="field" type="date" value={draft.end} onChange={(e) => set("end", e.target.value)} />
                  </label>
                </div>
                <div className="tl-row">
                  <label>
                    <span>Status</span>
                    <select className="field" value={draft.status} onChange={(e) => set("status", e.target.value as Status)}>
                      {STATUSES.map((s) => (
                        <option key={s} value={s}>
                          {STATUS_LABEL[s]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span>Owner</span>
                    <input className="field" value={draft.owner} onChange={(e) => set("owner", e.target.value)} />
                  </label>
                </div>
                <label>
                  <span>Note</span>
                  <textarea className="field tl-note" rows={3} value={draft.note} onChange={(e) => set("note", e.target.value)} />
                </label>
                {error && <div className="tl-error" role="alert">{error}</div>}
                <div className="tl-actions">
                  {draft.id && (
                    <button type="button" className={`btn${armDelete ? " tl-danger" : " ghost"}`} onClick={remove}>
                      <Trash2 /> {armDelete ? "Click again to delete" : "Delete"}
                    </button>
                  )}
                  <div className="spacer" />
                  <button type="button" className="btn ghost" onClick={close}>
                    Cancel
                  </button>
                  <button type="submit" className="btn primary">
                    Save
                  </button>
                </div>
              </form>
            </aside>
          )}
        </div>

        <h2 className="tl-h2">All milestones</h2>
        <div className="card tl-tablecard">
          {sorted.length === 0 ? (
            <div className="muted tl-none">No milestones yet. Add the first one.</div>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Milestone</th>
                  <th>Status</th>
                  <th>Owner</th>
                  <th>Note</th>
                </tr>
              </thead>
              <tbody>
                {sorted.map((m) => (
                  <tr
                    key={m.id}
                    className={m.id === selected ? "sel" : undefined}
                    onClick={() => openEdit(m)}
                    data-testid="tl-row"
                  >
                    <td className="mono tl-date">{prettyRange(m)}</td>
                    <td>{m.title}</td>
                    <td>
                      <span className={`pill tl-pill ${m.status}`}>{STATUS_LABEL[m.status]}</span>
                    </td>
                    <td className="muted">{m.owner ?? ""}</td>
                    <td className="muted">{m.note ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}

interface BandProps {
  name: string;
  detail: string;
  scale: Scale;
  items: Milestone[];
  today: number;
  selected: string | null;
  onPick(m: Milestone): void;
}

function Band({ name, detail, scale, items, today, selected, onPick }: BandProps) {
  const { placed, lanes } = useMemo(() => layoutBand(items, scale), [items, scale]);
  const scroller = useRef<HTMLDivElement>(null);
  const todayIn = today >= scale.from && today < scale.to;
  const todayX = scale.point(today);
  const height = Math.max(1, lanes) * LANE + 16;

  // Bring today into view when the band first draws (or its scale changes).
  useEffect(() => {
    const el = scroller.current;
    if (el && todayIn && el.clientWidth > 0) el.scrollLeft = Math.max(0, todayX - el.clientWidth * 0.6);
  }, [todayIn, todayX]);

  return (
    <section className="card tl-band" aria-label={name}>
      <div className="tl-band-head">
        <span className="eyebrow">{name}</span>
        <span className="muted tl-detail">{detail}</span>
      </div>
      <div className="tl-scroll" ref={scroller}>
        <div className="tl-canvas" style={{ width: scale.width + LABEL_MAX }}>
          <div className="tl-ticks">
            {scale.ticks.map((t) => (
              <div key={t.key} className={`tl-tick${t.today ? " today" : ""}`} style={{ left: t.x, width: t.w }}>
                <span>{t.label}</span>
                {t.sub && <small>{t.sub}</small>}
              </div>
            ))}
          </div>
          <div className="tl-lanes" style={{ height }}>
            {scale.ticks.map((t) => (
              <div
                key={t.key}
                className={`tl-col${t.today ? " today" : ""}`}
                style={{ left: t.x, width: t.w }}
              />
            ))}
            {todayIn && (
              <div className="tl-now" style={{ left: todayX }} title={`Today, ${prettyDay(today)}`}>
                <span>Today</span>
              </div>
            )}
            {placed.length === 0 && <div className="tl-none muted">No milestones in this window.</div>}
            {placed.map((p) => (
              <button
                key={p.m.id}
                className={`tl-item ${p.m.status} ${p.range ? "range" : "point"}${p.m.id === selected ? " sel" : ""}`}
                style={{
                  left: p.range ? p.x0 : p.x0 - 7,
                  top: 8 + p.lane * LANE,
                  width: p.range ? p.x1 - p.x0 : undefined,
                }}
                title={`${p.m.title} · ${prettyRange(p.m)} · ${STATUS_LABEL[p.m.status]}${p.m.owner ? ` · ${p.m.owner}` : ""}`}
                onClick={() => onPick(p.m)}
              >
                {p.range ? <span className="tl-bar" /> : <span className="tl-diamond" />}
                <span className="tl-label" style={{ maxWidth: LABEL_MAX }}>
                  {p.m.title}
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
