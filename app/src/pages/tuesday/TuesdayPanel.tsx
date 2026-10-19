// The Tuesday panel on record pages: a compact body for the record's Tuesday section — one line per
// linked task (a site rolls up its units, faults and NCRs): title ↗ · one badge · due date. Tasks open in
// Tuesday, outside Omega Star. When Omega Star acts as you: New task / Link existing, and per row a status
// menu plus ⋯ (owner, due date, comments, unlink with Undo). `tuesdayBadges` feeds the section header.

import { useMemo, useState, type ReactNode } from "react";
import { Link2, MoreHorizontal, Plus } from "lucide-react";
import {
  canReadLinks, dueWords, itemUrl, stateBadge, useTuesdayActions, useTuesdayLinks, useTuesdayStatus, type LinkableKind, type TuesdayActions,
  type TuesdayLinkView, type TuesdayRelation, type TuesdayState,
} from "../../omega/tuesday";
import { mirror } from "../../omega/data";
import { openOutside } from "../../shell/external";
import { errorText, MenuButton, SavedNote, type MenuItemDef } from "../../ui/human";
import { Badge, ErrorLine, Row, toneOf } from "../../ui/flow";
import { describe as describeRow, ENTITIES, entityTypeOf } from "../entity/kinds";
import { useEntityNav } from "../entity/parts";
import { Comments } from "./Comments";
import { CreateItem } from "./CreateItem";
import { LinkExisting } from "./LinkExisting";
import { DueControl, EditNoteLine, OwnerControl, StatusControl, useItemEdits } from "./ItemControls";
import { daysLate, lateBadge } from "./buckets";
import { boardName, humanPart, kindNoun, newTaskTitle, personLabel, relationLabel, statusText, statusTone } from "./words";
import "./tuesday.css";

interface Props {
  kind: LinkableKind;
  id: string;
  /** "Lens cracked · NCR-0042": the record's title and code. */
  label: string;
  /** Unused: Tuesday always opens outside Omega Star (kept so callers needn't change). */
  openUrl?(url: string): void;
  /** Optional: keep the open form in the page's params (`tuesday=create|link`) so a link reopens it. */
  form?: Form;
  onForm?(form: Form): void;
}

export type Form = "create" | "link" | null;
type Edits = ReturnType<typeof useItemEdits>;
type UnlinkNote = { link: TuesdayLinkView; error?: { title: string; fix: string } };

/** ≤ 2 badges for the section header: "2 late", "1 deleted". Null when there's nothing to flag. */
export function tuesdayBadges(links: readonly TuesdayLinkView[], today = new Date()): ReactNode {
  const late = links.filter((l) => l.item.state === "ok" && daysLate(l.item, today) > 0).length;
  const gone = links.filter((l) => l.item.state === "deleted").length;
  if (!late && !gone) return null;
  return (
    <>
      {late > 0 && <Badge tone="warn" count={late} plain>late</Badge>}
      {gone > 0 && <Badge tone="bad" count={gone} plain>deleted</Badge>}
    </>
  );
}

export function TuesdayPanel({ kind, id, label, form: shared, onForm }: Props) {
  const tu = useTuesdayStatus();
  const links = useTuesdayLinks(kind, id);
  const actions = useTuesdayActions(kind, id);
  const [own, setOwn] = useState<Form>(null);
  const form = onForm ? (shared ?? null) : own;
  const setForm = onForm ?? setOwn;
  const writable = tu.canWrite ? actions : null;
  const edits = useItemEdits(writable);
  const unlinks = useUnlink(writable);
  const count = links.links.length;
  // Read-only with nothing linked: nothing to say (the record page hides the section).
  if (tu.mode === "service" && !count && !links.loading && !links.error) return null;
  return (
    <section className="tu-panel" aria-label="Tuesday">
      {writable && <PanelButtons form={form} setForm={setForm} />}
      {writable && <PanelForm form={form} close={() => setForm(null)} actions={writable} links={links.links} kind={kind} label={label} />}
      {unlinks.note && <UnlinkLine note={unlinks.note} kind={kind} unlinks={unlinks} />}
      <PanelBody tu={tu} formOpen={!!form && !!writable} links={links.links} loading={links.loading} error={links.error} self={{ kind, id }} edits={edits} unlink={writable ? unlinks.unlink : null} actions={writable} />
      {tu.mode === "service" && count > 0 && <p className="tu-hint">{tu.hint}</p>}
    </section>
  );
}

