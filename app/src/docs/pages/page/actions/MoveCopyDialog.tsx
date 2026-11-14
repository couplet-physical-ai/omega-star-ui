// Move or copy a page: pick a space, then where in it (the top level, or under a page of its tree), and for a copy
// its title and what comes along. One line says who will see it there when that changes.

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { AlertCircle, CheckCircle2, CornerLeftUp, Lock } from "lucide-react";
import { Button, Dialog } from "@exowatt/omegastar-ui";
import type { PageRef } from "../../../../omega";
import { asConnectError } from "../../../../omega/connect";
import { sayError } from "../../../data/codeWords";
import { movePage } from "../../../data/actions";
import { paths } from "../../../data/client";
import { useMe, useSpaces, useTree } from "../../../data/hooks";
import { cache, docs } from "../../../data/store";
import { ancestorsOf, childrenOf, heightOf, indexTree, tooDeep, type TreeIndex } from "../../../data/tree";
import { atLeast, type DocSpace, type Level, type PageSummary, type SpaceTree, type TreeNode } from "../../../data/types";
import { KEEPS_READERS, mayWiden, tooDeepWords } from "../../../shell/sidebar/tree/model";
import { docsRef } from "../../../shell/nav";
import { PageGlyph, PopoverMark, Skeleton } from "../../../shell/ui";

export type MoveCopyMode = "move" | "copy";

export interface MoveCopyDialogProps {
  page: Pick<PageSummary, "id" | "title" | "icon" | "space_key" | "parent_id" | "restricted" | "child_count"> & { my_level?: Level | null };
  mode: MoveCopyMode;
  onClose(): void;
  /** The page where it now is (move) or the new copy (copy). */
  onDone(ref: PageRef): void;
  /** Open the page's Share dialog (offered when a move kept the page's old access). */
  onShare?(): void;
}

/** A non-admin's move keeps the page's old access: the server answers `access_pinned`. */
type Pinned = { access_pinned?: boolean };

const MAX_ROWS = 300;
const TOP = "";

interface Row {
  id: string;
  label: string;
  depth: number;
  hint?: string;
  glyph?: ReactNode;
  restricted?: boolean;
}

/** A space's emoji, else its first letter in a quiet square. */
const spaceGlyph = (s: DocSpace) => <span className="dx-mc-mark" aria-hidden>{s.icon || (s.name.trim()[0] ?? "?").toUpperCase()}</span>;

export function MoveCopyDialog(props: MoveCopyDialogProps) {
  const [kept, setKept] = useState<PageRef | null>(null);
  if (kept) return <AccessKept page={props.page} done={kept} onDone={props.onDone} onShare={props.onShare} />;
  return <MoveCopyForm {...props} onKept={setKept} />;
}

/** After a move that kept the page's access: say so in one line, with Share beside Done. */
function AccessKept({ page, done, onDone, onShare }: { page: MoveCopyDialogProps["page"]; done: PageRef; onDone(ref: PageRef): void; onShare?(): void }) {
  const footer = (
    <>
      {onShare && <Button onClick={onShare}>Share</Button>}
      <Button variant="primary" autoFocus onClick={() => onDone(done)}>Done</Button>
    </>
  );
  return (
    <Dialog open title={`Moved “${page.title || "Untitled"}”`} onClose={() => onDone(done)} footer={footer} className="dx-movecopy">
      <PopoverMark />
      <p className="dx-mc-hint" role="status">
        <CheckCircle2 size={14} aria-hidden /> Access kept as it was. The people who could see it before still can.
      </p>
    </Dialog>
  );
}

