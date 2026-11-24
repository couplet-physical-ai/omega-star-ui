// Operations › EMS: the fleet as Omegastar's EMS gateway reads it from cloud-EMS. An overview: nothing here acts
// on a site. Worst health first; a row opens the site (param site), the counts filter by health (param health).

import { useEffect, useMemo } from "react";
import { Globe, Zap } from "lucide-react";
import type { OsError } from "../../omega/data";
import type { LayoutNode } from "../../platform/layout/types";
import { SectionList } from "../../platform/sections";
import { SignInGate } from "../../shell/SignInGate";
import { FlowPage, PageHeader } from "../../ui/flow";
import type { PageProps } from "../types";
import { problemOf, useEmsFleet } from "./data";
import {
  ageText, faultSummary, filterSites, HEALTHS, healthWord, heartbeatLate, hourText, kwText, slaFigure, slaWord, socPair, siteStatus, sortSites,
  type EmsFleet, type EmsSite, type Health,
} from "./model";
import { Freshness, Quiet, Since, State, useNow, Warn } from "./parts";
import { SiteView } from "./SiteView";
import "./ems.css";

type Open = PageProps["open"];

const FLEET = { view: "fleet" };
const TIP =
  "Every cloud-EMS site, read live through Omegastar's EMS gateway and refreshed every 30 s while shown. SOC and power are hourly means of each site's metered minutes; heartbeat age is liveness only. Read-only: commands stay in the EMS.";

export default function EmsPage({ tab, setParams, setTitle, open, visible }: PageProps) {
  const p = tab.page.params ?? {};
  const site = p.site ?? "";
  useEffect(() => {
    if (!site) setTitle("EMS");
  }, [site, setTitle]);
  return (
    <SignInGate
      skeleton={
        <FlowPage className="ems" width="wide">
          <Quiet>Loading the EMS fleet…</Quiet>
        </FlowPage>
      }
    >
      <FlowPage className="ems" width="wide">
        {site ? (
          <SiteView id={site} visible={visible} setTitle={setTitle} back={() => setParams({ site: "" })} open={open} />
        ) : (
          <Fleet health={p.health ?? ""} visible={visible} open={open} pick={(id) => setParams({ site: id })} setHealth={(h) => setParams({ health: h })} />
        )}
      </FlowPage>
    </SignInGate>
  );
}

// ---------- the fleet ----------

interface FleetProps {
  health: string;
  visible: boolean;
  open: Open;
  pick(id: string): void;
  setHealth(h: string): void;
}

function Fleet({ health, visible, open, pick, setHealth }: FleetProps) {
  const q = useEmsFleet(visible);
  const now = useNow(visible);
  const header = (
    <PageHeader
      title="EMS"
      icon={<Zap size={18} aria-hidden />}
      tip={TIP}
      actions={
        <button type="button" className="btn ghost" onClick={() => open({ kind: "emu.global" })}>
          <Globe /> Fleet in 3D
        </button>
      }
    />
  );
  if (!q.data) return <>{header}<NoFleet error={q.error} /></>;
  return (
    <>
      {header}
      <FleetLine fleet={q.data} health={health} setHealth={setHealth} error={q.error} now={now} />
      <SectionList address="page:ops.ems" ctx={FLEET} render={{ sites: (n) => <SitesTable node={n} sites={q.data!.sites} health={health} now={now} pick={pick} /> }} />
    </>
  );
}

/** No answer yet: loading, the gateway switched off (calm), or the read failed. */
function NoFleet({ error }: { error: OsError | null }) {
  const problem = problemOf(error, "fleet");
  if (problem === "not-configured")
    return (
      <Quiet title="EMS gateway not configured">
        This Omegastar has no cloud-EMS reader set up yet, so there is nothing to show. The sites themselves are unaffected.
      </Quiet>
    );
  if (problem === "no-gateway") return <Quiet title="No EMS gateway on this server">This Omegastar doesn't serve /ems yet. Update the server to see the fleet here.</Quiet>;
  if (problem === "failed")
    return (
      <p className="ems-fresh">
        <Warn>Couldn't read the EMS fleet: {error?.message}. Omega Star asks again every 30 s.</Warn>
      </p>
    );
  return <Quiet>Loading the EMS fleet…</Quiet>;
}

const COUNT_TONE: Record<Health, "ok" | "warn" | "bad" | "muted"> = { green: "ok", amber: "warn", red: "bad", unknown: "muted" };

