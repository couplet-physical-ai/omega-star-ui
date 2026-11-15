// Notifications from the bell: Today, then Earlier, each a sentence with the comment's words and when; unread ones
// carry a dot and full ink. Opening one marks it read and opens its page on the thread. Arrows move, Escape closes.

import { memo, useEffect, useId, useMemo, useRef, type KeyboardEvent } from "react";
import { Bell, Bot } from "lucide-react";
import { markNotificationsRead } from "../../data/actions";
import type { DocNotification } from "../../data/types";
import { docsHref, isPlainClick } from "../nav";
import { Ago, Avatar, DocsEmpty, DocsProblem, personLabel, Skeleton } from "../ui";
import type { Open } from "../sidebar/here";
import { byDay, notificationRef, sentence, sentenceText } from "./sentence";
import { useNotifications } from "./useUnread";
import "./notifications.css";

const markRead = (ids: string[] | "all") => void markNotificationsRead(ids).catch(() => {});

function Who({ n }: { n: DocNotification }) {
  if (n.actor) return <Avatar person={n.actor} size={24} className="docs-note-who" />;
  const Glyph = n.agent ? Bot : Bell;
  return (
    <span className="docs-note-who docs-note-glyph" aria-hidden>
      <Glyph size={13} />
    </span>
  );
}

function Line({ n }: { n: DocNotification }) {
  return <span className="docs-note-line">{sentence(n).map((p, i) => (typeof p === "string" ? p : <strong key={i}>{p.name}</strong>))}</span>;
}

const NoteItem = memo(function NoteItem({ n, onPick }: { n: DocNotification; onPick(n: DocNotification): void }) {
  const ref = notificationRef(n);
  const by = n.kind === "watch_update" && (n.actor || n.agent) ? `${n.actor ? personLabel(n.actor) : n.agent?.name} · ` : "";
  const more = useId();
  // Named by its sentence (said "Unread" first); the excerpt and the time describe it.
  const a11y = { "aria-label": `${n.read_at ? "" : "Unread: "}${sentenceText(n)}`, "aria-describedby": n.excerpt ? `${more}x ${more}m` : `${more}m` };
  const inner = (
    <>
      <span className="docs-note-dot" aria-hidden />
      <Who n={n} />
      <span className="docs-note-text">
        <Line n={n} />
        {n.excerpt && <span className="docs-note-excerpt" id={`${more}x`}>{n.excerpt}</span>}
        <span className="docs-note-meta" id={`${more}m`}>
          {by}
          <Ago ts={n.created_at} />
        </span>
      </span>
    </>
  );
  const cls = `docs-note${n.read_at ? "" : " unread"}`;
  if (!ref)
    return (
      <button type="button" className={cls} {...a11y} onClick={() => onPick(n)}>
        {inner}
      </button>
    );
  return (
    <a
      className={cls}
      {...a11y}
      href={docsHref(ref)}
      data-own-click
      onClick={(e) => {
        if (!isPlainClick(e)) return void (!n.read_at && markRead([n.id]));
        e.preventDefault();
        onPick(n);
      }}
    >
      {inner}
    </a>
  );
});

/** ↑ ↓ Home End between the items (Tab still reaches Mark all read). */
function moveFocus(e: KeyboardEvent<HTMLElement>) {
  const all = [...e.currentTarget.querySelectorAll<HTMLElement>(".docs-note")];
  const i = all.indexOf(document.activeElement as HTMLElement);
  const to = e.key === "ArrowDown" ? i + 1 : e.key === "ArrowUp" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : null;
  if (to === null || !all.length) return;
  e.preventDefault();
  all[(to + all.length) % all.length].focus();
}

function Body({ q, onPick }: { q: ReturnType<typeof useNotifications>; onPick(n: DocNotification): void }) {
  const groups = useMemo(() => byDay(q.data?.items ?? []), [q.data]);
  if (q.loading) return <Skeleton rows={4} className="docs-notes-skel" />;
  if (q.error && !q.data) return <DocsProblem error={q.error} missing="Notifications aren't available here yet" onRetry={() => void q.refresh()} className="docs-notes-problem" />;
  if (!groups.length)
    return (
      <DocsEmpty title="You're all caught up" className="docs-notes-empty">
        Mentions, replies, shares and changes to pages you watch show up here.
      </DocsEmpty>
    );
  return groups.map((g) => (
    <section key={g.title} className="docs-notes-group" aria-label={g.title}>
      <h3 className="docs-notes-day">{g.title}</h3>
      {g.items.map((n) => (
        <NoteItem key={n.id} n={n} onPick={onPick} />
      ))}
    </section>
  ));
}

export function NotificationsPanel({ onOpen, onClose }: { onOpen: Open; onClose(): void }) {
  const q = useNotifications(true);
  const live = useRef({ onOpen, onClose });
  live.current = { onOpen, onClose };
  const pick = useRef((n: DocNotification) => {
    if (!n.read_at) markRead([n.id]);
    const ref = notificationRef(n);
    live.current.onClose();
    if (ref) live.current.onOpen(ref);
  }).current;
  const unread = (q.data?.items ?? []).some((n) => !n.read_at);
  const root = useRef<HTMLDivElement>(null);
  const focused = useRef(false);
  // Once there are items, focus the newest (Return opens it), unless focus already moved inside the panel.
  useEffect(() => {
    const first = root.current?.querySelector<HTMLElement>(".docs-note");
    if (!first || focused.current) return;
    focused.current = true;
    const a = document.activeElement;
    if (!a || a === document.body || a === root.current?.parentElement) first.focus({ preventScroll: true });
  }, [q.data]);
  return (
    <div className="docs-notes" ref={root}>
      <div className="docs-notes-head">
        <h2 className="docs-notes-title">Notifications</h2>
        <button type="button" className="btn ghost docs-notes-all" disabled={!unread} onClick={() => markRead("all")}>
          Mark all read
        </button>
      </div>
      <div className="docs-notes-list" onKeyDown={moveFocus}>
        <Body q={q} onPick={pick} />
      </div>
    </div>
  );
}
