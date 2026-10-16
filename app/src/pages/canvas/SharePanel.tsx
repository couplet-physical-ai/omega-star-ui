// The board's side panel: people (members, invites, the people picker), share links, mentions and
// checklists. Every change goes to the server; the room then tells every open board.

import { useCallback, useEffect, useState } from "react";
import { AtSign, Check, ClipboardCopy, Link2, ListChecks, Trash2, UserPlus, Users, X } from "lucide-react";
import { all, failure, type CanvasApi, type CanvasInfo, type CreatedLink, type Invite, type Member, type Mention, type Person, type ShareLink } from "./api";
import { checklistSummaries, type ChecklistSummary } from "./checklists";
import { initials, pickable, searchable, subtitle } from "./people";

export type PanelTab = "people" | "link" | "mentions" | "checklists";

export interface PanelProps {
  canvas: CanvasInfo;
  api: CanvasApi;
  meId: string | null;
  tab: PanelTab;
  onTab(t: PanelTab): void;
  /** The live board's read (copperCanvas.read), for checklists. */
  readBoard(opts: unknown): unknown;
  zoomTo(ids: string[]): void;
  mentions: Mention[];
  onRevealMention(m: Mention): void;
  onMarkAllRead(): void;
  /** Members changed (chat mentions use them). */
  onMembers(members: Member[]): void;
  onLeft(): void;
  onClose(): void;
}

const TABS: { id: PanelTab; label: string; icon: typeof Users }[] = [
  { id: "people", label: "People", icon: Users },
  { id: "link", label: "Link", icon: Link2 },
  { id: "mentions", label: "Mentions", icon: AtSign },
  { id: "checklists", label: "Checklists", icon: ListChecks },
];

export function SharePanel(p: PanelProps) {
  const shared = p.canvas.kind === "shared";
  return (
    <aside className="cv-panel" aria-label="Canvas panel">
      <div className="cv-panel-head">
        <div className="seg cv-tabs" role="tablist">
          {TABS.map((t) => (
            <button key={t.id} role="tab" aria-selected={p.tab === t.id} className={p.tab === t.id ? "on" : ""} onClick={() => p.onTab(t.id)}>
              <t.icon aria-hidden />
              <span>{t.label}</span>
              {t.id === "mentions" && p.mentions.length > 0 && <span className="cv-badge">{p.mentions.length}</span>}
            </button>
          ))}
        </div>
        <button className="btn ghost icon" aria-label="Close the panel" onClick={p.onClose}>
          <X />
        </button>
      </div>
      <div className="cv-panel-body">
        {!shared && p.tab !== "checklists" ? <PersonalNote /> : <PanelBody p={p} />}
      </div>
    </aside>
  );
}

function PersonalNote() {
  return (
    <p className="muted cv-note">
      This is your personal canvas: only you can open it. Create a canvas from the canvas list to work on it with others.
    </p>
  );
}

function PanelBody({ p }: { p: PanelProps }) {
  switch (p.tab) {
    case "people":
      return <PeopleTab p={p} />;
    case "link":
      return <LinkTab api={p.api} canvas={p.canvas} />;
    case "mentions":
      return <MentionsTab mentions={p.mentions} onReveal={p.onRevealMention} onMarkAllRead={p.onMarkAllRead} />;
    case "checklists":
      return <ChecklistsTab readBoard={p.readBoard} zoomTo={p.zoomTo} />;
  }
}

// ---------- people ----------

function useRoster(api: CanvasApi, id: string, onMembers: (m: Member[]) => void) {
  const [members, setMembers] = useState<Member[]>([]);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    try {
      const [m, i] = await Promise.all([all((c) => api.members(id, c)), api.invites(id)]);
      setMembers(m);
      setInvites(i.items.filter((x) => x.status === "pending"));
      onMembers(m);
      setError(null);
    } catch (e) {
      setError(failure(e));
    }
  }, [api, id, onMembers]);
  useEffect(() => void reload(), [reload]);
  return { members, invites, error, setError, reload };
}

