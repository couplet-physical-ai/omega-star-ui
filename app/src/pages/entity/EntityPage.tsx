// os.entity: one Omegastar record (params {type, id}). Mirrored types render from the mirror
// on the first frame; serials (and rows that left the mirror) come from a cached GET.
// Header, key fields, relations that open more entity tabs, Tuesday, and the audit trail. A serial
// also gets its lifecycle rail and timeline (params.at "timeline" scrolls to it, for #timeline links).

import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, Gauge, Link as LinkIcon, Radio } from "lucide-react";
import { useOsStatus, type Row } from "../../omega/data";
import { ReplayRoot } from "../../omega/replay/ReplayRoot";
import { ReplayLots } from "../../omega/replay/ReplayLots";
import { useAsOf, useStatusAt, useUnitStateAt } from "../../omega/replay/context";
import { replayParamsFor, type ReplayParams } from "../../omega/replay/params";
import { isLinkable } from "../../omega/tuesday";
import { GateSkeleton, SignInGate } from "../../shell/SignInGate";
import type { PageProps } from "../types";
import { TuesdayPanel } from "../tuesday/TuesdayPanel";
import { Activity } from "./Activity";
import { fieldsOf, longText } from "./fields";
import { canonicalUrl, describe, ENTITIES, isEntityType, type EntityType } from "./kinds";
import { Finder } from "./Finder";
import { openFromPage } from "./open";
import { EntityNav, Fields, KindIcon, StatusPill, useEntityNav } from "./parts";
import { emsUrlOf } from "./ems";
import { LifecycleRail } from "./LifecycleRail";
import { RELATIONS } from "./relations";
import { TIMELINE_ANCHOR } from "./SerialTimeline";
import { TrailProvider } from "./trail";
import { useEntity } from "./useEntity";
import "./entity.css";

export default function EntityPage(props: PageProps) {
  const { type, id, at } = props.tab.page.params ?? {};
  const { open, setParams } = props;
  const spaceId = props.space.id;
  const nav = useMemo(
    () => ({
      open: (t: EntityType, i: string) => void openFromPage(spaceId, t, i, open),
      openUrl: (url: string) => open({ kind: "app", params: { url } }),
      openUnit: (serialId: string) => open({ kind: "deploy.unit", params: { serial: serialId } }),
    }),
    [open, spaceId],
  );
  const valid = isEntityType(type) && !!id;
  // ?asOf / ?replay / ?present (omega/replay): a serial rendered as of an instant, read-only.
  const replay = useMemo(() => (valid && type === "serial" ? replayParamsFor(type, id, props.tab.page.params) : null), [valid, type, id, props.tab.page.params]);
  // A #timeline link asked to show the trail: scroll once, then forget it (so a revisit doesn't jump).
  const focused = useCallback(() => setParams({ at: "" }), [setParams]);
  return (
    <div className="page ent-page">
      <EntityNav.Provider value={nav}>
        <SignInGate skeleton={<div className="page-pad"><GateSkeleton rows={10} /></div>}>
          {valid ? (
            <EntityView key={`${type}:${id}`} type={type} id={id} setTitle={props.setTitle} title={props.tab.title} focus={at === TIMELINE_ANCHOR} onFocused={focused} replay={replay} />
          ) : (
            <Finder pick={(t, i) => setParams({ type: t, id: i })} />
          )}
        </SignInGate>
      </EntityNav.Provider>
    </div>
  );
}

function Missing({ what, detail }: { what: string; detail?: string }) {
  return (
    <div className="empty ent-missing">
      <div>
        <h2>{what}</h2>
        {detail && <p>{detail}</p>}
      </div>
    </div>
  );
}

interface ViewProps {
  type: EntityType;
  id: string;
  title: string;
  setTitle(t: string): void;
  /** Scroll to the serial's timeline once it is there. */
  focus: boolean;
  onFocused(): void;
  replay?: ReplayParams | null;
}

function EntityView({ type, id, title, setTitle, focus, onFocused, replay }: ViewProps) {
  const e = useEntity(type, id);
  const d = describe(type, e.row);
  useEffect(() => {
    if (d.code && d.code !== title) setTitle(d.code);
  }, [d.code, title, setTitle]);
  if (e.row && type === "serial" && replay) {
    return (
      <ReplayRoot serialId={id} params={replay}>
        <EntityBody type={type} id={id} row={e.row} />
      </ReplayRoot>
    );
  }
  if (e.row && type === "serial") {
    return (
      <TrailProvider serialId={id} focus={focus} onFocused={onFocused}>
        <EntityBody type={type} id={id} row={e.row} />
      </TrailProvider>
    );
  }
  if (e.row) return <EntityBody type={type} id={id} row={e.row} />;
  if (e.loading) return <div className="page-pad"><GateSkeleton rows={10} /></div>;
  const gone = e.error?.status === 404;
  return <Missing what={gone ? `No such ${ENTITIES[type].label.toLowerCase()}` : "Couldn't load this record"} detail={gone ? "It may have been removed, or you can't see it." : e.error?.message} />;
}

