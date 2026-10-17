// Deployment › Unit: one P3 in plain words. Where it is (its Omegastar record and journey), what it is
// doing right now (its site controller, read every 4 s while the tab is shown), what is inside it (the
// parts it was built with, and live tiles when the controller answers), and one history.
// Read-only: the page never sends a command.

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  Box,
  CheckCircle2,
  Circle,
  CircleDashed,
  Cpu,
  Link2,
  Loader,
  MapPin,
  OctagonAlert,
  RefreshCw,
  Search,
  type LucideIcon,
} from "lucide-react";
import { asConnectError, type ConnectError } from "../../omega/connect";
import { useOsStatus, useQuery } from "../../omega/data";
import { COMMISSIONING_TYPES, followTypes } from "../../omega/data/follow";
import { copyViewLink } from "../../shell/share";
import { SignInGate } from "../../shell/SignInGate";
import { Code, distinctUnitNames, EntityTitle, humanTitle, scenarioName, Section, statusWord, cellTime } from "../../ui/human";
import { IconButton, LivePill, MoreDetails, Problem, Segmented, SimNotice } from "../../ui/human/more";
import { unitLabel } from "../deploy/words";
import { CLASS_LABEL, fmtM } from "../wiring/data";
import type { PageProps } from "../types";
import { conventionSystemId, emsCall, emsLog, loadUnitRecord, omegastarLog, osCall, pollLive, simDriven, type EmsTarget, type LogResult, type UnitRecord } from "./data";
import {
  LOG_SOURCES,
  controlWords,
  commandLine,
  doingSentence,
  filterLog,
  mergeLog,
  powerKw,
  socPct,
  stateLine,
  tiles,
  type Live,
  type LogLine,
  type LogSource,
  type Tile,
  type Tone,
} from "./model";
import { builtWith, canDo, emsSiteWords, foldHistory, sentences, signalRows, whereabouts, whoWords, type BuiltPart } from "./words";
import "../wiring/wiring.css";
import "./unit.css";

const POLL_MS = 4_000;
/** About six minutes of readings at one every 4 s. */
const KEEP = 90;
const PAGE = 40;
const openSettings = (section = "connections") => dispatchEvent(new CustomEvent("omega:open-settings", { detail: { section } }));
const VIA: Record<EmsTarget["via"], string> = {
  ems_link: "its EMS link in Omega Star",
  provisioning: "its provisioning record",
  convention: "its name (p3-<serial>); Omega Star has no EMS link for it yet",
};
const TONE_ICON: Record<Tone, LucideIcon> = { ok: CheckCircle2, busy: Loader, idle: Circle, warn: AlertTriangle, bad: OctagonAlert, off: CircleDashed };
const TONE_WORD: Record<Tone, string> = { ok: "OK", busy: "working", idle: "idle", warn: "needs a look", bad: "fault", off: "no reading" };

interface Point {
  at: number;
  kw: number | null;
  soc: number | null;
}

/** The serial a QR label encodes ("exowatt://p3-v0-5-1-20261016-X04R1-QR-P3-0006" → "X04R1-QR-P3-0006"), else the text. */
export const serialFromInput = (text: string) => {
  const t = text.trim();
  const qr = /^exowatt:\/\/.*?-\d{8}-(.+)$/i.exec(t);
  return qr ? qr[1] : t;
};

export default function UnitPage(props: PageProps) {
  return (
    <div className="page un wr">
      <SignInGate skeleton={<div className="page-pad"><UnitSkeleton /></div>}>
        <UnitBody {...props} />
      </SignInGate>
    </div>
  );
}

