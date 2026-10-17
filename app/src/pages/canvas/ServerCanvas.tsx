// A canvas on the Omega Star server: the live board, its one header (name, status in words, who's
// on it) and the side panel. Edits land in the local cache first, so the board works offline and
// merges later.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, AtSign, Copy, ListChecks, Pencil, RotateCw, Users } from "lucide-react";
import { store } from "../../omega/store";
import { ConfirmDialog, MoreDetails } from "../../ui/human";
import type { PageProps } from "../types";
import { canvasError, failure, type CanvasApi, type CanvasInfo, type CanvasProblem, type Member, type Mention } from "./api";
import { Board } from "./Board";
import type { CopperCanvasApi, PageMessage } from "./canvasHost";
import { canvasMentions, chatConfig, chatMembers, mentionBody, mentionIdsFor, readKey, readMark, type ChatMember, type ReadMark } from "./chat";
import { Avatars, canvasName, CONNECT_GRACE_MS, syncState, SyncPill } from "./chrome";
import { stableColor, type CanvasIdentity } from "./identity";
import { copyBoard, finishMigration, pendingMigration, serverKey, verifyUpload } from "./migrate";
import { TERMINAL, type RoomStatus } from "./room";
import { SharePanel, type PanelTab } from "./SharePanel";
import { tauriSocket, type SocketFactory } from "./socket";

export const metaKey = (id: string) => `canvas/meta/${id}`;
const MENTION_POLL_MS = 60_000;

interface Props {
  page: PageProps;
  canvasId: string;
  identity: CanvasIdentity;
  api: CanvasApi;
  connect?: SocketFactory;
  onBack(): void;
  /** Open another canvas in this tab (a shared copy of the scratchpad). */
  onOpenCanvas?(id: string): void;
}

type InfoState = { info: CanvasInfo | null; stale: boolean; error: { status: number; problem: CanvasProblem } | null };

/** The canvas's details, from the server or (offline) the last copy seen. */
function useCanvasInfo(api: CanvasApi, id: string) {
  const [state, setState] = useState<InfoState>({ info: null, stale: false, error: null });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let dead = false;
    api.get(id).then(
      (info) => {
        if (dead) return;
        setState({ info, stale: false, error: null });
        void store.set(metaKey(id), info);
      },
      async (e) => {
        const cached = (await store.get<CanvasInfo>(metaKey(id))) ?? null;
        const status = Number((e as { status?: unknown } | null)?.status) || 0;
        if (!dead) setState({ info: cached, stale: !!cached, error: { status, problem: canvasError(e) } });
      },
    );
    return () => void (dead = true);
  }, [api, id, attempt]);
  return [state, setState, () => setAttempt((n) => n + 1)] as const;
}

function useMentions(api: CanvasApi, id: string, on: boolean) {
  const [mentions, setMentions] = useState<Mention[]>([]);
  const reload = useCallback(() => {
    if (on) canvasMentions(api, id).then(setMentions, () => {});
  }, [api, id, on]);
  useEffect(() => {
    reload();
    const t = setInterval(reload, MENTION_POLL_MS);
    return () => clearInterval(t);
  }, [reload]);
  return { mentions, reload };
}

/** Once the board has synced, make sure the server holds a migrated board's every shape. */
function useMigration(api: CanvasApi, id: string, synced: boolean, board: () => CopperCanvasApi | null) {
  const [state, setState] = useState<"none" | "uploading" | "done" | "failed">("none");
  useEffect(() => {
    void pendingMigration(store, id).then((m) => m && setState("uploading"));
  }, [id]);
  useEffect(() => {
    if (state !== "uploading" || !synced) return;
    let dead = false;
    void (async () => {
      const m = await pendingMigration(store, id);
      const ok = !!m && (await verifyUpload({ localRead: () => board()?.read?.({}), serverRead: () => api.read(id) }));
      if (ok && m) await finishMigration(store, id, m);
      if (!dead) setState(ok ? "done" : "failed");
    })();
    return () => void (dead = true);
  }, [api, id, synced, state, board]);
  return state;
}

export function ServerCanvas(p: Props) {
  const [{ info, stale, error }, setInfo, retry] = useCanvasInfo(p.api, p.canvasId);
  // Deleted or no access: say so, even when a copy from before is on this computer.
  if (error && (error.status === 403 || error.status === 404)) {
    const owner = info?.owner && info.owner.id.toLowerCase() !== p.identity.me?.id ? info.owner : null;
    return <NoAccess problem={error.problem} owner={owner} onBack={p.onBack} />;
  }
  if (!info && error) return <Unreachable problem={error.problem} onRetry={retry} onBack={p.onBack} />;
  if (!info) return <div className="canvas-loading muted">Opening the canvas…</div>;
  return <LiveCanvas p={p} info={info} stale={stale} onInfo={(i) => setInfo({ info: i, stale: false, error: null })} />;
}

