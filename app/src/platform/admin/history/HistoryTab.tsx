// History: recent platform changes, newest first (who, what, when in local time). A layout change can be undone by
// restoring one of that layout's kept versions.
import { useState } from "react";
import { History, RotateCcw } from "lucide-react";
import { ConfirmDialog, Empty, Problem, When } from "../../../ui/human";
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

function Revisions({ entry, people, onDone }: { entry: AdminAudience; people: AdminData["directory"]["value"]; onDone(): void }) {
  const list = useLoaded(() => api.revisions(entry.overlay.slug));
  const [pick, setPick] = useState<OverlayRevision | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const who = (id: string | null) => people?.people.find((p) => p.id === id)?.name ?? "Someone";
  const restore = async () => {
    if (!pick) return;
    setBusy(true);
    await api.revert(entry.overlay.slug, pick.revision).then(onDone, setError);
    setBusy(false);
    setPick(null);
  };
  const older = (list.value ?? []).filter((r) => r.revision !== entry.overlay.revision);
  return (
    <div className="adm-revs">
      <p className="adm-revs-head">Earlier versions of “{entry.overlay.name}” (now version {entry.overlay.revision})</p>
      {list.error && <Problem error={list.error} what="the earlier versions" onRetry={list.reload} />}
      {error !== null && <Problem error={error} writing what="that version" />}
      {!list.loading && older.length === 0 && <p className="muted">No earlier versions are kept.</p>}
      <ul>
        {older.map((r) => (
          <li key={r.revision}>
            <span>Version {r.revision} · {r.ops.length} {r.ops.length === 1 ? "rule" : "rules"} · {who(r.actor_person_id)} <When ts={r.created_at} /></span>
            {r.note && <span className="muted"> · {r.note}</span>}
            <button type="button" className="btn" onClick={() => setPick(r)}>Restore</button>
          </li>
        ))}
      </ul>
      <ConfirmDialog open={!!pick} title={`Restore version ${pick?.revision ?? ""} of “${entry.overlay.name}”?`} verb="Restore" busy={busy} onConfirm={restore} onCancel={() => setPick(null)}>
        Its rules replace the current ones for everyone it reaches. The current version stays in history.
      </ConfirmDialog>
    </div>
  );
}

function Item({ it, entry, data, onChanged }: { it: HistoryItem; entry: AdminAudience | undefined; data: AdminData; onChanged(): void }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="adm-hist-item">
      <div className="adm-hist-line">
        <When ts={it.at} className="adm-hist-when" />
        <span className="adm-hist-who">{it.actor?.name ?? "Omega Star"}</span>
        <span className="adm-hist-what" title={it.action}>{it.summary}</span>
        {entry && (
          <button type="button" className="btn ghost" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            <RotateCcw aria-hidden />
            Revert…
          </button>
        )}
      </div>
      {open && entry && <Revisions entry={entry} people={data.directory.value} onDone={() => (setOpen(false), onChanged())} />}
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