function MoveCopyForm({ page, mode, onClose, onDone, onKept }: MoveCopyDialogProps & { onKept(ref: PageRef): void }) {
  const [space, setSpace] = useState(page.space_key);
  const [parent, setParent] = useState<string | null>(page.parent_id);
  const [opts, setOpts] = useState({ title: `Copy of ${page.title || "Untitled"}`, children: false, attachments: true, labels: true });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const admin = page.my_level === "admin";
  const [inherit, setInherit] = useState(false);
  const [wide, refusedWide] = useCopyWidens(page, mode, space, parent, opts.children);
  const spaces = useSpaces();
  const tree = useTree(space);
  const spaceName = spaces.data?.items.find((s) => s.key === space)?.name ?? tree.data?.space.name ?? space;
  const max = useMe().data?.limits?.max_depth ?? null;
  const deep = !!tree.index && tooDeep(tree.index, parent, mode === "copy" && !opts.children ? 1 : subtreeHeight(page, tree.index, space), max);
  const same = space === page.space_key && parent === page.parent_id;
  const pick = (key: string) => {
    if (key === space) return;
    setSpace(key);
    setParent(null);
  };
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      if (mode === "copy") return onDone(await copyIt(page, space, parent, opts, wide && admin));
      const moved = await moveIt(page, space, parent, tree.index, widens && admin && inherit);
      if (moved.pinned) onKept(moved.ref);
      else onDone(moved.ref);
    } catch (e) {
      setBusy(false);
      if (asConnectError(e).code === "docs_copy_widens") return refusedWide();
      setError(sayError(e, "That didn't work. Try again."));
    }
  };
  const verb = mode === "move" ? "Move" : "Copy";
  // A move that may show the page to more people keeps its readers unless a page admin chooses otherwise.
  const widens = mode === "move" && !page.restricted && (space !== page.space_key || (!!tree.index && mayWiden(tree.index, page, page.parent_id, parent)));
  const where = whereOf(spaceName, parent, tree.index);
  const note = widens && !inherit ? (admin ? KEEPS_READERS : `${KEEPS_READERS} Only an admin of this page can open it to everyone who can see ${where}.`) : consequence(mode, page, space, spaceName, parent, tree.index);
  const blocked = wide && !admin;
  const footer = (
    <>
      {note && <p className="dx-mc-note">{note}</p>}
      <Button onClick={onClose}>Cancel</Button>
      {!blocked && (
        <Button variant="primary" pending={busy} disabled={(mode === "move" && same) || !tree.data || (mode === "copy" && !opts.title.trim()) || deep} onClick={() => void go()}>
          {wide ? "Copy anyway" : `${verb} here`}
        </Button>
      )}
    </>
  );
  return (
    <Dialog open title={`${verb} “${page.title || "Untitled"}”`} onClose={onClose} footer={footer} className="dx-movecopy">
      <PopoverMark />
      <SpacePicker spaces={spaces.data?.items ?? null} current={page.space_key} value={space} onChange={pick} />
      <ParentPicker page={page} mode={mode} tree={tree} spaceName={spaceName} value={parent} onChange={setParent} />
      {mode === "move" && same && <p className="dx-mc-hint">It's already here. Pick another place.</p>}
      {mode === "copy" && <CopyOptions page={page} opts={opts} setOpts={setOpts} />}
      {deep && <p className="dx-mc-hint" role="status">{tooDeepWords(max!)}</p>}
      {widens && admin && (
        <label className="dx-mc-check">
          <input type="checkbox" checked={inherit} onChange={(e) => setInherit(e.target.checked)} />
          Let everyone who can see {where} see it
        </label>
      )}
      {wide && (
        <p className="dx-mc-warn" role="status">
          <AlertCircle size={14} aria-hidden />
          <span>
            The copy would be readable by more people than this page is
            {admin ? "." : ", so it can't go here. Pick a place whose readers can already see the page, or ask an admin of the page."}
          </span>
        </p>
      )}
      {error && <p className="dx-mc-error" role="alert">{error}</p>}
    </Dialog>
  );
}

/** Levels the page brings along: from the tree it is in when known, else at least what its child count says. */
function subtreeHeight(page: MoveCopyDialogProps["page"], dest: TreeIndex, destSpace: string): number {
  const own = destSpace === page.space_key ? dest : cache.peek<SpaceTree>(paths.tree(page.space_key));
  const ix = own && "byId" in own ? own : own ? indexTree(own.nodes) : null;
  return ix?.byId.has(page.id) ? heightOf(ix, page.id) : page.child_count > 0 ? 2 : 1;
}

/** Whether a copy to that place would be read more widely: the server's dry run (missing: unknown, said nothing), or
 *  its 409 docs_copy_widens on a try (the second element records that). Asked again for each new place. */
function useCopyWidens(page: MoveCopyDialogProps["page"], mode: MoveCopyMode, space: string, parent: string | null, children: boolean): [boolean, () => void] {
  const [widens, setWidens] = useState<boolean | null>(null);
  const [refused, setRefused] = useState(false);
  useEffect(() => {
    setWidens(null);
    setRefused(false);
    if (mode !== "copy") return;
    let on = true;
    const t = setTimeout(() => void docs().copyWidens(page.id, { space_key: space, parent_id: parent, include_children: children }).then((r) => on && setWidens(r.widens ?? null), () => {}), 200);
    return () => ((on = false), clearTimeout(t));
  }, [page.id, mode, space, parent, children]);
  return [widens === true || refused, () => setRefused(true)];
}

/** Who decides the readers at a place: its nearest restricted page ("“Payroll”"), else the space. */
function whereOf(spaceName: string, parent: string | null, ix: TreeIndex | null): string {
  const node = parent && ix ? ix.byId.get(parent) : undefined;
  const lock = node && ix ? [...ancestorsOf(ix, node.id), node].reverse().find((n) => n.restricted) : undefined;
  return lock ? `“${lock.title || "Untitled"}”` : spaceName;
}

