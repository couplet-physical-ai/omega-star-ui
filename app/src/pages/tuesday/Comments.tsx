// A task's latest comments (GET /tuesday/items/{kind}/{id}), a link to the rest in Tuesday and,
// when delegated, a box to comment as you.

import { useState, type FormEvent } from "react";
import { ExternalLink } from "lucide-react";
import { useTuesdayItem, type TuesdayActions, type TuesdayComment, type TuesdayObjectType } from "../../omega/tuesday";
import { errorText, When } from "../../ui/human";
import { personLabel } from "./words";

/** Comment bodies may be HTML; show them as plain text (parsed, never rendered as markup). */
export const plain = (html: string) => {
  const doc = new DOMParser().parseFromString(html.replace(/<\/p>\s*<p>/g, "\n"), "text/html");
  return (doc.body.textContent ?? "").replace(/\u00a0/g, " ").trim();
};

const LATEST = 3;

function Comment({ c }: { c: TuesdayComment }) {
  const who = c.author_name || (c.author ? personLabel(c.author) : "Someone");
  return (
    <li className="tu-comment">
      <div className="tu-comment-head">
        <strong>{who}</strong>
        {c.at && <When ts={c.at} />}
      </div>
      <p>{plain(c.body)}</p>
    </li>
  );
}

interface Props {
  kind: TuesdayObjectType;
  id: number;
  actions: TuesdayActions | null;
  /** The task in Tuesday, for "See all N comments". */
  url?: string | null;
  openUrl?(url: string): void;
}

function useSend(kind: TuesdayObjectType, id: number, actions: TuesdayActions | null) {
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const send = (e: FormEvent) => {
    e.preventDefault();
    if (!actions || !body.trim()) return;
    setError(null);
    actions.comment(kind, id, body.trim()).then(
      () => setBody(""),
      (err: unknown) => {
        actions.clearError();
        const w = errorText(err, { writing: true });
        setError(`Couldn't post the comment: ${w.title.toLowerCase()}. ${w.fix}`);
      },
    );
  };
  return { body, setBody, error, send };
}

export function Comments({ kind, id, actions, url, openUrl }: Props) {
  const detail = useTuesdayItem(kind, id);
  const all = detail.data?.comments ?? [];
  const comments = all.slice(-LATEST);
  const s = useSend(kind, id, actions);
  return (
    <div className="tu-comments">
      {detail.loading && !detail.data && <div className="ent-loading" aria-busy="true" />}
      {detail.error && !detail.data && <p className="tu-note">Couldn't load the comments: {errorText(detail.error).title.toLowerCase()}.</p>}
      {all.length > LATEST && url && openUrl && (
        <button type="button" className="tu-inline-link tu-more-comments" onClick={() => openUrl(url)}>See all {all.length} comments in Tuesday <ExternalLink size={12} aria-hidden /></button>
      )}
      {comments.length > 0 && <ol>{comments.map((c) => <Comment key={c.id} c={c} />)}</ol>}
      {detail.data && !comments.length && <p className="tu-note">No comments yet.</p>}
      {actions && (
        <form className="tu-comment-form" onSubmit={s.send}>
          <textarea className="field" rows={2} placeholder="Comment as you in Tuesday…" aria-label="Comment" value={s.body} onChange={(e) => s.setBody(e.target.value)} />
          <button type="submit" className="btn" disabled={!s.body.trim() || actions.pending}>Send</button>
        </form>
      )}
      {s.error && <p className="tu-note bad" role="alert">{s.error}</p>}
    </div>
  );
}
