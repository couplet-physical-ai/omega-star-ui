// The canvas list: invitations, my canvases, canvases shared with me (paged from the server), and
// boards that so far live only on this device, each with "Upload to Omegastar".

import { useCallback, useEffect, useState } from "react";
import { Check, ClipboardCopy, CloudUpload, HardDrive, Plus, Trash2, X } from "lucide-react";
import { store } from "../../omega/store";
import { failure, splitCanvases, type CanvasApi, type CanvasInfo, type Invite } from "./api";
import { localBoards, startMigration, type LocalBoard } from "./migrate";

interface Props {
  api: CanvasApi;
  /** This tab's local board key, named after the tab. */
  tabKey: string;
  tabTitle: string;
  onOpen(id: string): void;
  onOpenLocal(key: string): void;
}

function usePagedCanvases(api: CanvasApi) {
  const [items, setItems] = useState<CanvasInfo[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const load = useCallback(
    async (from: string | null) => {
      setLoading(true);
      try {
        const page = await api.list(from);
        setItems((old) => (from ? [...old, ...page.items] : page.items));
        setCursor(page.next_cursor);
        setError(null);
      } catch (e) {
        setError(failure(e));
      }
      setLoading(false);
    },
    [api],
  );
  useEffect(() => void load(null), [load]);
  return { items, setItems, cursor, error, setError, loading, reload: () => load(null), more: () => load(cursor) };
}

function useInvites(api: CanvasApi) {
  const [invites, setInvites] = useState<Invite[]>([]);
  const reload = useCallback(() => {
    api.myInvites().then((p) => setInvites(p.items.filter((i) => i.status === "pending")), () => {});
  }, [api]);
  useEffect(reload, [reload]);
  return { invites, reload };
}

function useLocalBoards() {
  const [boards, setBoards] = useState<LocalBoard[]>([]);
  useEffect(() => {
    localBoards(store).then(setBoards, () => {});
  }, []);
  return boards;
}

export function CanvasHome(p: Props) {
  const list = usePagedCanvases(p.api);
  const invites = useInvites(p.api);
  const boards = useLocalBoards();
  const { mine, shared } = splitCanvases(list.items);
  const run = async (what: () => Promise<unknown>) => {
    try {
      await what();
    } catch (e) {
      list.setError(failure(e));
    }
  };
  const respond = (i: Invite, accept: boolean) =>
    run(async () => {
      if (accept) p.onOpen((await p.api.acceptInvite(i.id)).id);
      else await p.api.declineInvite(i.id);
      invites.reload();
    });
  return (
    <div className="page">
      <div className="page-pad cv-home">
        <div className="page-head">
          <div>
            <h1>Canvases</h1>
            <p className="sub">Boards on Omegastar: they sync live between everyone on them and keep working offline.</p>
          </div>
        </div>
        <NewCanvas onCreate={(name) => run(async () => p.onOpen((await p.api.create(name)).id))} />
        {list.error && <p className="cv-error" role="alert">{list.error}</p>}
        {invites.invites.length > 0 && <InviteList invites={invites.invites} onRespond={respond} />}
        <CanvasSection title="Your canvases" items={mine} api={p.api} onOpen={p.onOpen} onChanged={list.reload} onError={list.setError} />
        <CanvasSection title="Shared with you" items={shared} api={p.api} onOpen={p.onOpen} onChanged={list.reload} onError={list.setError} />
        {list.cursor && (
          <button className="btn" disabled={list.loading} onClick={() => void list.more()}>
            Load more
          </button>
        )}
        {!list.loading && !list.error && list.items.length === 0 && <p className="muted">No canvases yet.</p>}
        <LocalSection boards={boards} tabKey={p.tabKey} tabTitle={p.tabTitle} api={p.api} onOpen={p.onOpen} onOpenLocal={p.onOpenLocal} onError={list.setError} />
      </div>
    </div>
  );
}

function NewCanvas({ onCreate }: { onCreate(name: string): Promise<void> }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    await onCreate(name.trim());
    setBusy(false);
    setName("");
  };
  return (
    <form className="cv-new" onSubmit={(e) => void submit(e)}>
      <input className="field" placeholder="Name a new canvas" aria-label="New canvas name" maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
      <button className="btn primary" type="submit" disabled={!name.trim() || busy}>
        <Plus aria-hidden /> New canvas
      </button>
    </form>
  );
}