async function moveIt(page: MoveCopyDialogProps["page"], space: string, parent: string | null, ix: TreeIndex | null, inherit = false): Promise<{ ref: PageRef; pinned: boolean }> {
  const kids = ix ? childrenOf(ix, parent).filter((n) => n.id !== page.id) : [];
  const r: PageSummary & Pinned = await movePage({ id: page.id, from: page.space_key, to: space, parent, after: kids.at(-1)?.id ?? null, ...(inherit ? { inherit } : {}) });
  return { ref: docsRef.page(space, page.id), pinned: !!r.access_pinned };
}

type CopyOpts = { title: string; children: boolean; attachments: boolean; labels: boolean };

async function copyIt(page: MoveCopyDialogProps["page"], space: string, parent: string | null, o: CopyOpts, widen = false): Promise<PageRef> {
  const beside = space === page.space_key && parent === page.parent_id;
  const r = await docs().copyPage(page.id, {
    space_key: space, parent_id: parent, ...(beside ? { after_id: page.id } : {}), title: o.title.trim(),
    include_children: o.children, include_attachments: o.attachments, include_labels: o.labels, ...(widen ? { widen: true } : {}),
  });
  cache.invalidate(paths.tree(space));
  return docsRef.page(r.space_key, r.id);
}

/** Who will see it at the new place, when that differs from now (or null). */
export function consequence(mode: MoveCopyMode, page: MoveCopyDialogProps["page"], space: string, spaceName: string, parent: string | null, ix: TreeIndex | null): string | null {
  const where = whereOf(spaceName, parent, ix);
  const lock = where !== spaceName;
  if (mode === "copy" && page.restricted) return `The copy isn't restricted: people who can see ${where} will see it.`;
  if (mode === "move" && page.restricted) return space !== page.space_key || lock ? "It stays restricted to the same people." : null;
  if (lock) return `Only people who can see ${where} will see it.`;
  if (space !== page.space_key) return `People who can see ${spaceName} will see it.`;
  return null;
}

function SpacePicker({ spaces, current, value, onChange }: { spaces: DocSpace[] | null; current: string; value: string; onChange(key: string): void }) {
  const [q, setQ] = useState("");
  const rows = useMemo(() => {
    const w = q.trim().toLowerCase();
    const fit = (s: DocSpace) => !s.archived_at && (s.key === current || atLeast(s.my_level, "edit"));
    const hit = (s: DocSpace) => !w || s.name.toLowerCase().includes(w) || s.key.toLowerCase().includes(w);
    return (spaces ?? []).filter((s) => fit(s) && hit(s)).map((s): Row => ({ id: s.key, label: s.name, depth: 0, glyph: spaceGlyph(s), hint: s.kind === "personal" ? "Personal" : undefined }));
  }, [spaces, q, current]);
  return (
    <div className="dx-mc-block">
      <label className="dx-mc-label" htmlFor="dx-mc-space-q">Space</label>
      <input id="dx-mc-space-q" className="field" value={q} placeholder="Find a space" onChange={(e) => setQ(e.target.value)} />
      {!spaces ? <Skeleton rows={3} /> : <PickList label="Spaces" rows={rows} value={value} onChange={onChange} empty="No space matches, or you can't add pages there." className="dx-mc-spaces" />}
    </div>
  );
}

interface ParentPickerProps {
  page: MoveCopyDialogProps["page"];
  mode: MoveCopyMode;
  tree: ReturnType<typeof useTree>;
  spaceName: string;
  value: string | null;
  onChange(id: string | null): void;
}

function ParentPicker({ page, mode, tree, spaceName, value, onChange }: ParentPickerProps) {
  const [q, setQ] = useState("");
  const all = useMemo(() => (tree.index ? flatten(tree.index, mode === "move" ? page.id : null) : []), [tree.index, mode, page.id]);
  const rows = useMemo(() => filterRows(all, q, tree.index), [all, q, tree.index]);
  const top: Row = { id: TOP, label: `Top level of ${spaceName}`, depth: 0, glyph: <CornerLeftUp size={14} className="dx-glyph" aria-hidden /> };
  const shown = q.trim() ? rows : [top, ...rows];
  return (
    <div className="dx-mc-block">
      <label className="dx-mc-label" htmlFor="dx-mc-page-q">Put it under</label>
      <input id="dx-mc-page-q" className="field" value={q} placeholder="Filter pages" onChange={(e) => setQ(e.target.value)} />
      {!tree.data && !tree.error && <Skeleton rows={5} />}
      {!tree.data && tree.error && <p className="dx-mc-hint">Couldn't load this space's pages.</p>}
      {tree.data && (
        <PickList label="Pages" rows={shown.slice(0, MAX_ROWS)} value={value ?? TOP} onChange={(id) => onChange(id || null)} empty="No page matches." className="dx-mc-pages" />
      )}
      {shown.length > MAX_ROWS && <p className="dx-mc-hint">Showing {MAX_ROWS} of {shown.length.toLocaleString("en-US")} pages. Type to find the one you want.</p>}
    </div>
  );
}

