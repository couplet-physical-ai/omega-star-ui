// My Tuesday inbox (GET /tuesday/notifications, delegated only): a collapsed section at the foot of the
// page, "N unread" on its header; unread first, "See all" for the rest. Field names come in either case.

import { useMemo, useState } from "react";
import { OsError } from "../../omega/data";
import { absoluteUrl, invalidateTuesday, type TuesdayActions, type TuesdayNotification, type TuesdayState, useTuesdayNotifications } from "../../omega/tuesday";
import { openOutside } from "../../shell/external";
import { when } from "../../ui/human";
import { Badge, Empty, ErrorLine, Row, Section } from "../../ui/flow";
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
}

const SHOWN = 5;

/** Nothing when Omega Star can't read the inbox as you (read-only): the header's Open Tuesday is the way there. */
export function InboxSection({ tu, actions, title }: Props & { title?: string }) {
  if (!tu.canWrite) return null;
  return <LiveInbox tu={tu} actions={actions} title={title} />;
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
  const unread = items.filter((n) => !isRead(n));
  return { q, items: [...unread, ...items.filter(isRead)], isRead, markRead, unread };
}

function LiveInbox({ tu, actions, title = "Inbox" }: Props & { title?: string }) {
  const box = useInbox(actions);
  const [all, setAll] = useState(false);
  if (!box.q.data && needsYou(box.q.error)) return null;
  const list = all ? box.items : box.unread.slice(0, SHOWN);
  const more = box.items.length - list.length;
  const n = box.unread.length;
  return (
    <Section
      title={title}
      className="tu-inbox-sec"
      defaultOpen={false}
      persistKey="tuesday.inbox"
      badges={n ? <Badge tone="info" count={n}>unread</Badge> : null}
      action={(more > 0 || all) && box.items.length > SHOWN ? <button type="button" className="btn ghost" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Unread only" : `See all ${box.items.length}`}</button> : null}
    >
      {!box.q.data && box.q.loading && <div className="ent-loading" aria-busy="true" />}
      {!box.q.data && box.q.error && <ErrorLine error={box.q.error} what="your inbox" onRetry={invalidateTuesday} />}
      {box.q.data && !list.length && <Empty good>All caught up</Empty>}
      {list.length > 0 && (
        <ul className="f-rows tu-inbox">
          {list.map((n) => <InboxRow key={n.id} n={n} read={box.isRead(n)} href={absoluteUrl(n.href, tu.webUrl)} onRead={actions ? () => box.markRead(n.id) : null} />)}
        </ul>
      )}
    </Section>
  );
}

function InboxRow({ n, read, href, onRead }: { n: TuesdayNotification; read: boolean; href: string | null; onRead: (() => void) | null }) {
  const who = n.actor ? n.actor.name || personLabel(n.actor.email) : "";
  const at = n.created_at ? when(n.created_at).rel : "";
  return (
    <li className={read ? "is-read" : "is-unread"}>
      <Row
        title={
          <>
            {!read && <span className="sr-only">Unread: </span>}
            {n.title}
          </>
        }
        fact={at}
        hint={[who, n.preview ? previewText(n.preview) : ""].filter(Boolean).join(" · ") || undefined}
        external={!!href}
        onOpen={href ? () => openOutside(href) : undefined}
        actions={!read && onRead ? <button type="button" className="btn ghost tu-mark" onClick={onRead}>Mark read</button> : undefined}
      />
    </li>
  );
}