function NoAccess({ problem, owner, onBack }: { problem: CanvasProblem; owner: CanvasInfo["owner"] | null; onBack(): void }) {
  const who = owner?.display_name || owner?.email || "";
  return (
    <div className="empty cv-gone">
      <div className="card cv-card">
        <h2>You can't open this canvas</h2>
        <p>{problem.title}</p>
        <p className="muted">{who ? `Ask ${who} for a new link.` : problem.line}</p>
        <div className="cv-card-actions">
          <button className="btn primary" onClick={onBack}>
            Back to canvases
          </button>
          {owner?.email && (
            <a className="btn" href={`mailto:${owner.email}`}>
              Email {who}
            </a>
          )}
        </div>
        <MoreDetails label="Details">
          <span className="mono">{problem.details}</span>
        </MoreDetails>
      </div>
    </div>
  );
}

function Unreachable({ problem, onRetry, onBack }: { problem: CanvasProblem; onRetry(): void; onBack(): void }) {
  return (
    <div className="empty cv-gone">
      <div className="card cv-card">
        <h2>Couldn't open this canvas</h2>
        <p>{problem.title}</p>
        <p className="muted">It hasn't been opened on this computer before, so there's no copy to show. {problem.line}</p>
        <div className="cv-card-actions">
          <button className="btn primary" onClick={onRetry}>
            <RotateCw aria-hidden /> Try again
          </button>
          <button className="btn" onClick={onBack}>
            Back to canvases
          </button>
        </div>
        <MoreDetails label="Details">
          <span className="mono">{problem.details}</span>
        </MoreDetails>
      </div>
    </div>
  );
}

type Migration = ReturnType<typeof useMigration>;

const MIGRATION_BANNERS: Partial<Record<Migration, { cls: string; text: string }>> = {
  uploading: { cls: "", text: "Moving your board to Omega Star…" },
  done: { cls: "ok", text: "Moved your board to Omega Star. The copy on this computer stays as it was." },
  failed: { cls: "warn", text: "Some shapes haven't reached Omega Star yet. The copy on this computer is untouched; open this canvas again later to check." },
};

/** "Connecting…" only for the first few seconds; after that the board says it is offline. */
function useGrace(ms = CONNECT_GRACE_MS) {
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setWaited(true), ms);
    return () => clearTimeout(t);
  }, [ms]);
  return waited;
}

function LiveCanvas({ p, info, stale, onInfo }: { p: Props; info: CanvasInfo; stale: boolean; onInfo(i: CanvasInfo): void }) {
  const { api, page } = p;
  const boardRef = useRef<CopperCanvasApi | null>(null);
  const board = useCallback(() => boardRef.current, []);
  const [status, setStatus] = useState<RoomStatus | null>(null);
  const [panel, setPanel] = useState<PanelTab | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const waited = useGrace();
  const connect = useMemo(() => p.connect ?? tauriSocket(), [p.connect]);
  const { mentions, reload: reloadMentions } = useMentions(api, info.id, info.kind === "shared");
  const migration = useMigration(api, info.id, !!status?.synced, board);
  const chat = useChatBridge({ api, info, board, mentions, reloadMentions, onMembers: setMembers });
  const meId = p.identity.me?.id ?? null;
  const { setTitle } = page;

  useEffect(() => {
    setTitle(canvasName(info));
  }, [info, setTitle]);

  const onPageMessage = (m: PageMessage) => {
    if (m.type === "share") return setPanel("people");
    chat.onMessage(m);
  };

  const onApi = (a: CopperCanvasApi | null) => {
    boardRef.current = a;
    // Omega Star's header has the one Share button: the board shows none of its own.
    a?.setShare?.(null);
    if (a) chat.push();
  };

  const onMembers = useCallback(
    (m: Member[]) => {
      setMembers(m);
      chat.setMembers(m);
    },
    [chat.setMembers],
  );

  return (
    <div className="canvas-page cv-live">
      <CanvasBar
        info={info}
        api={api}
        onInfo={onInfo}
        onBack={p.onBack}
        state={syncState(status, { waited, stale, personal: info.kind === "personal" })}
        members={members}
        meId={meId}
        panel={panel}
        setPanel={setPanel}
        unread={mentions.length}
        onOpenCanvas={p.onOpenCanvas}
      />
      <Banners gone={status?.gone ?? null} migration={migration} onBack={p.onBack} />
      <div className="cv-body">
        <Board
          tabId={page.tab.id}
          logKey={serverKey(info.id)}
          docId={info.id}
          name={canvasName(info)}
          me={p.identity.me ?? undefined}
          online={{ kind: info.kind, connect }}
          server={p.identity.serverUrl}
          open={page.open}
          onApi={onApi}
          onPageMessage={onPageMessage}
          onStatus={setStatus}
        />
        {panel && (
          <SharePanel
            canvas={info}
            api={api}
            meId={meId}
            tab={panel}
            onTab={setPanel}
            readBoard={(o) => board()?.read?.(o)}
            zoomTo={(ids) => board()?.zoomTo?.(ids)}
            mentions={mentions}
            onRevealMention={(m) => board()?.revealChat?.(m.message_id)}
            onMarkAllRead={() => void api.markRead({ canvas_id: info.id }).then(reloadMentions, () => {})}
            onMembers={onMembers}
            onLeft={p.onBack}
            onClose={() => setPanel(null)}
          />
        )}
      </div>
    </div>
  );
}

