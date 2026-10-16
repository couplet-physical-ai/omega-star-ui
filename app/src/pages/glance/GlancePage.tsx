// At a glance: one page for how everything fits. The P3 lifecycle rail (click a stage for its
// units), what is feeding Omega Star right now, and at most three things that need someone. It
// reads Omegastar live only; signed out it says so and shows nothing else.

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, ChevronRight, Gauge, RefreshCw, RotateCcw, Settings2 } from "lucide-react";
import { useSettings } from "../../shell/agent/store";
import { asConnectError, reachableEmsSites, type ConnectError } from "../../omega/connect";
import { emsCall, siteLive, type SiteLive } from "../unit/data";
import { COMMISSIONING_TYPES, followTypes } from "../../omega/data/follow";
import { omegastarHost, omegastarReady, signInLine } from "../../omega/osRest";
import type { PageProps } from "../types";
import {
  STAGES,
  ago,
  attention,
  feedStats,
  lifecycleSentence,
  loadGlance,
  omegastarCall,
  plural,
  simLine,
  siteLiveLine,
  unreachableLinks,
  type RawEmsLink,
  stageCounts,
  units,
  type GlanceSnapshot,
  type Stage,
  type Unit,
} from "./data";
import "./glance.css";

const openSettings = (section = "connections") => dispatchEvent(new CustomEvent("omega:open-settings", { detail: { section } }));
const PAGE_TITLE: Record<string, string> = {
  "inventory.sheet": "Inventory",
  "deploy.sites": "Sites",
  "deploy.connections": "Wiring & cables",
  "ops.board": "O&M board",
  "deploy.commission": "Commission",
};
/** Where a stage's units are shown in full. */
const STAGE_PAGE: Record<Stage, string> = {
  procure: "inventory.sheet",
  build: "inventory.sheet",
  ship: "inventory.sheet",
  deploy: "deploy.sites",
  commission: "deploy.sites",
  operate: "deploy.sites",
};

