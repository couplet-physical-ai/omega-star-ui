// A space's Overview, top to bottom: where it sits in the lifecycle, what the space is for, then its
// live dashboard (is it real data, four numbers, what needs you, its own work, what changed, what's
// due), its plan (goals, where it stands, milestones; one line when all empty), and its pages and apps
// in a few words each. R&D leads with its plan (it has no live data of its own yet); Simulations puts
// its robots and sim computers right under the numbers.

import { useMemo, useState } from "react";
import { ArrowRight, Bot, Gauge, Pencil } from "lucide-react";
import { catalog, omega } from "../../omega";
import type { CatalogApp, CatalogPage } from "../../omega/types";
import { asset } from "../../omega/platform";
import { Icon } from "../../shell/Icon";
import { blurbOf } from "../../shell/pageMeta";
import { SiteIcon } from "../../shell/Favicon";
import { siteKey } from "../../shell/favicons";
import type { PageProps } from "../types";
import { SpaceDashboard } from "./SpaceDashboard";
import { appsFor, catalogSpace, lifecycles, otherApps, otherPages, pagesFor, personName, progress, spacePurpose } from "./home";
import {
  Goals, Links, Machines, Milestones, TextEditor, WhereItStands, useNow, useProfileSave, useSpaceContent, type SpaceContent,
} from "./SpaceContent";
import { appWhere, pageBlurb } from "./words";
import "./SpaceHome.css";

