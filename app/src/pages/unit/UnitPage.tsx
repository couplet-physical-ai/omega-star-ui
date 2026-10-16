// Deployment › Unit: one P3, plain English first. Who it is and where (Omega Star), what it is
// doing right now (its site EMS controller, polled every 4 s while the tab is shown), what is
// inside it (PCU, output, storage, each hive, the controller, its cables), and one merged log.
// Read-only: the commands it supports are listed, never sent from here.

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, Cpu, RefreshCw, Settings2 } from "lucide-react";
import { useSettings } from "../../shell/agent/store";
import { asConnectError, type ConnectError } from "../../omega/connect";
import { COMMISSIONING_TYPES, followTypes } from "../../omega/data/follow";
import { omegastarHost, omegastarReady, signInLine } from "../../omega/osRest";
import { CLASS_LABEL, fmtM } from "../wiring/data";
import { nameOf } from "../wiring/graph";
import type { PageProps } from "../types";
import { conventionSystemId, emsCall, emsLog, loadUnitRecord, omegastarCall, omegastarLog, pollLive, simDriven, type LogResult, type UnitRecord } from "./data";
import {
  LOG_SOURCES,
  controlWords,
  doingSentence,
  filterLog,
  machineWords,
  mergeLog,
  powerKw,
  socPct,
  stateLine,
  tiles,
  type Live,
  type LogLine,
  type LogSource,
  type Tile,
} from "./model";
import "../wiring/wiring.css";
import "./unit.css";

const POLL_MS = 4_000;
/** About six minutes of readings at one every 4 s. */
const KEEP = 90;
const PAGE = 40;
const openSettings = (section = "connections") => dispatchEvent(new CustomEvent("omega:open-settings", { detail: { section } }));
const time = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });
};
const VIA: Record<string, string> = {
  ems_link: "its EMS link in Omega Star",
  provisioning: "its provisioning",
  convention: "the naming convention p3-<serial> (no EMS link in Omega Star)",
};

interface Point {
  at: number;
  kw: number | null;
  soc: number | null;
}