function InviteList({ invites, onRespond }: { invites: Invite[]; onRespond(i: Invite, accept: boolean): void }) {
  return (
    <section className="cv-home-section">
      <h3 className="eyebrow">Invitations</h3>
      <ul className="cv-list">
        {invites.map((i) => (
          <li key={i.id} className="cv-row">
            <div className="cv-who">
              <span>{i.canvas_name}</span>
              <span className="muted">from {i.invited_by?.display_name || i.invited_by?.email || "someone"}</span>
            </div>
            <button className="btn primary" onClick={() => onRespond(i, true)}>
              <Check aria-hidden /> Join
            </button>
            <button className="btn ghost" onClick={() => onRespond(i, false)}>
              <X aria-hidden /> Decline
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

interface SectionProps {
  title: string;
  items: CanvasInfo[];
  api: CanvasApi;
  onOpen(id: string): void;
  onChanged(): void;
  onError(e: string): void;
}

function CanvasSection(p: SectionProps) {
  if (!p.items.length) return null;
  return (
    <section className="cv-home-section">
      <h3 className="eyebrow">
        {p.title} · {p.items.length}
      </h3>
      <ul className="cv-list cv-canvases">
        {p.items.map((c) => (
          <CanvasRow key={c.id} c={c} section={p} />
        ))}
      </ul>
    </section>
  );
}

function when(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

/** Who's on it, whose it is (when not mine), and when it last changed. */
function canvasLine(c: CanvasInfo): string {
  const who = c.kind === "personal" ? "Only you" : `${c.member_count} ${c.member_count === 1 ? "member" : "members"}`;
  const owner = c.role === "owner" ? "" : ` · ${c.owner.display_name || c.owner.email}`;
  return `${who}${owner} · ${when(c.updated_at)}`;
}

function CanvasRow({ c, section }: { c: CanvasInfo; section: SectionProps }) {
  const { api, onOpen, onChanged, onError } = section;
  const [renaming, setRenaming] = useState(false);
  const [copied, setCopied] = useState(false);
  const manage = c.kind === "shared" && c.role === "owner";
  const act = async (what: () => Promise<unknown>) => {
    try {
      await what();
      onChanged();
    } catch (e) {
      onError(failure(e));
    }
  };
  const remove = () => {
    if (confirm(`Delete "${c.name}" for everyone on it? This can't be undone.`)) void act(() => api.remove(c.id));
  };
  const rename = (name: string) => {
    setRenaming(false);
    if (name.trim() && name.trim() !== c.name) void act(() => api.rename(c.id, name.trim()));
  };
  return (
    <li className="cv-row cv-canvas">
      {renaming ? (
        <input className="field" autoFocus defaultValue={c.name} maxLength={200} aria-label="Canvas name" onBlur={(e) => rename(e.target.value)} onKeyDown={(e) => e.key === "Enter" && rename(e.currentTarget.value)} />
      ) : (
        <button className="cv-who cv-open" onClick={() => onOpen(c.id)}>
          <span>{c.kind === "personal" ? "Personal canvas" : c.name}</span>
          <span className="muted">{canvasLine(c)}</span>
        </button>
      )}
      {c.kind === "shared" && (
        <button className="btn ghost icon" title="Copy link" aria-label={`Copy a link to ${c.name}`} onClick={() => void navigator.clipboard?.writeText(c.app_url).then(() => setCopied(true), () => {})}>
          {copied ? <Check aria-hidden /> : <ClipboardCopy aria-hidden />}
        </button>
      )}
      {manage && (
        <button className="btn ghost" onClick={() => setRenaming(true)}>
          Rename
        </button>
      )}
      {manage && (
        <button className="btn ghost icon" aria-label={`Delete ${c.name}`} title="Delete" onClick={remove}>
          <Trash2 aria-hidden />
        </button>
      )}
    </li>
  );
}

interface LocalProps {
  boards: LocalBoard[];
  tabKey: string;
  tabTitle: string;
  api: CanvasApi;
  onOpen(id: string): void;
  onOpenLocal(key: string): void;
  onError(e: string): void;
}

function LocalSection(p: LocalProps) {
  if (!p.boards.length) return null;
  const name = (key: string) => (key === p.tabKey ? `${p.tabTitle || "Canvas"} (this tab)` : "Canvas from an earlier tab");
  return (
    <section className="cv-home-section">
      <h3 className="eyebrow">On this device · {p.boards.length}</h3>
      <p className="muted cv-note">Boards from before canvases moved to Omegastar. Upload one to share it and sync it; the local copy stays here.</p>
      <ul className="cv-list">
        {p.boards.map((b) => (
          <li key={b.key} className="cv-row">
            <HardDrive aria-hidden className="cv-row-icon" />
            <button className="cv-who cv-open" onClick={() => p.onOpenLocal(b.key)}>
              <span>{name(b.key)}</span>
              <span className="muted">{b.doc.migratedTo ? "Uploaded to Omegastar" : "Only on this device"}</span>
            </button>
            {b.doc.migratedTo ? (
              <button className="btn" onClick={() => p.onOpen(b.doc.migratedTo!)}>
                Open uploaded
              </button>
            ) : (
              <UploadButton api={p.api} from={b.key} name={name(b.key).replace(" (this tab)", "")} onDone={p.onOpen} onError={p.onError} />
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function UploadButton({ api, from, name, onDone, onError }: { api: CanvasApi; from: string; name: string; onDone(id: string): void; onError(e: string): void }) {
  const [busy, setBusy] = useState(false);
  const upload = async () => {
    setBusy(true);
    try {
      onDone((await startMigration(api, store, from, name)).id);
    } catch (e) {
      onError(failure(e));
      setBusy(false);
    }
  };
  return (
    <button className="btn primary" disabled={busy} onClick={() => void upload()}>
      <CloudUpload aria-hidden /> {busy ? "Uploading…" : "Upload to Omegastar"}
    </button>
  );
}