function Banners({ gone, migration, onBack }: { gone: number | null; migration: Migration; onBack(): void }) {
  const lost = gone === null ? null : (TERMINAL.get(gone) ?? "This canvas closed.");
  const m = MIGRATION_BANNERS[migration];
  return (
    <>
      {lost && (
        <div className="os-banner cv-banner bad" role="alert">
          <span>{lost} Your edits stay on this computer.</span>
          <button className="btn" onClick={onBack}>
            Back to canvases
          </button>
        </div>
      )}
      {m && <div className={`os-banner cv-banner ${m.cls}`}>{m.text}</div>}
    </>
  );
}

interface BarProps {
  info: CanvasInfo;
  api: CanvasApi;
  onInfo(i: CanvasInfo): void;
  onBack(): void;
  state: ReturnType<typeof syncState>;
  members: Member[];
  meId: string | null;
  panel: PanelTab | null;
  setPanel(t: PanelTab | null): void;
  unread: number;
  onOpenCanvas?(id: string): void;
}

function CanvasBar(b: BarProps) {
  const shared = b.info.kind === "shared";
  const toggle = (t: PanelTab, also: PanelTab[] = []) => b.setPanel(b.panel === t || also.includes(b.panel!) ? null : t);
  const names = b.members.map((m) => m.display_name || m.email);
  const people = b.members.length || b.info.member_count;
  return (
    <div className="toolbar cv-bar">
      <button className="btn ghost" onClick={b.onBack} title="All canvases" aria-label="Back to canvases">
        <ArrowLeft aria-hidden /> <span className="cv-back-label">Canvases</span>
      </button>
      <span className="sep" />
      <CanvasName info={b.info} api={b.api} onInfo={b.onInfo} />
      <SyncPill state={b.state} />
      <span className="spacer" />
      <button className={b.panel === "checklists" ? "btn ghost on cv-checklists" : "btn ghost cv-checklists"} onClick={() => toggle("checklists")} title="Checklists on this board" aria-label="Checklists" aria-pressed={b.panel === "checklists"}>
        <ListChecks aria-hidden /> <span className="cv-wide">Checklists</span>
      </button>
      {shared && (
        <button className={b.panel === "mentions" ? "btn ghost on" : "btn ghost"} onClick={() => toggle("mentions")} title="Mentions of you" aria-label={b.unread ? `Mentions, ${b.unread} unread` : "Mentions"} aria-pressed={b.panel === "mentions"}>
          <AtSign aria-hidden /> <span className="cv-wide">Mentions</span>
          {b.unread > 0 && <span className="cv-badge">{b.unread}</span>}
        </button>
      )}
      {shared ? (
        <>
          {names.length > 0 && (
            <button className="cv-people" onClick={() => b.setPanel("people")} aria-label={`${people} ${people === 1 ? "person has" : "people have"} access. Show them`} title={names.join(", ")}>
              <Avatars names={names} color={(_, i) => stableColor(b.members[i]?.user_id ?? "")} />
            </button>
          )}
          <button className="btn primary cv-share" aria-label="Share" title="Share this canvas" onClick={() => toggle("people", ["link"])}>
            <Users aria-hidden /> <span className="cv-share-label">Share</span>
          </button>
        </>
      ) : (
        <SharedCopy info={b.info} api={b.api} onOpen={b.onOpenCanvas} />
      )}
    </div>
  );
}

