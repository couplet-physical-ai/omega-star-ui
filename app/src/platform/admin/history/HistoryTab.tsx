// History: recent platform changes, newest first (who, what, when in local time). A layout change can be undone by
// restoring one of that layout's kept versions.
import { useState } from "react";
import { History, RotateCcw } from "lucide-react";
import { ConfirmDialog, Empty, Problem, When } from "../../../ui/human";
import { markOwnWrite } from "../../layout/store";
import type { OverlayRevision } from "../../types";
import * as api from "../api";
import { useLoaded, type AdminData } from "../data";
import type { AdminAudience, HistoryItem } from "../types";

const PAGE = 50;
const OVERLAY = "platform_layout_overlay";

function useHistory() {
  const first = useLoaded(() => api.history(PAGE));
  const [more, setMore] = useState<HistoryItem[]>([]);
  const [end, setEnd] = useState(false);
  const items = [...(first.value ?? []), ...more];
  const loadMore = async () => {
    const last = items.at(-1);
    const next = last ? await api.history(PAGE, last.seq) : [];
    setMore((m) => [...m, ...next]);
    setEnd(next.length < PAGE);
  };
  const reload = () => (setMore([]), setEnd(false), first.reload());
  return { items, first, end: end || (first.value?.length ?? 0) < PAGE, loadMore, reload };
}

/** The version a history row made: the last one kept at or before its time (both are written in one transaction). */
export function madeRevision(list: readonly OverlayRevision[], at: string): number | null {
  const made = list.filter((r) => Date.parse(r.created_at) <= Date.parse(at)).map((r) => r.revision);
  return made.length ? Math.max(...made) : null;
}

/** What each audited action did, in front of the server's one-line summary (grants and plugins say nothing else). */
const VERB: Record<string, string> = {
  "platform.grant.add": "Granted",
  "platform.grant.remove": "Revoked",
  "platform.plugin.create": "Added plugin",
  "platform.plugin.publish": "Published",
  "platform.plugin.update": "Edited plugin",
  "platform.plugin.flight": "Changed the rollout of",
  "platform.plugin.yank": "Withdrew",
  "platform.layout.ops": "Changed",
  "platform.layout.update": "Changed",
  "platform.layout.deleted": "Deleted",
  "platform.api.create": "Created API",
  "platform.api.update": "Saved API",
  "platform.api.revert": "Reverted API",
  "platform.api.archive": "Archived API",
  "platform.api.secret": "Rotated a secret of",
  "platform.settings.update": "Changed",
};
const said = (it: HistoryItem) => (VERB[it.action] ? `${VERB[it.action]} ${it.summary}` : it.summary);

const rules = (n: number) => `${n} ${n === 1 ? "rule" : "rules"}`;

function Revisions({ entry, at, people, onDone }: { entry: AdminAudience; at: string; people: AdminData["directory"]["value"]; onDone(): void }) {
  const list = useLoaded(() => api.revisions(entry.overlay.slug));
  const [picked, setPicked] = useState<number | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const who = (id: string | null) => {
    const p = people?.people.find((x) => x.id === id);
    return p ? p.name || p.email : "Someone";
  };
  const made = list.value ? madeRevision(list.value, at) : null;
  const older = (list.value ?? []).filter((r) => r.revision !== entry.overlay.revision);
  const pick = older.find((r) => r.revision === (picked ?? (made === null ? null : made - 1))) ?? null;
  const tag = (n: number) => (n === made ? "after this change" : made !== null && n === made - 1 ? "before this change" : null);
  const now = entry.overlay.revision;
  const restore = async () => {
    if (!pick) return;
    setBusy(true);
    await api.revert(entry.overlay.slug, pick.revision).then((o) => (void markOwnWrite(o.scope === "org" ? "org" : o.slug), onDone()), setError);
    setBusy(false);
    setConfirm(false);
  };
  return (
    <fieldset className="adm-revs">
      <legend className="adm-revs-head">Versions of “{entry.overlay.name}” (now version {now}{tag(now) ? `, ${tag(now)}` : ""})</legend>
      {list.error && <Problem error={list.error} what="the earlier versions" onRetry={list.reload} />}
      {error !== null && <Problem error={error} writing what="that version" />}
      {!list.loading && older.length === 0 && <p className="muted">No earlier versions are kept.</p>}
      <ul>
        {older.map((r) => (
          <li key={r.revision}>
            <label>
              <input type="radio" name={`adm-rev-${entry.overlay.slug}-${at}`} checked={pick?.revision === r.revision} onChange={() => setPicked(r.revision)} />
              <span>
                Version {r.revision}
                {tag(r.revision) && <> · <strong className="adm-rev-tag">{tag(r.revision)}</strong></>} · {rules(r.ops.length)} · {who(r.actor_person_id)} <When ts={r.created_at} />
                {r.note && <span className="muted"> · {r.note}</span>}
              </span>
            </label>
          </li>
        ))}
      </ul>
      {older.length > 0 && (
        <button type="button" className="btn adm-revs-go" disabled={!pick} onClick={() => setConfirm(true)}>
          {pick ? `Restore version ${pick.revision}…` : "Pick a version to restore"}
        </button>
      )}
      <ConfirmDialog open={confirm && !!pick} title={`Restore version ${pick?.revision ?? ""} of “${entry.overlay.name}”?`} verb="Restore" busy={busy} onConfirm={restore} onCancel={() => setConfirm(false)}>
        Its rules replace the current ones for everyone it reaches. The current version stays in history.
      </ConfirmDialog>
    </fieldset>
  );
}

function Item({ it, entry, data, onChanged }: { it: HistoryItem; entry: AdminAudience | undefined; data: AdminData; onChanged(): void }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="adm-hist-item">
      <div className="adm-hist-line">
        <When ts={it.at} className="adm-hist-when" />
        <span className="adm-hist-who">{it.actor ? it.actor.name || it.actor.email : "Omega Star"}</span>
        <span className="adm-hist-what" title={it.action}>{said(it)}</span>
        {entry && (
          <button type="button" className="btn ghost" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            <RotateCcw aria-hidden />
            Revert…
          </button>
        )}
      </div>
      {open && entry && <Revisions entry={entry} at={it.at} people={data.directory.value} onDone={() => (setOpen(false), onChanged())} />}
    </li>
  );
}

export function HistoryTab({ data }: { data: AdminData }) {
  const h = useHistory();
  const entryOf = (it: HistoryItem) => (it.entity_type === OVERLAY ? (data.audiences.value ?? []).find((e) => e.overlay.id === it.entity_id) : undefined);
  const changed = () => (h.reload(), data.audiences.reload());
  return (
    <div className="adm-history">
      {h.first.error && <Problem error={h.first.error} what="the history" onRetry={h.first.reload} />}
      {!h.first.loading && h.items.length === 0 && !h.first.error && <Empty icon={History} title="No changes yet">Layout, plugin, role and config changes show up here.</Empty>}
      <ol className="adm-hist">
        {h.items.map((it) => (
          <Item key={it.seq} it={it} entry={entryOf(it)} data={data} onChanged={changed} />
        ))}
      </ol>
      {!h.end && h.items.length > 0 && (
        <button type="button" className="btn adm-more" onClick={() => void h.loadMore()}>Show older changes</button>
      )}
    </div>
  );
}
