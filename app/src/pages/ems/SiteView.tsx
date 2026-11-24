// One EMS site, light: why its health is what it is, the last hour (two SOCs, power), fault codes (since when),
// recent alarms, systems, SLA standing and the last 24 hours. Read-only; the site's own cloud-EMS console is one link away.

import { useEffect, useState, type ReactNode } from "react";
import { ArrowLeft, ExternalLink, Zap } from "lucide-react";
import { useTable, type OsError } from "../../omega/data";
import type { LayoutNode } from "../../platform/layout/types";
import { SectionList, titleOf } from "../../platform/sections";
import { openOutside } from "../../shell/external";
import { PageHeader, Section } from "../../ui/flow";
import type { PageProps } from "../types";
import { problemOf, useEmsFleet, useEmsSite } from "./data";
import {
  ageText, alarmState, consoleUrl, coverageText, DASH, healthWord, heartbeatLate, hourText, kindWord, kwText, raisedTitle, recentAlarms, severityTone, severityWord,
  sinceText, siteMinutesWord, slaFigure, siteStatus, slaValue, slaWord, socPair, sortFaults, splitSystems, statusWord, systemsText,
  type EmsAlarm, type EmsFaultCode, type EmsPeriod, type EmsSite, type EmsSiteDetail, type EmsSystem,
} from "./model";
import { DayCharts, FactGrid, Freshness, Quiet, Since, State, useNow, Warn } from "./parts";

const SITE = { view: "site" };

interface Props {
  id: string;
  visible: boolean;
  setTitle(t: string): void;
  back(): void;
  open: PageProps["open"];
}

/** The Omegastar site that carries this cloud-EMS id, as a link to its record. */
interface OsSite {
  id: string;
  name: string;
}

export function SiteView({ id, visible, setTitle, back, open }: Props) {
  const q = useEmsSite(id, visible);
  const fleet = useEmsFleet(visible);
  const now = useNow(visible);
  const mirrored = useTable("sites").find((s) => s.ems_site_id === id);
  const osSite: OsSite | null = mirrored ? { id: mirrored.id, name: mirrored.name } : null;
  const openSite = (s: OsSite) => open({ kind: "os.entity", params: { type: "site", id: s.id } });
  const site = q.data?.site ?? fleet.data?.sites.find((s) => s.site_id === id) ?? null;
  const name = site?.name ?? "";
  useEffect(() => {
    setTitle(name ? `EMS · ${name}` : "EMS");
  }, [name, setTitle]);
  const header = <SiteHeader site={site} id={id} back={back} />;
  if (!q.data) return <>{header}<NoSite error={q.error} back={back} /></>;
  return (
    <>
      {header}
      <Standing site={q.data.site} now={now} placeholders={splitSystems(q.data.systems ?? []).placeholders.length} />
      <Freshness sources={q.data.sources} error={q.error} now={now} />
      <SectionList address="page:ops.ems" ctx={SITE} render={sections(q.data, now, osSite, openSite)} />
    </>
  );
}

function SiteHeader({ site, id, back }: { site: EmsSite | null; id: string; back(): void }) {
  return (
    <PageHeader
      title={site?.name ?? id}
      icon={<Zap size={18} aria-hidden />}
      tip={`Cloud-EMS site ${id}. Read through Omegastar's EMS gateway; commands stay in the EMS.`}
      actions={
        <>
          <button type="button" className="btn ghost" onClick={back}>
            <ArrowLeft /> All sites
          </button>
          <button type="button" className="btn ghost" onClick={() => openOutside(consoleUrl(id))} title={consoleUrl(id)}>
            <ExternalLink /> Cloud EMS ↗
          </button>
        </>
      }
    />
  );
}

function NoSite({ error, back }: { error: OsError | null; back(): void }) {
  const problem = problemOf(error, "site");
  if (problem === "not-configured") return <Quiet title="EMS gateway not configured">This Omegastar has no cloud-EMS reader set up yet.</Quiet>;
  if (problem === "not-found" || problem === "no-gateway")
    return (
      <Quiet title="Not a cloud-EMS site">
        Cloud-EMS doesn't know this site.{" "}
        <button type="button" className="btn ghost" onClick={back}>
          Back to all sites
        </button>
      </Quiet>
    );
  if (problem === "failed")
    return (
      <p className="ems-fresh">
        <Warn>Couldn't read this site: {error?.message}. Omega Star asks again every 30 s.</Warn>
      </p>
    );
  return <Quiet>Loading the site…</Quiet>;
}

