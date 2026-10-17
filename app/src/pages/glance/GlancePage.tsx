// At a glance: one page for how everything fits. A sentence that says where every P3 unit is and how
// many things need someone, whether the data is simulated, the lifecycle rail (click a stage for its
// units, grouped by site), what needs someone, the site EMSs this computer reaches, and which
// workstreams are writing to Omega Star. It reads Omegastar through the same signed-in session as
// the Overview (omega.data), so the two never disagree about being connected.

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, ChevronRight, FlaskConical, Gauge, RotateCcw } from "lucide-react";
import { useSettings } from "../../shell/agent/store";
import { asConnectError, reachableEmsSites, type ConnectError } from "../../omega/connect";
import { useOsStatus } from "../../omega/data";
import { isHiddenKind } from "../../omega/platform";
import { emsCall, siteLive, type SiteLive } from "../unit/data";
import { COMMISSIONING_TYPES, followTypes } from "../../omega/data/follow";
import { omegastarReady } from "../../omega/osRest";
import { openAccountSettings } from "../../shell/osFormat";
import { LivePill, SimBadge } from "../../ui/human";
import { emsSiteName, siteName, unitName } from "../home/words";
import type { PageProps } from "../types";
import {
  STAGES,
  UNPLACED,
  ago,
  attention,
  feedStats,
  lifecycleSentence,
  loadGlance,
  needsSentence,
  omegastarCall,
  plural,
  simLine,
  siteLiveLine,
  unreachableLinks,
  stageCounts,
  units,
  type GlanceSnapshot,
  type GlanceUnits,
  type RawEmsLink,
  type Stage,
  type Unit,
} from "./data";
import { dataCall } from "../../ui/dataCall";
import "./glance.css";

const openSettings = (section = "connections") => dispatchEvent(new CustomEvent("omega:open-settings", { detail: { section } }));
const PAGE_TITLE: Record<string, string> = {
  "inventory.sheet": "Inventory",
  "mfg.sheet": "Manufacturing",
  "deploy.sites": "Sites",
  "deploy.transit": "Transit",
  "deploy.timeline": "Deployment timeline",
  "deploy.connections": "Wiring & cables",
  "ops.board": "O&M board",
  "deploy.commission": "Commission",
  "emu.global": "EMU Global",
};
/** Where a stage's units are shown in full; Sites is desktop-only, so the web build gets the timeline. */
function stagePage(stage: Stage): string {
  const sites = isHiddenKind("deploy.sites") ? "deploy.timeline" : "deploy.sites";
  if (stage === "procure") return "inventory.sheet";
  if (stage === "build") return "mfg.sheet";
  if (stage === "ship") return isHiddenKind("deploy.transit") ? "inventory.sheet" : "deploy.transit";
  return sites;
}

