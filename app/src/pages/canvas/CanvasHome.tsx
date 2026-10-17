// The canvas list: invitations, my canvases, canvases shared with me (paged from the server), and,
// tucked away at the bottom, older boards that live only on this computer.

import { useCallback, useEffect, useState } from "react";
import { ChevronRight, CloudUpload, Plus, RotateCw, X } from "lucide-react";
import { store } from "../../omega/store";
import { copyViewLink } from "../../shell/share/copy";
import { ConfirmDialog, MoreDetails, relText, when } from "../../ui/human";
import type { MenuEntry } from "../../shell/Menus";
import { canvasError, failure, splitCanvases, type CanvasApi, type CanvasInfo, type CanvasProblem, type Invite } from "./api";
import { canvasName, RowMenu, SectionTitle } from "./chrome";
import { localBoards, startMigration, type LocalBoard } from "./migrate";
import { boardName, canvasStorage, docKey } from "./storage";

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
  const [error, setError] = useState<CanvasProblem | null>(null);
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
        setError(canvasError(e));
      }
      setLoading(false);
    },
    [api],
  );
  useEffect(() => void load(null), [load]);
  return { items, setItems, cursor, error, loading, reload: () => load(null), more: () => load(cursor) };
}

function useInvites(api: CanvasApi) {
  const [invites, setInvites] = useState<Invite[]>([]);
  const reload = useCallback(() => {
    api.myInvites().then((p) => setInvites(p.items.filter((i) => i.status === "pending")), () => {});
  }, [api]);
  useEffect(reload, [reload]);
  return { invites, reload };
}

type NamedBoard = LocalBoard & { name?: string; updatedAt?: string };

/** The local boards with their easel names and last edit, newest first. */
function useLocalBoards() {
  const [boards, setBoards] = useState<NamedBoard[]>([]);
  useEffect(() => {
    Promise.all([localBoards(store), canvasStorage().list().catch(() => [])]).then(([list, easels]) => {
      const named = list.map((b) => {
        const e = easels.find((x) => docKey(x.id) === b.key);
        return { ...b, name: e?.name, updatedAt: e?.updatedAt };
      });
      setBoards(named.sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? "")));
    }, () => {});
  }, []);
  return boards;
}

export function CanvasHome(p: Props) {
  const list = usePagedCanvases(p.api);
  const invites = useInvites(p.api);
  const boards = useLocalBoards();
  const [creating, setCreating] = useState(false);
  // A failed action (rename, delete, join…): one line, dismissible.
  const [actionError, setActionError] = useState<string | null>(null);
  const { mine, shared } = splitCanvases(list.items);
  const run = async (what: () => Promise<unknown>) => {
    try {
      setActionError(null);
      await what();
    } catch (e) {
      setActionError(failure(e));
    }
  };
  const respond = (i: Invite, accept: boolean) =>
    run(async () => {
      if (accept) p.onOpen((await p.api.acceptInvite(i.id)).id);
      else await p.api.declineInvite(i.id);
      invites.reload();
    });
  const pendingInvite = invites.invites.length > 0;
  const empty = !list.loading && !list.error && list.items.length === 0;
  return (
    <div className="page">
      <div className="page-pad cv-home">
        <div className="page-head cv-home-head">
          <div>
            <h1>Canvases</h1>
            <p className="sub">Shared whiteboards. Everyone sees changes live.</p>
          </div>
          {!creating && (
            <button className={pendingInvite ? "btn" : "btn primary"} onClick={() => setCreating(true)}>
              <Plus aria-hidden /> New canvas
            </button>
          )}
        </div>
        {creating && <NewCanvas onCancel={() => setCreating(false)} onCreate={(name) => run(async () => p.onOpen((await p.api.create(name)).id))} />}
        {actionError && (
          <p className="cv-error cv-action-error" role="alert">
            {actionError}
            <button className="btn ghost icon" aria-label="Dismiss" title="Dismiss" onClick={() => setActionError(null)}>
              <X aria-hidden />
            </button>
          </p>
        )}
        {list.error && (
          <div className="cv-problem" role="alert">
            <div>
              <strong>Couldn't load your canvases.</strong> <span className="muted">{list.error.action === "sign-in" || /access|sign in/i.test(list.error.title) ? list.error.title : "Check your connection, then try again."}</span>
              <MoreDetails label="Details">
                <span className="mono">{list.error.details}</span>
              </MoreDetails>
            </div>
            <button className="btn" onClick={() => void list.reload()} disabled={list.loading}>
              <RotateCw aria-hidden /> Try again
            </button>
          </div>
        )}
        {pendingInvite && <InviteList invites={invites.invites} onRespond={respond} />}
        <CanvasSection title="Your canvases" items={mine} api={p.api} onOpen={p.onOpen} onChanged={list.reload} onError={setActionError} />
        <CanvasSection title="Shared with you" items={shared} api={p.api} onOpen={p.onOpen} onChanged={list.reload} onError={setActionError} />
        {list.cursor && (
          <button className="btn cv-more-list" disabled={list.loading} onClick={() => void list.more()}>
            {list.loading ? "Loading…" : "Show more canvases"}
          </button>
        )}
        {empty && (
          <div className="h-empty cv-empty">
            <div className="h-empty-text">
              <div className="h-empty-title">No canvases yet</div>
              <div className="h-empty-body">Make one, or open a link someone shared with you.</div>
            </div>
          </div>
        )}
        <LocalSection boards={boards} tabKey={p.tabKey} tabTitle={p.tabTitle} api={p.api} onOpen={p.onOpen} onOpenLocal={p.onOpenLocal} onError={setActionError} />
      </div>
    </div>
  );
}

