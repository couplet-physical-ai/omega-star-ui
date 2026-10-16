// A canvas on the Omegastar server: the live board, its header (name, sync state, who's here) and
// the side panel. Edits land in the local cache first, so the board works offline and merges later.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, AtSign, ListChecks, Pencil, Users } from "lucide-react";
import { store } from "../../omega/store";
import type { PageProps } from "../types";
import { failure, type CanvasApi, type CanvasInfo, type Member, type Mention } from "./api";
import { Board } from "./Board";
import type { CopperCanvasApi, PageMessage } from "./canvasHost";
import { canvasMentions, chatConfig, chatMembers, mentionBody, mentionIdsFor, readKey, readMark, type ChatMember, type ReadMark } from "./chat";
import type { CanvasIdentity } from "./identity";
import { finishMigration, pendingMigration, serverKey, verifyUpload } from "./migrate";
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
}

type InfoState = { info: CanvasInfo | null; error: { status: number; message: string } | null };

/** The canvas's details, from the server or (offline) the last copy seen. */
function useCanvasInfo(api: CanvasApi, id: string) {
  const [state, setState] = useState<InfoState>({ info: null, error: null });
  useEffect(() => {
    let dead = false;
    api.get(id).then(
      (info) => {
        if (dead) return;
        setState({ info, error: null });
        void store.set(metaKey(id), info);
      },
      async (e) => {
        const cached = (await store.get<CanvasInfo>(metaKey(id))) ?? null;
        if (!dead) setState({ info: cached, error: { status: Number(e?.status) || 0, message: failure(e) } });
      },
    );
    return () => void (dead = true);
  }, [api, id]);
  return [state, setState] as const;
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
  const [{ info, error }, setInfo] = useCanvasInfo(p.api, p.canvasId);
  if (!info && error && (error.status === 403 || error.status === 404)) return <NoAccess message={error.message} onBack={p.onBack} />;
  if (!info && error) return <NoAccess message={`Omegastar can't be reached and this canvas was never opened here. ${error.message}`} onBack={p.onBack} />;
  if (!info) return <div className="canvas-loading muted">Opening the canvas…</div>;
  return <LiveCanvas p={p} info={info} onInfo={(i) => setInfo({ info: i, error: null })} />;
}

function NoAccess({ message, onBack }: { message: string; onBack(): void }) {
  return (
    <div className="empty">
      <div>
        <h2>This canvas isn’t available</h2>
        <p>{message}</p>
        <button className="btn primary" onClick={onBack}>
          All canvases
        </button>
      </div>
    </div>
  );
}

function statusPill(s: RoomStatus | null, gone: string | null): { cls: string; text: string } {
  if (gone) return { cls: "bad", text: "No access" };
  if (!s || !s.synced) return { cls: "warn", text: s && s.pending > 0 ? `Offline · ${s.pending} to sync` : "Connecting…" };
  return { cls: "ok", text: s.mode === "shared-live" ? "Live" : "Synced" };
}

type Migration = ReturnType<typeof useMigration>;
type Person = { id: string; name: string; color: string };

const MIGRATION_BANNERS: Partial<Record<Migration, { cls: string; text: string }>> = {
  uploading: { cls: "", text: "Uploading your local canvas to Omegastar…" },
  done: { cls: "ok", text: "Uploaded: everything on your local canvas is now on Omegastar. The local copy stays on this device." },
  failed: { cls: "warn", text: "Omegastar doesn’t show every shape yet. Your local copy is untouched; reopen this canvas to check again." },
};

/** What copperCanvas.setShare shows: the board's own Share button. */
function shareConfig(info: CanvasInfo) {
  if (info.kind === "shared") return { canShare: true, members: info.member_count };
  return { canShare: false, members: info.member_count, reason: "Personal canvases can't be shared" };
}

