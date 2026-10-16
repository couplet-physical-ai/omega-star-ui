// An item's latest comments (GET /tuesday/items/{kind}/{id}) and, when delegated, a box to
// comment as you.

import { useState, type FormEvent } from "react";
import { useTuesdayItem, type TuesdayActions, type TuesdayComment, type TuesdayObjectType } from "../../omega/tuesday";
import { ago } from "../entity/parts";

/** Comment bodies may be HTML; show them as plain text (parsed, never rendered as markup). */
export const plain = (html: string) => {
  const doc = new DOMParser().parseFromString(html.replace(/<\/p>\s*<p>/g, "\n"), "text/html");
  return (doc.body.textContent ?? "").replace(/\u00a0/g, " ").trim();
};

function Comment({ c }: { c: TuesdayComment }) {
  return (
    <li className="tu-comment">
      <div className="tu-comment-head">
        <strong>{c.author_name || c.author || "Someone"}</strong>
        {c.at && <span className="muted">{ago(c.at)}</span>}
      </div>
      <p>{plain(c.body)}</p>
    </li>
  );
}

interface Props {
  kind: TuesdayObjectType;
  id: number;
  actions: TuesdayActions | null;
}

export function Comments({ kind, id, actions }: Props) {
  const detail = useTuesdayItem(kind, id);
  const [body, setBody] = useState("");
  const comments = (detail.data?.comments ?? []).slice(-3);
  const send = (e: FormEvent) => {
    e.preventDefault();
    if (!actions || !body.trim()) return;
    actions.comment(kind, id, body.trim()).then(() => setBody(""), () => {});
  };
  return (
    <div className="tu-comments">
      {detail.loading && !detail.data && <div className="ent-loading" aria-busy="true" />}
      {detail.error && !detail.data && <p className="tu-note">Comments unavailable: {detail.error.message}</p>}
      {comments.length > 0 && <ol>{comments.map((c) => <Comment key={c.id} c={c} />)}</ol>}
      {detail.data && !comments.length && <p className="tu-note">No comments yet.</p>}
      {actions && (
        <form className="tu-comment-form" onSubmit={send}>
          <textarea className="field" rows={2} placeholder="Comment as you in Tuesday…" aria-label="Comment" value={body} onChange={(e) => setBody(e.target.value)} />
          <button type="submit" className="btn" disabled={!body.trim() || actions.pending}>Send</button>
        </form>
      )}
    </div>
  );
}
