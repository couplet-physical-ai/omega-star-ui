// The board's side panel: People (members, invites, the people picker and "Anyone with the
// link"), Mentions and Checklists. Every change goes to the server; the room then tells every open
// board. Below 700 px wide it covers the board as a sheet.

import { useCallback, useEffect, useRef, useState } from "react";
import { writeClipboard } from "../../shell/share/copy";
import { ArrowLeft, AtSign, Check, ClipboardCopy, Link2, ListChecks, UserPlus, Users, X } from "lucide-react";
import { ConfirmDialog, InlineConfirm, relText, when, When } from "../../ui/human";
import { all, failure, type CanvasApi, type CanvasInfo, type CreatedLink, type Invite, type Member, type Mention, type Person, type ShareLink } from "./api";
import { checklistSummaries, type ChecklistSummary } from "./checklists";
import { canvasName, SectionTitle } from "./chrome";
import { initials, pickable, searchable, subtitle } from "./people";

/** "link" is kept for callers that still ask for it: it opens People, where the links are. */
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

const TABS: { id: PanelTab; label: string; icon: typeof Users; shared?: boolean }[] = [
  { id: "people", label: "People", icon: Users, shared: true },
  { id: "mentions", label: "Mentions", icon: AtSign, shared: true },
  { id: "checklists", label: "Checklists", icon: ListChecks },
];

export function SharePanel(p: PanelProps) {
  const shared = p.canvas.kind === "shared";
  const tab: PanelTab = p.tab === "link" ? "people" : !shared && p.tab !== "checklists" ? "checklists" : p.tab;
  const tabs = TABS.filter((t) => shared || !t.shared);
  return (
    <aside className="cv-panel" aria-label={tab === "people" ? `Share “${canvasName(p.canvas)}”` : "Canvas panel"}>
      <div className="cv-panel-head">
        <button className="btn ghost icon cv-panel-back" aria-label="Back to the board" title="Back to the board" onClick={p.onClose}>
          <ArrowLeft />
        </button>
        <div className="seg cv-tabs" role="tablist">
          {tabs.map((t) => (
            <button key={t.id} role="tab" aria-selected={tab === t.id} aria-label={t.label} title={t.label} className={tab === t.id ? "on" : ""} onClick={() => p.onTab(t.id)}>
              <t.icon aria-hidden />
              <span className="cv-tab-label">{t.label}</span>
              {t.id === "mentions" && p.mentions.length > 0 && <span className="cv-badge">{p.mentions.length}</span>}
            </button>
          ))}
        </div>
        <button className="btn ghost icon cv-panel-close" aria-label="Close the panel" title="Close" onClick={p.onClose}>
          <X />
        </button>
      </div>
      <div className="cv-panel-body">
        <PanelBody p={p} tab={tab} />
      </div>
    </aside>
  );
}

function PanelBody({ p, tab }: { p: PanelProps; tab: PanelTab }) {
  switch (tab) {
    case "people":
    case "link":
      return <PeopleTab p={p} />;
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
  const [loaded, setLoaded] = useState(false);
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
    setLoaded(true);
  }, [api, id, onMembers]);
  useEffect(() => void reload(), [reload]);
  return { members, invites, error, setError, reload, loaded };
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
  const nameOf = (id: string | null) => {
    if (!id) return null;
    if (id.toLowerCase() === p.meId) return "you";
    const m = roster.members.find((x) => x.user_id.toLowerCase() === id.toLowerCase());
    return m ? m.display_name || m.email : null;
  };
  return (
    <div className="cv-section">
      <h2 className="cv-panel-title">Share “{canvasName(p.canvas)}”</h2>
      <PeoplePicker api={p.api} ctx={{ meId: p.meId, members: roster.members, invites: roster.invites }} onInvite={(who) => act(() => p.api.invite(p.canvas.id, { person_id: who.person_id }))} />
      {roster.error && (
        <p className="cv-error" role="alert">
          {roster.error}
        </p>
      )}
      <SectionTitle n={roster.loaded ? roster.members.length + roster.invites.length : undefined}>People with access</SectionTitle>
      <ul className="cv-list">
        {roster.members.map((m) => (
          <MemberRow key={m.user_id} m={m} me={m.user_id.toLowerCase() === p.meId} owner={owner} onRemove={(self) => act(() => p.api.removeMember(p.canvas.id, m.user_id), self ? p.onLeft : undefined)} />
        ))}
        {roster.invites.map((i) => (
          <li key={i.id} className="cv-row">
            <Avatar name={i.invitee?.display_name || i.email} />
            <div className="cv-who">
              <span>{i.invitee?.display_name || i.email}</span>
              <span className="muted cv-wrap" title={when(i.created_at).abs}>
                {[relText("Invited", i.created_at), "hasn't joined yet"].filter(Boolean).join(" · ")}
              </span>
            </div>
            {owner && <InlineConfirm label="Remove" question="Remove the invite?" onConfirm={() => void act(() => p.api.revokeInvite(p.canvas.id, i.id))} className="cv-row-confirm" />}
          </li>
        ))}
      </ul>
      <LinkSection api={p.api} canvas={p.canvas} nameOf={nameOf} />
    </div>
  );
}