export default function UnitPage({ tab, setParams, setTitle, open, visible }: PageProps) {
  const [settings] = useSettings();
  const live = omegastarReady(settings);
  const p = tab.page.params ?? {};
  // A unit opened by its controller id alone (from the site strip) is looked up by its serial.
  const serial = p.serial || (p.system ? p.system.replace(/^p3-/, "").toUpperCase() : "");
  const [rec, setRec] = useState<UnitRecord | null | undefined>(undefined);
  const [error, setError] = useState<ConnectError | null>(null);
  const [now, setNow] = useState<Live | null>(null);
  const [liveError, setLiveError] = useState<ConnectError | null>(null);
  const [history, setHistory] = useState<Point[]>([]);
  const [log, setLog] = useState<{ lines: LogLine[]; gaps: string[] } | null>(null);
  const [reloads, setReloads] = useState(0);
  // Omegastar changing under the unit (scanned, enrolled, installed) reloads its record in place.
  const [follows, setFollows] = useState(0);
  useEffect(() => (live && visible ? followTypes(COMMISSIONING_TYPES, () => setFollows((n) => n + 1)) : undefined), [live, visible]);
  const shown = useRef("");

  useEffect(() => {
    if (!live || (!serial && !p.fl)) return;
    let alive = true;
    const key = [serial, p.fl, p.system, p.ems, reloads].join("|");
    if (shown.current !== key) setRec(undefined);
    shown.current = key;
    setError(null);
    loadUnitRecord(omegastarCall, emsCall, { serial, fl: p.fl, system: p.system, ems: p.ems }).then(
      (r) => alive && (setRec(r), r && setTitle(`Unit ${r.serial.serial_no}`)),
      (e) => alive && (setError(asConnectError(e)), setRec(null)),
    );
    return () => {
      alive = false;
    };
  }, [live, serial, p.fl, p.system, p.ems, reloads, follows]);

  // Poll the controller while the tab is on screen and the window visible.
  const target = rec?.ems?.reachable ? rec.ems : null;
  useEffect(() => {
    if (!target || !visible) return;
    let alive = true;
    const tick = () => {
      if (document.visibilityState === "hidden") return;
      pollLive(emsCall, target).then(
        (l) => {
          if (!alive) return;
          setNow(l);
          setLiveError(null);
          setHistory((h) => [...h, { at: Date.now(), kw: powerKw(l), soc: socPct(l) }].slice(-KEEP));
        },
        (e) => alive && setLiveError(asConnectError(e)),
      );
    };
    tick();
    const t = setInterval(tick, POLL_MS);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [target?.site, target?.system, visible, reloads]);

  // The log reads again every 30 s while the tab is shown (the controller's commands and events move).
  const [logTick, setLogTick] = useState(0);
  useEffect(() => {
    if (!rec || !visible) return;
    const t = setInterval(() => document.visibilityState !== "hidden" && setLogTick((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, [rec, visible]);

  useEffect(() => {
    if (!rec) return;
    let alive = true;
    const t = rec.ems?.reachable ? rec.ems : null;
    Promise.all([
      rec.notInOmegaStar ? Promise.resolve([]) : omegastarLog(omegastarCall, rec).catch(() => []),
      t ? emsLog(emsCall, t) : Promise.resolve<LogResult>({ lines: [], gaps: [] }),
    ]).then(([os, em]) => alive && setLog({ lines: mergeLog(os, em.lines), gaps: em.gaps }));
    return () => {
      alive = false;
    };
  }, [rec, reloads, logTick]);

  return (
    <div className="page un wr">
      <div className="toolbar">
        <Cpu size={16} className="un-ico" />
        <span className="title">{rec ? `Unit ${rec.serial.serial_no}` : "Unit"}</span>
        <div className="spacer" />
        {live ? <span className="pill ok">Live · Omegastar {omegastarHost(settings)}</span> : <span className="pill warn">Needs Omegastar</span>}
        <button className="btn ghost" onClick={() => setReloads((n) => n + 1)} aria-label="Refresh">
          <RefreshCw /> Refresh
        </button>
      </div>
      <div className="un-scroll">
        <div className="page-pad un-pad">
          {!live ? (
            <div className="card un-empty">
              <h2>Not connected to Omegastar</h2>
              <p className="muted">{settings ? signInLine(settings) : "Reading settings…"} The unit's live state also needs its site EMS.</p>
              <button className="btn" onClick={() => openSettings("account")}>
                <Settings2 /> Sign in (Settings › Account)
              </button>
              <button className="btn ghost" onClick={() => openSettings()}>
                Settings › Connections
              </button>
            </div>
          ) : !serial && !p.fl ? (
            <div className="card un-empty">
              <h2>No unit picked</h2>
              <p className="muted">Open a unit from At a glance, Sites, Wiring & cables or the O&M board.</p>
            </div>
          ) : error ? (
            <div className="card un-empty" role="alert">
              <h2>{error.message}</h2>
              {error.hint && <p className="muted">{error.hint}</p>}
            </div>
          ) : rec === undefined ? (
            <div className="card muted">Reading Omega Star…</div>
          ) : rec === null ? (
            <div className="card un-empty">
              <h2>No unit {serial || p.fl} in Omega Star</h2>
              <p className="muted">Check the serial number; a unit has to be in Omega Star before this page can show it.</p>
            </div>
          ) : (
            <>
              <Header
                rec={rec}
                now={now}
                liveError={liveError}
                onJourney={() => open({ kind: "mfg.journey", params: { serial: rec.serial.serial_no } })}
                onRecord={() => open({ kind: "os.entity", params: { type: "serial", id: rec.serial.id } })}
              />
              <Trend history={history} />
              <Components rec={rec} now={now} history={history} open={p.tile ?? ""} onOpen={(id) => setParams({ tile: p.tile === id ? "" : id })} />
              {now && <Doing rec={rec} now={now} />}
              <Log
                log={log}
                sources={new Set((p.log ?? "").split(",").filter(Boolean) as LogSource[])}
                onSources={(s) => setParams({ log: [...s].join(",") })}
              />
            </>
          )}
        </div>
      </div>
    </div>
  );
}

interface HeaderProps {
  rec: UnitRecord;
  now: Live | null;
  liveError: ConnectError | null;
  /** The serial's P3 journey (mfg.journey) and its Omega Star record with the lifecycle rail and timeline (os.entity). */
  onJourney(): void;
  onRecord(): void;
}

function Header({ rec, now, liveError, onJourney, onRecord }: HeaderProps) {
  const st = now ? stateLine(now) : null;
  const ems = rec.ems;
  const line = !ems
    ? { text: `No site EMS controller runs this unit (looked for ${conventionSystemId(rec.serial.serial_no)})`, tone: "off" }
    : !ems.reachable
      ? { text: `Its controller (${ems.site}) isn't reachable from here`, tone: "off" }
      : liveError
        ? { text: `The controller didn't answer: ${liveError.message}`, tone: "bad" }
        : (st ?? { text: "Asking the controller…", tone: "off" });
  return (
    <section className="card un-head" aria-label="The unit">
      <div className="un-title">
        <h1>{rec.part?.name ?? "P3 unit"}</h1>
        <span className="un-serial">{rec.serial.serial_no}</span>
        {rec.simulated && (
          <span className="un-sim" title={rec.scenario ? `scenario ${rec.scenario}` : undefined}>
            Simulated
          </span>
        )}
        {!rec.notInOmegaStar && (
          <span className="un-links">
            <button className="btn ghost" onClick={onJourney} title="From raw parts to operating: lots, BOM, build, shipping, install (P3 journey)">
              Open journey
            </button>
            <button className="btn ghost" onClick={onRecord} title="Its Omega Star record: lifecycle rail and who/what/when timeline">
              Open record
            </button>
          </span>
        )}
      </div>
      <p className="un-where">
        {rec.site ? rec.site.name : "No site yet"}
        {rec.slot && ` · ${rec.slot.name && rec.slot.name !== rec.slot.code ? rec.slot.name : nameOf(rec.slot, new Map([[rec.slot.id, rec.slot]]))}`}
        {rec.serial.status && <span className="muted"> · Omega Star status {rec.serial.status.replace(/_/g, " ")}</span>}
      </p>
      <p className="un-state" data-tone={line.tone}>
        <i aria-hidden />
        {line.text}
      </p>
      <dl className="un-systems">
        <div>
          <dt>Omega Star serial</dt>
          <dd>{rec.serial.serial_no}</dd>
        </div>
        <div>
          <dt>EMS system</dt>
          <dd title={ems ? `found by ${VIA[ems.via]}` : undefined}>{ems ? `${ems.system} on ${ems.site}` : "none found"}</dd>
        </div>
        <div>
          <dt>Slot</dt>
          <dd>{rec.slot ? rec.slot.code : "—"}</dd>
        </div>
        {rec.scenario && (
          <div>
            <dt>Scenario</dt>
            <dd>{rec.scenario}</dd>
          </div>
        )}
      </dl>
      {rec.notInOmegaStar ? (
        <p className="wr-quiet">Only its controller knows this unit: Omega Star has no serial for it.</p>
      ) : (
        ems?.via === "convention" && <p className="wr-quiet">Matched to the controller by name: Omega Star has no EMS link for this unit yet.</p>
      )}
    </section>
  );
}

function Spark({ points, label, unit, fmt }: { points: (number | null)[]; label: string; unit: string; fmt(v: number): string }) {
  const xs = points.filter((v): v is number => v !== null);
  const last = xs[xs.length - 1];
  const lo = Math.min(...xs, 0);
  const hi = Math.max(...xs, lo + 1);
  const w = 260,
    h = 44;
  const d = points
    .map((v, i) => (v === null ? null : `${(i / Math.max(1, points.length - 1)) * w},${h - 3 - ((v - lo) / (hi - lo)) * (h - 6)}`))
    .filter(Boolean)
    .join(" L");
  return (
    <div className="un-spark">
      <div className="un-spark-head">
        <span>{label}</span>
        <b>{last === undefined ? "—" : `${fmt(last)} ${unit}`}</b>
      </div>
      <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`${label} over the last ${points.length} readings`}>
        {xs.length > 1 && <path d={`M${d}`} />}
      </svg>
    </div>
  );
}

function Trend({ history }: { history: Point[] }) {
  if (!history.length) return null;
  const mins = Math.max(1, Math.round((history[history.length - 1].at - history[0].at) / 60_000));
  return (
    <section className="card un-trend" aria-label="Live trend">
      <Spark points={history.map((h) => h.kw)} label="Power" unit="kW" fmt={(v) => v.toFixed(1)} />
      <Spark points={history.map((h) => h.soc)} label="Battery charge" unit="%" fmt={(v) => String(Math.round(v))} />
      <p className="wr-quiet">
        Read every 4 s while this tab is open ({history.length} reading{history.length === 1 ? "" : "s"},{" "}
        {history.length > 1 ? `about ${mins} min` : "just started"}).
      </p>
    </section>
  );
}

function Components({ rec, now, history, open, onOpen }: { rec: UnitRecord; now: Live | null; history: Point[]; open: string; onOpen(id: string): void }) {
  // The hive and engine values the sim driver writes are marked as illustrative.
  const [illustrative, setIllustrative] = useState(false);
  useEffect(() => {
    let alive = true;
    if (rec.ems) void simDriven(rec.ems).then((x) => alive && setIllustrative(x));
    return () => {
      alive = false;
    };
  }, [rec.ems]);
  const ts = useMemo(() => (now ? tiles(now, history, { illustrative }) : []), [now, history, illustrative]);
  const shown = ts.find((t) => t.id === open) ?? null;
  return (
    <section className="card un-parts" aria-label="Inside the unit">
      <h2>Inside the unit</h2>
      {!now && <p className="muted">The components show once the controller answers.</p>}
      <div className="un-tiles">
        {ts.map((t) => (
          <TileBox key={t.id} t={t} on={open === t.id} onClick={() => onOpen(t.id)} />
        ))}
        {rec.links.map((l, i) => (
          <div key={`link-${i}`} className="un-tile un-link" data-tone="cable">
            <span className="un-tile-name">
              <i className="wr-swatch" data-cls={l.cls} aria-hidden /> {CLASS_LABEL[l.cls] ?? l.cls} cable
            </span>
            <span className="un-tile-words">{l.text.replace(`${CLASS_LABEL[l.cls] ?? l.cls} `, "")}</span>
            <span className="un-tile-num">
              {fmtM(l.lengthM)} · {l.status}
            </span>
          </div>
        ))}
      </div>
      {shown && <Signals t={shown} />}
    </section>
  );
}

function TileBox({ t, on, onClick }: { t: Tile; on: boolean; onClick(): void }) {
  return (
    <button className={`un-tile${on ? " on" : ""}`} data-tone={t.tone} onClick={onClick} aria-expanded={on}>
      <span className="un-tile-name">
        <i aria-hidden /> {t.name}
      </span>
      <span className="un-tile-words">{t.words}</span>
      {t.numbers && <span className="un-tile-num">{t.numbers}</span>}
      {t.note && <span className="un-tile-note">{t.note}</span>}
    </button>
  );
}

function Signals({ t }: { t: Tile }) {
  return (
    <div className="un-signals">
      <h3>
        {t.name}: {t.signals.length} signals
      </h3>
      <table className="table">
        <tbody>
          {t.signals.map(([label, raw, v]) => (
            <tr key={raw}>
              <td>
                {label}
                <span className="wr-code">{raw}</span>
              </td>
              <td className="num">
                {typeof v === "number" ? Math.round(v * 100) / 100 : typeof v === "boolean" ? (v ? "yes" : "no") : String(v ?? "—") || "—"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Doing({ rec, now }: { rec: UnitRecord; now: Live }) {
  const mine = now.policy?.attributions?.find((a) => a.subject === rec.ems?.system);
  const supported = now.status?.supported_commands ?? [];
  return (
    <section className="card un-doing" aria-label="What it's doing">
      <h2>What it's doing</h2>
      <p className="un-doing-lead">{doingSentence(now)}.</p>
      <p className="muted">
        {now.status?.machine_status ? `The controller reports it ${machineWords(now.status.machine_status)}` : "No status from the controller"}
        {now.status?.mode_detail ? `, under ${controlWords(now.status.mode_detail)}` : ""}
        {mine ? `. ${mine.detail}` : "."}
      </p>
      {now.policy?.headline && (
        <p className="un-policy">
          <span className="muted">Site policy:</span> {now.policy.headline}
          {now.policy.blockedReason && <span className="muted"> ({now.policy.blockedReason})</span>}
        </p>
      )}
      <div className="un-cmds">
        <h3>Last commands to this unit</h3>
        {now.commands.length === 0 ? (
          <p className="muted">None yet.</p>
        ) : (
          <ul>
            {now.commands.slice(0, 5).map((c) => (
              <li key={c.command_id}>
                <span>{c.command.replace(/_/g, " ")}</span> <span className="muted">{c.state.toLowerCase()}</span>{" "}
                <span className="muted">· {time(c.created_at)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      {supported.length > 0 && (
        <details className="wr-kit">
          <summary>
            It accepts {supported.length} commands (listed here, never sent from this page) <ChevronRight size={12} />
          </summary>
          <div className="un-chips">
            {supported.map((c) => (
              <span key={c} className="wr-code un-chip">
                {c}
              </span>
            ))}
          </div>
        </details>
      )}
    </section>
  );
}

function Log({ log, sources, onSources }: { log: { lines: LogLine[]; gaps: string[] } | null; sources: Set<LogSource>; onSources(s: Set<LogSource>): void }) {
  const [shown, setShown] = useState(PAGE);
  const lines = log ? filterLog(log.lines, sources) : [];
  const count = (s: LogSource) => log?.lines.filter((l) => l.source === s).length ?? 0;
  const top = useRef<HTMLDivElement>(null);
  return (
    <section className="card un-log" aria-label="Log" ref={top}>
      <div className="wr-card-head">
        <h2>Log</h2>
        <div className="cm-seg un-log-filter" role="group" aria-label="Sources">
          <button className={`btn ghost${sources.size === 0 ? " on" : ""}`} onClick={() => onSources(new Set())}>
            All
          </button>
          {LOG_SOURCES.map((s) => (
            <button
              key={s.id}
              className={`btn ghost${sources.has(s.id) ? " on" : ""}`}
              aria-pressed={sources.has(s.id)}
              onClick={() => {
                const next = new Set(sources);
                if (next.has(s.id)) next.delete(s.id);
                else next.add(s.id);
                onSources(next);
              }}
            >
              {s.label} <span className="wr-n">{count(s.id)}</span>
            </button>
          ))}
        </div>
      </div>
      {!log ? (
        <p className="muted">Reading the log…</p>
      ) : (
        <>
          {log.gaps.map((g) => (
            <p key={g} className="wr-quiet">
              {g}.
            </p>
          ))}
          <ol className="un-lines">
            {lines.slice(0, shown).map((l) => (
              <li key={l.id} data-level={l.level ?? "info"}>
                <time>{time(l.at)}</time>
                <span className="un-src" data-src={l.source}>
                  {LOG_SOURCES.find((s) => s.id === l.source)?.label}
                </span>
                <span className="un-text">
                  {l.text}
                  {l.by && <span className="muted"> · {l.by}</span>}
                </span>
              </li>
            ))}
          </ol>
          {lines.length === 0 && <p className="muted">Nothing logged{sources.size ? " from these sources" : ""} yet.</p>}
          {lines.length > shown && (
            <button className="btn ghost" onClick={() => setShown((n) => n + PAGE)}>
              Older ({lines.length - shown} more)
            </button>
          )}
        </>
      )}
    </section>
  );
}
