// The sidebar while customizing (CONTRACT §6.5): spaces and nav rows reorder by drag or Alt+↑/↓, hide and show
// with the eye, rename in place, and "+ Add page" offers built-in, cfg: and plugin pages. Shell/Sidebar.tsx wraps its rows.
import { useMemo, useRef, useState, type DragEvent, type ReactNode } from "react";
import { Eye, EyeOff, Pencil, Plus } from "lucide-react";
import { Dialog } from "@exowatt/omegastar-ui";
import { currentCatalog } from "../../omega";
import { currentLayout, listedWhenHidden, useLayout } from "../layout/hooks";
import type { Layout, NavNode, PageSource, SpaceNode } from "../layout/types";
import { useMounted, shownSiblingIds } from "./mounted";
import { addNavOp, dropOp, moveOp, renameOp, visibilityOp, type Dir } from "./ops";
import { focusedAct, HiddenPill, IconBtn, moveKeys, refocus, RenameField, rowControl, useRefocus } from "./parts";
import { perform } from "./session";
import { useCustomizing } from "./state";
import { childAddress, childList, humanize } from "./tree";

/** A nav list's address: `global`, or `space:<id>` for a space's pages. */
export type NavParent = "global" | `space:${string}`;

/** A space's row while customizing: reorder, hide, rename. Just the row otherwise. */
export function SpaceEdit({ id, children }: { id: string; children: ReactNode }): ReactNode {
  const on = useCustomizing();
  const node = useLayout().spaces.find((s) => s.id === id);
  if (!on || !node) return children;
  return (
    <RowEditor parent="space" node={node} address={childAddress("space", "space", id)} kind="space" name={node.title}>
      {children}
    </RowEditor>
  );
}

/** A nav row (page `page` in `parent`) while customizing. `pinned` rows stay put (Home): hide and rename only. */
export function NavEdit({ parent, page, pinned, children }: { parent: NavParent; page: string; pinned?: boolean; children: ReactNode }): ReactNode {
  const on = useCustomizing();
  const layout = useLayout();
  const node = (childList(layout, parent) as NavNode[] | null)?.find((n) => n.page === page);
  if (!on || !node) return children;
  return (
    <RowEditor parent={parent} node={node} address={childAddress(parent, "nav", node.id)} kind="nav" name={navName(layout, node)} pinned={pinned}>
      {children}
    </RowEditor>
  );
}

const navName = (layout: Layout, n: NavNode) => n.label ?? layout.pages[n.page]?.title ?? humanize(n.page);

let dragging: { parent: string; id: string; address: string; name: string } | null = null;

interface RowProps {
  parent: string;
  node: NavNode | SpaceNode;
  address: string;
  kind: "nav" | "space";
  name: string;
  pinned?: boolean;
  children: ReactNode;
}

/** After a keyboard move, the same control again (the row itself when focus was on it). */
const again = (id: string, act: string) => (act === "row" ? `[data-cz-id="${id}"] > button` : rowControl(id, act));

function RowEditor({ parent, node, address, kind, name, pinned, children }: RowProps) {
  const layout = useLayout();
  useMounted(pinned ? null : parent, node.id, true);
  const root = useRef<HTMLDivElement>(null);
  useRefocus(root);
  const [renaming, setRenaming] = useState(false);
  const [drop, setDrop] = useState<"before" | "after" | null>(null);
  const hidden = !!node.hidden;
  const ids = pinned ? [] : shownSiblingIds(layout, parent);
  const what = kind === "space" ? "space" : "page";

  const move = (dir: Dir) => {
    const op = pinned ? null : moveOp(address, shownSiblingIds(currentLayout(), parent), node.id, dir);
    if (!op) return;
    refocus(again(node.id, focusedAct("row")));
    perform([op], `Moved ${name} ${dir < 0 ? "up" : "down"}`);
  };
  const toggle = () => {
    refocus(rowControl(node.id, "hide"));
    perform([visibilityOp(address, !hidden)], `${hidden ? "Showed" : "Hid"} ${name}`);
  };
  const rename = (text: string | null) => {
    setRenaming(false);
    refocus(rowControl(node.id, "rename"));
    const op = text === null ? null : renameOp(address, kind, text);
    if (op) perform([op], `Renamed ${name} to ${text!.trim()}`);
  };
  const below = (e: DragEvent) => {
    const r = e.currentTarget.getBoundingClientRect();
    return r.height > 0 && e.clientY > r.top + r.height / 2;
  };
  const dnd = pinned
    ? {}
    : {
        draggable: !renaming,
        onDragStart: (e: DragEvent) => {
          dragging = { parent, id: node.id, address, name };
          e.dataTransfer?.setData("text/plain", name);
        },
        onDragEnd: () => (dragging = null),
        onDragOver: (e: DragEvent) => {
          if (dragging?.parent !== parent || dragging.id === node.id) return;
          e.preventDefault();
          setDrop(below(e) ? "after" : "before");
        },
        onDragLeave: () => setDrop(null),
        onDrop: (e: DragEvent) => {
          const from = dragging;
          setDrop(null);
          dragging = null;
          if (from?.parent !== parent) return;
          e.preventDefault();
          const op = dropOp(from.address, shownSiblingIds(currentLayout(), parent), from.id, node.id, below(e));
          if (op) perform([op], `Moved ${from.name}`);
        },
      };

  return (
    <div
      ref={root}
      className={`cz-side cz-side-${kind}`}
      data-cz-id={node.id}
      data-hidden={hidden || undefined}
      data-drop={drop ?? undefined}
      title={pinned ? undefined : "Drag to reorder, or Alt+↑ / Alt+↓"}
      onKeyDown={pinned ? undefined : moveKeys(move)}
      {...dnd}
    >
      {renaming ? <RenameField initial={name} label={`New name for the ${name} ${what}`} onDone={rename} /> : children}
      {hidden && !renaming && <HiddenPill />}
      <span className="cz-side-tools">
        {!pinned && <span className="cz-sr">{`${ids.indexOf(node.id) + 1} of ${ids.length}. Alt+↑ / Alt+↓ moves it.`}</span>}
        <IconBtn icon={Pencil} act="rename" label={`Rename the ${name} ${what}`} onClick={() => setRenaming(true)} />
        {(!hidden || listedWhenHidden(node)) && (
          <IconBtn icon={hidden ? Eye : EyeOff} act="hide" label={hidden ? `Show the ${name} ${what}` : `Hide the ${name} ${what}`} onClick={toggle} />
        )}
      </span>
    </div>
  );
}