/** The tree depth first (a moved page's own subtree left out: it can't go inside itself). */
function flatten(ix: TreeIndex, without: string | null): Row[] {
  const out: Row[] = [];
  const walk = (id: string | null, depth: number) => {
    for (const n of childrenOf(ix, id)) {
      if (n.id === without) continue;
      out.push({ id: n.id, label: n.title || "Untitled", depth, glyph: <PageGlyph icon={n.icon} size={14} />, restricted: n.restricted });
      walk(n.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

/** While filtering: the matches flat, each with its path as a hint. */
function filterRows(rows: Row[], q: string, ix: TreeIndex | null): Row[] {
  const w = q.trim().toLowerCase();
  if (!w) return rows;
  const path = (id: string) => (ix ? ancestorsOf(ix, id).map((n: TreeNode) => n.title || "Untitled").join(" › ") : "");
  return rows.filter((r) => r.label.toLowerCase().includes(w)).map((r) => ({ ...r, depth: 0, hint: path(r.id) || undefined }));
}

function CopyOptions({ page, opts, setOpts }: { page: MoveCopyDialogProps["page"]; opts: CopyOpts; setOpts(o: CopyOpts): void }) {
  const box = (key: "children" | "attachments" | "labels", label: ReactNode, disabled = false) => (
    <label className="dx-mc-check">
      <input type="checkbox" checked={opts[key] && !disabled} disabled={disabled} onChange={(e) => setOpts({ ...opts, [key]: e.target.checked })} />
      {label}
    </label>
  );
  return (
    <div className="dx-mc-block">
      <label className="dx-mc-label" htmlFor="dx-mc-title">Title of the copy</label>
      <input id="dx-mc-title" className="field" value={opts.title} maxLength={255} onChange={(e) => setOpts({ ...opts, title: e.target.value })} />
      <div className="dx-mc-checks" role="group" aria-label="Copy along">
        {box("children", page.child_count ? `Pages under it (${page.child_count})` : "Pages under it (none)", !page.child_count)}
        {box("attachments", "Attachments")}
        {box("labels", "Labels")}
      </div>
    </div>
  );
}

/** A single-choice list (listbox): ↑ ↓ Home End move the choice; the list is one Tab stop. */
function PickList({ label, rows, value, onChange, empty, className }: { label: string; rows: Row[]; value: string; onChange(id: string): void; empty: string; className?: string }) {
  const id = useId();
  const box = useRef<HTMLUListElement | null>(null);
  const at = rows.findIndex((r) => r.id === value);
  const move = (i: number) => {
    const r = rows[Math.max(0, Math.min(rows.length - 1, i))];
    if (!r) return;
    onChange(r.id);
    box.current?.querySelector(`[data-row="${CSS_ID(r.id)}"]`)?.scrollIntoView?.({ block: "nearest" });
  };
  const key = (e: KeyboardEvent) => {
    const to: Record<string, number> = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: rows.length - 1 };
    if (!(e.key in to)) return;
    e.preventDefault();
    move(to[e.key]);
  };
  if (!rows.length) return <p className="dx-mc-hint">{empty}</p>;
  return (
    <ul ref={box} className={`dx-pick ${className ?? ""}`} role="listbox" aria-label={label} tabIndex={0} aria-activedescendant={at >= 0 ? `${id}-${at}` : undefined} onKeyDown={key}>
      {rows.map((r, i) => (
        <li key={r.id || "top"} id={`${id}-${i}`} data-row={CSS_ID(r.id)} role="option" aria-selected={r.id === value} className="dx-pick-row" style={{ paddingLeft: 8 + r.depth * 16 }} onClick={() => onChange(r.id)}>
          {r.glyph}
          <span className="dx-pick-label">{r.label}</span>
          {r.restricted && <Lock size={12} className="dx-pick-lock" aria-label="Restricted" />}
          {r.hint && <span className="dx-pick-hint">{r.hint}</span>}
        </li>
      ))}
    </ul>
  );
}

const CSS_ID = (id: string) => (id || "top").replace(/[^\w-]/g, "_");
