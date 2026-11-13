// docs.trash (param ds): pages put in the trash, newest first, each with what went with it. Restore puts it back
// (then offers to open it); Delete forever (space admins) asks first. Per space, or every space for super admins.

import { memo, useState } from "react";
import { CheckCircle2, RotateCcw, Trash2 } from "lucide-react";
import { ConfirmDialog } from "@exowatt/omegastar-ui";
import type { PageProps } from "../../../pages/types";
import { asConnectError } from "../../../omega/connect";
import { deleteForever, restorePage } from "../../data/actions";
import { paths } from "../../data/client";
import { useDocsQuery, useMe } from "../../data/hooks";
import type { DocSpace, ListOut, TrashItem } from "../../data/types";
import { docsRef } from "../../shell/nav";
import { useDocsView } from "../../shell/view";
import { Ago, DocsEmpty, DocsProblem, PageGlyph, personLabel, Skeleton } from "../../shell/ui";
import { DocsLink, SpaceSelect, titleOf, useSpaceIndex } from "../home/kit";

type Open = PageProps["open"];

interface Restored {
  id: string;
  space: string;
  title: string;
}

export default function DocsTrashPage(props: PageProps) {
  const { open, setParams } = props;
  const spaces = useSpaceIndex();
  const me = useMe();
  const superAdmin = !!me.data?.super_admin;
  const asked = props.tab.page.params?.ds;
  const ds = asked || (superAdmin ? "" : (spaces.list[0]?.key ?? ""));
  const space = spaces.byKey.get(ds);
  useDocsView(props, { title: space ? `Trash · ${space.name}` : "Trash", trail: space ? [{ label: space.name, icon: space.icon, to: docsRef.space(space.key) }, { label: "Trash" }] : [{ label: "Trash" }], space: ds || null });
  const [done, setDone] = useState<Restored | null>(null);
  return (
    <div className="page dx-view dv-view">
      <div className="dv-wrap narrow">
        <header className="dv-head">
          <div>
            <h1 className="dv-h1">Trash</h1>
            <p className="dv-sub">Deleted pages wait here, with the pages under them, until someone restores them.</p>
          </div>
          <span className="dv-head-grow" />
          <label className="dv-filter-item">
            Space
            <SpaceSelect value={ds} onChange={(v) => (setDone(null), setParams({ ds: v }))} spaces={spaces.list} any={superAdmin ? "All spaces" : undefined} label="Space" />
          </label>
        </header>
        {done && <RestoredNote done={done} open={open} />}
        {ds || superAdmin ? <TrashList ds={ds} admin={superAdmin || space?.my_level === "admin"} spaces={spaces.byKey} onRestored={setDone} /> : <NoSpace loading={spaces.loading} />}
      </div>
    </div>
  );
}

function NoSpace({ loading }: { loading: boolean }) {
  if (loading) return <Skeleton rows={4} />;
  return <DocsEmpty title="Nothing in the trash.">There are no spaces you can see.</DocsEmpty>;
}

function RestoredNote({ done, open }: { done: Restored; open: Open }) {
  return (
    <div className="dv-done" role="status">
      <CheckCircle2 size={15} aria-hidden />
      <span>“{titleOf(done.title)}” is restored.</span>
      <DocsLink to={docsRef.page(done.space, done.id)} open={open} className="btn">Open</DocsLink>
    </div>
  );
}

function TrashList({ ds, admin, spaces, onRestored }: { ds: string; admin: boolean; spaces: Map<string, DocSpace>; onRestored(r: Restored): void }) {
  const q = useDocsQuery<ListOut<TrashItem>>(paths.trash(ds || undefined));
  const [asking, setAsking] = useState<TrashItem | null>(null);
  const [error, setError] = useState<string | null>(null);
  const items = q.data?.items ?? [];
  const restore = async (t: TrashItem) => {
    setError(null);
    try {
      await restorePage(t.space_key, t.id);
      onRestored({ id: t.id, space: t.space_key, title: t.title });
    } catch (e) {
      setError(asConnectError(e).message || "It wasn't restored. Try again.");
    }
  };
  const forever = async () => {
    const t = asking;
    if (!t) return;
    setAsking(null);
    await deleteForever(t.space_key, t.id).catch((e) => setError(asConnectError(e).message || "It wasn't deleted. Try again."));
  };
  if (!q.data && q.loading) return <Skeleton rows={5} />;
  if (!q.data && q.error) return <DocsProblem error={q.error} what="The trash" onRetry={() => void q.refresh()} />;
  if (!items.length) return <DocsEmpty title="Nothing in the trash.">Pages you delete wait here until someone restores them.</DocsEmpty>;
  return (
    <>
      {error && <p className="dv-form-error" role="alert">{error}</p>}
      <ul className="dv-trash" aria-label="Pages in the trash">
        {items.map((t) => <TrashRow key={t.id} item={t} admin={admin} space={ds ? null : (spaces.get(t.space_key)?.name ?? t.space_name ?? t.space_key)} onRestore={() => void restore(t)} onDelete={() => setAsking(t)} />)}
      </ul>
      <ConfirmDialog
        open={!!asking}
        title={`Delete “${titleOf(asking?.title)}” forever?`}
        message={asking?.descendants ? `It and the ${asking.descendants} ${asking.descendants === 1 ? "page" : "pages"} under it can't be brought back.` : "It can't be brought back."}
        confirmLabel="Delete forever"
        tone="danger"
        onConfirm={forever}
        onCancel={() => setAsking(null)}
      />
    </>
  );
}

const under = (n: number) => (n ? ` · ${n} ${n === 1 ? "page" : "pages"} under it` : "");

const TrashRow = memo(function TrashRow({ item, admin, space, onRestore, onDelete }: { item: TrashItem; admin: boolean; space: string | null; onRestore(): void; onDelete(): void }) {
  return (
    <li>
      <PageGlyph icon={item.icon} size={15} />
      <div>
        <div className="dv-trash-title">{titleOf(item.title)}</div>
        <div className="dv-trash-meta">
          {space && <>{space} · </>}
          Deleted <Ago ts={item.deleted_at} />
          {item.deleted_by && <> by {personLabel(item.deleted_by)}</>}
          {under(item.descendants)}
        </div>
      </div>
      <div className="dv-row-actions">
        <button type="button" className="btn" onClick={onRestore} aria-label={`Restore ${titleOf(item.title)}`}>
          <RotateCcw aria-hidden /> Restore
        </button>
        {admin && (
          <button type="button" className="btn ghost danger" onClick={onDelete} aria-label={`Delete ${titleOf(item.title)} forever`}>
            <Trash2 aria-hidden /> Delete forever
          </button>
        )}
      </div>
    </li>
  );
});
