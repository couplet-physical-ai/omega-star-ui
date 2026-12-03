// A space's plan on its Dashboard, all from Omegastar (workspace.*): goals (editable), the profile's
// summary, "where it stands" and links, and milestones. One collapsed "Plan" Section at the foot of the
// Dashboard (open on R&D, which has no live numbers of its own). Signed out or empty, each part says so
// plainly; nothing is filled in locally.

import { useMemo, useRef, useState } from "react";
import { ArrowRight, Check, ChevronRight, FolderGit2, Globe, Pencil, Plus, Trash2 } from "lucide-react";
import { isDesktop } from "../../omega";
import { DictateButton } from "../../shell/dictation/DictateButton";
import {
  useLookup, useTable, useWrite, uuidv7,
  type Milestone, type Person, type ProfileLink, type SpaceGoal, type SpaceProfile,
} from "../../omega/data";
import { useOsGate } from "../../shell/SignInGate";
import { SiteIcon } from "../../shell/Favicon";
import { siteKey } from "../../shell/favicons";
import { Badge, Empty, Section } from "../../ui/flow";
import { openInWindow } from "../embed/embed";
import { goalLink, goalsOf, machinesOf, milestonesOf, nextPosition, personName, profileOf, progress, shortDate } from "./home";

const byId = (p: Person) => p.id;

/** Everything Omegastar holds for one space, from the mirror (no fetch). */
export function useSpaceContent(spaceId: string) {
  const gate = useOsGate();
  const goalRows = useTable("space_goals");
  const profileRows = useTable("space_profiles");
  const milestoneRows = useTable("milestones");
  const machineRows = useTable("machines");
  const people = useLookup("people", byId);
  return {
    gate,
    people,
    goals: useMemo(() => goalsOf(goalRows, spaceId), [goalRows, spaceId]),
    profile: useMemo(() => profileOf(profileRows, spaceId), [profileRows, spaceId]),
    milestones: useMemo(() => milestonesOf(milestoneRows, spaceId), [milestoneRows, spaceId]),
    machines: useMemo(() => machinesOf(machineRows, spaceId), [machineRows, spaceId]),
  };
}

export type SpaceContent = ReturnType<typeof useSpaceContent>;

const stamp = () => new Date().toISOString();

/** Creates the space's profile on its first edit, else patches it (optimistic either way). */
export function useProfileSave(spaceId: string, profile: SpaceProfile | null) {
  const w = useWrite();
  const save = (patch: Partial<Pick<SpaceProfile, "summary" | "where_it_stands">>) => {
    if (profile) {
      const row = { ...profile, ...patch, updated_at: stamp() };
      return w.write("PATCH", `/space-profiles/${profile.id}`, patch, { optimistic: { type: "space_profiles", row } }).catch(() => {});
    }
    const row: SpaceProfile = {
      id: uuidv7(), space_id: spaceId, owner_person_id: null, summary: "", where_it_stands: "", links: [],
      created_at: stamp(), updated_at: stamp(), ...patch,
    };
    const body = { id: row.id, space_id: spaceId, ...patch };
    return w.write("POST", "/space-profiles", body, { optimistic: { type: "space_profiles", row } }).catch(() => {});
  };
  return { save, error: w.error, clearError: w.clearError };
}

// ---------- goals ----------

function useGoalWrites(spaceId: string, goals: readonly SpaceGoal[]) {
  const w = useWrite();
  const path = (g: SpaceGoal) => `/space-goals/${g.id}`;
  const patch = (g: SpaceGoal, p: Partial<SpaceGoal>) =>
    void w.write("PATCH", path(g), p, { optimistic: { type: "space_goals", row: { ...g, ...p, updated_at: stamp() } } }).catch(() => {});
  const remove = (g: SpaceGoal) => void w.write("DELETE", path(g), undefined, { optimistic: { type: "space_goals", remove: g.id } }).catch(() => {});
  const add = (title: string) => {
    const t = title.trim();
    if (!t) return;
    const row: SpaceGoal = {
      id: uuidv7(), space_id: spaceId, title: t, status: "open", owner_person_id: null, due_on: null,
      position: nextPosition(goals), created_at: stamp(), updated_at: stamp(),
    };
    const body = { id: row.id, space_id: spaceId, title: t, position: row.position };
    void w.write("POST", "/space-goals", body, { optimistic: { type: "space_goals", row } }).catch(() => {});
  };
  return {
    add,
    remove,
    toggle: (g: SpaceGoal) => patch(g, { status: g.status === "done" ? "open" : "done" }),
    rename: (g: SpaceGoal, title: string) => (title.trim() ? title.trim() !== g.title && patch(g, { title: title.trim() }) : remove(g)),
    error: w.error,
    retry: () => void w.retry().catch(() => {}),
  };
}

