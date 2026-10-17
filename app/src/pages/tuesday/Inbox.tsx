// My Tuesday inbox as a strip above the tasks (GET /tuesday/notifications, delegated only): the 3
// newest unread first, "See all" for the rest. Field names are taken in snake_case or camelCase.

import { useMemo, useState } from "react";
import { Inbox as InboxIcon } from "lucide-react";
import { OsError } from "../../omega/data";
import { absoluteUrl, type TuesdayActions, type TuesdayNotification, type TuesdayState, useTuesdayNotifications } from "../../omega/tuesday";
import { Problem, When } from "../../ui/human";
import { personLabel } from "./words";

type Loose = Record<string, unknown>;
const pick = (o: Loose, ...keys: string[]) => keys.map((k) => o[k]).find((v) => v !== undefined && v !== null);

/** One notification in the documented shape, whatever case the upstream used. */
export function normalizeNotification(raw: Loose): TuesdayNotification {
  const actor = (pick(raw, "actor") as Loose | undefined) ?? null;
  return {
    id: Number(pick(raw, "id")),
    kind: String(pick(raw, "kind", "type") ?? ""),
    title: String(pick(raw, "title", "subject") ?? ""),
    preview: (pick(raw, "preview", "body", "excerpt") as string | undefined) ?? null,
    href: String(pick(raw, "href", "url", "link") ?? ""),
    actor: actor ? { email: String(pick(actor, "email") ?? ""), name: (pick(actor, "name", "display_name", "displayName") as string | undefined) ?? null } : null,
    created_at: String(pick(raw, "created_at", "createdAt") ?? ""),
    read_at: (pick(raw, "read_at", "readAt") as string | undefined) ?? null,
    node_id: (pick(raw, "node_id", "nodeId") as number | undefined) ?? null,
  };
}

/** Previews may be HTML; one plain line of text. */
const previewText = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();

interface Props {
  tu: TuesdayState;
  actions: TuesdayActions | null;
  openUrl(url: string): void;
}

const SHOWN = 3;

export function InboxStrip({ tu, actions, openUrl }: Props) {
  if (!tu.canWrite) return <InboxOff />;
  return <LiveInbox tu={tu} actions={actions} openUrl={openUrl} />;
}

/** One line instead of an inbox when Omega Star can't read it as you; the toolbar's Open Tuesday is the way there (one, not two: R3 P2 18). */
function InboxOff() {
  return (
    <p className="tu-inbox-off" role="note">
      <InboxIcon size={14} aria-hidden />
      <span>Your Tuesday inbox isn't available here yet.</span>
    </p>
  );
}

const needsYou = (e: unknown) => e instanceof OsError && e.code === "requires_delegation";

function useInbox(actions: TuesdayActions | null) {
  const q = useTuesdayNotifications(true);
  const [read, setRead] = useState<Set<number>>(new Set());
  const items = useMemo(() => (q.data?.items ?? []).map((n) => normalizeNotification(n as unknown as Loose)), [q.data]);
  const isRead = (n: TuesdayNotification) => !!n.read_at || read.has(n.id);
  const markRead = (id: number) => {
    if (!actions) return;
    setRead((s) => new Set(s).add(id));
    actions.markRead(id).catch(() => setRead((s) => { const n = new Set(s); n.delete(id); return n; }));
  };
  return { q, items, isRead, markRead, unread: items.filter((n) => !isRead(n)) };
}

function LiveInbox({ tu, actions, openUrl }: Props) {
  const box = useInbox(actions);
  const [all, setAll] = useState(false);
  const list = all ? box.items : box.unread.slice(0, SHOWN);
  const more = all ? 0 : box.items.length - list.length;
  if (!box.q.data && needsYou(box.q.error)) return <InboxOff />;
  return (
    <section className="tu-inbox-strip" aria-labelledby="tu-inbox-h">
      <header>
        <h2 id="tu-inbox-h">Inbox</h2>
        {box.q.data && <span className="muted">{box.unread.length ? `${box.unread.length} unread` : "All caught up"}</span>}
        <span className="spacer" />
        {(more > 0 || all) && <button type="button" className="btn ghost" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show unread only" : `See all ${box.items.length}`}</button>}
      </header>
      {!box.q.data && box.q.loading && <div className="ent-loading" aria-busy="true" />}
      {!box.q.data && box.q.error && <Problem error={box.q.error} what="your inbox" />}
      {list.length > 0 && (
        <ul className="tu-inbox">
          {list.map((n) => <InboxRow key={n.id} n={n} read={box.isRead(n)} href={absoluteUrl(n.href, tu.webUrl)} openUrl={openUrl} onRead={actions ? () => box.markRead(n.id) : null} />)}
        </ul>
      )}
    </section>
  );
}

interface RowProps {
  n: TuesdayNotification;
  read: boolean;
  href: string | null;
  openUrl(url: string): void;
  onRead: (() => void) | null;
}

function InboxRow({ n, read, href, openUrl, onRead }: RowProps) {
  const who = n.actor ? n.actor.name || personLabel(n.actor.email) : "";
  return (
    <li className={read ? "is-read" : "is-unread"}>
      <span className="tu-dot" aria-hidden />
      <div className="tu-inbox-main">
        <button type="button" className="tu-title" disabled={!href} onClick={() => href && openUrl(href)}>
          {!read && <span className="tu-sr">Unread: </span>}{n.title}
        </button>
        <div className="tu-row-sub muted">
          {who && <span>{who}</span>}
          {n.created_at && <When ts={n.created_at} />}
          {n.preview && <span className="tu-preview">{previewText(n.preview)}</span>}
        </div>
      </div>
      {!read && onRead && <button type="button" className="btn ghost tu-mark" onClick={onRead}>Mark read</button>}
    </li>
  );
}
