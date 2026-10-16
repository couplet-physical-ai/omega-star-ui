import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight, Check, ChevronRight, FolderGit2, Globe, Pencil, Plane, Bot, Plus, Server, Trash2,
} from "lucide-react";
import { catalog, isDesktop, omega } from "../../omega";
import type { CatalogApp, CatalogPage } from "../../omega/types";
import { asset } from "../../omega/platform";
import { debounce, store } from "../../omega/store";
import { useStoreReload } from "../../omega/storeEvents";
import { Icon } from "../../shell/Icon";
import { openInWindow } from "../embed/embed";
import { SpaceDashboard } from "./SpaceDashboard";
import type { PageProps } from "../types";
import {
  addGoal, appsFor, catalogSpace, editGoal, goalLink, LIFECYCLE, lifecycles, normalizeGoals, otherApps, otherPages, OWNER_POOL,
  pagesFor, progress, removeGoal, ROBOTS, seedGoals, shortDate, SIM_BOXES, SO_FAR, toggleGoal, WHY_US,
  type GoalsDoc, type HomeLink,
} from "./home";
import { SiteIcon } from "../../shell/Favicon";
import { siteKey } from "../../shell/favicons";
import "./SpaceHome.css";

export default function SpaceHome({ space, tab, setParams, open }: PageProps) {
  const cs = catalogSpace(catalog, space.id);
  const info = LIFECYCLE[space.id];
  const lifecycle = space.lifecycle ?? cs?.lifecycle ?? null;
  const isDodo = space.id === "dodo";
  const goals = useGoals(space.id, cs?.goals ?? []);

  const pages = useMemo(() => pagesFor(catalog, space.id), [space.id]);
  const apps = useMemo(() => appsFor(catalog, space.id), [space.id]);
  const morePages = useMemo(() => otherPages(catalog, space.id), [space.id]);
  const moreApps = useMemo(() => otherApps(catalog, space.id), [space.id]);
  const [allPages, setAllPages] = useState(false);
  const [allApps, setAllApps] = useState(false);

  const openPage = (p: CatalogPage) => open({ kind: p.kind });
  const openApp = (a: CatalogApp) => open(a.page ? { kind: a.page } : { kind: "app", params: { app: a.id, url: a.url } });
  const openLink = (l: HomeLink) => (l.page ? open({ kind: l.page }) : void openInWindow(l.url, l.label, isDesktop));

  // No lifecycle numbers on screen ("01", "02"…): the space's icon and short name say which it is.
  const eyebrow = lifecycle ? cs?.short ?? "Lifecycle" : isDodo ? "ExoDyne · Simulations" : cs?.short ?? "Space";
  const p = goals.doc ? progress(goals.doc) : { done: 0, total: 0 };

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
              <p className="home-summary">{cs.summary}</p>
            ) : (
              <Description value={tab.page.params?.description ?? ""} onSave={(description) => setParams({ description })} />
            )}
            <div className="home-meta">
              {info && (
                <span className="pill" title={info.owner ? undefined : `To be decided: ${OWNER_POOL}`}>
                  Owner · {info.owner ?? "TBD"}
                </span>
              )}
              {p.total > 0 && (
                <span className={`pill${p.done === p.total ? " ok" : ""}`}>
                  {p.done} of {p.total} goals done
                </span>
              )}
              {info?.stat && (
                <span className="pill home-stat">
                  <b>{info.stat.value}</b> {info.stat.label}
                </span>
              )}
            </div>
          </div>
        </header>

        <SpaceDashboard space={space} open={open} />

        {isDodo && <Robots />}

        <div className="home-grid">
          <Goals goals={goals} empty={cs ? "No goals yet." : "What is this space for? Add a goal."} onOpen={(kind, params) => open(params ? { kind, params } : { kind })} />
          <div className="home-side">
            {info && (
              <section className="card home-now">
                <h2 className="home-h">Where it stands</h2>
                <p>{info.now}</p>
                {info.work.length > 0 && (
                  <div className="home-chips">
                    {info.work.map((w) => (
                      <span key={w} className="home-chip">
                        {w}
                      </span>
                    ))}
                  </div>
                )}
              </section>
            )}
            {info && info.links.length > 0 && (
              <section className="card home-links">
                <h2 className="home-h">Repos &amp; boards</h2>
                <ul>
                  {info.links.map((l) => (
                    <li key={l.label}>
                      <button className="home-link" onClick={() => openLink(l)} title={l.url}>
                        {!l.page && siteKey(l.url) ? (
                          <SiteIcon url={l.url} label={l.label} size={16} className="home-link-site" />
                        ) : l.kind === "repo" ? (
                          <FolderGit2 size={16} aria-hidden />
                        ) : (
                          <Globe size={16} aria-hidden />
                        )}
                        <span className="home-link-text">
                          <span className="home-link-label">{l.label}</span>
                          <span className="muted">{l.note}</span>
                        </span>
                        <ChevronRight size={15} className="home-link-go" aria-hidden />
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        </div>

        {isDodo && <SoFar />}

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

        {isDodo && <WhyUs />}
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

// ---------- goals ----------

function useGoals(spaceId: string, seed: string[]) {
  const key = `space.home/${spaceId}`;
  const [doc, setDoc] = useState<GoalsDoc | null>(null);
  const seedRef = useRef(seed);
  seedRef.current = seed;
  const save = useMemo(() => debounce((d: GoalsDoc) => void store.set(key, d).catch(() => {}), 300), [key]);

  useEffect(() => {
    let dead = false;
    setDoc(null);
    store
      .get(key)
      .catch(() => undefined)
      .then((raw) => !dead && setDoc(normalizeGoals(raw) ?? seedGoals(seedRef.current)));
    return () => {
      dead = true;
      save.flush();
    };
  }, [key, save]);
  // Someone else (a page tool) changed the goals: drop our pending save and read them again.
  useStoreReload(key, () => {
    save.cancel?.();
    store
      .get(key)
      .catch(() => undefined)
      .then((raw) => setDoc(normalizeGoals(raw) ?? seedGoals(seedRef.current)));
  });

  const update = (fn: (d: GoalsDoc) => GoalsDoc) =>
    setDoc((d) => {
      if (!d) return d;
      const next = fn(d);
      if (next !== d) save(next);
      return next;
    });
  return { doc, update };
}

function Goals({ goals, empty, onOpen }: { goals: ReturnType<typeof useGoals>; empty: string; onOpen(kind: string, params?: Record<string, string>): void }) {
  const { doc, update } = goals;
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const p = doc ? progress(doc) : { done: 0, total: 0 };

  return (
    <section className="card home-goals">
      <div className="home-section-head">
        <h2 className="home-h">Goals</h2>
        {p.total > 0 && (
          <span className="muted home-goals-count">
            {p.done}/{p.total}
          </span>
        )}
      </div>
      {p.total > 0 && (
        <div className="home-progress" aria-hidden>
          <span style={{ width: `${(100 * p.done) / p.total}%` }} />
        </div>
      )}
      {doc === null ? (
        <p className="muted">Loading…</p>
      ) : (
        <ul className="home-goal-list">
          {doc.goals.length === 0 && <li className="muted home-none">{empty}</li>}
          {doc.goals.map((g) => (
            <li key={g.id} className={`home-goal${g.done ? " done" : ""}`}>
              <button
                className="home-check"
                role="checkbox"
                aria-checked={g.done}
                aria-label={g.text}
                onClick={() => update((d) => toggleGoal(d, g.id))}
              >
                {g.done && <Check size={13} strokeWidth={3} />}
              </button>
              {editing === g.id ? (
                <input
                  className="field home-goal-edit"
                  autoFocus
                  defaultValue={g.text}
                  aria-label="Goal"
                  onBlur={(e) => {
                    const v = e.currentTarget.value;
                    update((d) => editGoal(d, g.id, v));
                    setEditing(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.currentTarget.blur();
                    if (e.key === "Escape") setEditing(null);
                  }}
                />
              ) : (
                <span className="home-goal-text" onDoubleClick={() => setEditing(g.id)}>
                  {g.text}
                </span>
              )}
              {editing !== g.id && goalLink(g.text) && (
                <button className="home-goal-link" onClick={() => onOpen(goalLink(g.text)!.kind, goalLink(g.text)!.params)}>
                  {goalLink(g.text)!.label}
                  <ArrowRight size={13} aria-hidden />
                </button>
              )}
              <span className="home-goal-tools">
                <button className="btn ghost icon" title="Rename" aria-label={`Rename ${g.text}`} onClick={() => setEditing(g.id)}>
                  <Pencil />
                </button>
                <button className="btn ghost icon" title="Remove" aria-label={`Remove ${g.text}`} onClick={() => update((d) => removeGoal(d, g.id))}>
                  <Trash2 />
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
      <form
        className="home-goal-add"
        onSubmit={(e) => {
          e.preventDefault();
          update((d) => addGoal(d, draft));
          setDraft("");
        }}
      >
        <Plus size={15} aria-hidden className="muted" />
        <input className="field" placeholder="Add a goal" aria-label="Add a goal" value={draft} onChange={(e) => setDraft(e.target.value)} />
        <button className="btn" type="submit" disabled={!draft.trim() || !doc}>
          Add
        </button>
      </form>
    </section>
  );
}

// ---------- a user space's description ----------

function Description({ value, onSave }: { value: string; onSave(v: string): void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  if (editing)
    return (
      <form
        className="home-desc-edit"
        onSubmit={(e) => {
          e.preventDefault();
          onSave(draft.trim());
          setEditing(false);
        }}
      >
        <textarea
          className="field"
          autoFocus
          rows={3}
          value={draft}
          aria-label="Description"
          placeholder="What this space is for"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setDraft(value);
              setEditing(false);
            }
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) e.currentTarget.form?.requestSubmit();
          }}
        />
        <div className="home-desc-actions">
          <button className="btn primary" type="submit">
            Save
          </button>
          <button className="btn ghost" type="button" onClick={() => (setDraft(value), setEditing(false))}>
            Cancel
          </button>
        </div>
      </form>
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

// ---------- Simulations (id dodo) ----------

function Robots() {
  return (
    <section className="home-section">
      <h2 className="home-h">Robots &amp; sims</h2>
      <div className="home-robots">
        {ROBOTS.map((r) => (
          <div key={r.name} className="card home-robot">
            <div className="home-robot-head">
              <span className="home-tile-icon">{r.icon === "plane" ? <Plane size={18} /> : <Bot size={18} />}</span>
              <div>
                <div className="home-tile-title">{r.name}</div>
                <div className="muted">{r.role}</div>
              </div>
              <span className={`pill${r.status.tone ? ` ${r.status.tone}` : ""}`}>{r.status.label}</span>
            </div>
            <p className="muted">{r.detail}</p>
          </div>
        ))}
        <div className="card home-robot">
          <div className="home-robot-head">
            <span className="home-tile-icon">
              <Server size={18} />
            </span>
            <div>
              <div className="home-tile-title">Sim boxes</div>
              <div className="muted">Live since {SIM_BOXES[0].since}</div>
            </div>
          </div>
          <ul className="home-boxes">
            {SIM_BOXES.map((b) => (
              <li key={b.name}>
                <span className="home-dot" aria-hidden />
                <span className="mono">{b.name}</span>
                <span className="muted">{b.detail}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}

function SoFar() {
  return (
    <section className="home-section card home-sofar">
      <h2 className="home-h">So far</h2>
      <ol>
        {SO_FAR.map((m) => (
          <li key={m.date}>
            <span className="home-sofar-date mono">{shortDate(m.date)}</span>
            <span className="home-sofar-mark" aria-hidden />
            <span>{m.text}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function WhyUs() {
  return (
    <section className="home-section">
      <h2 className="home-h">Why us</h2>
      <div className="home-why">
        {WHY_US.map((w) => (
          <div key={w.title} className="home-why-item">
            <div className="home-why-title">{w.title}</div>
            <div className="muted">{w.text}</div>
          </div>
        ))}
      </div>
    </section>
  );
}
