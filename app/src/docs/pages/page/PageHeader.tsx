// The top of a page: its icon and title (edited in place with edit access), then one quiet meta line: owner,
// last update, verified, who else is here, and the room's state when it isn't simply live.

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { BadgeCheck, CloudOff, Lock } from "lucide-react";
import { renamePage } from "../../data/actions";
import type { LiveDoc } from "../../data/liveDoc";
import type { LiveState } from "../../data/live";
import { atLeast, type Page } from "../../data/types";
import { Ago, Avatar, personLabel } from "../../shell/ui";
import type { DocUser } from "../../shell/editorApi";
import { usePresence } from "./presence";

export function PageHeader({ page, live, state, me }: { page: Page; live: LiveDoc | null; state: LiveState | null; me: DocUser }) {
  const others = usePresence(live?.provider.awareness ?? null, me.id);
  return (
    <header className="dx-head">
      {page.icon && <div className="dx-head-icon" aria-hidden>{page.icon}</div>}
      <TitleField page={page} />
      <div className="dx-meta">
        {page.owner && (
          <span className="dx-meta-item" title={page.owner.email}>
            <Avatar person={page.owner} size={18} />
            <span>{personLabel(page.owner)}</span>
          </span>
        )}
        <span className="dx-meta-item">
          Updated <Ago ts={page.edited_at} />
          {page.updated_by && page.updated_by.id !== page.owner?.id && <> by {personLabel(page.updated_by)}</>}
        </span>
        {page.verified && (
          <span className="dx-meta-item dx-verified" title={`Verified by ${personLabel(page.verified.by)}`}>
            <BadgeCheck size={14} aria-hidden /> Verified <Ago ts={page.verified.at} />
          </span>
        )}
        {(page.restricted || page.inherited_restriction) && (
          <span className="dx-meta-item" title={page.inherited_restriction ? `Restricted by ${page.inherited_restriction.title}` : "Only some people can see this page"}>
            <Lock size={13} aria-hidden /> Restricted
          </span>
        )}
        <LiveWord state={state} level={page.my_level} />
        {others.length > 0 && (
          <span className="dx-meta-item dx-here" aria-label={`Here now: ${others.map((p) => p.name).join(", ")}`}>
            {others.slice(0, 5).map((p) => (
              <span key={`${p.id}:${p.agent ?? ""}`} className="dx-here-face" title={p.agent ? `${p.agent} for ${p.name}` : p.name}>
                <Avatar person={{ name: p.agent ?? p.name, email: p.email, avatar_url: p.avatar }} size={20} />
                <span className="dx-here-dot" style={{ background: p.color }} aria-hidden />
              </span>
            ))}
            {others.length > 5 && <span className="dx-here-more">+{others.length - 5}</span>}
          </span>
        )}
      </div>
    </header>
  );
}

/** Only what's worth saying: offline (edits kept here), read-only, or the page gone. */
function LiveWord({ state, level }: { state: LiveState | null; level: Page["my_level"] }) {
  if (!atLeast(level, "edit")) return <span className="dx-meta-item">{level === "comment" ? "You can comment" : "View only"}</span>;
  if (!state || state.status === "live" || state.status === "connecting") return null;
  if (state.status === "gone") return null;
  return (
    <span className="dx-meta-item dx-offline" title="Your edits are kept on this computer and sync when the connection is back.">
      <CloudOff size={13} aria-hidden /> Offline{state.unsent ? ", edits saved here" : ""}
    </span>
  );
}

function TitleField({ page }: { page: Page }) {
  const canEdit = atLeast(page.my_level, "edit");
  const [draft, setDraft] = useState(page.title);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLTextAreaElement | null>(null);
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setDraft(page.title);
  }, [page.title]);
  useEffect(() => fit(ref.current), [draft]);
  if (!canEdit) return <h1 className="dx-title">{page.title || "Untitled"}</h1>;
  const save = () => {
    const t = draft.trim().slice(0, 255);
    if (t === page.title || busy) return;
    setBusy(true);
    void renamePage(page.space_key, page.id, t)
      .catch(() => setDraft(page.title))
      .finally(() => setBusy(false));
  };
  const key = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      save();
      (document.querySelector(".dx-page .ProseMirror") as HTMLElement | null)?.focus();
    }
    if (e.key === "Escape") {
      setDraft(page.title);
      e.currentTarget.blur();
    }
  };
  return (
    <textarea
      ref={ref}
      className="dx-title dx-title-edit"
      value={draft}
      rows={1}
      placeholder="Untitled"
      aria-label="Page title"
      spellCheck
      onFocus={() => (focused.current = true)}
      onBlur={() => {
        focused.current = false;
        save();
      }}
      onChange={(e) => setDraft(e.target.value.replace(/\n/g, " "))}
      onKeyDown={key}
    />
  );
}

function fit(el: HTMLTextAreaElement | null) {
  if (!el) return;
  el.style.height = "auto";
  el.style.height = `${el.scrollHeight}px`;
}