function MemberRow({ m, me, owner, onRemove }: { m: Member; me: boolean; owner: boolean; onRemove(self: boolean): void }) {
  const name = m.display_name && m.display_name !== m.email ? m.display_name : "";
  const isOwner = m.role === "owner";
  return (
    <li className="cv-row">
      <Avatar name={name || m.email} />
      <div className="cv-who">
        <span>
          {name || m.email}
          {me && <span className="muted"> (you)</span>}
        </span>
        {name && <span className="muted">{m.email}</span>}
      </div>
      <span className="muted cv-role">{isOwner ? "Owner" : "Can edit"}</span>
      {!isOwner && (owner || me) && (
        <InlineConfirm
          label={me ? "Leave" : "Remove"}
          question={me ? "Leave this canvas?" : `Remove ${name || m.email}?`}
          confirmLabel={me ? "Leave canvas" : "Remove"}
          onConfirm={() => onRemove(me)}
          className="cv-row-confirm"
        />
      )}
    </li>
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
      <input className="field" type="search" placeholder="Add people…" title="Find people by name or email. Everyone you add can edit." aria-label="Find people to invite" value={q} onChange={(e) => setQ(e.target.value)} />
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
          {offer.length === 0 && <li className="muted cv-note">Nobody new matches. Only people who have signed in to Omega Star can be added.</li>}
        </ul>
      )}
    </div>
  );
}

// ---------- share links ----------

/** Copies `text` (Clipboard API, the desktop's Rust copy, then execCommand); false when none worked. */
export const copyLink = (text: string, write: (t: string) => Promise<boolean> = writeClipboard) => write(text).catch(() => false);

/** Said when no clipboard path worked: the link is selected in its field instead. */
export const COPY_FAILED = "Couldn't copy the link. It's selected: press ⌘C or Ctrl+C to copy it.";

/** "used 3 times" / "used once" / "not used yet". */
export const usesText = (n: number) => (n <= 0 ? "not used yet" : n === 1 ? "used once" : `used ${n} times`);

/** "Link made Oct 11 by you · used 3 times". */
export function linkLine(l: ShareLink, by: string | null): string {
  const made = relText("Link made", l.created_at) || "Link";
  return `${made}${by ? ` by ${by}` : ""} · ${usesText(l.uses)}`;
}