interface GoalsProps {
  spaceId: string;
  content: SpaceContent;
  onOpen(kind: string, params?: Record<string, string>): void;
  /** Open with the new-goal field showing and focused (the empty-state "Add a goal" was clicked). */
  adding?: boolean;
}

export function Goals({ spaceId, content, onOpen, adding: startAdding = false }: GoalsProps) {
  const { gate, goals, people } = content;
  const writes = useGoalWrites(spaceId, goals);
  const [draft, setDraft] = useState("");
  const [adding, setAdding] = useState(startAdding);
  const p = progress(goals);
  return (
    <section className="home-block home-goals">
      <div className="home-section-head">
        <h2 className="home-h">Goals</h2>
        {p.total > 0 && <span className="muted home-goals-count">{p.done}/{p.total}</span>}
      </div>
      {p.total > 0 && (
        <div className="home-progress" aria-hidden>
          <span style={{ width: `${(100 * p.done) / p.total}%` }} />
        </div>
      )}
      {gate.state === "signed-out" ? (
        <p className="muted home-none">Goals are kept in Omega Star. Sign in to see and edit this space's goals.</p>
      ) : !gate.show ? (
        <p className="muted home-none">Loading…</p>
      ) : (
        <>
          <ul className="home-goal-list">
            {goals.length === 0 && <li className="muted home-none home-empty">No goals yet.</li>}
            {goals.map((g) => (
              <GoalRow key={g.id} goal={g} owner={personName(people, g.owner_person_id)} writes={writes} onOpen={onOpen} />
            ))}
          </ul>
          {writes.error && (
            <p className="home-goal-error" role="alert">
              Couldn't save: {writes.error.message}{" "}
              <button className="btn ghost" onClick={writes.retry}>Retry</button>
            </p>
          )}
          {adding ? (
            <form
              className="home-goal-add"
              onSubmit={(e) => {
                e.preventDefault();
                writes.add(draft);
                setDraft("");
              }}
            >
              <Plus size={15} aria-hidden className="muted" />
              <input
                className="field"
                autoFocus
                placeholder="What should this space get done?"
                aria-label="New goal"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => e.key === "Escape" && (setAdding(false), setDraft(""))}
              />
              <button className="btn" type="submit" disabled={!draft.trim()}>
                Add
              </button>
            </form>
          ) : (
            <button type="button" className="btn ghost home-goal-new" onClick={() => setAdding(true)}>
              <Plus size={15} aria-hidden /> Add a goal
            </button>
          )}
        </>
      )}
    </section>
  );
}

function GoalRow({ goal: g, owner, writes, onOpen }: { goal: SpaceGoal; owner: string | null; writes: ReturnType<typeof useGoalWrites>; onOpen: GoalsProps["onOpen"] }) {
  const [editing, setEditing] = useState(false);
  const done = g.status === "done";
  const link = goalLink(g.title);
  const meta = [owner, g.due_on ? `due ${shortDate(g.due_on)}` : null].filter(Boolean).join(" · ");
  return (
    <li className={`home-goal${done ? " done" : ""}`}>
      <button className="home-check" role="checkbox" aria-checked={done} aria-label={g.title} onClick={() => writes.toggle(g)}>
        {done && <Check size={13} strokeWidth={3} />}
      </button>
      {editing ? (
        <input
          className="field home-goal-edit"
          autoFocus
          defaultValue={g.title}
          aria-label="Goal"
          onBlur={(e) => {
            writes.rename(g, e.currentTarget.value);
            setEditing(false);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
            if (e.key === "Escape") setEditing(false);
          }}
        />
      ) : (
        <span className="home-goal-text" onDoubleClick={() => setEditing(true)}>
          {g.title}
          {meta && <span className="home-goal-meta muted">{meta}</span>}
        </span>
      )}
      {!editing && link && (
        <button className="home-goal-link" onClick={() => onOpen(link.kind, link.params)}>
          {link.label}
          <ArrowRight size={13} aria-hidden />
        </button>
      )}
      <span className="home-goal-tools">
        <button className="btn ghost icon" title="Rename" aria-label={`Rename ${g.title}`} onClick={() => setEditing(true)}>
          <Pencil />
        </button>
        <button className="btn ghost icon" title="Remove" aria-label={`Remove ${g.title}`} onClick={() => writes.remove(g)}>
          <Trash2 />
        </button>
      </span>
    </li>
  );
}