export default function GlancePage({ tab, setParams, open, visible }: PageProps) {
  const [settings] = useSettings();
  const os = useOsStatus();
  // The Overview's session (desktop key, web cookie or dev proxy) first; the desktop's own key otherwise.
  const viaData = os.signedIn;
  const ready = viaData || omegastarReady(settings);
  const conn = `${viaData}|${ready}|${settings?.omegastar.url ?? ""}|${settings?.secrets.omegastarKey ?? false}|${settings?.secrets.omegastarToken ?? false}`;
  const [snap, setSnap] = useState<{ data: GlanceSnapshot; now: number } | null>(null);
  const [early, setEarly] = useState<GlanceUnits | null>(null);
  const [error, setError] = useState<ConnectError | null>(null);
  const [loading, setLoading] = useState(false);
  const [reloads, setReloads] = useState(0);
  const stageParam = tab.page.params?.stage;
  const stage = (STAGES.find((s) => s.id === stageParam)?.id ?? null) as Stage | null;
  const unplacedOpen = stageParam === "unplaced";

  const seen = useRef(false);
  useEffect(() => {
    if (visible && seen.current) setReloads((n) => n + 1);
    seen.current = true;
  }, [visible]);

  // Live and on screen: a scan, an enrollment or a fault anywhere refreshes the page.
  useEffect(() => (ready && visible ? followTypes([...COMMISSIONING_TYPES, "faults"], () => setReloads((n) => n + 1)) : undefined), [ready, visible]);

  useEffect(() => {
    if (!ready) return setSnap(null);
    let alive = true;
    const now = Date.now();
    const call = viaData ? dataCall({ page: "At a glance", maxAgeMs: reloads ? 0 : 10_000 }) : omegastarCall;
    setLoading(true);
    loadGlance(call, now, (u) => alive && setEarly(u)).then(
      (data) => alive && (setSnap({ data, now }), setError(null), setLoading(false)),
      (e) => alive && (setError(asConnectError(e)), setLoading(false)),
    );
    return () => {
      alive = false;
    };
  }, [viaData, ready, reloads, conn]);

  const us = useMemo(() => (snap ? units(snap.data) : early ? units(early) : []), [snap, early]);
  const feeds = useMemo(() => (snap ? feedStats(snap.data, snap.now) : null), [snap]);
  const lines = useMemo(() => (snap ? attention(snap.data, us, snap.now) : []), [snap, us]);
  const sim = useMemo(() => (snap ? simLine(snap.data, us) : null), [snap, us]);
  const [sites, setSites] = useState<{ live: (SiteLive | { site: string; error: string })[]; reachable: string[] } | null>(null);
  useEffect(() => {
    if (!ready) return setSites(null);
    let alive = true;
    reachableEmsSites()
      .then((ids) =>
        Promise.all(ids.map((id) => siteLive(emsCall, id).catch((e) => ({ site: id, error: asConnectError(e).message })))).then((live) => ({
          live,
          reachable: ids,
        })),
      )
      .then(
        (s) => alive && setSites(s),
        () => alive && setSites({ live: [], reachable: [] }),
      );
    return () => {
      alive = false;
    };
  }, [ready, reloads, conn]);

  const haveUnits = !!(snap || early);

  return (
    <div className="page gl">
      <div className="toolbar">
        <Gauge size={16} className="gl-ico" />
        <span className="title gl-title">At a glance</span>
        <div className="spacer" />
        {/* The one live indicator (R5 F20): when the numbers are from, click to refresh. */}
        {ready && <LivePill at={snap?.now ?? null} loading={loading} error={error} onRefresh={() => setReloads((n) => n + 1)} className="gl-live" />}
      </div>
      <div className="gl-scroll">
        <div className="page-pad gl-pad">
          <div className="page-head">
            <div>
              <h1>At a glance</h1>
              <p className="sub gl-lede">
                {snap ? (
                  <>
                    {lifecycleSentence(us)} <b className={lines.length ? "gl-needs-n" : undefined}>{needsSentence(lines.length)}</b>
                  </>
                ) : haveUnits ? (
                  lifecycleSentence(us)
                ) : (
                  "Where every P3 unit is, what needs someone, and what is feeding Omega Star."
                )}
              </p>
            </div>
          </div>

          {!ready && (
            <div className="card gl-signin" role="status">
              <p>Sign in to see where every unit is.</p>
              <button className="btn primary" onClick={openAccountSettings}>
                Sign in
              </button>
            </div>
          )}

          {ready && error && (
            <div className="gl-error" role="alert">
              <strong>Couldn't reach Omega Star.</strong>
              <p>{error.hint || error.message}</p>
              <div className="gl-error-acts">
                <button className="btn" onClick={() => setReloads((n) => n + 1)}>
                  <RotateCcw /> Try again
                </button>
                {!viaData && (
                  <button className="btn ghost" onClick={() => openSettings()}>
                    Connection settings
                  </button>
                )}
              </div>
            </div>
          )}

          {!ready ? null : !haveUnits ? (
            !error && <RailSkeleton />
          ) : (
            <>
              {sim && (
                <div className="h-simnote gl-sim" role="note">
                  <FlaskConical size={14} aria-hidden />
                  <span>
                    <b>Simulated data</b> · {sim}
                  </span>
                </div>
              )}
              <Rail
                units={us}
                stage={stage}
                onStage={(s) => setParams({ stage: stage === s ? "" : (s ?? "") })}
                unplacedOpen={unplacedOpen}
                onUnplaced={() => setParams({ stage: unplacedOpen ? "" : "unplaced" })}
              />
              {snap && lines.length > 0 && (
                <section className="card gl-attn" aria-labelledby="gl-attn-h">
                  <h2 id="gl-attn-h">Needs someone</h2>
                  <ul>
                    {lines.map((l) => (
                      <li key={l.id}>
                        <span className="gl-attn-text">
                          <b>{l.text}</b>
                          {l.detail && <span className="muted"> · {l.detail}</span>}
                        </span>
                        <button className="btn ghost gl-attn-go" onClick={() => open({ kind: l.page, params: l.params })}>
                          {l.action ?? `Open ${PAGE_TITLE[l.page] ?? "it"}`} <ArrowRight size={13} />
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {stage && (
                <StageUnits
                  stage={stage}
                  units={us.filter((u) => u.stage === stage)}
                  onOpen={() => open({ kind: stagePage(stage) })}
                  onUnit={(u) => open({ kind: "deploy.unit", params: { serial: u.serial } })}
                />
              )}
              {unplacedOpen && <StageUnits stage="unplaced" units={us.filter((u) => u.unplaced)} onUnit={(u) => open({ kind: "deploy.unit", params: { serial: u.serial } })} />}
              {snap && sites && (
                <SiteStrip sites={sites} links={snap.data.emsLinks} known={snap.data.sites} onUnit={(system, ems) => open({ kind: "deploy.unit", params: { system, ems } })} />
              )}
              {feeds && snap && <Feeds feeds={feeds} now={snap.now} onOpen={(kind) => open({ kind })} />}
              {!snap && !error && <p className="muted gl-more-loading">Reading what needs someone and what's feeding Omega Star…</p>}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function RailSkeleton() {
  return (
    <section className="card gl-hero" aria-busy="true" aria-label="Counting units">
      <p className="gl-lead muted">Counting units…</p>
      <ol className="gl-rail">
        {STAGES.map((s) => (
          <li key={s.id} className="gl-stage-wrap">
            <div className="gl-stage gl-stage-sk">
              <span className="os-sk" style={{ width: "40%", height: 22 }} />
              <span className="os-sk" style={{ width: "70%", height: 10 }} />
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

interface RailProps {
  units: Unit[];
  stage: Stage | null;
  onStage(s: Stage | null): void;
  unplacedOpen: boolean;
  onUnplaced(): void;
}

function Rail({ units: us, stage, onStage, unplacedOpen, onUnplaced }: RailProps) {
  const counts = stageCounts(us);
  const unplaced = us.filter((u) => u.unplaced).length;
  const total = Math.max(1, Object.values(counts).reduce((a, b) => a + b, 0));
  return (
    <section className="card gl-hero" aria-label="P3 lifecycle">
      <ol className="gl-rail">
        {STAGES.map((s, i) => {
          const pct = Math.round((counts[s.id] / total) * 100);
          return (
            <li key={s.id} className="gl-stage-wrap">
              {i > 0 && <ChevronRight className="gl-chev" size={16} aria-hidden />}
              <button
                className={`gl-stage${stage === s.id ? " on" : ""}${counts[s.id] === 0 ? " none" : ""}`}
                aria-pressed={stage === s.id}
                aria-label={`${s.label}: ${counts[s.id]} units, ${pct}% of all, ${s.hint}`}
                onClick={() => onStage(s.id)}
                title={`${s.label}: ${s.hint}. Click for the units.`}
              >
                <span className="gl-stage-n">{counts[s.id].toLocaleString("en-US")}</span>
                <span className="gl-stage-label">{s.label}</span>
                <span className="gl-stage-hint">{s.hint}</span>
                <span className="gl-stage-bar" aria-hidden>
                  <i style={{ width: `${pct}%` }} />
                </span>
              </button>
            </li>
          );
        })}
      </ol>
      {unplaced > 0 && (
        <p className="gl-datacheck">
          <span>
            <b>{plural(unplaced, "unit")}</b> {unplaced === 1 ? "is" : "are"} {UNPLACED.hint}, so {unplaced === 1 ? "it isn't" : "they aren't"} counted on site.
          </span>
          <button type="button" className="btn ghost gl-datacheck-go" aria-pressed={unplacedOpen} onClick={onUnplaced}>
            {unplacedOpen ? "Hide them" : "See them"}
          </button>
        </p>
      )}
    </section>
  );
}

/** A stage's units, grouped by site (largest first; "Site not recorded" last), two columns of names. */
function StageUnits({ stage, units: us, onOpen, onUnit }: { stage: Stage | "unplaced"; units: Unit[]; onOpen?(): void; onUnit(u: Unit): void }) {
  const s = stage === "unplaced" ? UNPLACED : STAGES.find((x) => x.id === stage)!;
  const groups = useMemo(() => {
    const by = new Map<string, { name: string; sim: boolean; units: Unit[] }>();
    for (const u of us) {
      const key = u.site?.id ?? "";
      const g = by.get(key) ?? { name: u.site ? siteName(u.site) : stage === "procure" || stage === "build" || stage === "ship" ? "Not at a site yet" : "Site not recorded", sim: false, units: [] };
      g.units.push(u);
      g.sim ||= u.simulated;
      by.set(key, g);
    }
    for (const g of by.values()) g.units.sort((a, b) => a.serial.localeCompare(b.serial, undefined, { numeric: true }));
    return [...by.entries()].sort(([ka, a], [kb, b]) => Number(!ka) - Number(!kb) || b.units.length - a.units.length);
  }, [us, stage]);
  const page = stage === "unplaced" ? null : stagePage(stage);
  return (
    <section className="card gl-units" aria-label={`${s.label} units`}>
      <div className="gl-units-head">
        <h2>
          {plural(us.length, "unit")} <span className="muted">· {s.label}: {s.hint}</span>
        </h2>
        {page && onOpen && (
          <button className="btn ghost" onClick={onOpen}>
            Open {PAGE_TITLE[page]} <ArrowRight size={13} />
          </button>
        )}
      </div>
      {us.length === 0 ? (
        <p className="muted">No units at this stage.</p>
      ) : (
        <div className="gl-groups">
          {groups.map(([key, g]) => (
            <div key={key || "none"} className="gl-group">
              <h3>
                {g.name} <span className="muted">· {g.units.length}</span>
              </h3>
              <ul className="gl-unit-list">
                {g.units.slice(0, 40).map((u) => (
                  <li key={u.id}>
                    <button className="gl-unit" onClick={() => onUnit(u)} title={`Open ${u.name} (${u.serial})`}>
                      <span className="gl-unit-name">{u.name}</span>
                      {u.simulated && <SimBadge compact scenario={u.scenario} />}
                    </button>
                  </li>
                ))}
                {g.units.length > 40 && <li className="muted">and {g.units.length - 40} more</li>}
              </ul>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function Feeds({ feeds, now, onOpen }: { feeds: ReturnType<typeof feedStats>; now: number; onOpen(kind: string): void }) {
  const awake = feeds.rows.filter((r) => r.health !== "quiet");
  const quiet = feeds.rows.filter((r) => r.health === "quiet");
  return (
    <section className="card gl-feeds" aria-labelledby="gl-feeds-h">
      <h2 id="gl-feeds-h">What's feeding Omega Star</h2>
      {awake.length === 0 ? (
        <p className="muted gl-others">No workstream has written in the last 2 hours.</p>
      ) : (
        <table className="table gl-feed-table">
          <thead>
            <tr>
              <th>Workstream</th>
              <th className="num">Changes, last hour</th>
              <th>Last change</th>
              <th aria-label="Page" />
            </tr>
          </thead>
          <tbody>
            {awake.map((r) => (
              <tr key={r.id}>
                <td>
                  <span className="gl-feed-name">
                    <i className="gl-dot" data-h={r.health} title={r.health === "active" ? "Active: wrote in the last 15 min" : "Idle: wrote in the last 2 h"} />
                    {r.name}
                  </span>
                  <span className="gl-feed-what">{r.writes}</span>
                </td>
                <td className="num">
                  {r.lastHour.toLocaleString("en-US")}
                  {feeds.truncated && r.lastHour > 0 ? "+" : ""}
                </td>
                <td>{ago(r.lastAt, now)}</td>
                <td className="gl-c-see">
                  <button className="btn ghost gl-see-btn" onClick={() => onOpen(r.page)}>
                    Open <ArrowRight size={13} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {quiet.length > 0 && (
        <p className="gl-others muted">
          Quiet for 2 h or more:{" "}
          {quiet.map((r, i) => (
            <span key={r.id}>
              {i > 0 && ", "}
              <button className="gl-inline" onClick={() => onOpen(r.page)} title={r.writes}>
                {r.name}
              </button>
              {r.lastAt !== null && ` (${ago(r.lastAt, now)})`}
            </span>
          ))}
          .
        </p>
      )}
      {feeds.others.length > 0 && <p className="gl-others muted">Also writing: {feeds.others.map((o) => `${o.name} (${o.lastHour.toLocaleString("en-US")} ${o.lastHour === 1 ? "change" : "changes"} in the last hour)`).join(", ")}.</p>}
      {feeds.truncated && <p className="gl-others muted">The log moved faster than this page reads: counts with + are at least that many.</p>}
    </section>
  );
}

/** One line per site EMS this window reaches; the ones it can't reach, folded into one line. */
function SiteStrip({
  sites,
  links,
  known,
  onUnit,
}: {
  sites: { live: (SiteLive | { site: string; error: string })[]; reachable: string[] };
  links: RawEmsLink[];
  known: GlanceSnapshot["sites"];
  onUnit(system: string, ems: string): void;
}) {
  const away = unreachableLinks(links, sites.reachable, known);
  if (!sites.live.length && !away.length) return null;
  const awayUnits = away.reduce((n, a) => n + a.units, 0);
  return (
    <section className="card gl-sites" aria-labelledby="gl-sites-h">
      <h2 id="gl-sites-h">Live from sites</h2>
      {sites.live.length > 0 && (
        <ul>
          {sites.live.map((s) =>
            "error" in s ? (
              <li key={s.site}>
                <span className="gl-site-id">{emsSiteName(s.site, known)}</span>
                <span className="muted">didn't answer: {s.error}</span>
              </li>
            ) : (
              <li key={s.site}>
                <span className="gl-site-id">{emsSiteName(s.site, known)}</span>
                <span>{siteLiveLine(s)}</span>
                {(s.phrase ?? s.headline) && (
                  <span className="gl-site-policy" title={s.headline ?? undefined}>
                    Policy: {s.phrase ?? s.headline}
                  </span>
                )}
                {s.systems.length > 0 && (
                  <span className="gl-site-units">
                    {s.systems.map((id) => (
                      <button key={id} className="gl-chip" onClick={() => onUnit(id, s.site)} title={`Open ${id}`}>
                        {unitName(id.replace(/^p3-/i, ""))}
                      </button>
                    ))}
                  </span>
                )}
              </li>
            ),
          )}
        </ul>
      )}
      {away.length > 0 && (
        <details className="gl-away">
          <summary className="muted">
            {plural(away.length, "site EMS", "site EMSs")} {away.length === 1 ? "isn't" : "aren't"} reachable from this computer ({plural(awayUnits, "unit")} linked)
          </summary>
          <ul>
            {away.map((a) => (
              <li key={a.site} className="muted">
                {a.units === 1 ? "1 unit links" : `${a.units.toLocaleString("en-US")} units link`} to {a.name}{" "}
                <span className="gl-code" title="Site EMS id">
                  {a.site}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