export default function GlancePage({ tab, space, setParams, open, visible }: PageProps) {
  const [settings] = useSettings();
  const ready = omegastarReady(settings);
  const call = omegastarCall;
  const conn = `${ready}|${settings?.omegastar.url ?? ""}|${settings?.secrets.omegastarKey ?? false}|${settings?.secrets.omegastarToken ?? false}`;
  const [snap, setSnap] = useState<{ data: GlanceSnapshot; now: number } | null>(null);
  const [error, setError] = useState<ConnectError | null>(null);
  const [loading, setLoading] = useState(false);
  const [reloads, setReloads] = useState(0);
  const stage = (STAGES.find((s) => s.id === tab.page.params?.stage)?.id ?? null) as Stage | null;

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
    setLoading(true);
    loadGlance(call, now).then(
      (data) => alive && (setSnap({ data, now }), setError(null), setLoading(false)),
      (e) => alive && (setError(asConnectError(e)), setLoading(false)),
    );
    return () => {
      alive = false;
    };
  }, [call, ready, reloads, conn]);

  const us = useMemo(() => (snap ? units(snap.data) : []), [snap]);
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

  return (
    <div className="page gl">
      <div className="toolbar">
        <Gauge size={16} className="gl-ico" />
        <span className="title">At a glance</span>
        <div className="spacer" />
        {ready ? <span className="pill ok">Live · Omegastar {omegastarHost(settings)}</span> : <span className="pill warn">Needs Omegastar</span>}
        <button className="btn ghost" onClick={() => setReloads((n) => n + 1)} aria-label="Refresh">
          <RefreshCw className={loading ? "gl-spin" : undefined} /> Refresh
        </button>
      </div>
      <div className="gl-scroll">
        <div className="page-pad gl-pad">
          <div className="page-head">
            <div>
              <div className="eyebrow">{space.name}</div>
              <h1>At a glance</h1>
              <p className="sub">Where every P3 unit is, what is feeding Omega Star right now, and what needs someone.</p>
            </div>
          </div>

          {!ready && settings && (
            <div className="gl-error" role="status">
              <strong>Not connected to Omegastar</strong>
              <p>{signInLine(settings)}</p>
              <div className="gl-error-acts">
                <button className="btn" onClick={() => openSettings("account")}>
                  <Settings2 /> Sign in (Settings › Account)
                </button>
                <button className="btn ghost" onClick={() => openSettings()}>
                  Settings › Connections
                </button>
              </div>
            </div>
          )}

          {ready && error && (
            <div className="gl-error" role="alert">
              <strong>{error.message}</strong>
              {error.hint && <p>{error.hint}</p>}
              <div className="gl-error-acts">
                <button className="btn" onClick={() => setReloads((n) => n + 1)}>
                  <RotateCcw /> Retry
                </button>
                <button className="btn ghost" onClick={() => openSettings()}>
                  <Settings2 /> Settings › Connections
                </button>
              </div>
            </div>
          )}

          {!ready ? null : !snap ? (
            !error && <div className="card muted">Reading Omegastar…</div>
          ) : (
            <>
              <Rail units={us} stage={stage} onStage={(s) => setParams({ stage: stage === s ? "" : (s ?? "") })} />
              {stage && (
                <StageUnits
                  stage={stage}
                  units={us.filter((u) => u.stage === stage)}
                  onOpen={() => open({ kind: STAGE_PAGE[stage] })}
                  onUnit={(u) => open({ kind: "deploy.unit", params: { serial: u.serial } })}
                />
              )}
              {sites && <SiteStrip sites={sites} links={snap.data.emsLinks} onUnit={(system, ems) => open({ kind: "deploy.unit", params: { system, ems } })} />}
              {lines.length > 0 && (
                <section className="card gl-attn" aria-label="Needs attention">
                  <h2>Needs attention</h2>
                  <ul>
                    {lines.map((l) => (
                      <li key={l.id}>
                        <button className="gl-row-link" onClick={() => open({ kind: l.page, params: l.params })}>
                          <span className="gl-attn-text">
                            <b>{l.text}</b>
                            {l.detail && <span className="muted"> · {l.detail}</span>}
                          </span>
                          <span className="gl-see">
                            {PAGE_TITLE[l.page] ?? "Open"} <ArrowRight size={13} />
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {feeds && <Feeds feeds={feeds} now={snap.now} onOpen={(kind) => open({ kind })} />}
              {sim && <p className="gl-sim muted">{sim}</p>}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function Rail({ units: us, stage, onStage }: { units: Unit[]; stage: Stage | null; onStage(s: Stage | null): void }) {
  const counts = stageCounts(us);
  const max = Math.max(1, ...Object.values(counts));
  return (
    <section className="card gl-hero" aria-label="P3 lifecycle">
      <p className="gl-lead">{lifecycleSentence(us)}</p>
      <ol className="gl-rail">
        {STAGES.map((s, i) => (
          <li key={s.id} className="gl-stage-wrap">
            {i > 0 && <ChevronRight className="gl-chev" size={16} aria-hidden />}
            <button
              className={`gl-stage${stage === s.id ? " on" : ""}${counts[s.id] === 0 ? " none" : ""}`}
              aria-pressed={stage === s.id}
              onClick={() => onStage(s.id)}
              title={`${s.label}: ${s.hint}`}
            >
              <span className="gl-stage-n">{counts[s.id].toLocaleString("en-US")}</span>
              <span className="gl-stage-label">{s.label}</span>
              <span className="gl-stage-bar" aria-hidden>
                <i style={{ width: `${(counts[s.id] / max) * 100}%` }} />
              </span>
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}

function StageUnits({ stage, units: us, onOpen, onUnit }: { stage: Stage; units: Unit[]; onOpen(): void; onUnit(u: Unit): void }) {
  const s = STAGES.find((x) => x.id === stage)!;
  const shown = [...us].sort((a, b) => a.serial.localeCompare(b.serial, undefined, { numeric: true })).slice(0, 60);
  return (
    <section className="card gl-units" aria-label={`${s.label} units`}>
      <div className="gl-units-head">
        <h2>
          {s.label} <span className="muted">· {s.hint}</span>
        </h2>
        <button className="btn ghost" onClick={onOpen}>
          Open {PAGE_TITLE[STAGE_PAGE[stage]]} <ArrowRight size={13} />
        </button>
      </div>
      {us.length === 0 ? (
        <p className="muted">No units at this stage.</p>
      ) : (
        <ul className="gl-unit-list">
          {shown.map((u) => (
            <li key={u.id}>
              <button className="gl-unit" onClick={() => onUnit(u)} title={`Open unit ${u.serial}`}>
                <span className="gl-unit-serial">{u.serial}</span>
                <span className="muted">{u.site ? u.site.name : "no site yet"}</span>
              </button>
            </li>
          ))}
          {us.length > shown.length && <li className="muted">and {us.length - shown.length} more</li>}
        </ul>
      )}
    </section>
  );
}

function Feeds({ feeds, now, onOpen }: { feeds: ReturnType<typeof feedStats>; now: number; onOpen(kind: string): void }) {
  return (
    <section className="card gl-feeds" aria-label="What feeds Omega Star">
      <h2>What feeds Omega Star</h2>
      <table className="table gl-feed-table">
        <thead>
          <tr>
            <th>Workstream</th>
            <th className="num">Writes, last hour</th>
            <th>Last write</th>
            <th aria-label="Page" />
          </tr>
        </thead>
        <tbody>
          {feeds.rows.map((r) => (
            <tr key={r.id}>
              <td>
                <span className="gl-feed-name">
                  <i
                    className="gl-dot"
                    data-h={r.health}
                    title={
                      r.health === "active"
                        ? "Active: wrote in the last 15 min"
                        : r.health === "idle"
                          ? "Idle: wrote in the last 2 h"
                          : "Quiet: nothing in the last 2 h"
                    }
                  />
                  {r.name}
                </span>
                <span className="gl-feed-what">{r.writes}</span>
              </td>
              <td className="num">
                {r.lastHour.toLocaleString("en-US")}
                {feeds.truncated && r.lastHour > 0 ? "+" : ""}
              </td>
              <td className={r.lastAt === null ? "muted" : undefined}>{ago(r.lastAt, now)}</td>
              <td className="gl-c-see">
                <button className="btn ghost gl-see-btn" onClick={() => onOpen(r.page)}>
                  See it <ArrowRight size={13} />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {feeds.others.length > 0 && <p className="gl-others muted">Also writing: {feeds.others.map((o) => `${o.name} (${o.lastHour})`).join(", ")}.</p>}
      {feeds.truncated && <p className="gl-others muted">The log moved faster than this page reads: counts with + are at least that many.</p>}
    </section>
  );
}

/** One line per site EMS this window reaches: units online, power, battery and the controller's policy in its own words. */
function SiteStrip({
  sites,
  links,
  onUnit,
}: {
  sites: { live: (SiteLive | { site: string; error: string })[]; reachable: string[] };
  links: RawEmsLink[];
  onUnit(system: string, ems: string): void;
}) {
  const away = unreachableLinks(links, sites.reachable);
  if (!sites.live.length && !away.length) return null;
  return (
    <section className="card gl-sites" aria-label="Site live">
      <h2>Site live</h2>
      <ul>
        {sites.live.map((s) =>
          "error" in s ? (
            <li key={s.site}>
              <span className="gl-site-id">{s.site}</span>
              <span className="muted">didn't answer: {s.error}</span>
            </li>
          ) : (
            <li key={s.site}>
              <span className="gl-site-id">{s.site}</span>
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
                      {id.replace(/^p3-/, "")}
                    </button>
                  ))}
                </span>
              )}
            </li>
          ),
        )}
      </ul>
      {away.map((a) => (
        <p key={a.site} className="gl-others muted">
          {plural(a.units, "unit")} link to {a.site}, which has no controller reachable from here.
        </p>
      ))}
    </section>
  );
}
