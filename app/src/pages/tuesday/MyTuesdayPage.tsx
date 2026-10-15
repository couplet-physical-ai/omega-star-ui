// tuesday.mine ("My Tuesday"): my Tuesday items grouped by due date, each with the Omegastar
// records it is linked to, plus my Tuesday inbox. Status/owner/due edits need delegation.

import { useEffect, useMemo, useState } from "react";
import { ExternalLink, RefreshCw } from "lucide-react";
import {
  DUE_LABEL, groupByDue, invalidateTuesday, itemUrl, stateBadge, useMyTuesdayItems, useTuesdayActions, useTuesdayStatus,
  type TuesdayActions, type TuesdayItemPatch, type TuesdayLinkedItem, type TuesdayState,
} from "../../omega/tuesday";
import { GateSkeleton, SignInGate } from "../../shell/SignInGate";
import { entityTypeOf, type EntityType } from "../entity/kinds";
import { openFromPage } from "../entity/open";
import { EntityChip, EntityNav } from "../entity/parts";
import type { PageProps } from "../types";
import { DueControl, StatusControl } from "./ItemControls";
import { Inbox } from "./Inbox";
import "../entity/entity.css";
import "./tuesday.css";

type Show = "open" | "all";

export default function MyTuesdayPage(props: PageProps) {
  const open = props.open;
  const spaceId = props.space.id;
  const nav = useMemo(
    () => ({
      open: (t: EntityType, i: string) => void openFromPage(spaceId, t, i, open),
      openUrl: (url: string) => open({ kind: "app", params: { url } }),
    }),
    [open, spaceId],
  );
  const show: Show = props.tab.page.params?.show === "all" ? "all" : "open";
  return (
    <div className="page ent-page tu-mine">
      <EntityNav.Provider value={nav}>
        <SignInGate skeleton={<div className="page-pad"><GateSkeleton rows={10} /></div>}>
          <Mine show={show} setShow={(s) => props.setParams({ show: s })} openUrl={nav.openUrl} />
        </SignInGate>
      </EntityNav.Provider>
    </div>
  );
}

interface MineProps {
  show: Show;
  setShow(s: Show): void;
  openUrl(url: string): void;
}

function Mine({ show, setShow, openUrl }: MineProps) {
  const tu = useTuesdayStatus();
  const usable = tu.mode === "delegated" || tu.mode === "service";
  return (
    <div className="page-pad ent-pad">
      <header className="ent-head">
        <div className="ent-head-text">
          <div className="ent-eyebrow"><span className="eyebrow">Tuesday</span></div>
          <h1><span className="ent-code">My Tuesday</span></h1>
        </div>
        <span className="spacer" />
        {usable && <ShowControls show={show} setShow={setShow} />}
        {tu.webUrl && <button type="button" className="btn" onClick={() => openUrl(tu.webUrl!)}><ExternalLink /> Open Tuesday</button>}
      </header>
      {usable ? <MineBody tu={tu} show={show} openUrl={openUrl} /> : <Unusable tu={tu} />}
    </div>
  );
}

function ShowControls({ show, setShow }: { show: Show; setShow(s: Show): void }) {
  return (
    <>
      <div className="seg" role="radiogroup" aria-label="Show">
        {(["open", "all"] as const).map((v) => (
          <button key={v} type="button" role="radio" aria-checked={show === v} className={show === v ? "on" : ""} onClick={() => setShow(v)}>
            {v === "open" ? "Open" : "All"}
          </button>
        ))}
      </div>
      <button type="button" className="btn ghost icon" title="Refresh" aria-label="Refresh" onClick={invalidateTuesday}><RefreshCw /></button>
    </>
  );
}

function Unusable({ tu }: { tu: TuesdayState }) {
  if (tu.mode === "loading") return <GateSkeleton rows={6} />;
  return (
    <div className="ent-section tu-unusable">
      <h2>My Tuesday isn't available</h2>
      <p className="muted">{tu.hint}</p>
    </div>
  );
}

function MineBody({ tu, show, openUrl }: { tu: TuesdayState; show: Show; openUrl(url: string): void }) {
  const actions = useTuesdayActions(null, null);
  return (
    <div className="ent-grid">
      <div className="ent-main">
        <MyItems tu={tu} show={show} actions={tu.canWrite ? actions : null} openUrl={openUrl} />
      </div>
      <aside className="ent-side">
        <Inbox tu={tu} actions={tu.canWrite ? actions : null} openUrl={openUrl} />
      </aside>
    </div>
  );
}