// ---------- profile: where it stands, links ----------

/** The edit form for a profile text: Save (or ⌘↩) keeps it, Escape or Cancel drops it. */
interface TextEditorProps {
  value: string;
  label: string;
  placeholder?: string;
  onSave(v: string): void;
  onCancel(): void;
}

export function TextEditor({ value, label, placeholder, onSave, onCancel }: TextEditorProps) {
  const [draft, setDraft] = useState(value);
  const area = useRef<HTMLTextAreaElement>(null);
  return (
    <form
      className="home-desc-edit"
      onSubmit={(e) => {
        e.preventDefault();
        onSave(draft.trim());
      }}
    >
      <textarea
        ref={area}
        className="field"
        autoFocus
        rows={3}
        value={draft}
        aria-label={label}
        placeholder={placeholder}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") onCancel();
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) e.currentTarget.form?.requestSubmit();
        }}
      />
      <div className="home-desc-actions">
        <DictateButton targetRef={area} label={`dictation for ${label.toLowerCase()}`} />
        <button className="btn primary" type="submit">
          Save
        </button>
        <button className="btn ghost" type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

export function WhereItStands({ spaceId, profile, editing: startEditing = false }: { spaceId: string; profile: SpaceProfile | null; editing?: boolean }) {
  const { save, error } = useProfileSave(spaceId, profile);
  const [editing, setEditing] = useState(startEditing);
  const text = profile?.where_it_stands ?? "";
  return (
    <section className="home-block home-now">
      <div className="home-section-head">
        <h2 className="home-h">Where it stands</h2>
        {!editing && (
          <button className="btn ghost icon" title="Edit" aria-label="Edit where it stands" onClick={() => setEditing(true)}>
            <Pencil />
          </button>
        )}
      </div>
      {editing ? (
        <TextEditor
          value={text}
          label="Where it stands"
          placeholder="Where this space stands today, in a sentence or two"
          onCancel={() => setEditing(false)}
          onSave={(v) => {
            setEditing(false);
            if (v !== text) void save({ where_it_stands: v });
          }}
        />
      ) : text ? (
        <p>{text}</p>
      ) : (
        <p className="muted home-empty">
          Not written yet ·{" "}
          <button type="button" className="home-inline-btn" onClick={() => setEditing(true)}>
            Write it
          </button>
        </p>
      )}
      {error && <p className="home-goal-error" role="alert">Couldn't save: {error.message}</p>}
    </section>
  );
}

export function Links({ links }: { links: readonly ProfileLink[] }) {
  return (
    <section className="home-block home-links">
      <h2 className="home-h">Repos &amp; boards</h2>
      <ul>
        {links.map((l) => (
          <li key={l.url}>
            <button className="home-link" onClick={() => void openInWindow(l.url, l.label, isDesktop)} title={l.url}>
              {siteKey(l.url) ? <SiteIcon url={l.url} label={l.label} size={16} className="home-link-site" /> : l.url.includes("github.com") ? <FolderGit2 size={16} aria-hidden /> : <Globe size={16} aria-hidden />}
              <span className="home-link-text">
                <span className="home-link-label">{l.label}</span>
                {l.note && <span className="muted">{l.note}</span>}
              </span>
              <ChevronRight size={15} className="home-link-go" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

// ---------- milestones ----------

export function Milestones({ items }: { items: readonly Milestone[] }) {
  return (
    <section className="home-block home-sofar">
      <h2 className="home-h">Milestones</h2>
      <ol>
        {items.map((m) => (
          <li key={m.id} className={m.status === "planned" ? "planned" : undefined}>
            <span className="home-sofar-date mono" title={m.date}>
              {shortDate(m.date)}
            </span>
            <span className="home-sofar-mark" aria-hidden />
            <span>
              {m.url ? (
                <button className="home-sofar-link" onClick={() => void openInWindow(m.url!, m.title, isDesktop)} title={m.url}>
                  {m.title}
                </button>
              ) : (
                m.title
              )}
              {m.status === "planned" && <span className="muted"> · planned</span>}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

// ---------- the Plan section ----------

interface PlanProps {
  spaceId: string;
  content: SpaceContent;
  /** A catalog space keeps its summary in Omegastar; a user-made one keeps a description in its tab. */
  catalogSpace: boolean;
  description: string;
  onDescription(v: string): void;
  onOpen(kind: string, params?: Record<string, string>): void;
  /** R&D: the plan is the page, so it starts open. */
  leads?: boolean;
  /** The layout's name for the section. */
  title?: string;
}

/** Goals, where it stands, links and milestones in one Section; one line with one button while all are empty. */
export function Plan({ spaceId, content, catalogSpace, description, onDescription, onOpen, leads = false, title = "Plan" }: PlanProps) {
  const { profile, goals, milestones } = content;
  const [start, setStart] = useState<null | "goal" | "where">(null);
  const p = progress(goals);
  const empty = goals.length === 0 && !profile?.where_it_stands && milestones.length === 0 && !(profile?.links.length ?? 0);
  // Nothing written at all: one line and one button; starting shows the goal field, where it stands and the summary.
  const blank = empty && !start && !(catalogSpace ? profile?.summary : description);
  return (
    <Section
      title={title}
      count={p.total || null}
      badges={p.total ? <Badge tone={p.done === p.total ? "good" : "neutral"} plain>{p.done} done</Badge> : undefined}
      defaultOpen={leads}
      persistKey={`space.home.${spaceId}.plan`}
      className="home-plan"
    >
      {blank ? (
        <Empty action={<button type="button" className="btn" onClick={() => setStart("goal")}>Start the plan</button>}>No plan yet</Empty>
      ) : empty && !start ? (
        <Empty action={<button type="button" className="btn" onClick={() => setStart("goal")}>Add a goal</button>}>No goals yet</Empty>
      ) : (
        <div className="home-grid">
          <Goals spaceId={spaceId} content={content} onOpen={onOpen} adding={start === "goal"} />
          <div className="home-side">
            <WhereItStands spaceId={spaceId} profile={profile} editing={start === "where"} />
            {profile && profile.links.length > 0 && <Links links={profile.links} />}
          </div>
        </div>
      )}
      {milestones.length > 0 && <Milestones items={milestones} />}
      {blank ? null : catalogSpace ? <Summary spaceId={spaceId} profile={profile} /> : <Description value={description} onSave={onDescription} />}
    </Section>
  );
}

/** A catalog space's one-line summary (the header's tip): its owner's words, written here. */
function Summary({ spaceId, profile }: { spaceId: string; profile: SpaceProfile | null }) {
  const { save } = useProfileSave(spaceId, profile);
  const summary = profile?.summary ?? "";
  const [editing, setEditing] = useState(false);
  if (editing)
    return (
      <TextEditor
        value={summary}
        label="Summary"
        placeholder="What this space is for, in a sentence"
        onCancel={() => setEditing(false)}
        onSave={(v) => {
          setEditing(false);
          if (v !== summary) void save({ summary: v });
        }}
      />
    );
  return (
    <button type="button" className="btn ghost home-about" onClick={() => setEditing(true)}>
      <Pencil size={14} aria-hidden /> {summary ? "Edit the summary" : "Write a summary"}
    </button>
  );
}

/** A user-made space's description (its tab params). */
function Description({ value, onSave }: { value: string; onSave(v: string): void }) {
  const [editing, setEditing] = useState(false);
  if (editing)
    return (
      <TextEditor
        value={value}
        label="Description"
        placeholder="What this space is for"
        onCancel={() => setEditing(false)}
        onSave={(v) => {
          onSave(v);
          setEditing(false);
        }}
      />
    );
  return (
    <button type="button" className="btn ghost home-about" onClick={() => setEditing(true)}>
      <Pencil size={14} aria-hidden /> {value ? "Edit the description" : "Add a description"}
    </button>
  );
}
