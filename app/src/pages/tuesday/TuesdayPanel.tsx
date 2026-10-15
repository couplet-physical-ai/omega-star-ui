// The Tuesday panel on entity pages: linked items (from the mirror; a site rolls up its
// assets, serials, commissionings, faults and NCRs), and — when Omegastar acts as you —
// track/link/update/comment/unlink. Service mode is read-only; no Tuesday is a quiet state.

import { useMemo, useState } from "react";
import { ExternalLink, Link2, MessageSquare, Plus, Unlink } from "lucide-react";
import {
  canReadLinks, itemUrl, RELATION_LABEL, stateBadge, useTuesdayActions, useTuesdayLinks, useTuesdayStatus, type LinkableKind,
  type TuesdayActions, type TuesdayLinkView, type TuesdayState,
} from "../../omega/tuesday";
import { entityTypeOf } from "../entity/kinds";
import { EntityChip } from "../entity/parts";
import { Comments } from "./Comments";
import { CreateItem } from "./CreateItem";
import { LinkExisting } from "./LinkExisting";
import { DueControl, OwnerControl, StatusControl } from "./ItemControls";
import "./tuesday.css";

interface Props {
  kind: LinkableKind;
  id: string;
  /** "NCR-0042 · Lens cracked": the default title of a new tracking item. */
  label: string;
  openUrl(url: string): void;
}

type Form = "create" | "link" | null;

export function TuesdayPanel({ kind, id, label, openUrl }: Props) {
  const tu = useTuesdayStatus();
  const links = useTuesdayLinks(kind, id);
  const actions = useTuesdayActions(kind, id);
  const [form, setForm] = useState<Form>(null);
  const linkedIds = useMemo(() => new Set(links.links.map((l) => `${l.object_type}:${l.object_id}`)), [links.links]);
  const writable = tu.canWrite ? actions : null;
  return (
    <section className="ent-section tu-panel" aria-label="Tuesday">
      <header>
        <h2>Tuesday</h2>
        {links.links.length > 0 && <span className="ent-count">{links.links.length}</span>}
        <span className="spacer" />
        {writable && <PanelButtons form={form} setForm={setForm} />}
      </header>
      {form === "create" && writable && <CreateItem defaultTitle={label} actions={writable} onDone={() => setForm(null)} />}
      {form === "link" && writable && <LinkExisting actions={writable} linkedIds={linkedIds} initialQuery={label.split(" · ")[0]} onDone={() => setForm(null)} />}
      <WriteError actions={actions} />
      <PanelBody tu={tu} links={links.links} loading={links.loading} error={links.error?.message ?? null} self={{ kind, id }} actions={writable} openUrl={openUrl} />
      {tu.hint && links.links.length > 0 && <p className="tu-hint">{tu.hint}</p>}
    </section>
  );
}

function PanelButtons({ form, setForm }: { form: Form; setForm(f: Form): void }) {
  const toggle = (f: Form) => setForm(form === f ? null : f);
  return (
    <>
      <button type="button" className={`btn ghost tu-btn${form === "link" ? " on" : ""}`} onClick={() => toggle("link")}><Link2 /> Link</button>
      <button type="button" className={`btn tu-btn${form === "create" ? " on" : ""}`} onClick={() => toggle("create")}><Plus /> Track</button>
    </>
  );
}

function WriteError({ actions }: { actions: TuesdayActions }) {
  if (!actions.error) return null;
  return (
    <div className="tu-error" role="alert">
      <span>{actions.error.message}</span>
      <button type="button" className="btn ghost" onClick={() => void actions.retry().catch(() => {})}>Retry</button>
      <button type="button" className="btn ghost" onClick={actions.clearError}>Dismiss</button>
    </div>
  );
}

interface BodyProps {
  tu: TuesdayState;
  links: TuesdayLinkView[];
  loading: boolean;
  error: string | null;
  self: { kind: string; id: string };
  actions: TuesdayActions | null;
  openUrl(url: string): void;
}

function PanelBody(p: BodyProps) {
  if (!canReadLinks(p.tu.mode)) return <p className="tu-off">{p.tu.hint}</p>;
  if (p.loading) return <div className="ent-loading" aria-busy="true" />;
  if (!p.links.length) return <EmptyLinks tu={p.tu} error={p.error} />;
  return (
    <ul className="tu-links">
      {p.links.map((l) => <LinkCard key={l.id} link={l} self={p.self} actions={p.actions} webUrl={p.tu.webUrl} openUrl={p.openUrl} />)}
    </ul>
  );
}

function EmptyLinks({ tu, error }: { tu: TuesdayState; error: string | null }) {
  if (tu.mode === "unavailable" || tu.mode === "not_configured") return <p className="tu-off">{tu.hint}</p>;
  if (error) return <p className="tu-off">Couldn't load linked items: {error}</p>;
  const tail = tu.canWrite ? " Track it with a new item, or link one that exists." : "";
  return <p className="ent-empty">No Tuesday items are linked yet.{tail}</p>;
}

interface CardProps {
  link: TuesdayLinkView;
  self: { kind: string; id: string };
  actions: TuesdayActions | null;
  webUrl: string | null;
  openUrl(url: string): void;
}

function LinkCard({ link, self, actions, webUrl, openUrl }: CardProps) {
  const [talk, setTalk] = useState(false);
  const item = link.item;
  const badge = stateBadge(item.state);
  const url = itemUrl(item, webUrl);
  const via = link.entity_type !== self.kind || link.entity_id !== self.id ? entityTypeOf(link.entity_type) : null;
  const onPatch = actions ? (patch: Parameters<TuesdayActions["patchItem"]>[1]) => void actions.patchItem(item.id, patch).catch(() => {}) : null;
  const pending = link.object_id === 0;
  return (
    <li className={`tu-link-card${badge ? ` is-${item.state}` : ""}${pending ? " is-pending" : ""}`}>
      <div className="tu-link-head">
        <button type="button" className="tu-title" disabled={!url} onClick={() => url && openUrl(url)} title={url ? "Open in Tuesday" : undefined}>
          {item.title}
        </button>
        {badge && <span className={`pill ${badge.tone}`}>{badge.label}</span>}
      </div>
      <div className="tu-meta">
        <StatusControl item={item} onPatch={onPatch} />
        <OwnerControl item={item} onPatch={onPatch} />
        <DueControl item={item} onPatch={onPatch} />
        {item.board && <span className="tu-board">{item.board}</span>}
      </div>
      <div className="tu-foot">
        <span className="tu-rel-label">{RELATION_LABEL[link.relation] ?? link.relation}</span>
        {via && <EntityChip type={via} id={link.entity_id} />}
        <span className="spacer" />
        {!pending && <button type="button" className="btn ghost icon tu-icon" title="Comments" aria-label="Comments" aria-pressed={talk} onClick={() => setTalk(!talk)}><MessageSquare /></button>}
        {url && <button type="button" className="btn ghost icon tu-icon" title="Open in Tuesday" aria-label="Open in Tuesday" onClick={() => openUrl(url)}><ExternalLink /></button>}
        {actions && !pending && <button type="button" className="btn ghost icon tu-icon" title="Unlink" aria-label="Unlink" onClick={() => void actions.unlink(link).catch(() => {})}><Unlink /></button>}
      </div>
      {talk && item.state === "ok" && <Comments kind={item.kind} id={item.id} actions={actions} />}
    </li>
  );
}