/** Unlink at once, then "Unlinked · Undo" (Undo links the same task back with the same relation). */
function useUnlink(actions: TuesdayActions | null) {
  const [note, setNote] = useState<UnlinkNote | null>(null);
  const unlink = (link: TuesdayLinkView) => {
    if (!actions) return;
    setNote(null);
    actions.unlink(link).then(
      () => setNote({ link }),
      (e: unknown) => {
        actions.clearError();
        const w = errorText(e, { writing: true });
        setNote({ link, error: { title: w.title, fix: w.fix } });
      },
    );
  };
  const relink = (link: TuesdayLinkView) => {
    setNote(null);
    const target = { object_type: link.object_type, object_id: link.object_id, title: link.item.title, url: link.item.url };
    void actions?.linkItem(target, link.relation as TuesdayRelation).catch(() => {});
  };
  return { note, unlink, relink, clear: () => setNote(null) };
}

function UnlinkLine({ note, kind, unlinks }: { note: UnlinkNote; kind: string; unlinks: ReturnType<typeof useUnlink> }) {
  const title = `“${note.link.item.title}”`;
  if (!note.error) return <SavedNote className="tu-unlinked" text={`Unlinked ${title} from this ${kindNoun(kind)}`} onUndo={() => unlinks.relink(note.link)} onDone={unlinks.clear} />;
  return (
    <div className="tu-row-error" role="alert">
      <span><strong>Couldn't unlink {title}: {note.error.title.toLowerCase()}.</strong> {note.error.fix}</span>
      <button type="button" className="btn ghost" onClick={() => unlinks.unlink(note.link)}>Try again</button>
      <button type="button" className="btn ghost" onClick={unlinks.clear}>Dismiss</button>
    </div>
  );
}

interface FormProps {
  form: Form;
  close(): void;
  actions: TuesdayActions;
  links: TuesdayLinkView[];
  kind: string;
  label: string;
}

function PanelForm({ form, close, actions, links, kind, label }: FormProps) {
  const linkedIds = useMemo(() => new Set(links.map((l) => `${l.object_type}:${l.object_id}`)), [links]);
  if (form === "create") return <CreateItem defaultTitle={newTaskTitle(kind, label)} actions={actions} onDone={close} />;
  if (form === "link") return <LinkExisting actions={actions} linkedIds={linkedIds} kind={kind} initialQuery={humanPart(label)} onDone={close} />;
  return null;
}

function PanelButtons({ form, setForm }: { form: Form; setForm(f: Form): void }) {
  const toggle = (f: Form) => setForm(form === f ? null : f);
  return (
    <div className="tu-panel-actions">
      <button type="button" className={`btn ghost tu-btn${form === "link" ? " on" : ""}`} aria-expanded={form === "link"} onClick={() => toggle("link")}><Link2 aria-hidden /> Link existing</button>
      <button type="button" className={`btn ghost tu-btn${form === "create" ? " on" : ""}`} aria-expanded={form === "create"} onClick={() => toggle("create")}><Plus aria-hidden /> New task</button>
    </div>
  );
}

interface BodyProps {
  tu: TuesdayState;
  formOpen: boolean;
  links: TuesdayLinkView[];
  loading: boolean;
  error: unknown;
  self: { kind: string; id: string };
  edits: Edits;
  unlink: ((l: TuesdayLinkView) => void) | null;
  actions: TuesdayActions | null;
}

function PanelBody(p: BodyProps) {
  const today = useMemo(() => new Date(), []);
  if (!canReadLinks(p.tu.mode)) return <p className="tu-off">{p.tu.hint}</p>;
  if (p.loading) return <div className="ent-loading" aria-busy="true" />;
  if (!p.links.length) return p.formOpen && !p.error ? null : <EmptyLinks tu={p.tu} error={p.error} />;
  return (
    <ul className="f-rows tu-links">
      {p.links.map((l) => <LinkRow key={l.id} link={l} self={p.self} edits={p.edits} unlink={p.unlink} actions={p.actions} webUrl={p.tu.webUrl} today={today} />)}
    </ul>
  );
}

function EmptyLinks({ tu, error }: { tu: TuesdayState; error: unknown }) {
  if (tu.mode === "unavailable" || tu.mode === "not_configured") return <p className="tu-off">{tu.hint}</p>;
  if (error) return <ErrorLine error={error}>Couldn't load the linked tasks: {errorText(error).title.toLowerCase()}.</ErrorLine>;
  return <p className="ent-empty">No Tuesday tasks yet.{tu.canWrite ? " Create one, or link one that exists." : ""}</p>;
}

/** "Alpine" for a linked record: its human name from the mirror, else its kind. */
function recordName(kind: string, id: string): string {
  const t = entityTypeOf(kind);
  if (!t) return kindNoun(kind);
  const table = ENTITIES[t].mirror;
  const d = table ? describeRow(t, mirror.row(table, id) as never) : null;
  return d?.title || d?.code || ENTITIES[t].label;
}

interface RowProps {
  link: TuesdayLinkView;
  self: { kind: string; id: string };
  edits: Edits;
  unlink: ((l: TuesdayLinkView) => void) | null;
  actions: TuesdayActions | null;
  webUrl: string | null;
  today: Date;
}