function NewCanvas({ onCreate, onCancel }: { onCreate(name: string): Promise<void>; onCancel(): void }) {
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
      <input
        className="field"
        autoFocus
        placeholder="Name the canvas"
        aria-label="New canvas name"
        maxLength={200}
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => e.key === "Escape" && onCancel()}
      />
      <button className="btn primary" type="submit" disabled={!name.trim() || busy}>
        {busy ? "Creating…" : "Create"}
      </button>
      <button className="btn ghost" type="button" onClick={onCancel}>
        Cancel
      </button>
    </form>
  );
}

function InviteList({ invites, onRespond }: { invites: Invite[]; onRespond(i: Invite, accept: boolean): void }) {
  return (
    <section className="cv-home-section" aria-label="Invitations">
      <ul className="cv-list">
        {invites.map((i) => (
          <li key={i.id} className="cv-row cv-invite">
            <div className="cv-who">
              <span className="cv-wrap">
                {i.invited_by?.display_name || i.invited_by?.email || "Someone"} invited you to “{i.canvas_name}”
              </span>
              <span className="muted" title={when(i.created_at).abs}>
                {relText("Invited", i.created_at)}
              </span>
            </div>
            <div className="cv-row-actions">
              <button className="btn primary" onClick={() => onRespond(i, true)}>
                Join
              </button>
              <button className="btn ghost" onClick={() => onRespond(i, false)}>
                Decline
              </button>
            </div>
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
      <SectionTitle n={p.items.length}>{p.title}</SectionTitle>
      <ul className="cv-list cv-canvases">
        {p.items.map((c) => (
          <CanvasRow key={c.id} c={c} section={p} />
        ))}
      </ul>
    </section>
  );
}

const firstName = (s: string) => (s.includes("@") ? s.split("@")[0] : s.split(/\s+/)[0]);

/** Whose it is (when not mine), who's on it, and when it last changed: "Olga's · 3 people · edited yesterday 14:05". */
export function canvasLine(c: CanvasInfo): string {
  const edited = relText("edited", c.updated_at);
  if (c.kind === "personal") return ["Only you can see it", edited].filter(Boolean).join(" · ");
  const who = `${c.member_count} ${c.member_count === 1 ? "person" : "people"}`;
  const owner = c.role === "owner" ? "" : `${firstName(c.owner.display_name || c.owner.email)}'s`;
  return [owner, who, edited].filter(Boolean).join(" · ");
}

function CanvasRow({ c, section }: { c: CanvasInfo; section: SectionProps }) {
  const { api, onOpen, onChanged, onError } = section;
  const [renaming, setRenaming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);
  const manage = c.kind === "shared" && c.role === "owner";
  const act = async (what: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await what();
      onChanged();
    } catch (e) {
      onError(failure(e));
    }
    setBusy(false);
  };
  const rename = (name: string) => {
    setRenaming(false);
    if (name.trim() && name.trim() !== c.name) void act(() => api.rename(c.id, name.trim()));
  };
  const items: MenuEntry[] = [];
  if (c.kind === "shared") items.push({ label: "Copy link", run: () => void copyViewLink({ page: { kind: "canvas", params: { canvas: c.id } } }) });
  if (manage) items.push({ label: "Rename", run: () => setRenaming(true) }, "sep", { label: "Delete…", danger: true, run: () => setDeleting(true) });
  const name = canvasName(c);
  return (
    <li className="cv-row cv-canvas">
      {renaming ? (
        <input
          className="field cv-rename"
          autoFocus
          defaultValue={c.name}
          maxLength={200}
          aria-label="Canvas name"
          onBlur={(e) => rename(e.target.value)}
          onKeyDown={(e) => (e.key === "Enter" ? rename(e.currentTarget.value) : e.key === "Escape" && setRenaming(false))}
        />
      ) : (
        <button className="cv-who cv-open" onClick={() => onOpen(c.id)}>
          <span className="cv-wrap">{name}</span>
          <span className="muted" title={when(c.updated_at).abs ? `Edited ${when(c.updated_at).abs}` : undefined}>
            {canvasLine(c)}
          </span>
        </button>
      )}
      <RowMenu label={`More for ${name}`} items={items} />
      <ConfirmDialog
        open={deleting}
        danger
        busy={busy}
        title={`Delete “${c.name}”?`}
        verb="Delete canvas"
        onCancel={() => setDeleting(false)}
        onConfirm={() => void act(() => api.remove(c.id)).then(() => setDeleting(false))}
      >
        It goes for everyone on it ({c.member_count} {c.member_count === 1 ? "person" : "people"}). This can't be undone.
      </ConfirmDialog>
    </li>
  );
}

interface LocalProps {
  boards: NamedBoard[];
  tabKey: string;
  tabTitle: string;
  api: CanvasApi;
  onOpen(id: string): void;
  onOpenLocal(key: string): void;
  onError(e: string): void;
}

/** Older boards from before canvases moved to Omega Star: one quiet row, opened on demand. */
function LocalSection(p: LocalProps) {
  const [open, setOpen] = useState(false);
  if (!p.boards.length) return null;
  const left = p.boards.filter((b) => !b.doc.migratedTo).length;
  const n = p.boards.length;
  const name = (b: NamedBoard) => (b.key === p.tabKey ? "This tab's board" : boardName(b.name ?? ""));
  return (
    <section className="cv-home-section cv-local">
      <button className="cv-disclose" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <ChevronRight aria-hidden className="cv-disclose-icon" />
        {n} older {n === 1 ? "board" : "boards"} on this computer
        {left < n && <span className="muted"> · {n - left} moved to Omega Star</span>}
      </button>
      {open && (
        <>
          <p className="muted cv-note">From before canvases moved to Omega Star. Only you can see them. Move one to share it; the copy here stays.</p>
          <ul className="cv-list">
            {p.boards.map((b) => (
              <li key={b.key} className="cv-row">
                <button className="cv-who cv-open" onClick={() => p.onOpenLocal(b.key)}>
                  <span>{name(b)}</span>
                  <span className="muted" title={b.updatedAt ? `Edited ${when(b.updatedAt).abs}` : undefined}>
                    {[b.doc.migratedTo ? "Moved to Omega Star" : "", relText("edited", b.updatedAt)].filter(Boolean).join(" · ") || "Only on this computer"}
                  </span>
                </button>
                {b.doc.migratedTo ? (
                  <button className="btn ghost" onClick={() => p.onOpen(b.doc.migratedTo!)}>
                    Open on Omega Star
                  </button>
                ) : (
                  <UploadButton api={p.api} from={b.key} name={b.key === p.tabKey && p.tabTitle && p.tabTitle !== "Canvas" ? p.tabTitle : b.name?.trim() || "Board from this computer"} onDone={p.onOpen} onError={p.onError} />
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

export function UploadButton({ api, from, name, onDone, onError, primary }: { api: CanvasApi; from: string; name: string; onDone(id: string): void; onError(e: string): void; primary?: boolean }) {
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
    <button className={primary ? "btn primary" : "btn ghost"} disabled={busy} onClick={() => void upload()}>
      <CloudUpload aria-hidden /> {busy ? "Moving…" : "Move to Omega Star"}
    </button>
  );
}