function LiveCanvas({ p, info, onInfo }: { p: Props; info: CanvasInfo; onInfo(i: CanvasInfo): void }) {
  const { api, page } = p;
  const boardRef = useRef<CopperCanvasApi | null>(null);
  const board = useCallback(() => boardRef.current, []);
  const [status, setStatus] = useState<RoomStatus | null>(null);
  const [panel, setPanel] = useState<PanelTab | null>(null);
  const [presence, setPresence] = useState<Person[]>([]);
  const connect = useMemo(() => p.connect ?? tauriSocket(), [p.connect]);
  const { mentions, reload: reloadMentions } = useMentions(api, info.id, info.kind === "shared");
  const migration = useMigration(api, info.id, !!status?.synced, board);
  const chat = useChatBridge({ api, info, board, mentions, reloadMentions });
  const meId = p.identity.me?.id ?? null;
  const { setTitle } = page;

  useEffect(() => { setTitle(info.name); }, [info.name, setTitle]);

  const onPageMessage = (m: PageMessage) => {
    if (m.type === "share") return setPanel("people");
    if (m.type === "presence") return setPresence(presencePeople(m.people));
    chat.onMessage(m);
  };

  const onApi = (a: CopperCanvasApi | null) => {
    boardRef.current = a;
    a?.setShare?.(shareConfig(info));
    if (a) chat.push();
  };

  return (
    <div className="canvas-page cv-live">
      <CanvasBar info={info} api={api} onInfo={onInfo} onBack={p.onBack} status={status} presence={presence} meId={meId} panel={panel} setPanel={setPanel} unread={mentions.length} />
      <Banners gone={status?.gone ?? null} migration={migration} />
      <div className="cv-body">
        <Board
          tabId={page.tab.id}
          logKey={serverKey(info.id)}
          docId={info.id}
          name={info.name}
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
            onMembers={chat.setMembers}
            onLeft={p.onBack}
            onClose={() => setPanel(null)}
          />
        )}
      </div>
    </div>
  );
}

function Banners({ gone, migration }: { gone: number | null; migration: Migration }) {
  const lost = gone === null ? null : (TERMINAL.get(gone) ?? "This canvas closed.");
  const m = MIGRATION_BANNERS[migration];
  return (
    <>
      {lost && <div className="os-banner cv-banner bad" role="alert">{lost} Your edits stay on this device.</div>}
      {m && <div className={`os-banner cv-banner ${m.cls}`}>{m.text}</div>}
    </>
  );
}

interface BarProps {
  info: CanvasInfo;
  api: CanvasApi;
  onInfo(i: CanvasInfo): void;
  onBack(): void;
  status: RoomStatus | null;
  presence: Person[];
  meId: string | null;
  panel: PanelTab | null;
  setPanel(t: PanelTab | null): void;
  unread: number;
}

function CanvasBar(b: BarProps) {
  const shared = b.info.kind === "shared";
  const pill = statusPill(b.status, b.status?.gone ? "gone" : null);
  const toggle = (t: PanelTab, also: PanelTab[] = []) => b.setPanel(b.panel === t || also.includes(b.panel!) ? null : t);
  return (
    <div className="toolbar cv-bar">
      <button className="btn ghost" onClick={b.onBack} title="All canvases">
        <ArrowLeft aria-hidden /> Canvases
      </button>
      <span className="sep" />
      <CanvasName info={b.info} api={b.api} onInfo={b.onInfo} />
      <span className={`pill ${pill.cls}`} role="status">
        {pill.text}
      </span>
      <span className="spacer" />
      <Presence people={b.presence} meId={b.meId} />
      <button className={b.panel === "checklists" ? "btn ghost on" : "btn ghost"} onClick={() => toggle("checklists")} title="Checklists" aria-label="Checklists">
        <ListChecks aria-hidden />
      </button>
      {shared && (
        <button className="btn ghost" onClick={() => toggle("mentions")} title="Mentions" aria-label="Mentions">
          <AtSign aria-hidden />
          {b.unread > 0 && <span className="cv-badge">{b.unread}</span>}
        </button>
      )}
      <button className="btn primary" onClick={() => toggle("people", ["link"])}>
        <Users aria-hidden /> {shared ? `Share · ${b.info.member_count}` : "Share"}
      </button>
    </div>
  );
}

function presencePeople(raw: unknown): { id: string; name: string; color: string }[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((x) => x && typeof x.id === "string")
    .map((x) => ({ id: String(x.id), name: String(x.name ?? ""), color: typeof x.color === "string" ? x.color : "#888" }));
}

function Presence({ people, meId }: { people: { id: string; name: string; color: string }[]; meId: string | null }) {
  const others = people.filter((x) => x.id !== meId);
  if (!others.length) return null;
  return (
    <div className="cv-presence" aria-label={`${others.length} here`}>
      {others.slice(0, 5).map((x) => (
        <span key={x.id} className="cv-avatar sm" style={{ background: x.color }} title={x.name}>
          {(x.name[0] ?? "?").toUpperCase()}
        </span>
      ))}
      {others.length > 5 && <span className="muted">+{others.length - 5}</span>}
    </div>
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
    <span className="title cv-name" title={error ?? info.name}>
      {info.name}
      {canRename && (
        <button className="btn ghost icon" aria-label="Rename the canvas" onClick={() => setEditing(true)}>
          <Pencil aria-hidden />
        </button>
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

  const loadMembers = useCallback(() => {
    if (!shared) return;
    void deps.current.api.members(deps.current.info.id).then((p) => setMembers(p.items), () => {});
  }, [shared, setMembers]);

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
