import { useMemo, useState } from "react";
import { ArrowRight, Bot, Pencil } from "lucide-react";
import { catalog, omega } from "../../omega";
import type { CatalogApp, CatalogPage } from "../../omega/types";
import { asset } from "../../omega/platform";
import { Icon } from "../../shell/Icon";
import { SiteIcon } from "../../shell/Favicon";
import { siteKey } from "../../shell/favicons";
import type { PageProps } from "../types";
import { SpaceDashboard } from "./SpaceDashboard";
import { appsFor, catalogSpace, lifecycles, otherApps, otherPages, pagesFor, personName, progress } from "./home";
import {
  Goals, Links, Machines, Milestones, TextEditor, WhereItStands, useNow, useProfileSave, useSpaceContent, type SpaceContent,
} from "./SpaceContent";
import "./SpaceHome.css";

export default function SpaceHome({ space, tab, setParams, open }: PageProps) {
  const cs = catalogSpace(catalog, space.id);
  const lifecycle = space.lifecycle ?? cs?.lifecycle ?? null;
  const isDodo = space.id === "dodo";
  const content = useSpaceContent(space.id);
  const { gate, profile, machines, milestones } = content;
  const live = gate.show;
  const now = useNow();

  const pages = useMemo(() => pagesFor(catalog, space.id), [space.id]);
  const apps = useMemo(() => appsFor(catalog, space.id), [space.id]);
  const morePages = useMemo(() => otherPages(catalog, space.id), [space.id]);
  const moreApps = useMemo(() => otherApps(catalog, space.id), [space.id]);
  const [allPages, setAllPages] = useState(false);
  const [allApps, setAllApps] = useState(false);

  const openPage = (p: CatalogPage) => open({ kind: p.kind });
  const openApp = (a: CatalogApp) => open(a.page ? { kind: a.page } : { kind: "app", params: { app: a.id, url: a.url } });

  // No lifecycle numbers on screen ("01", "02"…): the space's icon and short name say which it is.
  const eyebrow = lifecycle ? cs?.short ?? "Lifecycle" : isDodo ? "ExoDyne · Simulations" : cs?.short ?? "Space";

  return (
    <div className="page home" data-color={space.color}>
      <div className="page-pad home-pad">
        <LifecycleRail current={space.id} />

        <header className="home-hero">
          <div className="home-badge" aria-hidden>
            <Icon name={space.icon} size={32} />
          </div>
          <div className="home-hero-text">
            <div className="eyebrow">{eyebrow}</div>
            <h1>{space.name}</h1>
            {cs ? (
              <Summary spaceId={space.id} content={content} />
            ) : (
              <Description value={tab.page.params?.description ?? ""} onSave={(description) => setParams({ description })} />
            )}
            <HeroMeta content={content} />
          </div>
        </header>

        <SpaceDashboard space={space} open={open} />

        {/* Simulations is the robots' space: it says when none report yet; elsewhere machines show only if any do. */}
        {live && (machines.length > 0 || isDodo) && <Machines machines={machines} now={now} />}

        <div className="home-grid">
          <Goals spaceId={space.id} content={content} onOpen={(kind, params) => open(params ? { kind, params } : { kind })} />
          {live && (
            <div className="home-side">
              <WhereItStands spaceId={space.id} profile={profile} />
              {profile && profile.links.length > 0 && <Links links={profile.links} />}
            </div>
          )}
        </div>

        {live && milestones.length > 0 && <Milestones items={milestones} />}

        <section className="home-section">
          <div className="home-section-head">
            <h2 className="home-h">Pages</h2>
            {morePages.length > 0 && (
              <button className="btn ghost" onClick={() => setAllPages((v) => !v)}>
                {allPages ? "Fewer" : `All pages (${pages.length + morePages.length})`}
              </button>
            )}
          </div>
          <div className="grid-cards">
            {(allPages ? [...pages, ...morePages] : pages).map((pg) => (
              <button key={pg.kind} className="card home-tile" onClick={() => openPage(pg)}>
                <span className="home-tile-icon">
                  <Icon name={pg.icon} size={18} />
                </span>
                <span className="home-tile-title">{pg.title}</span>
                <span className="home-tile-desc muted">{pg.description}</span>
                <ArrowRight size={15} className="home-tile-go" aria-hidden />
              </button>
            ))}
          </div>
        </section>

        {(apps.length > 0 || moreApps.length > 0) && (
          <section className="home-section">
            <div className="home-section-head">
              <h2 className="home-h">Apps</h2>
              {moreApps.length > 0 && (
                <button className="btn ghost" onClick={() => setAllApps((v) => !v)}>
                  {allApps ? "Fewer" : apps.length ? `All apps (${apps.length + moreApps.length})` : `Show apps (${moreApps.length})`}
                </button>
              )}
            </div>
            {apps.length === 0 && !allApps && <p className="muted home-none">No apps suggested for this space yet.</p>}
            <div className="grid-cards">
              {(allApps ? [...apps, ...moreApps] : apps).map((a) => (
                <button key={a.id} className="card home-tile" onClick={() => openApp(a)}>
                  <span className="home-tile-icon">
                    {!a.page && siteKey(a.url) ? <SiteIcon url={a.url} label={a.title} size={18} className="home-tile-site" /> : <Icon name={a.icon} size={18} />}
                  </span>
                  <span className="home-tile-title">{a.title}</span>
                  <span className="home-tile-desc muted">{a.description}</span>
                  <span className="home-tile-host mono">{a.page ? "Omega Star" : hostOf(a.url)}</span>
                  <ArrowRight size={15} className="home-tile-go" aria-hidden />
                </button>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

// ---------- the hero: summary and pills from the space's profile in Omegastar ----------

/** A catalog space's summary is its profile's (editable once signed in); nothing stands in for it. */
function Summary({ spaceId, content }: { spaceId: string; content: SpaceContent }) {
  const { save } = useProfileSave(spaceId, content.profile);
  const summary = content.profile?.summary ?? "";
  if (!content.gate.show) return null;
  return <Description value={summary} onSave={(v) => v !== summary && void save({ summary: v })} />;
}

function HeroMeta({ content }: { content: SpaceContent }) {
  const owner = personName(content.people, content.profile?.owner_person_id ?? null);
  const p = progress(content.goals);
  if (!owner && p.total === 0) return null;
  return (
    <div className="home-meta">
      {owner && <span className="pill">Owner · {owner}</span>}
      {p.total > 0 && (
        <span className={`pill${p.done === p.total ? " ok" : ""}`}>
          {p.done} of {p.total} goals done
        </span>
      )}
    </div>
  );
}

// ---------- the lifecycle rail ----------

function LifecycleRail({ current }: { current: string }) {
  const steps = lifecycles(catalog);
  // Spaces beside the lifecycle (R&D, Dodo): their own buttons after the rail.
  const others = catalog.spaces.filter((s) => !s.lifecycle);
  const go = (id: string) => void omega.call("space_select", { id }).catch(() => {});
  return (
    <nav className="home-rail" aria-label="Lifecycle">
      <ol>
        {steps.map((s, i) => (
          <li key={s.id} className={s.id === current ? "on" : undefined} data-color={s.color}>
            {i > 0 && <span className="home-rail-line" aria-hidden />}
            <button onClick={() => go(s.id)} aria-current={s.id === current ? "page" : undefined} title={s.name}>
              <span className="home-rail-icon" aria-hidden><Icon name={s.icon} size={13} /></span>
              <span className="home-rail-name">{s.short}</span>
            </button>
          </li>
        ))}
      </ol>
      {others.map((s) => (
        <button
          key={s.id}
          className={`home-rail-dodo${current === s.id ? " on" : ""}`}
          data-color={s.color}
          data-space={s.id}
          onClick={() => go(s.id)}
          aria-current={current === s.id ? "page" : undefined}
          title={s.name}
        >
          {s.id === "dodo" ? <Bot size={14} aria-hidden /> : <Icon name={s.icon} size={14} />} {s.short}
        </button>
      ))}
      <picture className="home-brand">
        <source srcSet={asset("/brand/exowatt-white.png")} media="(prefers-color-scheme: dark)" />
        <img src={asset("/brand/exowatt-color.png")} alt="Exowatt" />
      </picture>
    </nav>
  );
}

// ---------- a description: a user space's (tab params) or a catalog space's summary ----------

function Description({ value, onSave }: { value: string; onSave(v: string): void }) {
  const [editing, setEditing] = useState(false);
  if (editing)
    return (
      <TextEditor
        value={value}
        label="Description"
        placeholder="What this space is for"
        onCancel={() => setEditing(false)}
        onSave={(v) => {
          onSave(v);
          setEditing(false);
        }}
      />
    );
  return value ? (
    <p className="home-summary home-desc" onDoubleClick={() => setEditing(true)}>
      {value}
      <button className="btn ghost icon" title="Edit description" aria-label="Edit description" onClick={() => setEditing(true)}>
        <Pencil />
      </button>
    </p>
  ) : (
    <button className="btn ghost home-desc-add" onClick={() => setEditing(true)}>
      <Pencil /> Add a description
    </button>
  );
}