/** Health, status and liveness on one line, then why (cloud-EMS's own reasons). */
function Standing({ site, now, placeholders }: { site: EmsSite; now: number; placeholders: number }) {
  const h = healthWord(site.health);
  const late = heartbeatLate(site.heartbeat_age_s);
  const st = siteStatus(site);
  const sys = systemsText(site.systems, placeholders);
  return (
    <div className="ems-standing" aria-label="Standing">
      <p className="ems-standing-line">
        <State tone={h.tone} title={h.meaning}>
          {h.word}
        </State>
        <span className={st.stale ? "t-warn" : undefined} title={st.title}>
          {st.word}
        </span>
        <span className={late ? "t-warn" : undefined} title="Time since the last heartbeat: liveness, not telemetry">
          Heartbeat {site.heartbeat_age_s === null ? "never received" : `${ageText(site.heartbeat_age_s)} ago`}
        </span>
        {sys && <span>{sys}</span>}
        {site.power && <span className="muted">Last metered hour {hourText(site.power.hour, now)}</span>}
      </p>
      {site.reasons.length > 0 && (
        <ul className="ems-reasons" aria-label="Why">
          {site.reasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---------- sections (layout order: catalog/layout/ops.ems.json) ----------

const sec = (n: LayoutNode, fallback: string, body: ReactNode, count?: number) => (
  <Section key={n.id} id={`ems-${n.id}`} title={titleOf(n, fallback)} count={count}>
    {body}
  </Section>
);

function sections(d: EmsSiteDetail, now: number, osSite: OsSite | null, openSite: (s: OsSite) => void): Record<string, (n: LayoutNode) => ReactNode> {
  const s = d.site;
  return {
    now: (n) => sec(n, "Last hour", <LastHour site={s} now={now} />),
    faults: (n) => sec(n, "Fault codes", <Faults site={s} now={now} />, s.faults.length),
    alarms: (n) => sec(n, "Recent alarms", <Alarms d={d} now={now} />, d.alarms?.length || undefined),
    systems: (n) => sec(n, "Systems", <Systems d={d} now={now} />, d.systems ? splitSystems(d.systems).real.length : undefined),
    sla: (n) => sec(n, "SLA", <Sla site={s} period={d.sla_period} />),
    recent: (n) => sec(n, "Last 24 hours", d.recent.length ? <DayCharts rs={d.recent} ratedKw={s.power_source.rated_kw} now={now} /> : <Quiet>No metered hours in the last 24 hours (a heartbeat-only site sends none).</Quiet>),
    about: (n) => sec(n, "Site", <About site={s} osSite={osSite} openSite={openSite} />),
  };
}

function LastHour({ site, now }: { site: EmsSite; now: number }) {
  const p = site.power;
  if (!p) return <Quiet>This site sends heartbeats only: no metered power or state of charge. Shown as — everywhere.</Quiet>;
  const soc = socPair(p);
  return (
    <>
      <p className="ems-lede">
        Hourly means for the hour starting {hourText(p.hour, now)} ({coverageText(p.minutes)} metered).
      </p>
      <FactGrid
        label="Last hour figures"
        facts={[
          { label: "Thermal SOC (TES)", value: soc.thermal, title: "The P3s' thermal beds" },
          { label: "Electrical SOC (BESS)", value: soc.electrical, title: "The battery" },
          { label: "Delivered", value: kwText(p.delivered_kw) },
          { label: "Available", value: kwText(p.available_kw) },
          { label: "Load", value: kwText(p.load_kw) },
          { label: "Setpoint", value: kwText(p.setpoint_kw) },
        ]}
      />
    </>
  );
}

function Faults({ site, now }: { site: EmsSite; now: number }) {
  if (!site.faults.length) return <Quiet>No active fault codes in the last heartbeat.</Quiet>;
  const since = site.faults.some((f) => sinceText(f.raised_at, now));
  return (
    <>
      <div className="ems-wrap">
        <table className="table ems-table">
          <thead>
            <tr>
              <th scope="col">Code</th>
              <th scope="col">Severity</th>
              {since && (
                <th scope="col" title="When the code was first raised on these systems (cloud-EMS alarm events), your clock">
                  Active
                </th>
              )}
              <th scope="col">Kind</th>
              <th scope="col" className="num">Systems</th>
              <th scope="col">System ids</th>
            </tr>
          </thead>
          <tbody>{sortFaults(site.faults).map((f) => faultRow(f, since, now))}</tbody>
        </table>
      </div>
      {site.faults_truncated && <p className="ems-note">The site dropped some codes to keep its heartbeat small; the console has them all.</p>}
    </>
  );
}

const faultRow = (f: EmsFaultCode, since: boolean, now: number) => (
  <tr key={`${f.kind}:${f.code}`}>
    <td className={`mono t-${severityTone(f.severity)}`}>{f.code}</td>
    <td>
      <State tone={severityTone(f.severity)}>{severityWord(f.severity)}</State>
    </td>
    {since && (
      <td>
        <Since at={f.raised_at} now={now} source={f.raised_source} />
      </td>
    )}
    <td>{kindWord(f.kind)}</td>
    <td className="num">
      {f.systems} of {f.of}
    </td>
    <td className="mono muted ems-ids">{f.system_ids.join(", ") || DASH}</td>
  </tr>
);

/** The site's newest alarms over the last 7 days (the gateway sends 10): an overview; the gateway's alarm events have the rest. */
function Alarms({ d, now }: { d: EmsSiteDetail; now: number }) {
  if (!d.alarms) {
    const why = d.alarms_freshness?.error ?? (d.alarms === undefined ? "This Omegastar's EMS gateway doesn't read alarm events yet." : undefined);
    return <Quiet tip={why}>Alarm history isn't available right now.</Quiet>;
  }
  if (!d.alarms.length) return <Quiet>No alarms in the last 7 days.</Quiet>;
  return (
    <>
      <div className="ems-wrap">
        <table className="table ems-table" aria-label="Recent alarms">
          <thead>
            <tr>
              <th scope="col">Code</th>
              <th scope="col">System</th>
              <th scope="col">Raised</th>
              <th scope="col">State</th>
            </tr>
          </thead>
          <tbody>{recentAlarms(d.alarms).map((a) => alarmRow(a, now))}</tbody>
        </table>
      </div>
      <p className="ems-note">Newest first, last 7 days, on your clock. The full history is in the EMS gateway's alarm events.</p>
    </>
  );
}

const alarmRow = (a: EmsAlarm, now: number) => {
  const st = alarmState(a);
  return (
    <tr key={a.alarm_id}>
      <td>
        <span className="ems-code mono" title={severityWord(a.severity)}>
          <span className={`ems-dot t-${severityTone(a.severity)}`} aria-hidden />
          {a.code}
        </span>
      </td>
      <td>
        <span className="mono">{a.system_id}</span>
        {a.system_kind && <span className="ems-aside">{kindWord(a.system_kind)}</span>}
      </td>
      <td title={raisedTitle(a.raised_at, a.source, a.raised_after)}>
        {hourText(a.raised_at, now) || DASH}
      </td>
      <td className={`t-${st.tone}`} title={st.title}>
        {st.word}
      </td>
    </tr>
  );
};

function Systems({ d, now }: { d: EmsSiteDetail; now: number }) {
  if (d.systems === null) return <Warn>Couldn't read the systems: {d.systems_freshness.error ?? "cloud-EMS didn't answer"}.</Warn>;
  if (!d.systems.length) return <Quiet>Cloud-EMS doesn't poll this site's systems (excluded, or no console tunnel). The heartbeat's fault codes still apply.</Quiet>;
  return <SystemsTable systems={d.systems} now={now} />;
}

/** Real systems first; the kind-less offline placeholders fold into one row that opens them. */
function SystemsTable({ systems, now }: { systems: EmsSystem[]; now: number }) {
  const [shown, setShown] = useState(false);
  const { real, placeholders } = splitSystems(systems);
  const n = placeholders.length;
  return (
    <div className="ems-wrap">
      <table className="table ems-table">
        <thead>
          <tr>
            <th scope="col">System</th>
            <th scope="col">Kind</th>
            <th scope="col">Status</th>
            <th scope="col">Fault</th>
            <th scope="col" className="num">Last reading</th>
          </tr>
        </thead>
        <tbody>
          {real.map((s) => systemRow(s, now))}
          {n > 0 && (
            <tr className="ems-fold">
              <td colSpan={5}>
                <button type="button" className="ems-fold-btn" aria-expanded={shown} onClick={() => setShown(!shown)}>
                  {shown ? "Hide" : "Show"} {n} offline placeholder {n === 1 ? "system" : "systems"}
                </button>
                <span className="ems-sub">No kind and not reporting: cloud-EMS polls them, the site's heartbeat doesn't count them.</span>
              </td>
            </tr>
          )}
          {shown && placeholders.map((s) => systemRow(s, now))}
        </tbody>
      </table>
    </div>
  );
}

const systemRow = (s: EmsSystem, now: number) => (
  <tr key={s.system_id}>
    <td className="ems-site">
      <span className="ems-strong">{s.name}</span>
      <span className="ems-sub mono">{s.system_id}</span>
    </td>
    <td>{kindWord(s.kind)}</td>
    <td>
      <State tone={s.online ? "plain" : "warn"} dot={!s.online}>
        {s.online ? statusWord(s.status) : `Offline${s.status && s.status !== "offline" ? ` (${statusWord(s.status)})` : ""}`}
      </State>
    </td>
    <td>
      {s.fault_active ? <span className={`mono t-${severityTone(s.severity)}`}>{s.fault_code ?? "Fault"}</span> : <span className="t-muted">None</span>}
      {s.fault_active && <Since at={s.fault_raised_at} now={now} />}
      {s.fault_active && s.message && <span className="ems-sub">{s.message}</span>}
    </td>
    <td className="num">{ageText(s.age_s)}</td>
  </tr>
);

function Sla({ site, period }: { site: EmsSite; period: EmsPeriod | null }) {
  const s = site.sla;
  if (!s) return <Quiet>Cloud-EMS's SLA report couldn't be read for this site.</Quiet>;
  const w = slaWord(s);
  return (
    <FactGrid
      label="SLA standing"
      facts={[
        { label: "Standing", value: <State tone={w.tone}>{w.word}</State> },
        { label: "Period", value: period?.label ?? "" },
        { label: s.headline ?? "Headline", value: slaFigure(s).replace(s.headline ? `${s.headline} ` : "", "") },
        { label: "Objectives met", value: `${s.objectives_met} of ${s.objectives_total}` },
        { label: "Open incidents", value: String(s.open_incidents) },
        { label: "Period measured", value: slaValue(s.measured_pct, "pct") },
        { label: "Site minutes", value: siteMinutesWord(s.site_minutes) },
      ]}
    />
  );
}

function About({ site, osSite, openSite }: { site: EmsSite; osSite: OsSite | null; openSite(s: OsSite): void }) {
  const at = site.latitude !== null && site.longitude !== null ? `${site.latitude.toFixed(4)}, ${site.longitude.toFixed(4)}` : "";
  const src = site.power_source;
  return (
    <FactGrid
      label="Site facts"
      facts={[
        { label: "Cloud-EMS id", value: <span className="mono">{site.site_id}</span> },
        {
          label: "In Omegastar",
          value: osSite ? (
            <button type="button" className="ems-link" onClick={() => openSite(osSite)}>
              {osSite.name}
            </button>
          ) : (
            "No Omegastar site carries this id"
          ),
        },
        { label: "Location", value: site.location ?? "" },
        { label: "Coordinates", value: at },
        { label: "Time zone", value: site.timezone ?? "" },
        { label: "Controller", value: site.controller_version ?? "" },
        { label: "Rated", value: src.rated_kw === null ? "" : kwText(src.rated_kw) },
        { label: "Contracted", value: src.contracted_kw === null ? "" : kwText(src.contracted_kw) },
        { label: "Power numbers from", value: src.source === "site" ? "Metered SLA minutes" : src.source === "telemetry" ? "Telemetry" : "None (heartbeat only)" },
      ]}
    />
  );
}