/** Counts by health (each filters the table), the SLA period, and how fresh the answer is. */
function FleetLine({ fleet, health, setHealth, error, now }: { fleet: EmsFleet; health: string; setHealth(h: string): void; error: OsError | null; now: number }) {
  const total = fleet.sites.length;
  const shown = HEALTHS.filter((h) => fleet.counts[h] > 0 || h === health);
  return (
    <div className="ems-line">
      <div className="ems-counts" role="group" aria-label="Sites by health">
        <button type="button" className="ems-count" aria-pressed={!health} onClick={() => setHealth("")}>
          <b>{total}</b> {total === 1 ? "site" : "sites"}
        </button>
        {shown.map((h) => (
          <button key={h} type="button" className="ems-count" aria-pressed={health === h} onClick={() => setHealth(health === h ? "" : h)} title={healthWord(h).meaning}>
            <State tone={COUNT_TONE[h]}>
              <b>{fleet.counts[h]}</b> {h}
            </State>
          </button>
        ))}
        {fleet.sla_period && <span className="ems-period">SLA period: {fleet.sla_period.label}</span>}
      </div>
      <Freshness sources={fleet.sources} error={error} now={now} />
    </div>
  );
}

// ---------- the table ----------

function SitesTable({ node, sites, health, now, pick }: { node: LayoutNode; sites: EmsSite[]; health: string; now: number; pick(id: string): void }) {
  const rows = useMemo(() => filterSites(sortSites(sites), health), [sites, health]);
  if (!sites.length) return <Quiet>Cloud-EMS lists no sites yet.</Quiet>;
  if (!rows.length) return <Quiet>No {health} sites right now.</Quiet>;
  return (
    <section className="ems-sites" aria-label={node.title ?? "Sites"}>
      <div className="ems-wrap">
        <table className="table ems-table ems-fleet">
          <thead>
            <tr>
              <th scope="col">Site</th>
              <th scope="col">Health</th>
              <th scope="col">Status</th>
              <th scope="col" className="num" title="Thermal state of charge: the P3s' TES beds, hourly mean">Thermal SOC</th>
              <th scope="col" className="num" title="Electrical state of charge: the BESS, hourly mean">Electrical SOC</th>
              <th scope="col" className="num" title="Delivered power, hourly mean of the latest hour with metered minutes">Power (last hour)</th>
              <th scope="col">Faults</th>
              <th scope="col">SLA</th>
              <th scope="col" className="num" title="Time since the last heartbeat: liveness, not telemetry">Heartbeat</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((s) => (
              <SiteRow key={s.site_id} s={s} now={now} pick={pick} />
            ))}
          </tbody>
        </table>
      </div>
      <p className="ems-note">SOC and power are hourly means of each site's metered minutes (— = not reported; heartbeat-only sites send none). Thermal and electrical SOC are separate stores.</p>
    </section>
  );
}

function SiteRow({ s, now, pick }: { s: EmsSite; now: number; pick(id: string): void }) {
  const h = healthWord(s.health);
  const soc = socPair(s.power);
  const f = faultSummary(s);
  const sla = slaWord(s.sla);
  const late = heartbeatLate(s.heartbeat_age_s);
  const st = siteStatus(s);
  return (
    <tr className="ems-row" onClick={() => pick(s.site_id)}>
      <td className="ems-site">
        <button type="button" className="ems-site-name" onClick={(e) => (e.stopPropagation(), pick(s.site_id))} aria-label={`${s.name}: open site`}>
          {s.name}
        </button>
        <span className="ems-sub">{s.location || s.site_id}</span>
      </td>
      <td>
        <State tone={h.tone} title={s.reasons.join("; ") || h.meaning}>
          {h.word}
        </State>
      </td>
      <td className={st.stale ? "t-warn" : undefined} title={st.title}>
        {st.word}
      </td>
      <td className="num">{soc.thermal}</td>
      <td className="num">{soc.electrical}</td>
      <td className="num" title={s.power ? `Hour starting ${hourText(s.power.hour, now)}, ${s.power.minutes} of 60 min metered` : "Heartbeat only: no metered minutes"}>
        {kwText(s.power?.delivered_kw)}
        {s.power && <span className="ems-sub">at {hourText(s.power.hour, now)}</span>}
      </td>
      <td>
        <span className={f.worst ? undefined : "t-muted"}>{f.count}</span>
        {f.worst && (
          <span className="ems-sub">
            <span className={`mono t-${f.tone}`}>{f.worst}</span>
            <Since at={f.raised_at} now={now} source={f.raised_source} />
          </span>
        )}
      </td>
      <td>
        <State tone={sla.tone} dot={!!s.sla}>
          {sla.word}
        </State>
        {slaFigure(s.sla) && <span className="ems-sub">{slaFigure(s.sla)}</span>}
      </td>
      <td className={`num${late ? " t-warn" : ""}`}>{ageText(s.heartbeat_age_s)}</td>
    </tr>
  );
}
