// My Tuesday inbox (GET /tuesday/notifications, delegated only): newest first, unread marked,
// "mark read" per row. Field names are taken in snake_case or camelCase.

import { useMemo, useState } from "react";
import { Check } from "lucide-react";
import { absoluteUrl, type TuesdayActions, type TuesdayNotification, type TuesdayState, useTuesdayNotifications } from "../../omega/tuesday";
import { ago, Section } from "../entity/parts";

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

interface Props {
  tu: TuesdayState;
  actions: TuesdayActions | null;
  openUrl(url: string): void;
}

export function Inbox({ tu, actions, openUrl }: Props) {
  const q = useTuesdayNotifications(tu.canWrite);
  const [read, setRead] = useState<Set<number>>(new Set());
  const items = useMemo(() => (q.data?.items ?? []).map((n) => normalizeNotification(n as unknown as Loose)), [q.data]);
  const unread = items.filter((n) => !n.read_at && !read.has(n.id)).length;
  const markRead = (id: number) => {
    if (!actions) return;
    setRead((s) => new Set(s).add(id));
    actions.markRead(id).catch(() => setRead((s) => { const n = new Set(s); n.delete(id); return n; }));
  };
  const body = !tu.canWrite ? (
    <p className="tu-off">Your inbox shows here when Omegastar acts as you in Tuesday.</p>
  ) : !q.data && q.loading ? <div className="ent-loading" aria-busy="true" /> : !q.data && q.error ? (
    <p className="tu-off">Couldn't load your inbox: {q.error.message}</p>
  ) : items.length ? (
    <ul className="tu-inbox">
      {items.map((n) => {
        const isRead = !!n.read_at || read.has(n.id);
        const href = absoluteUrl(n.href, tu.webUrl);
        return (
          <li key={n.id} className={isRead ? "is-read" : "is-unread"}>
            <span className="tu-dot" aria-label={isRead ? undefined : "Unread"} />
            <div className="tu-inbox-main">
              <button type="button" className="tu-title" disabled={!href} onClick={() => href && openUrl(href)}>{n.title}</button>
              {n.preview && <p className="tu-preview">{n.preview}</p>}
              <div className="tu-row-sub muted">
                {n.actor && <span>{n.actor.name || n.actor.email}</span>}
                {n.created_at && <span>{ago(n.created_at)}</span>}
              </div>
            </div>
            {!isRead && actions && (
              <button type="button" className="btn ghost icon tu-icon" title="Mark read" aria-label="Mark read" onClick={() => markRead(n.id)}><Check /></button>
            )}
          </li>
        );
      })}
    </ul>
  ) : <p className="ent-empty">You're all caught up.</p>;
  return <Section title="Inbox" count={tu.canWrite && q.data ? unread : undefined}>{body}</Section>;
}