/** Edits shown at once and dropped when the next answer arrives (or the write fails). */
function useOverlay(actions: TuesdayActions | null, reset: unknown) {
  const [over, setOver] = useState<Record<number, TuesdayItemPatch>>({});
  useEffect(() => setOver({}), [reset]);
  const patch = actions
    ? (id: number, p: TuesdayItemPatch) => {
        setOver((o) => ({ ...o, [id]: { ...o[id], ...p } }));
        actions.patchItem(id, p).catch(() => setOver(({ [id]: _, ...rest }) => rest));
      }
    : null;
  return { over, patch };
}

function MyItems({ tu, show, actions, openUrl }: { tu: TuesdayState; show: Show; actions: TuesdayActions | null; openUrl(url: string): void }) {
  const q = useMyTuesdayItems();
  const { over, patch } = useOverlay(actions, q.data);
  const today = useMemo(() => new Date(), []);
  const items = useMemo(() => (q.data?.items ?? []).map((i) => (over[i.id] ? { ...i, ...over[i.id] } : i)), [q.data, over]);
  const groups = useMemo(() => groupByDue(show === "open" ? items.filter((i) => i.status !== "done") : items, today), [items, show, today]);
  if (!q.data && q.loading) return <GateSkeleton rows={8} />;
  if (!q.data && q.error) return <p className="tu-off">Couldn't load your items: {q.error.message}</p>;
  if (!groups.length) return <EmptyMine all={show === "all"} />;
  return (
    <>
      {actions && <WriteError actions={actions} />}
      {groups.map((g) => (
        <section key={g.bucket} className={`ent-section tu-group is-${g.bucket}`} aria-label={DUE_LABEL[g.bucket]}>
          <header>
            <h2>{DUE_LABEL[g.bucket]}</h2>
            <span className="ent-count">{g.items.length}</span>
          </header>
          <ul className="tu-rows">
            {g.items.map((it) => <MyRow key={`${it.kind}:${it.id}`} item={it} webUrl={tu.webUrl} onPatch={patch ? (p) => patch(it.id, p) : null} openUrl={openUrl} today={today} />)}
          </ul>
        </section>
      ))}
    </>
  );
}

function EmptyMine({ all }: { all: boolean }) {
  return (
    <div className="ent-section tu-unusable">
      <h2>{all ? "No Tuesday items are yours" : "Nothing open on your plate"}</h2>
      <p className="muted">Items you own in Tuesday show up here, with the Omegastar records they are linked to.</p>
    </div>
  );
}

function WriteError({ actions }: { actions: TuesdayActions }) {
  if (!actions.error) return null;
  return (
    <div className="tu-error" role="alert">
      <span>{actions.error.message}</span>
      <button type="button" className="btn ghost" onClick={actions.clearError}>Dismiss</button>
    </div>
  );
}

interface RowProps {
  item: TuesdayLinkedItem;
  webUrl: string | null;
  onPatch: ((p: TuesdayItemPatch) => void) | null;
  openUrl(url: string): void;
  today: Date;
}

function MyRow({ item, webUrl, onPatch, openUrl, today }: RowProps) {
  const url = itemUrl(item, webUrl);
  const badge = stateBadge(item.state);
  const view = { ...item, state: item.state || "ok" };
  return (
    <li className={`tu-row-item${item.status === "done" ? " is-done" : ""}`}>
      <StatusControl item={view} onPatch={onPatch} />
      <div className="tu-row-main">
        <button type="button" className="tu-title" disabled={!url} onClick={() => url && openUrl(url)}>{item.title}</button>
        <div className="tu-row-sub">
          {item.board && <span className="muted">{item.board}</span>}
          {badge && <span className={`pill ${badge.tone}`}>{badge.label}</span>}
          {item.links.map((l) => {
            const t = entityTypeOf(l.entity_type);
            return t ? <EntityChip key={l.link_id} type={t} id={l.entity_id} /> : null;
          })}
        </div>
      </div>
      <DueControl item={view} onPatch={onPatch} today={today} />
    </li>
  );
}
