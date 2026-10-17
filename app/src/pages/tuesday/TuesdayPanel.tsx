// The Tuesday panel on record pages: tasks linked to the record (a site rolls up its units, faults
// and NCRs) and, when Omega Star acts as you, new task/link/edit/comment/unlink with Undo.

import { useMemo, useState } from "react";
import { ExternalLink, Link2, MessageSquare, MoreHorizontal, Plus } from "lucide-react";
import {
  canReadLinks, itemUrl, stateBadge, useTuesdayActions, useTuesdayLinks, useTuesdayStatus, type LinkableKind, type TuesdayActions, type TuesdayRelation,
  type TuesdayItem, type TuesdayLinkView, type TuesdayState,
} from "../../omega/tuesday";
import { errorText, SavedNote } from "../../ui/human";
import { entityTypeOf } from "../entity/kinds";
import { EntityChip } from "../entity/parts";
import { Comments } from "./Comments";
import { CreateItem } from "./CreateItem";
import { LinkExisting } from "./LinkExisting";
import { DueControl, EditNoteLine, OwnerControl, StatusControl, useItemEdits } from "./ItemControls";
import { Menu } from "./Menu";
import { boardName, humanPart, kindNoun, newTaskTitle, relationLabel } from "./words";
import "./tuesday.css";

interface Props {
  kind: LinkableKind;
  id: string;
  /** "Lens cracked · NCR-0042": the record's title and code. */
  label: string;
  openUrl(url: string): void;
  /** Optional: keep the open form in the page's params (`tuesday=create|link`) so a link reopens it. */
  form?: Form;
  onForm?(form: Form): void;
}

export type Form = "create" | "link" | null;
type Edits = ReturnType<typeof useItemEdits>;
type UnlinkNote = { link: TuesdayLinkView; error?: { title: string; fix: string } };

export function TuesdayPanel({ kind, id, label, openUrl, form: shared, onForm }: Props) {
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
  if (tu.mode === "service" && !count && !links.loading && !links.error) return <QuietPanel kind={kind} webUrl={tu.webUrl} openUrl={openUrl} />;
  return (
    <section className="ent-section tu-panel" aria-label="Tuesday">
      <header>
        <h2>Tuesday tasks</h2>
        {count > 0 && <span className="ent-count">{count}</span>}
        <span className="spacer" />
        {writable && <PanelButtons form={form} setForm={setForm} />}
      </header>
      {writable && <PanelForm form={form} close={() => setForm(null)} actions={writable} links={links.links} kind={kind} label={label} />}
      {unlinks.note && <UnlinkLine note={unlinks.note} kind={kind} unlinks={unlinks} />}
      <PanelBody tu={tu} formOpen={!!form && !!writable} links={links.links} loading={links.loading} error={links.error} self={{ kind, id }} edits={edits} unlink={writable ? unlinks.unlink : null} actions={writable} openUrl={openUrl} />
      {tu.mode === "service" && count > 0 && <p className="tu-hint">{tu.hint}</p>}
    </section>
  );
}