/** One line: title ↗ · state / late / status badge · due date; relation, board and owner on hover. */
function LinkRow({ link, self, edits, unlink, actions, webUrl, today }: RowProps) {
  const [open, setOpen] = useState<"" | "owner" | "due" | "talk">("");
  const item = link.item;
  const url = itemUrl(item, webUrl);
  const pending = link.object_id === 0;
  const live = item.state === "ok" && !pending;
  const onPatch = edits.patch && live ? (patch: Parameters<NonNullable<Edits["patch"]>>[1]) => edits.patch!(item, patch) : null;
  const via = link.entity_type !== self.kind || link.entity_id !== self.id;
  const late = live ? daysLate(item, today) : 0;
  const state = stateBadge(item.state);
  const badge = state ? (
    <Badge tone={toneOf(state.tone)} plain>{state.label}</Badge>
  ) : late ? (
    <Badge tone="warn" plain>{lateBadge(late)}</Badge>
  ) : item.status ? (
    <Badge tone={toneOf(statusTone(item.status))} plain>{statusText(item.status)}</Badge>
  ) : null;
  const due = item.end_date ? dueWords(item, today).text.split(" · ")[0] : "";
  const relation = via ? `${relationLabel(link.relation, self.kind, false)} ${kindNoun(link.entity_type)} ${recordName(link.entity_type, link.entity_id)}` : relationLabel(link.relation, self.kind, true);
  const hint = [relation, boardName(item.board), item.state === "ok" ? personLabel(item.owner_email) : "", url ? "Opens in Tuesday" : ""].filter(Boolean).join(" · ");
  const cls = ["tu-link-row", state && `is-${item.state}`, pending && "is-pending"].filter(Boolean).join(" ");
  const done = () => setOpen("");
  const editor =
    open === "owner" && onPatch ? <OwnerControl item={item} onPatch={onPatch} autoEdit onDone={done} />
    : open === "due" && onPatch ? <DueControl item={item} onPatch={onPatch} today={today} autoEdit onDone={done} />
    : null;
  return (
    <li className={cls}>
      <Row
        title={item.title}
        badge={badge}
        fact={due}
        hint={hint}
        external={!!url}
        onOpen={url ? () => openOutside(url) : undefined}
        actions={
          editor ?? (
            <>
              {onPatch && <StatusControl item={item} onPatch={onPatch} />}
              <LinkMenu link={link} self={self} url={url} live={live} talk={open === "talk"} canEdit={!!onPatch} unlink={pending ? null : unlink} onPick={(k) => setOpen(open === k ? "" : k)} />
            </>
          )
        }
      />
      <EditNoteLine item={item} note={edits.notes[item.id]} edits={edits} />
      {open === "talk" && live && <div className="tu-talk-body"><Comments kind={item.kind} id={item.id} actions={actions} url={url} openUrl={openOutside} /></div>}
    </li>
  );
}

interface MenuProps {
  link: TuesdayLinkView;
  self: { kind: string; id: string };
  url: string | null;
  live: boolean;
  talk: boolean;
  canEdit: boolean;
  unlink: ((l: TuesdayLinkView) => void) | null;
  onPick(k: "owner" | "due" | "talk"): void;
}

/** ⋯: owner and due date (delegated), comments, the record it's linked through, Open in Tuesday, Unlink. */
function LinkMenu({ link, self, url, live, talk, canEdit, unlink, onPick }: MenuProps) {
  const nav = useEntityNav();
  const via = link.entity_type !== self.kind || link.entity_id !== self.id ? entityTypeOf(link.entity_type) : null;
  const items: MenuItemDef[] = [
    ...(canEdit ? [
      { key: "owner", label: "Change owner…", onSelect: () => onPick("owner") },
      { key: "due", label: link.item.end_date ? "Change due date…" : "Set due date…", onSelect: () => onPick("due") },
    ] : []),
    ...(live ? [{ key: "talk", label: talk ? "Hide comments" : "Comments", onSelect: () => onPick("talk") }] : []),
    ...(via ? [{ key: "via", label: `Open ${kindNoun(link.entity_type)} ${recordName(link.entity_type, link.entity_id)}`, separator: true, onSelect: () => nav.open(via, link.entity_id) }] : []),
    ...(url ? [{ key: "open", label: "Open in Tuesday ↗", separator: !via, onSelect: () => openOutside(url) }] : []),
    ...(unlink ? [{ key: "unlink", label: `Unlink from this ${kindNoun(via ? link.entity_type : self.kind)}`, danger: true, separator: true, onSelect: () => unlink(link) }] : []),
  ];
  // Nothing beyond the title's own link: no menu with one echo in it.
  if (!items.some((i) => i.key !== "open")) return null;
  return <MenuButton label="More actions" menuLabel={link.item.title} align="end" buttonClass="btn ghost icon tu-more" button={<MoreHorizontal size={14} aria-hidden />} items={items} />;
}