function EntityBody({ type, id, row }: { type: EntityType; id: string; row: Row }) {
  const d = describe(type, row);
  const Relations = RELATIONS[type];
  const text = longText(row);
  const nav = { kind: type, id };
  // Replay: the status then; today's fields, Tuesday and activity can't be rebuilt, so they hide.
  const asOf = !!useAsOf(type === "serial" ? id : null);
  const status = useStatusAt(id, d.status, (row as { created_at?: string }).created_at);
  return (
    <div className="page-pad ent-pad">
      <Header type={type} id={id} code={d.code} title={d.title} status={status} ems={emsUrlOf(type, row)} />
      <div className="ent-grid">
        <div className="ent-main">
          {type === "serial" && <LifecycleRail serialId={id} status={status} />}
          {asOf && <ReplayLots serialId={id} />}
          {!asOf && (
            <section className="ent-section ent-details" aria-label="Details">
              <Fields fields={fieldsOf(type, row)} />
              {text && <p className="ent-desc">{text}</p>}
            </section>
          )}
          <Relations row={row} />
        </div>
        <aside className="ent-side">
          {!asOf && isLinkable(type) && <TuesdayFor {...nav} label={[d.code, d.title].filter(Boolean).join(" · ")} />}
          {!asOf && <Activity type={type} id={id} />}
        </aside>
      </div>
    </div>
  );
}

function TuesdayFor({ kind, id, label }: { kind: EntityType; id: string; label: string }) {
  const nav = useEntityNav();
  return isLinkable(kind) ? <TuesdayPanel kind={kind} id={id} label={label} openUrl={nav.openUrl} /> : null;
}

interface HeaderProps {
  type: EntityType;
  id: string;
  code: string;
  title: string;
  status: string | null;
  ems: string | null;
}

/** A serial shows where the unit stands (Operating, Commissioning, else its status) and whether EMS reads it. */
function useShownStatus(type: EntityType, id: string, status: string | null) {
  const serial = type === "serial";
  const unit = useUnitStateAt(serial ? id : null, serial ? status : null);
  return serial ? { status: unit.state ?? status, online: unit.online } : { status, online: false };
}

function Header({ type, id, code, title, status: own, ems }: HeaderProps) {
  const serverUrl = useOsStatus().serverUrl;
  const { status, online } = useShownStatus(type, id, own);
  const nav = useEntityNav();
  const def = ENTITIES[type];
  return (
    <header className="ent-head">
      <span className="ent-kind" title={def.label}>
        <KindIcon type={type} size={18} />
      </span>
      <div className="ent-head-text">
        <div className="ent-eyebrow">
          <span className="eyebrow">{def.label}</span>
          <StatusPill status={status} />
        </div>
        <h1>
          <span className="ent-code">{code}</span>
          {title && title !== code && <span className="ent-title">{title}</span>}
        </h1>
      </div>
      <span className="spacer" />
      {online && (
        <span className="ent-ems-on" title="EMS-ONLINE passed and the EMS link is active">
          <i aria-hidden /> EMS online
        </span>
      )}
      {ems && (
        <button type="button" className="btn ghost" onClick={() => nav.openUrl(ems)} title={ems}>
          <Gauge /> EMS
        </button>
      )}
      {type === "serial" && nav.openUnit && (
        <button type="button" className="btn ghost" onClick={() => nav.openUnit?.(id)} title="What the unit is doing now on its site EMS (Unit page)">
          <Radio /> Live (EMS)
        </button>
      )}
      <CopyLink url={canonicalUrl(serverUrl, type, id)} />
    </header>
  );
}

function CopyLink({ url }: { url: string }) {
  const [done, setDone] = useState(false);
  const copy = useCallback(() => {
    void navigator.clipboard?.writeText(url).then(() => {
      setDone(true);
      setTimeout(() => setDone(false), 1600);
    });
  }, [url]);
  return (
    <button type="button" className="btn ent-copy" onClick={copy} title={url}>
      {done ? <Check /> : <LinkIcon />}
      {done ? "Copied" : "Copy link"}
    </button>
  );
}