function PeopleTab({ p }: { p: PanelProps }) {
  const roster = useRoster(p.api, p.canvas.id, p.onMembers);
  const owner = p.canvas.role === "owner";
  const act = async (what: () => Promise<unknown>, after?: () => void) => {
    try {
      await what();
      after?.();
      await roster.reload();
    } catch (e) {
      roster.setError(failure(e));
    }
  };
  return (
    <div className="cv-section">
      <PeoplePicker api={p.api} ctx={{ meId: p.meId, members: roster.members, invites: roster.invites }} onInvite={(who) => act(() => p.api.invite(p.canvas.id, { person_id: who.person_id }))} />
      {roster.error && <p className="cv-error" role="alert">{roster.error}</p>}
      <h3 className="eyebrow">Members · {roster.members.length}</h3>
      <ul className="cv-list">
        {roster.members.map((m) => (
          <MemberRow key={m.user_id} m={m} me={m.user_id.toLowerCase() === p.meId} owner={owner} onRemove={(self) => act(() => p.api.removeMember(p.canvas.id, m.user_id), self ? p.onLeft : undefined)} />
        ))}
      </ul>
      {roster.invites.length > 0 && <h3 className="eyebrow">Invited · {roster.invites.length}</h3>}
      <ul className="cv-list">
        {roster.invites.map((i) => (
          <li key={i.id} className="cv-row">
            <Avatar name={i.invitee?.display_name || i.email} />
            <div className="cv-who">
              <span>{i.invitee?.display_name || i.email}</span>
              <span className="muted">{i.email} · waiting</span>
            </div>
            <button className="btn ghost" onClick={() => act(() => p.api.revokeInvite(p.canvas.id, i.id))}>
              Revoke
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function MemberRow({ m, me, owner, onRemove }: { m: Member; me: boolean; owner: boolean; onRemove(self: boolean): void }) {
  const name = m.display_name || m.email;
  const isOwner = m.role === "owner";
  return (
    <li className="cv-row">
      <Avatar name={name} />
      <div className="cv-who">
        <span>
          {name}
          {me && <span className="muted"> (you)</span>}
        </span>
        <span className="muted">{m.email}</span>
      </div>
      <span className={isOwner ? "pill accent" : "pill"}>{isOwner ? "Owner" : "Editor"}</span>
      {!isOwner && (owner || me) && <RemoveButton name={name} me={me} onRemove={onRemove} />}
    </li>
  );
}

function RemoveButton({ name, me, onRemove }: { name: string; me: boolean; onRemove(self: boolean): void }) {
  const label = me ? "Leave this canvas" : `Remove ${name}`;
  return (
    <button className="btn ghost icon" aria-label={label} title={me ? "Leave" : "Remove"} onClick={() => onRemove(me)}>
      <Trash2 />
    </button>
  );
}

function Avatar({ name, photo }: { name: string; photo?: string | null }) {
  if (photo) return <img className="cv-avatar" src={photo} alt="" referrerPolicy="no-referrer" />;
  return (
    <span className="cv-avatar" aria-hidden>
      {initials(name)}
    </span>
  );
}

function useSearch(api: CanvasApi, q: string) {
  const [results, setResults] = useState<Person[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!searchable(q)) return setResults([]);
    let dead = false;
    const t = setTimeout(() => {
      api.people(q).then(
        (r) => !dead && (setResults(r.items), setError(null)),
        (e) => !dead && setError(failure(e)),
      );
    }, 200);
    return () => {
      dead = true;
      clearTimeout(t);
    };
  }, [api, q]);
  return { results, error };
}

export function PeoplePicker({ api, ctx, onInvite }: { api: CanvasApi; ctx: Parameters<typeof pickable>[1]; onInvite(p: Person): Promise<void> }) {
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const { results, error } = useSearch(api, q);
  const offer = pickable(results, ctx);
  const invite = async (person: Person) => {
    setBusy(person.person_id);
    await onInvite(person);
    setBusy(null);
    setQ("");
  };
  return (
    <div className="cv-picker">
      <div className="cv-picker-row">
        <input className="field" type="search" placeholder="Invite people by name or email" aria-label="Find people to invite" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="field" aria-label="Role" value="editor" disabled title="Omegastar adds everyone you invite as an editor">
          <option value="editor">Can edit</option>
        </select>
      </div>
      {error && <p className="cv-error">{error}</p>}
      {searchable(q) && (
        <ul className="cv-list cv-results" aria-label="People">
          {offer.map((person) => (
            <li key={person.person_id} className="cv-row">
              <Avatar name={person.name || person.email} photo={person.photo_url} />
              <div className="cv-who">
                <span>{person.name || person.email}</span>
                <span className="muted">{subtitle(person)}</span>
              </div>
              <button className="btn" disabled={busy === person.person_id} onClick={() => void invite(person)}>
                <UserPlus aria-hidden /> Invite
              </button>
            </li>
          ))}
          {offer.length === 0 && <li className="muted cv-note">Nobody new matches. Only people who have signed in to Omegastar can be invited.</li>}
        </ul>
      )}
    </div>
  );
}

// ---------- share links ----------

function copy(text: string, done: () => void) {
  void navigator.clipboard?.writeText(text).then(done, () => {});
}

function LinkTab({ api, canvas }: { api: CanvasApi; canvas: CanvasInfo }) {
  const owner = canvas.role === "owner";
  const [links, setLinks] = useState<ShareLink[]>([]);
  const [made, setMade] = useState<CreatedLink | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    if (!owner) return;
    try {
      setLinks((await api.links(canvas.id)).items);
    } catch (e) {
      setError(failure(e));
    }
  }, [api, canvas.id, owner]);
  useEffect(() => void reload(), [reload]);
  const run = async (what: () => Promise<unknown>) => {
    try {
      setError(null);
      await what();
      await reload();
    } catch (e) {
      setError(failure(e));
    }
  };
  const create = () => run(async () => setMade(await api.createLink(canvas.id)));
  return (
    <div className="cv-section">
      <p className="muted cv-note">Anyone at Exowatt with the link can join this canvas as an editor once they confirm.</p>
      {made ? (
        <div className="cv-link">
          <input className="field mono" readOnly value={made.app_url} aria-label="Share link" onFocus={(e) => e.currentTarget.select()} />
          <button className="btn primary" onClick={() => copy(made.app_url, () => setCopied(true))}>
            {copied ? <Check aria-hidden /> : <ClipboardCopy aria-hidden />} {copied ? "Copied" : "Copy"}
          </button>
        </div>
      ) : (
        <button className="btn primary" onClick={() => void create()}>
          <Link2 aria-hidden /> Create a share link
        </button>
      )}
      {made && <p className="muted cv-note">Copy it now: Omegastar shows a link only once. Revoke it below when it shouldn’t work any more.</p>}
      {error && <p className="cv-error" role="alert">{error}</p>}
      {owner && <LinkList links={links} onRevoke={(l) => run(() => api.revokeLink(canvas.id, l.id))} onRevokeAll={() => run(() => api.revokeAllLinks(canvas.id).then(() => setMade(null)))} />}
    </div>
  );
}

function LinkList({ links, onRevoke, onRevokeAll }: { links: ShareLink[]; onRevoke(l: ShareLink): void; onRevokeAll(): void }) {
  if (!links.length) return null;
  return (
    <>
      <h3 className="eyebrow">Active links · {links.length}</h3>
      <ul className="cv-list">
        {links.map((l) => (
          <li key={l.id} className="cv-row">
            <Link2 aria-hidden className="cv-row-icon" />
            <div className="cv-who">
              <span>Made {new Date(l.created_at).toLocaleDateString()}</span>
              <span className="muted">
                {l.uses} {l.uses === 1 ? "join" : "joins"}
              </span>
            </div>
            <button className="btn ghost" onClick={() => onRevoke(l)}>
              Revoke
            </button>
          </li>
        ))}
      </ul>
      {links.length > 1 && (
        <button className="btn ghost" onClick={onRevokeAll}>
          Revoke every link
        </button>
      )}
    </>
  );
}

// ---------- mentions ----------

function MentionsTab({ mentions, onReveal, onMarkAllRead }: { mentions: Mention[]; onReveal(m: Mention): void; onMarkAllRead(): void }) {
  if (!mentions.length) return <p className="muted cv-note">No unread mentions here. When someone @mentions you in this canvas’s chat, it shows up here.</p>;
  return (
    <div className="cv-section">
      <ul className="cv-list">
        {mentions.map((m) => (
          <li key={m.id}>
            <button className="cv-row cv-row-button" onClick={() => onReveal(m)}>
              <Avatar name={m.from.display_name || m.from.email} />
              <div className="cv-who">
                <span>{m.from.display_name || m.from.email}</span>
                <span className="muted cv-excerpt">{m.excerpt}</span>
              </div>
            </button>
          </li>
        ))}
      </ul>
      <button className="btn ghost" onClick={onMarkAllRead}>
        Mark all read
      </button>
    </div>
  );
}

// ---------- checklists ----------

function ChecklistsTab({ readBoard, zoomTo }: { readBoard(opts: unknown): unknown; zoomTo(ids: string[]): void }) {
  const [items, setItems] = useState<ChecklistSummary[] | null>(null);
  const load = useCallback(() => {
    try {
      setItems(checklistSummaries(readBoard({ types: ["checklist"] })));
    } catch {
      setItems([]);
    }
  }, [readBoard]);
  useEffect(load, [load]);
  if (!items) return null;
  return (
    <div className="cv-section">
      {items.length === 0 && <p className="muted cv-note">No checklists on this board yet. Add one from the board’s toolbar.</p>}
      <ul className="cv-list">
        {items.map((c) => (
          <li key={c.id}>
            <button className="cv-row cv-row-button" onClick={() => zoomTo([c.id])}>
              <ListChecks aria-hidden className="cv-row-icon" />
              <div className="cv-who">
                <span>{c.title}</span>
                <span className="muted">
                  {c.picked} of {c.rows} picked{c.tally.length > 0 && ` · ${c.tally.map(([k, n]) => `${k} ${n}`).join(", ")}`}
                </span>
              </div>
            </button>
          </li>
        ))}
      </ul>
      <button className="btn ghost" onClick={load}>
        Refresh
      </button>
    </div>
  );
}