export default function SpaceHome({ space, tab, setParams, open }: PageProps) {
  const cs = catalogSpace(catalog, space.id);
  const isDodo = space.id === "dodo";
  const isRnd = space.id === "rnd";
  const content = useSpaceContent(space.id);
  const { gate, machines } = content;
  const live = gate.show;
  const now = useNow();
  const hideSim = tab.page.params?.sim === "hide";

  const pages = useMemo(() => pagesFor(catalog, space.id), [space.id]);
  const apps = useMemo(() => appsFor(catalog, space.id), [space.id]);
  const morePages = useMemo(() => otherPages(catalog, space.id), [space.id]);
  const moreApps = useMemo(() => otherApps(catalog, space.id), [space.id]);
  const [allPages, setAllPages] = useState(false);
  const [allApps, setAllApps] = useState(false);

  const openPage = (p: CatalogPage) => open({ kind: p.kind });
  const openApp = (a: CatalogApp) => open(a.page ? { kind: a.page } : { kind: "app", params: { app: a.id, url: a.url } });
  const onOpen = (kind: string, params?: Record<string, string>) => open(params ? { kind, params } : { kind });

  const plan = live && <Plan spaceId={space.id} content={content} onOpen={onOpen} />;
  const machinesBlock = live && <Machines machines={machines} now={now} />;

  return (
    <div className="page home" data-color={space.color}>
      <div className="page-pad home-pad">
        <LifecycleRail current={space.id} onGlance={() => open({ kind: "exodyne.glance" })} />

        <header className="home-hero">
          <div className="home-badge" aria-hidden>
            <Icon name={space.icon} size={28} />
          </div>
          <div className="home-hero-text">
            {cs ? (
              <Summary spaceId={space.id} name={space.name} purpose={spacePurpose(cs)} content={content} />
            ) : (
              <Description name={space.name} value={tab.page.params?.description ?? ""} onSave={(description) => setParams({ description })} />
            )}
            <HeroMeta content={content} />
          </div>
        </header>

        {isRnd && plan}

        <SpaceDashboard
          space={space}
          open={open}
          hideSim={hideSim}
          onHideSim={(hide) => setParams({ sim: hide ? "hide" : "" })}
          belowTiles={isDodo ? machinesBlock : undefined}
        />

        {/* Elsewhere machines show only if some report to the space. */}
        {!isDodo && live && machines.length > 0 && machinesBlock}

        {!isRnd && plan}

        <section className="home-section">
          <div className="home-section-head">
            <h2 className="home-h">Pages</h2>
          </div>
          <div className="grid-cards home-tiles">
            {pages.map((pg) => (
              <PageTile key={pg.kind} page={pg} onOpen={() => openPage(pg)} />
            ))}
          </div>
          {morePages.length > 0 && (
            <div className="home-more">
              <button className="btn ghost" aria-expanded={allPages} onClick={() => setAllPages((v) => !v)}>
                {allPages ? "Fewer pages" : `${morePages.length} more pages`}
              </button>
              {allPages && (
                <ul className="home-more-list">
                  {morePages.map((pg) => (
                    <li key={pg.kind}>
                      <button className="home-more-item" onClick={() => openPage(pg)} title={pg.description}>
                        <Icon name={pg.icon} size={14} />
                        <span className="home-more-title">{pg.title}</span>
                        <span className="muted">{pageBlurb(pg)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </section>

        {(apps.length > 0 || moreApps.length > 0) && (
          <section className="home-section">
            <div className="home-section-head">
              <h2 className="home-h">Apps</h2>
            </div>
            {/* The sidebar's bookmarks are this space's apps; "none suggested" would contradict them (R1 #34). */}
            {apps.length === 0 && !allApps && !space.bookmarks?.length && <p className="muted home-none">No apps suggested for this space yet.</p>}
            {apps.length > 0 && (
              <div className="grid-cards home-tiles">
                {apps.map((a) => (
                  <AppTile key={a.id} app={a} onOpen={() => openApp(a)} />
                ))}
              </div>
            )}
            {moreApps.length > 0 && (
              <div className="home-more">
                <button className="btn ghost" aria-expanded={allApps} onClick={() => setAllApps((v) => !v)}>
                  {allApps ? "Fewer apps" : apps.length ? `${moreApps.length} more apps` : `Show apps (${moreApps.length})`}
                </button>
                {allApps && (
                  <ul className="home-more-list">
                    {moreApps.map((a) => (
                      <li key={a.id}>
                        <button className="home-more-item" onClick={() => openApp(a)} title={a.page ? a.description : `${a.description} · ${a.url}`}>
                          <AppIcon app={a} size={14} />
                          <span className="home-more-title">{a.title}</span>
                          <span className="muted">{a.page ? "Omega Star" : appWhere(a.url)}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
}

// ---------- tiles ----------

function PageTile({ page: pg, onOpen }: { page: CatalogPage; onOpen(): void }) {
  return (
    <button className="card home-tile" onClick={onOpen} title={pg.description}>
      <span className="home-tile-icon">
        <Icon name={pg.icon} size={18} />
      </span>
      <span className="home-tile-title">{pg.title}</span>
      <span className="home-tile-desc muted">{pageBlurb(pg)}</span>
      <ArrowRight size={15} className="home-tile-go" aria-hidden />
    </button>
  );
}

function AppIcon({ app: a, size }: { app: CatalogApp; size: number }) {
  return !a.page && siteKey(a.url) ? <SiteIcon url={a.url} label={a.title} size={size} className="home-tile-site" /> : <Icon name={a.icon} size={size} />;
}

function AppTile({ app: a, onOpen }: { app: CatalogApp; onOpen(): void }) {
  return (
    <button className="card home-tile" onClick={onOpen} title={a.page ? a.description : `${a.description}\n${a.url}`}>
      <span className="home-tile-icon">
        <AppIcon app={a} size={18} />
      </span>
      <span className="home-tile-title">{a.title}</span>
      {blurbOf(a) && <span className="home-tile-desc muted">{blurbOf(a)}</span>}
      <span className="home-tile-host">{a.page ? "Omega Star" : appWhere(a.url)}</span>
      <ArrowRight size={15} className="home-tile-go" aria-hidden />
    </button>
  );
}

// ---------- the plan: goals, where it stands, links, milestones ----------

/** Goals, where it stands and milestones; one line with two buttons while all of them are empty. */
function Plan({ spaceId, content, onOpen }: { spaceId: string; content: SpaceContent; onOpen(kind: string, params?: Record<string, string>): void }) {
  const { profile, goals, milestones } = content;
  const [start, setStart] = useState<null | "goal" | "where">(null);
  const empty = goals.length === 0 && !profile?.where_it_stands && milestones.length === 0 && !(profile?.links.length ?? 0);
  if (empty && !start)
    return (
      <p className="home-plan-empty muted">
        No goals or status yet ·{" "}
        <button type="button" className="home-inline-btn" onClick={() => setStart("goal")}>
          Add a goal
        </button>{" "}
        ·{" "}
        <button type="button" className="home-inline-btn" onClick={() => setStart("where")}>
          Write where it stands
        </button>
      </p>
    );
  return (
    <>
      <div className="home-grid">
        <Goals spaceId={spaceId} content={content} onOpen={onOpen} adding={start === "goal"} />
        <div className="home-side">
          <WhereItStands spaceId={spaceId} profile={profile} editing={start === "where"} />
          {profile && profile.links.length > 0 && <Links links={profile.links} />}
        </div>
      </div>
      {milestones.length > 0 && <Milestones items={milestones} />}
    </>
  );
}

// ---------- the hero: title and lede ----------

/** A catalog space's lede: its owner's summary from Omegastar, else the catalog's one-line purpose. */
function Summary({ spaceId, name, purpose, content }: { spaceId: string; name: string; purpose: string; content: SpaceContent }) {
  const { save } = useProfileSave(spaceId, content.profile);
  const summary = content.profile?.summary ?? "";
  const [editing, setEditing] = useState(false);
  const canEdit = content.gate.show;
  return (
    <>
      <div className="home-title">
        <h1>{name}</h1>
        {canEdit && !editing && (
          <button className="btn ghost icon home-title-edit" title="Edit the summary" aria-label="Edit the summary" onClick={() => setEditing(true)}>
            <Pencil />
          </button>
        )}
      </div>
      {editing ? (
        <TextEditor
          value={summary || purpose}
          label="Summary"
          placeholder="What this space is for, in a sentence"
          onCancel={() => setEditing(false)}
          onSave={(v) => {
            setEditing(false);
            if (v !== summary) void save({ summary: v });
          }}
        />
      ) : (
        (summary || purpose) && <p className="home-summary">{summary || purpose}</p>
      )}
    </>
  );
}

/** A user-made space's description (its tab params), behind the pencil until written. */
function Description({ name, value, onSave }: { name: string; value: string; onSave(v: string): void }) {
  const [editing, setEditing] = useState(false);
  return (
    <>
      <div className="home-title">
        <h1>{name}</h1>
        {!editing && (
          <button
            className="btn ghost icon home-title-edit"
            title={value ? "Edit the description" : "Add a description"}
            aria-label={value ? "Edit the description" : "Add a description"}
            onClick={() => setEditing(true)}
          >
            <Pencil />
          </button>
        )}
      </div>
      {editing ? (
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
      ) : (
        value && (
          <p className="home-summary" onDoubleClick={() => setEditing(true)}>
            {value}
          </p>
        )
      )}
    </>
  );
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

/** Procure › Build › Deploy › Operate, then R&D and Simulations; and where every unit is, on At a glance. */
function LifecycleRail({ current, onGlance }: { current: string; onGlance(): void }) {
  const steps = lifecycles(catalog);
  const others = catalog.spaces.filter((s) => !s.lifecycle);
  const go = (id: string) => void omega.call("space_select", { id }).catch(() => {});
  return (
    <nav className="home-rail" aria-label="Lifecycle">
      <ol>
        {steps.map((s, i) => (
          <li key={s.id} className={s.id === current ? "on" : undefined} data-color={s.color}>
            {i > 0 && <span className="home-rail-line" aria-hidden />}
            <button onClick={() => go(s.id)} aria-current={s.id === current ? "page" : undefined} title={s.name}>
              <span className="home-rail-icon" aria-hidden>
                <Icon name={s.icon} size={13} />
              </span>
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
      <button className="btn ghost home-rail-glance" onClick={onGlance} title="At a glance: every P3 unit by lifecycle stage">
        <Gauge size={14} aria-hidden /> Where every unit is <ArrowRight size={13} aria-hidden />
      </button>
      <span className="home-brand" aria-hidden>
        <img className="home-brand-light" src={asset("/brand/exowatt-color.png")} alt="" />
        <img className="home-brand-dark" src={asset("/brand/exowatt-white.png")} alt="" />
      </span>
    </nav>
  );
}