// ---------- + Add page ----------

export interface PageOption {
  page: string;
  title: string;
  icon: string;
  source: PageSource;
}

/** Built-in kinds that need a record or an address to show anything (Record, P3 journey, Web page, App). */
const NOT_NAV: ReadonlySet<string> = new Set(["web", "app"]);

const lockedOff = (n: { hidden?: boolean; locked?: boolean }) => !!n.hidden && !listedWhenHidden(n);

/** Pages whose every nav row, in any parent, an admin's lock hides for me (the row or its space): not to be re-added. */
function lockedPages(layout: Layout): Set<string> {
  const rows = [...layout.global.map((n) => ({ n, off: lockedOff(n) })), ...layout.spaces.flatMap((s) => s.nav.map((n) => ({ n, off: lockedOff(s) || lockedOff(n) })))];
  const open = new Set(rows.filter((r) => !r.off).map((r) => r.n.page));
  return new Set(rows.filter((r) => r.off && !open.has(r.n.page)).map((r) => r.n.page));
}

/** The pages "+ Add page" offers under `parent`: built-in kinds, cfg: pages and plugin pages it doesn't list yet. */
export function addablePages(layout: Layout, parent: NavParent): PageOption[] {
  const listed = new Set(((childList(layout, parent) ?? []) as NavNode[]).map((n) => n.page));
  const keyed = new Set(currentCatalog().pages.filter((p) => p.key?.length).map((p) => p.kind));
  const locked = lockedPages(layout);
  return Object.values(layout.pages)
    .filter((p) => !listed.has(p.id) && !locked.has(p.id) && !p.hidden && !(p.source === "builtin" && (NOT_NAV.has(p.id) || keyed.has(p.id))))
    .map((p) => ({ page: p.id, title: p.title || humanize(p.id), icon: p.icon ?? "layout-dashboard", source: p.source }));
}

const GROUPS: { source: PageSource; title: string }[] = [
  { source: "builtin", title: "Omega Star pages" },
  { source: "config", title: "No-code pages" },
  { source: "plugin", title: "Plugin pages" },
];

/** "+ Add page" at the end of a nav list while customizing. */
export function AddPage({ parent, label }: { parent: NavParent; label: string }) {
  const on = useCustomizing();
  const [open, setOpen] = useState(false);
  if (!on) return null;
  return (
    <>
      <button type="button" className={`tab cz-add-page${parent === "global" ? "" : " nested"}`} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <Plus size={14} className="ti" aria-hidden />
        <span className="tt">Add page</span>
      </button>
      {open && <AddPageDialog parent={parent} label={label} onClose={() => setOpen(false)} />}
    </>
  );
}

/** A free nav id for page `page`: the page id itself, else `<page>~2`… (ids are unique among siblings). */
export function navId(layout: Layout, parent: NavParent, page: string): string {
  const taken = new Set((childList(layout, parent) ?? []).map((n) => n.id));
  if (!taken.has(page)) return page;
  let n = 2;
  while (taken.has(`${page}~${n}`)) n++;
  return `${page}~${n}`;
}

function AddPageDialog({ parent, label, onClose }: { parent: NavParent; label: string; onClose(): void }) {
  const layout = useLayout();
  const options = useMemo(() => addablePages(layout, parent), [layout, parent]);
  const add = (o: PageOption) => {
    perform([addNavOp(parent, o.page, navId(currentLayout(), parent, o.page))], `Added ${o.title} to ${label}`);
    onClose();
  };
  return (
    <Dialog open title={`Add a page to ${label}`} onClose={onClose} className="cz-picker">
      {options.length === 0 && <p className="cz-hint">Every page is already here. Hidden ones show dimmed: the eye brings them back.</p>}
      {GROUPS.map(({ source, title }) => {
        const list = options.filter((o) => o.source === source);
        return list.length === 0 ? null : (
          <div key={source} className="cz-group" role="group" aria-label={title}>
            <h3 className="cz-group-title">{title}</h3>
            {list.map((o) => (
              <button key={o.page} type="button" className="cz-choice" onClick={() => add(o)}>
                <span className="cz-choice-title">{o.title}</span>
                <span className="cz-choice-sub">{o.page}</span>
              </button>
            ))}
          </div>
        );
      })}
    </Dialog>
  );
}