function UnitBody({ tab, setParams, setTitle, open, visible }: PageProps) {
  const live = useOsStatus().signedIn;
  const p = tab.page.params ?? {};
  // A unit opened by its controller id alone (from the site strip) is looked up by its serial.
  const serial = p.serial || (p.system ? p.system.replace(/^p3-/, "").toUpperCase() : "");
  const [rec, setRec] = useState<UnitRecord | null | undefined>(undefined);
  const [error, setError] = useState<ConnectError | null>(null);
  const [now, setNow] = useState<Live | null>(null);
  const [liveError, setLiveError] = useState<ConnectError | null>(null);
  const [lastOk, setLastOk] = useState<number | null>(null);
  const [loadedAt, setLoadedAt] = useState<number | null>(null);
  const [history, setHistory] = useState<Point[]>([]);
  const [log, setLog] = useState<{ lines: LogLine[]; gaps: string[] } | null>(null);
  const [reloads, setReloads] = useState(0);
  // Omegastar changing under the unit (scanned, enrolled, installed) reloads its record in place.
  const [follows, setFollows] = useState(0);
  useEffect(() => (live && visible ? followTypes(COMMISSIONING_TYPES, () => setFollows((n) => n + 1)) : undefined), [live, visible]);
  const shown = useRef("");
  const reload = useCallback(() => setReloads((n) => n + 1), []);
  const copyLink = useCallback(() => void copyViewLink({ page: tab.page }), [tab.page]);
  const pick = (s: string) => setParams({ serial: serialFromInput(s), fl: "", system: "", ems: "", tile: "", log: "", more: "" });

  useEffect(() => {
    if (!live || (!serial && !p.fl)) {
      setTitle("Unit");
      return;
    }
    let alive = true;
    const key = [serial, p.fl, p.system, p.ems].join("|");
    if (shown.current !== key) {
      setRec(undefined);
      setNow(null);
      setHistory([]);
      setLog(null);
    }
    shown.current = key;
    setError(null);
    loadUnitRecord(osCall, emsCall, { serial, fl: p.fl, system: p.system, ems: p.ems }).then(
      (r) => {
        if (!alive) return;
        setRec(r);
        setLoadedAt(Date.now());
        setTitle(r ? unitLabel(r.serial.serial_no) || "Unit" : "Unit");
      },
      (e) => alive && (setError(asConnectError(e)), setRec(null)),
    );
    return () => {
      alive = false;
    };
  }, [live, serial, p.fl, p.system, p.ems, reloads, follows]);

  // Read the controller while the tab is on screen and the window visible.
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
          setLastOk(Date.now());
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

  // The history reads again every 30 s while the tab is shown (the controller's commands and events move).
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
      rec.notInOmegaStar ? Promise.resolve([]) : omegastarLog(osCall, rec).catch(() => []),
      t ? emsLog(emsCall, t).catch(() => ({ lines: [], gaps: [] })) : Promise.resolve<LogResult>({ lines: [], gaps: [] }),
    ]).then(([os, em]) => alive && setLog({ lines: foldHistory(mergeLog(os, em.lines)), gaps: em.gaps }));
    return () => {
      alive = false;
    };
  }, [rec, reloads, logTick]);

  const logSource = ((p.log ?? "").split(",")[0] ?? "") as LogSource | "";
  return (
    <>
      <div className="toolbar">
        <Cpu size={16} className="un-ico" aria-hidden />
        <span className="title">Unit</span>
        <div className="spacer" />
        {rec && <LivePill at={target ? lastOk : loadedAt} loading={rec === undefined} error={target ? liveError : null} label="Live" />}
        <button className="btn ghost" onClick={reload} aria-label="Refresh">
          <RefreshCw aria-hidden /> Refresh
        </button>
      </div>
      <div className="un-scroll">
        <div className="page-pad un-pad">
          {!serial && !p.fl ? (
            <Finder title="Find a P3" onPick={pick} />
          ) : error ? (
            <Problem error={error} what="this unit" title="Couldn't load this unit" onRetry={reload} className="un-problem" />
          ) : rec === undefined ? (
            <UnitSkeleton />
          ) : rec === null ? (
            <Finder title={`No P3 called ${serial || p.fl}`} lead="Check the serial number, or pick a unit below." initial={serial} onPick={pick} />
          ) : (
            <>
              <Header
                rec={rec}
                now={now}
                liveError={liveError}
                lastOk={lastOk}
                onJourney={() => open({ kind: "mfg.journey", params: { serial: rec.serial.serial_no } })}
                onRecord={() => open({ kind: "os.entity", params: { type: "serial", id: rec.serial.id } })}
                onShipment={(id) => open({ kind: "deploy.transit", params: { shipment: id } })}
                onCopy={copyLink}
              />
              {target && <Trend history={history} now={now} />}
              <Inside
                rec={rec}
                now={now}
                staleSince={liveError && lastOk ? lastOk : null}
                history={history}
                open={p.tile ?? ""}
                onOpen={(id) => setParams({ tile: p.tile === id ? "" : id })}
                onPart={(part) => open({ kind: "os.entity", params: { type: "serial", id: part.id } })}
              />
              {now && <Doing rec={rec} now={now} />}
              <History log={log} source={logSource} onSource={(s) => setParams({ log: s })} onShipment={(id) => open({ kind: "deploy.transit", params: { shipment: id } })} />
              <Details rec={rec} open={p.more === "1"} onOpen={(o) => setParams({ more: o ? "1" : "" })} />
            </>
          )}
        </div>
      </div>
    </>
  );
}