function LinkSection({ api, canvas, nameOf }: { api: CanvasApi; canvas: CanvasInfo; nameOf(id: string | null): string | null }) {
  const owner = canvas.role === "owner";
  const [links, setLinks] = useState<ShareLink[]>([]);
  const [made, setMade] = useState<CreatedLink | null>(null);
  const [copied, setCopied] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [offAll, setOffAll] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const copy = async (text: string) => {
    const ok = await copyLink(text);
    setCopied(ok);
    if (ok) return;
    field.current?.focus();
    field.current?.select();
  };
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
  const create = () => run(async () => (setCopied(null), setMade(await api.createLink(canvas.id))));
  return (
    <section className="cv-section cv-links" aria-label="Anyone with the link">
      <SectionTitle>Anyone with the link</SectionTitle>
      <p className="muted cv-note">Anyone at Exowatt with a link can join as an editor once they confirm.</p>
      {made && (
        <>
          <div className="cv-link">
            <input ref={field} className="field mono" readOnly value={made.app_url} aria-label="Share link" onFocus={(e) => e.currentTarget.select()} />
            <button className="btn primary" onClick={() => void copy(made.app_url)}>
              {copied ? <Check aria-hidden /> : <ClipboardCopy aria-hidden />} {copied ? "Copied" : "Copy"}
            </button>
          </div>
          {copied === false && (
            <p className="cv-error" role="alert">
              {COPY_FAILED}
            </p>
          )}
          <p className="muted cv-note">Copy it now: you won't see this link again. Turn it off below when it shouldn't work any more.</p>
        </>
      )}
      {error && (
        <p className="cv-error" role="alert">
          {error}
        </p>
      )}
      {owner && links.length > 0 && (
        <ul className="cv-list">
          {links.map((l) => (
            <li key={l.id} className="cv-row">
              <Link2 aria-hidden className="cv-row-icon" />
              <div className="cv-who">
                <span className="cv-wrap" title={when(l.created_at).abs}>
                  {linkLine(l, nameOf(l.created_by))}
                </span>
              </div>
              <InlineConfirm label="Turn off" question="Turn off this link?" onConfirm={() => void run(() => api.revokeLink(canvas.id, l.id))} className="cv-row-confirm" />
            </li>
          ))}
        </ul>
      )}
      <div className="cv-link-actions">
        <button className="btn" onClick={() => void create()}>
          <Link2 aria-hidden /> {made || links.length ? "Create another link" : "Create a link"}
        </button>
        {owner && links.length > 1 && (
          <button className="btn ghost danger" onClick={() => setOffAll(true)}>
            Turn off all links
          </button>
        )}
      </div>
      <ConfirmDialog
        open={offAll}
        danger
        title={`Turn off all ${links.length} links?`}
        verb="Turn off all"
        onCancel={() => setOffAll(false)}
        onConfirm={() => {
          setOffAll(false);
          void run(() => api.revokeAllLinks(canvas.id).then(() => setMade(null)));
        }}
      >
        Nobody can join with them any more. People who already joined stay on the canvas.
      </ConfirmDialog>
    </section>
  );
}

// ---------- mentions ----------

function MentionsTab({ mentions, onReveal, onMarkAllRead }: { mentions: Mention[]; onReveal(m: Mention): void; onMarkAllRead(): void }) {
  if (!mentions.length) return <p className="muted cv-note">Nothing new. When someone @mentions you in this canvas's chat, it shows up here.</p>;
  return (
    <div className="cv-section">
      <SectionTitle n={mentions.length}>Unread mentions</SectionTitle>
      <ul className="cv-list">
        {mentions.map((m) => (
          <li key={m.id}>
            <button className={`cv-row cv-row-button${m.read_at ? "" : " unread"}`} onClick={() => onReveal(m)} title="Show on board">
              <Avatar name={m.from.display_name || m.from.email} />
              <div className="cv-who">
                <span>
                  {m.from.display_name || m.from.email} · <When ts={m.created_at} />
                </span>
                <span className="muted cv-excerpt">{m.excerpt}</span>
                <span className="cv-show">Show on board</span>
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

/** "3 of 4 checked · Pass 2, Fail 1". */
export function checklistLine(c: ChecklistSummary): string {
  const tally = c.tally.filter(([, n]) => n > 0).map(([k, n]) => `${k} ${n}`);
  return [`${c.picked} of ${c.rows} checked`, tally.join(", ")].filter(Boolean).join(" · ");
}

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
      {items.length === 0 && <p className="muted cv-note">No checklists on this board yet. Add one from the board's toolbar.</p>}
      <ul className="cv-list">
        {items.map((c) => (
          <li key={c.id}>
            <button className="cv-row cv-row-button" onClick={() => zoomTo([c.id])} title="Show on board">
              <ListChecks aria-hidden className="cv-row-icon" />
              <div className="cv-who">
                <span>{c.title}</span>
                <span className="muted">{checklistLine(c)}</span>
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