/** The scratchpad can't be shared: make a shared canvas from it instead. */
function SharedCopy({ info, api, onOpen }: { info: CanvasInfo; api: CanvasApi; onOpen?(id: string): void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!onOpen) return null;
  const go = async () => {
    setBusy(true);
    try {
      const made = await copyBoard(api, store, serverKey(info.id), "Copy of my scratchpad");
      setAsking(false);
      onOpen(made.id);
    } catch (e) {
      setError(failure(e));
    }
    setBusy(false);
  };
  return (
    <>
      <button className="btn ghost" onClick={() => (setError(null), setAsking(true))}>
        <Copy aria-hidden /> Make a shared copy…
      </button>
      <ConfirmDialog open={asking} title="Make a shared copy of your scratchpad?" verb="Make a copy" busy={busy} onConfirm={() => void go()} onCancel={() => setAsking(false)}>
        A new canvas with everything on your scratchpad, that you can invite people to. Your scratchpad stays as it is.
        {error && (
          <p className="cv-error" role="alert">
            {error}
          </p>
        )}
      </ConfirmDialog>
    </>
  );
}

function CanvasName({ info, api, onInfo }: { info: CanvasInfo; api: CanvasApi; onInfo(i: CanvasInfo): void }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(info.name);
  const [error, setError] = useState<string | null>(null);
  const canRename = info.kind === "shared" && info.role === "owner";
  const save = async () => {
    const next = name.trim();
    setEditing(false);
    if (!next || next === info.name) return setName(info.name);
    try {
      onInfo(await api.rename(info.id, next));
      setError(null);
    } catch (e) {
      setName(info.name);
      setError(failure(e));
    }
  };
  if (editing)
    return (
      <input
        className="field cv-name-input"
        autoFocus
        maxLength={200}
        aria-label="Canvas name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        onBlur={() => void save()}
        onKeyDown={(e) => (e.key === "Enter" ? void save() : e.key === "Escape" && (setName(info.name), setEditing(false)))}
      />
    );
  return (
    <span className="title cv-name" title={canvasName(info)}>
      <span className="cv-name-text">{canvasName(info)}</span>
      {canRename && (
        <button className="btn ghost icon" aria-label="Rename the canvas" title="Rename" onClick={() => setEditing(true)}>
          <Pencil aria-hidden />
        </button>
      )}
      {error && (
        <span className="cv-error cv-name-error" role="alert">
          {error}
        </span>
      )}
    </span>
  );
}

// ---------- chat ----------

interface ChatDeps {
  api: CanvasApi;
  info: CanvasInfo;
  board(): CopperCanvasApi | null;
  mentions: Mention[];
  reloadMentions(): void;
  /** The member list, whenever it is (re)loaded: the header's avatars. */
  onMembers?(m: Member[]): void;
}

/** Keeps the board's chat told: members for @mentions, the read mark, and mentions to notify. */
function useChatBridge(d: ChatDeps) {
  const shared = d.info.kind === "shared";
  const s = useRef({ open: false, members: null as ChatMember[] | null, read: { lastReadId: null, lastReadAt: null } as ReadMark });
  const deps = useRef(d);
  deps.current = d;

  const push = useCallback(() => {
    const cfg = chatConfig({ shared, open: s.current.open, members: s.current.members, read: s.current.read, mentions: deps.current.mentions });
    deps.current.board()?.setChat?.(cfg);
  }, [shared]);

  const setMembers = useCallback(
    (m: Member[]) => {
      s.current.members = chatMembers(m);
      push();
    },
    [push],
  );
  const loaded = useCallback(
    (m: Member[]) => {
      setMembers(m);
      deps.current.onMembers?.(m);
    },
    [setMembers],
  );

  const loadMembers = useCallback(() => {
    if (!shared) return;
    void deps.current.api.members(deps.current.info.id).then((p) => loaded(p.items), () => {});
  }, [shared, loaded]);

  useEffect(() => {
    void store.get<ReadMark>(readKey(d.info.id)).then((r) => {
      if (r) s.current.read = readMark({ id: r.lastReadId, at: r.lastReadAt }, s.current.read);
      push();
    });
    loadMembers();
  }, [d.info.id, push, loadMembers]);

  useEffect(push, [d.mentions, push]);

  const onRead = (m: PageMessage) => {
    s.current.read = readMark(m, s.current.read);
    void store.set(readKey(d.info.id), s.current.read);
    const ids = mentionIdsFor(m.mentionIds, deps.current.mentions);
    if (ids.length) void d.api.markRead({ ids }).then(d.reloadMentions, () => {});
  };

  const onMention = (m: PageMessage) => {
    const body = mentionBody(m);
    if (body) void d.api.mention(d.info.id, body).catch((e) => console.warn("[canvas] mention", failure(e)));
  };

  const handlers: Record<string, (m: PageMessage) => void> = {
    chat: (m) => void (typeof m.open === "boolean" && (s.current.open = m.open)),
    chatMembers: () => loadMembers(),
    chatRead: onRead,
    mention: onMention,
  };

  return { push, setMembers, onMessage: (m: PageMessage) => handlers[m.type]?.(m) };
}