/** Read-only and nothing linked: one quiet line saying why there are no buttons. */
function QuietPanel({ kind, webUrl, openUrl }: { kind: string; webUrl: string | null; openUrl(url: string): void }) {
  const what = kindNoun(kind);
  return (
    <section className="tu-panel tu-quiet" aria-label="Tuesday">
      <h2>Tuesday tasks <span className="muted">None linked</span></h2>
      <p>
        Linking from here isn't available for your account.{" "}
        {webUrl ? <><button type="button" className="tu-inline-link" onClick={() => openUrl(webUrl)}>Open Tuesday</button> to link this {what}.</> : null}
      </p>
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
    <>
      <button type="button" className={`btn ghost tu-btn${form === "link" ? " on" : ""}`} aria-expanded={form === "link"} onClick={() => toggle("link")}><Link2 aria-hidden /> Link existing</button>
      <button type="button" className={`btn tu-btn${form === "create" ? " on" : ""}`} aria-expanded={form === "create"} onClick={() => toggle("create")}><Plus aria-hidden /> New task</button>
    </>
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
  openUrl(url: string): void;
}

function PanelBody(p: BodyProps) {
  if (!canReadLinks(p.tu.mode)) return <p className="tu-off">{p.tu.hint}</p>;
  if (p.loading) return <div className="ent-loading" aria-busy="true" />;
  if (!p.links.length) return p.formOpen && !p.error ? null : <EmptyLinks tu={p.tu} error={p.error} />;
  return (
    <ul className="tu-links">
      {p.links.map((l) => <LinkCard key={l.id} link={l} self={p.self} edits={p.edits} unlink={p.unlink} actions={p.actions} webUrl={p.tu.webUrl} openUrl={p.openUrl} />)}
    </ul>
  );
}

function EmptyLinks({ tu, error }: { tu: TuesdayState; error: unknown }) {
  if (tu.mode === "unavailable" || tu.mode === "not_configured") return <p className="tu-off">{tu.hint}</p>;
  if (error) {
    const w = errorText(error);
    return <p className="tu-off">Couldn't load the linked tasks: {w.title.toLowerCase()}. {w.fix}</p>;
  }
  return <p className="ent-empty">No Tuesday tasks yet.{tu.canWrite ? " Create one, or link one that exists." : ""}</p>;
}

interface CardProps {
  link: TuesdayLinkView;
  self: { kind: string; id: string };
  edits: Edits;
  unlink: ((l: TuesdayLinkView) => void) | null;
  actions: TuesdayActions | null;
  webUrl: string | null;
  openUrl(url: string): void;
}

function LinkCard({ link, self, edits, unlink, actions, webUrl, openUrl }: CardProps) {
  const [talk, setTalk] = useState(false);
  const item = link.item;
  const badge = stateBadge(item.state);
  const url = itemUrl(item, webUrl);
  const pending = link.object_id === 0;
  const live = item.state === "ok" && !pending;
  const onPatch = edits.patch && !pending ? (patch: Parameters<NonNullable<Edits["patch"]>>[1]) => edits.patch!(item, patch) : null;
  const cls = ["tu-link-card", badge && `is-${item.state}`, pending && "is-pending"].filter(Boolean).join(" ");
  return (
    <li className={cls}>
      <CardHead item={item} url={url} openUrl={openUrl} />
      {item.state === "ok" && (
        <div className="tu-meta">
          <StatusControl item={item} onPatch={onPatch} />
          <OwnerControl item={item} onPatch={onPatch} />
          <DueControl item={item} onPatch={onPatch} />
        </div>
      )}
      <EditNoteLine item={item} note={edits.notes[item.id]} edits={edits} />
      <CardFoot link={link} self={self} url={url} live={live} talk={talk} setTalk={setTalk} unlink={pending ? null : unlink} openUrl={openUrl} />
      {talk && live && <Comments kind={item.kind} id={item.id} actions={actions} url={url} openUrl={openUrl} />}
    </li>
  );
}

function CardHead({ item, url, openUrl }: { item: TuesdayItem; url: string | null; openUrl(url: string): void }) {
  const badge = stateBadge(item.state);
  return (
    <div className="tu-link-head">
      <button type="button" className="tu-title" disabled={!url} onClick={() => url && openUrl(url)} title={url ? "Open in Tuesday" : undefined}>
        {item.title}
        {url && <ExternalLink size={12} aria-label="(opens in Tuesday)" className="tu-title-ext" />}
      </button>
      {badge && <span className={`pill ${badge.tone}`}>{badge.label}</span>}
    </div>
  );
}

interface FootProps {
  link: TuesdayLinkView;
  self: { kind: string; id: string };
  url: string | null;
  live: boolean;
  talk: boolean;
  setTalk(on: boolean): void;
  unlink: ((l: TuesdayLinkView) => void) | null;
  openUrl(url: string): void;
}

function CardFoot({ link, self, url, live, talk, setTalk, unlink, openUrl }: FootProps) {
  const via = link.entity_type !== self.kind || link.entity_id !== self.id ? entityTypeOf(link.entity_type) : null;
  const board = boardName(link.item.board);
  // Read-only: the title already opens Tuesday, so no menu with one echo in it.
  const menu = !unlink ? [] : [
    ...(url ? [{ key: "open", label: "Open in Tuesday", onSelect: () => openUrl(url) }] : []),
    { key: "unlink", label: `Unlink from this ${kindNoun(via ? link.entity_type : self.kind)}`, danger: true, onSelect: () => unlink(link) },
  ];
  return (
    <div className="tu-foot">
      <span className="tu-rel-label">{relationLabel(link.relation, self.kind, !via)}</span>
      {via && <EntityChip type={via} id={link.entity_id} />}
      {board && <span className="tu-board" title={link.item.board ?? undefined}>· {board}</span>}
      <span className="spacer" />
      {live && (
        <button type="button" className="btn ghost tu-talk" aria-pressed={talk} aria-label="Comments" onClick={() => setTalk(!talk)}>
          <MessageSquare size={14} aria-hidden /><span className="tu-talk-word">Comments</span>
        </button>
      )}
      {menu.length > 0 && <Menu label="More actions" align="end" buttonClass="btn ghost icon tu-icon" items={menu} button={<MoreHorizontal size={14} aria-hidden />} />}
    </div>
  );
}