// ---------- states ----------

function UnitSkeleton() {
  return (
    <div className="un-skeleton" aria-busy="true" aria-label="Loading this unit">
      <div className="os-sk un-sk-title" />
      <div className="os-sk un-sk-line" />
      <div className="os-sk un-sk-line short" />
      <div className="un-sk-tiles">
        <div className="os-sk un-sk-tile" />
        <div className="os-sk un-sk-tile" />
        <div className="os-sk un-sk-tile" />
      </div>
    </div>
  );
}

const isTopUnit = (serialNo: string) => !/-(BB|LENS-\d+|SA-.+)$/.test(serialNo);
const RECENT = ["operating", "installed", "in_deployment", "in_transit"] as const;
type SerialRow = { id: string; serial_no: string; status: string; updated_at?: string };

/** Search by serial or QR, plus a few units by where they are in life. */
function Finder({ title, lead, initial = "", onPick }: { title: string; lead?: string; initial?: string; onPick(serial: string): void }) {
  const [text, setText] = useState(initial);
  const q0 = useQuery<{ items: SerialRow[] }>("/serials", { status: RECENT[0], limit: 25 }, { types: ["serials"] });
  const q1 = useQuery<{ items: SerialRow[] }>("/serials", { status: RECENT[1], limit: 25 }, { types: ["serials"] });
  const q2 = useQuery<{ items: SerialRow[] }>("/serials", { status: RECENT[2], limit: 25 }, { types: ["serials"] });
  const q3 = useQuery<{ items: SerialRow[] }>("/serials", { status: RECENT[3], limit: 25 }, { types: ["serials"] });
  const groups = [q0, q1, q2, q3]
    .map((q, i) => ({ status: RECENT[i], rows: (q.data?.items ?? []).filter((r) => isTopUnit(r.serial_no)).slice(0, 8) }))
    .filter((g) => g.rows.length);
  // Several lines number their units from 0001: where two chips would read the same, each names its series (the kit's words).
  const names = distinctUnitNames(groups.flatMap((g) => g.rows.map((r) => r.serial_no)));
  const titleOf = (r: SerialRow) => names.get(r.serial_no) || r.serial_no;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (text.trim()) onPick(text);
  };
  return (
    <section className="card un-finder" aria-labelledby="un-find-h">
      <h1 id="un-find-h">{title}</h1>
      <p className="muted">{lead ?? "Type its serial number, or scan the QR label on the unit."}</p>
      <form className="un-find" onSubmit={submit} role="search">
        <Search size={15} aria-hidden className="un-find-ico" />
        <input className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder="Serial number or QR label" aria-label="Serial number or QR label" autoFocus />
        <button type="submit" className="btn" disabled={!text.trim()}>
          Open
        </button>
      </form>
      {groups.length > 0 && (
        <div className="un-recent">
          {groups.map((g) => (
            <div key={g.status} className="un-recent-row">
              <span className="un-recent-label">{statusWord("serial", g.status).label}</span>
              <div className="un-recent-units">
                {g.rows.map((r) => (
                  <button key={r.id} type="button" className="un-unit-chip" title={r.serial_no} onClick={() => onPick(r.serial_no)}>
                    {titleOf(r)}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

// ---------- header ----------

interface HeaderProps {
  rec: UnitRecord;
  now: Live | null;
  liveError: ConnectError | null;
  lastOk: number | null;
  /** The serial's build and shipping history (mfg.journey) and its raw Omegastar record (os.entity). */
  onJourney(): void;
  onRecord(): void;
  onShipment(id: string): void;
  onCopy(): void;
}

/** The hero sentence and its tone, for every state the controller can be in. */
function heroLine(rec: UnitRecord, now: Live | null, liveError: ConnectError | null, lastOk: number | null): { text: string; tone: Tone; action?: "connect" } {
  const status = rec.serial.status ? statusWord("serial", rec.serial.status).label : "";
  const ems = rec.ems;
  if (!ems) return { text: sentences(status, "Not on a site EMS yet"), tone: "off" };
  if (!ems.reachable) {
    const since = rec.journey?.status_since ? ` since ${cellTime(rec.journey.status_since)}` : "";
    return {
      text: sentences(`Can't reach the site EMS at ${emsSiteWords(ems.site, rec.site)} from this computer`, status && `Last recorded: ${status.toLowerCase()}${since}`),
      tone: "off",
      action: "connect",
    };
  }
  if (liveError) {
    const ago = lastOk ? Math.max(1, Math.round((Date.now() - lastOk) / 1000)) : null;
    return { text: sentences(ago ? `Lost contact with the site EMS ${ago} s ago` : "The site EMS isn't answering", "Retrying"), tone: "warn" };
  }
  if (!now) return { text: "Asking the site EMS…", tone: "off" };
  const s = stateLine(now);
  return { text: sentences(s.text), tone: s.tone };
}

function Header({ rec, now, liveError, lastOk, onJourney, onRecord, onShipment, onCopy }: HeaderProps) {
  const line = heroLine(rec, now, liveError, lastOk);
  const Icon = TONE_ICON[line.tone];
  const where = whereabouts({ site: rec.site, slot: rec.slot, status: rec.serial.status }, rec.journey ?? null);
  const ship = useQuery<{ items: { id: string }[] }>(where.shipment ? "/shipments" : null, { reference: where.shipment ?? "", limit: 1 }, { types: ["shipments"] });
  const shipId = ship.data?.items?.[0]?.id ?? null;
  const shipName = where.shipment ? (humanTitle("shipment", { reference: where.shipment }) || where.shipment).replace(/^Shipment/, "shipment") : "";
  const attention = now ? tiles(now).filter((t) => t.tone === "bad" || t.tone === "warn") : [];
  const name = rec.notInOmegaStar ? "Unit on the site EMS" : unitLabel(rec.serial.serial_no) || "P3 unit";
  return (
    <section className="card un-head" aria-label="The unit">
      <EntityTitle
        kindLabel="P3 unit"
        code={rec.notInOmegaStar ? null : rec.serial.serial_no}
        status={rec.serial.status ? { entity: "serial", value: rec.serial.status } : null}
        sim={rec.simulated}
        scenario={rec.scenario}
        title={name}
        actions={
          <>
            {!rec.notInOmegaStar && (
              <>
                <button type="button" className="btn" onClick={onJourney} title="From raw parts to the site: build, tests, shipping, install">
                  Build &amp; shipping history
                </button>
                {/* the last button and Copy link wrap together, so the icon never sits alone on a line (R3 P2 8) */}
                <span className="un-acts-tail">
                  <button type="button" className="btn ghost" onClick={onRecord} title="Everything Omega Star keeps for this serial: its record page">
                    Serial record
                  </button>
                  <IconButton icon={Link2} label="Copy a link to this view" onClick={onCopy} />
                </span>
              </>
            )}
            {rec.notInOmegaStar && <IconButton icon={Link2} label="Copy a link to this view" onClick={onCopy} />}
          </>
        }
      />
      {/* Full card width: the hero sentence shouldn't squeeze beside the buttons. */}
      <div className="un-head-body">
        <p className="un-state" data-tone={line.tone}>
          <Icon size={18} aria-hidden className="un-state-ico" />
          <span>{line.text}</span>
        </p>
        <p className="un-where">
          <MapPin size={14} aria-hidden />
          <span>
            {where.text}
            {where.since && " · "}
            {where.since &&
              (where.future ? (
                <span className="un-future" title="Dated in the future: a simulation clock runs ahead, or the date is wrong">
                  {where.since} · future date
                </span>
              ) : (
                where.since
              ))}
            {where.shipment && (
              <>
                {" on "}
                {shipId ? (
                  <button type="button" className="un-inline-link" onClick={() => onShipment(shipId)}>
                    {shipName} →
                  </button>
                ) : (
                  shipName
                )}
              </>
            )}
          </span>
        </p>
        {attention.length > 0 && (
          <p className="un-attention" data-tone={attention.some((t) => t.tone === "bad") ? "bad" : "warn"}>
            <AlertTriangle size={14} aria-hidden />
            <span>{attention.map((t) => `${t.name}: ${t.words}`).join(" · ")}</span>
          </p>
        )}
        {line.action === "connect" && (
          <p className="un-next">
            <button type="button" className="btn" onClick={() => openSettings("connections")}>
              How to connect
            </button>
          </p>
        )}
        {rec.notInOmegaStar && <p className="un-note">Only its site EMS knows this unit: Omega Star has no serial for it.</p>}
      </div>
    </section>
  );
}

// ---------- live trend ----------

/** A sparkline that fills its box: domain fixed by the caller, latest value marked at the line end. */
function Spark({ points, label, value, lo, hi, range }: { points: (number | null)[]; label: string; value: string; lo: number; hi: number; range: string }) {
  const W = 100,
    H = 40;
  const n = points.length;
  const xy = points.map((v, i) => (v === null ? null : [n < 2 ? W : (i / (n - 1)) * W, H - 2 - ((Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo || 1)) * (H - 4)] as const));
  const d = xy
    .filter((p): p is readonly [number, number] => !!p)
    .map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(2)},${y.toFixed(2)}`)
    .join(" ");
  const last = [...xy].reverse().find(Boolean) ?? null;
  return (
    <div className="un-spark">
      <div className="un-spark-head">
        <span>{label}</span>
        <b>{value}</b>
      </div>
      <div className="un-spark-plot" role="img" aria-label={`${label}: ${value} now, over the last ${n} readings (scale ${range})`}>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden>
          <line x1="0" x2={W} y1={H - 2} y2={H - 2} className="un-spark-base" vectorEffect="non-scaling-stroke" />
          {d && <path d={d} vectorEffect="non-scaling-stroke" />}
        </svg>
        {/* The latest reading, as a round dot the stretched SVG can't distort. */}
        {last && <i className="un-spark-end" style={{ left: `${(last[0] / W) * 100}%`, top: `${(last[1] / H) * 100}%` }} aria-hidden />}
      </div>
      <div className="un-spark-foot">
        <span>{range}</span>
      </div>
    </div>
  );
}

const niceCeil = (v: number) => {
  if (v <= 0) return 1;
  const m = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 2.5, 5, 10].map((k) => k * m).find((x) => x >= v) ?? v;
};

function Trend({ history, now }: { history: Point[]; now: Live | null }) {
  if (!history.length) return null;
  const mins = Math.round((history[history.length - 1].at - history[0].at) / 60_000);
  const kws = history.map((h) => h.kw);
  const rated = now?.metrics?.metrics?.system?.rated_power_kw;
  const hiKw = typeof rated === "number" && rated > 0 ? rated : niceCeil(Math.max(1, ...kws.filter((v): v is number => v !== null)) * 1.2);
  const lastKw = [...kws].reverse().find((v) => v !== null);
  const lastSoc = [...history].reverse().find((h) => h.soc !== null)?.soc;
  return (
    <Section title="Live" className="un-live" action={<span className="un-caption">{history.length > 1 ? `Last ${Math.max(1, mins)} min` : "Just started"}</span>}>
      <div className="un-trend">
        <Spark points={kws} label="Power" value={lastKw === undefined || lastKw === null ? "—" : `${lastKw.toFixed(1)} kW`} lo={0} hi={hiKw} range={`0–${Math.round(hiKw)} kW${typeof rated === "number" ? " (rated)" : ""}`} />
        <Spark points={history.map((h) => h.soc)} label="Heat storage" value={lastSoc === undefined || lastSoc === null ? "—" : `${Math.round(lastSoc)} %`} lo={0} hi={100} range="0–100 %" />
      </div>
    </Section>
  );
}

// ---------- inside the unit ----------

interface InsideProps {
  rec: UnitRecord;
  now: Live | null;
  /** The controller stopped answering: the tiles hold the reading from this time. */
  staleSince: number | null;
  history: Point[];
  open: string;
  onOpen(id: string): void;
  onPart(p: BuiltPart): void;
}

function Inside({ rec, now, staleSince, history, open, onOpen, onPart }: InsideProps) {
  // The hive and engine values the sim driver writes are flagged once, above the tiles.
  const [illustrative, setIllustrative] = useState(false);
  useEffect(() => {
    let alive = true;
    if (rec.ems) void simDriven(rec.ems).then((x) => alive && setIllustrative(x));
    return () => {
      alive = false;
    };
  }, [rec.ems]);
  const ts = useMemo(() => (now ? tiles(now, history) : []), [now, history]);
  const shownTile = ts.find((t) => t.id === open) ?? null;
  const parts = builtWith(rec.journey ?? null);
  const reachable = !!rec.ems?.reachable;
  return (
    <Section title="Inside the unit" className="un-parts">
      {now ? (
        <>
          {illustrative && <SimNotice count={1} className="un-simnote" note="Simulated unit: the hive and engine values come from the simulator." />}
          <h3>{staleSince ? `Last reading from the site EMS, ${cellTime(new Date(staleSince).toISOString())}` : "Live from the site EMS"}</h3>
          <div className={`un-tiles${staleSince ? " stale" : ""}`}>
            {ts.map((t) => (
              <TileBox key={t.id} t={t} on={open === t.id} onClick={() => onOpen(t.id)} />
            ))}
            {rec.links.map((l, i) => (
              <div key={`link-${i}`} className="un-tile un-link">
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
          {shownTile && <Signals t={shownTile} />}
        </>
      ) : (
        <p className="un-note">
          {!rec.ems
            ? "Not on a site EMS yet, so there are no live readings. It goes live once it's enrolled at its site."
            : !reachable
              ? "No live readings: this computer can't reach its site EMS."
              : "Waiting for the site EMS's first reading…"}
        </p>
      )}
      <h3>Built with</h3>
      {parts.length ? (
        <ul className="un-built">
          {parts.map((b) => (
            <li key={b.id} data-depth={b.depth}>
              <button type="button" className="un-built-row" onClick={() => onPart(b)} title={`${b.serial}: open its record`}>
                <Box size={14} aria-hidden className="un-built-ico" />
                <span className="un-built-name">{b.name}</span>
                {b.part && <span className="un-built-part">{b.part}</span>}
                <span className="un-built-when">{b.fittedAt ? `fitted ${cellTime(b.fittedAt)}` : statusWord("serial", b.status).label}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="un-note">{rec.journey ? "Omega Star has no parts recorded inside this unit." : "This server doesn't keep the unit's build tree."}</p>
      )}
    </Section>
  );
}

function TileBox({ t, on, onClick }: { t: Tile; on: boolean; onClick(): void }) {
  const Icon = TONE_ICON[t.tone];
  return (
    <button type="button" className={`un-tile${on ? " on" : ""}`} data-tone={t.tone} onClick={onClick} aria-expanded={on}>
      <span className="un-tile-name">
        <span>{t.name}</span>
        <Icon size={14} className="un-tile-ico" aria-label={TONE_WORD[t.tone]} />
      </span>
      <span className="un-tile-words">{t.words[0].toUpperCase() + t.words.slice(1)}</span>
      {t.numbers && <span className="un-tile-num">{t.numbers[0].toUpperCase() + t.numbers.slice(1)}</span>}
    </button>
  );
}

function Signals({ t }: { t: Tile }) {
  const [names, setNames] = useState(false);
  const rows = signalRows(t.signals);
  return (
    <div className="un-signals">
      <div className="un-signals-head">
        <h3>{t.name}: what the controller reports</h3>
        <button type="button" className="btn ghost sm" aria-pressed={names} onClick={() => setNames((x) => !x)}>
          {names ? "Hide signal names" : "Show signal names"}
        </button>
      </div>
      <table className="table">
        <thead>
          <tr>
            <th scope="col">Reading</th>
            <th scope="col" className="num">
              Value
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.raw}>
              <td title={r.raw}>
                {r.name}
                {names && <Code value={r.raw} className="un-signal-code" />}
              </td>
              <td className="num">{r.value}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------- what it's doing ----------

function Doing({ rec, now }: { rec: UnitRecord; now: Live }) {
  const mine = now.policy?.attributions?.find((a) => a.subject === rec.ems?.system);
  const supported = canDo(now.status?.supported_commands ?? []);
  const detail = now.status?.mode_detail;
  const control = detail ? (/^AUTO$/i.test(detail.trim()) ? "Under automatic control" : `Under ${controlWords(detail)}`) : null;
  return (
    <Section title="What it's doing" className="un-doing">
      <p className="un-doing-lead">{sentences(doingSentence(now))}</p>
      {(control || mine) && <p className="un-doing-why">{sentences(control, mine?.detail)}</p>}
      {now.policy?.headline && (
        <p className="un-policy">
          <span className="muted">Site policy:</span> {sentences(now.policy.headline, now.policy.blockedReason)}
        </p>
      )}
      <h3>Recent commands</h3>
      {now.commands.length === 0 ? (
        <p className="un-note">None sent to this unit yet.</p>
      ) : (
        <ul className="un-cmds">
          {now.commands.slice(0, 5).map((c) => (
            <li key={c.command_id} data-state={/REJECT|FAIL/i.test(c.state) ? "refused" : "ok"}>
              <span>{commandLine(c)}</span>
              <time dateTime={c.created_at}>{cellTime(c.created_at)}</time>
            </li>
          ))}
        </ul>
      )}
      {supported.length > 0 && (
        <p className="un-note">
          {sentences(`The site EMS can ${supported.join(", ")}`)} This page only reads; it never sends commands.
        </p>
      )}
    </Section>
  );
}

// ---------- history ----------

function History({
  log,
  source,
  onSource,
  onShipment,
}: {
  log: { lines: LogLine[]; gaps: string[] } | null;
  source: LogSource | "";
  onSource(s: LogSource | ""): void;
  onShipment(id: string): void;
}) {
  const [shown, setShown] = useState(PAGE);
  const lines = log ? filterLog(log.lines, new Set(source ? [source] : [])) : [];
  const count = (s: LogSource) => log?.lines.filter((l) => l.source === s).length ?? 0;
  // The source tag only says something when there is more than one.
  const many = LOG_SOURCES.filter((s) => count(s.id) > 0).length > 1;
  const options = [{ value: "" as const, label: "All" }, ...LOG_SOURCES.map((s) => ({ value: s.id, label: s.label, count: count(s.id), hint: s.hint }))];
  return (
    <Section
      title="History"
      id="history"
      className="un-log"
      action={log && log.lines.length > 0 ? <Segmented label="Show history from" options={options} value={source} onChange={onSource} size="sm" /> : undefined}
    >
      {!log ? (
        <div className="un-sk-log" aria-busy="true" aria-label="Loading the history">
          <div className="os-sk" />
          <div className="os-sk" />
          <div className="os-sk" />
        </div>
      ) : (
        <>
          {log.gaps.map((g) => (
            <p key={g} className="un-note">
              {g}
            </p>
          ))}
          <ol className="un-lines">
            {lines.slice(0, shown).map((l) => (
              <LogRow key={l.id} l={l} onShipment={onShipment} showSource={many} />
            ))}
          </ol>
          {lines.length === 0 && <p className="un-note">Nothing recorded{source ? " from this source" : ""} yet.</p>}
          {lines.length > shown && (
            <button type="button" className="btn ghost" onClick={() => setShown((n) => n + PAGE)}>
              Show older ({lines.length - shown} more)
            </button>
          )}
        </>
      )}
    </Section>
  );
}

function LogRow({ l, onShipment, showSource }: { l: LogLine; onShipment(id: string): void; showSource: boolean }) {
  const who = whoWords(l.by);
  const src = showSource ? LOG_SOURCES.find((s) => s.id === l.source)?.label : null;
  const ship = useQuery<{ items: { id: string }[] }>(l.shipment ? "/shipments" : null, { reference: l.shipment ?? "", limit: 1 }, { types: ["shipments"] });
  const shipId = ship.data?.items?.[0]?.id ?? null;
  const text = (
    <>
      {l.text}
      {shipId && (
        <>
          {" "}
          <button type="button" className="un-inline-link" onClick={() => onShipment(shipId)}>
            Open shipment →
          </button>
        </>
      )}
    </>
  );
  return (
    <li data-level={l.level ?? "info"}>
      <time dateTime={l.at} title={l.at}>
        {cellTime(l.at) || "—"}
      </time>
      <span className="un-text" title={l.raw && l.raw !== l.text ? l.raw : undefined}>
        {l.more?.length ? (
          <details className="un-fold">
            <summary>{text}</summary>
            <ul>
              {l.more.map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
          </details>
        ) : (
          text
        )}
        <span className="un-by">{[src, who].filter(Boolean).join(" · ")}</span>
      </span>
    </li>
  );
}

// ---------- more details ----------

function Details({ rec, open, onOpen }: { rec: UnitRecord; open: boolean; onOpen(o: boolean): void }) {
  const ems = rec.ems;
  const j = rec.journey;
  const ship = [...(j?.moves ?? [])].reverse().find((m) => m.kind === "ship" && m.reference)?.reference;
  return (
    <MoreDetails open={open} onOpenChange={onOpen} className="un-details">
      <dl className="un-facts">
        {!rec.notInOmegaStar && (
          <>
            <dt>Serial number</dt>
            <dd>
              <Code value={rec.serial.serial_no} />
            </dd>
            <dt>Omega Star id</dt>
            <dd>
              <Code value={rec.serial.id} truncate="middle" />
            </dd>
          </>
        )}
        {rec.part && (
          <>
            <dt>Part</dt>
            <dd>
              {rec.part.name} <Code value={rec.part.part_number} />
            </dd>
          </>
        )}
        <dt>Site EMS</dt>
        <dd>
          {ems ? (
            <>
              {emsSiteWords(ems.site)} <Code value={ems.site} /> <Code value={ems.system} />
              <span className="un-note"> Found by {VIA[ems.via]}.</span>
            </>
          ) : (
            <>
              None yet. Looked for controller id <Code value={conventionSystemId(rec.serial.serial_no)} />
            </>
          )}
        </dd>
        {rec.site && (
          <>
            <dt>Site</dt>
            <dd>
              <Code value={rec.site.code} />
              {rec.slot && <Code value={rec.slot.code} />}
            </dd>
          </>
        )}
        {ship && (
          <>
            <dt>Bill of lading</dt>
            <dd>
              <Code value={ship} />
            </dd>
          </>
        )}
        {rec.scenario && (
          <>
            <dt>Simulation</dt>
            <dd>
              {scenarioName(rec.scenario)} <Code value={rec.scenario} />
            </dd>
          </>
        )}
        {j?.qr && (
          <>
            <dt>QR label</dt>
            <dd>
              <Code value={j.qr} truncate="middle" />
            </dd>
          </>
        )}
      </dl>
    </MoreDetails>
  );
}
