// Deployment › Unit: one P3 in plain words, the live variant of its serial record. Header, its life (Parts →
// Operate), one Now line (its site EMS read every 4 s while the page is shown), then collapsed Details,
// History and Inside; Trend and Commands only while the site EMS answers. Read-only: never sends a command.

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Circle, CircleDashed, Cpu, Loader, OctagonAlert, RefreshCw, Search, type LucideIcon } from "lucide-react";
import { isDesktop } from "../../omega";
import { asConnectError, type ConnectError } from "../../omega/connect";
import { useOsStatus, useQuery } from "../../omega/data";
import { COMMISSIONING_TYPES, followTypes } from "../../omega/data/follow";
import { SignInGate } from "../../shell/SignInGate";
import { Code, distinctUnitNames, humanTitle, scenarioName, statusWord, cellTime, unitName as kitUnitName } from "../../ui/human";
import { LivePill, MoreDetails } from "../../ui/human/more";
import { Badge, Empty, ErrorLine, FlowPage, Lifetime, PageHeader, Row, Section, Sim, StatusBadge } from "../../ui/flow";
import { unitLabel } from "../deploy/words";
import { consoleUrl } from "../entity/ems";
import { CLASS_LABEL, fmtM } from "../wiring/data";
import type { LayoutNode } from "../../platform/layout/types";
import { SectionList, titleOf } from "../../platform/sections";
import type { PageProps } from "../types";
import { conventionSystemId, emsCall, emsLog, loadUnitRecord, omegastarLog, osCall, pollLive, simDriven, type EmsTarget, type LogResult, type UnitRecord } from "./data";
import { LOG_SOURCES, controlWords, commandLine, doingSentence, mergeLog, powerKw, socPct, stateLine, tiles, type Live, type LogLine, type Tile, type Tone } from "./model";
import { builtWith, canDo, emsSiteWords, foldHistory, sentences, signalRows, whereabouts, whoWords, type BuiltPart } from "./words";
import { unitLife } from "./lifetime";
import "./unit.css";

const POLL_MS = 4_000;
/** About six minutes of readings at one every 4 s. */
const KEEP = 90;
const PAGE = 40;
const TIP = "One P3: where it is in its life, what it's doing now (its site EMS, read every 4 s while shown) and what's inside it. This page only reads; it never sends a command.";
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

/** The page with only a header: finding a unit, loading, a failure. */
function Bare({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <FlowPage className="un">
      <PageHeader title={title} icon={<Cpu aria-hidden />} tip={TIP} />
      {children}
    </FlowPage>
  );
}

export default function UnitPage(props: PageProps) {
  return (
    <SignInGate
      skeleton={
        <Bare title="Unit">
          <UnitSkeleton />
        </Bare>
      }
    >
      <UnitBody {...props} />
    </SignInGate>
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
  const [history, setHistory] = useState<Point[]>([]);
  const [log, setLog] = useState<{ lines: LogLine[]; gaps: string[] } | null>(null);
  const [reloads, setReloads] = useState(0);
  // Omegastar changing under the unit (scanned, enrolled, installed) reloads its record in place.
  const [follows, setFollows] = useState(0);
  useEffect(() => (live && visible ? followTypes(COMMISSIONING_TYPES, () => setFollows((n) => n + 1)) : undefined), [live, visible]);
  const shown = useRef("");
  const reload = useCallback(() => setReloads((n) => n + 1), []);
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
        setTitle(r ? unitLabel(r.serial.serial_no) || "Unit" : "Unit");
      },
      (e) => alive && (setError(asConnectError(e)), setRec(null)),
    );
    return () => {
      alive = false;
    };
  }, [live, serial, p.fl, p.system, p.ems, reloads, follows]);

  // Read the controller while the page is on screen and the window visible.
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

  // The history reads again every 30 s while the page is shown (the controller's commands and events move).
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

  if (!serial && !p.fl)
    return (
      <Bare title="Find a P3">
        <Finder onPick={pick} />
      </Bare>
    );
  if (error)
    return (
      <Bare title="Unit">
        <ErrorLine error={error} what="this unit" onRetry={reload}>
          Couldn't load this unit
        </ErrorLine>
      </Bare>
    );
  if (rec === undefined)
    return (
      <Bare title="Unit">
        <UnitSkeleton />
      </Bare>
    );
  if (rec === null)
    return (
      <Bare title={`No P3 called ${serial || p.fl}`}>
        <Finder initial={serial} onPick={pick} />
      </Bare>
    );

  const name = rec.notInOmegaStar ? "Unit on the site EMS" : unitLabel(rec.serial.serial_no) || "P3 unit";
  // The heading drops the run's tail ("P3 #0003", not "P3 #0003 · Middle East") when the Now line names the site; the tab keeps it.
  const heading = rec.site && !rec.notInOmegaStar ? kitUnitName(rec.serial.serial_no) || name : name;
  const toShipment = (id: string) => open({ kind: "deploy.transit", params: { shipment: id } });
  // Sections in layout order (CONTRACT §6.3).
  const render: Record<string, (node: LayoutNode) => ReactNode> = {
    header: () => (
      <PageHeader
        title={<span title={rec.notInOmegaStar ? undefined : rec.serial.serial_no}>{heading}</span>}
        icon={<Cpu aria-hidden />}
        sim={rec.simulated ? (rec.scenario ?? true) : null}
        badges={rec.notInOmegaStar ? <Badge tip="Only its site EMS knows this unit: Omega Star has no serial for it.">Not in Omega Star</Badge> : <StatusBadge entity="serial" value={rec.serial.status} />}
        tip={TIP}
        actions={
          <>
            <button type="button" className="btn ghost" onClick={reload}>
              <RefreshCw aria-hidden /> Refresh
            </button>
            {!rec.notInOmegaStar && (
              <button type="button" className="btn" onClick={() => open({ kind: "mfg.journey", params: { serial: rec.serial.serial_no } })} title="From raw parts to the site: build, tests, shipping, install">
                Full journey
              </button>
            )}
          </>
        }
      />
    ),
    life: () => !rec.notInOmegaStar && <UnitLife rec={rec} name={name} />,
    now: () => <NowLine rec={rec} now={now} liveError={liveError} lastOk={lastOk} onShipment={toShipment} />,
    details: (node) => (
      <Details title={titleOf(node, "Details")} rec={rec} open={p.more === "1"} onOpen={(o) => setParams({ more: o ? "1" : "" })} onRecord={() => open({ kind: "os.entity", params: { type: "serial", id: rec.serial.id } })} />
    ),
    history: (node) => <History title={titleOf(node, "History")} log={log} onShipment={toShipment} />,
    inside: (node) => (
      <Inside
        title={titleOf(node, "Inside")}
        rec={rec}
        now={now}
        staleSince={liveError && lastOk ? lastOk : null}
        history={history}
        tile={p.tile ?? ""}
        onTile={(id) => setParams({ tile: p.tile === id ? "" : id })}
        onPart={(part) => open({ kind: "os.entity", params: { type: "serial", id: part.id } })}
      />
    ),
    trend: (node) => target && <Trend title={titleOf(node, "Trend")} history={history} now={now} />,
    commands: (node) => now && <Commands title={titleOf(node, "Commands")} rec={rec} now={now} />,
  };
  const ctx = { params: p, record: rec.notInOmegaStar ? undefined : { kind: "serial", id: rec.serial.id } };
  return (
    <FlowPage className="un">
      <SectionList address="page:deploy.unit" render={render} ctx={ctx} />
    </FlowPage>
  );
}

// ---------- states ----------

function UnitSkeleton() {
  return (
    <div className="un-skeleton" aria-busy="true" aria-label="Getting this unit">
      <div className="os-sk un-sk-life" />
      <div className="os-sk un-sk-line" />
      <div className="os-sk un-sk-line short" />
    </div>
  );
}

const isTopUnit = (serialNo: string) => !/-(BB|LENS-\d+|SA-.+)$/.test(serialNo);
const RECENT = ["operating", "installed", "in_deployment", "in_transit"] as const;
type SerialRow = { id: string; serial_no: string; status: string; updated_at?: string };

/** Search by serial or QR, plus a few units by where they are in life. */
function Finder({ initial = "", onPick }: { initial?: string; onPick(serial: string): void }) {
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
    <div className="un-finder">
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
    </div>
  );
}

// ---------- life and now ----------

function UnitLife({ rec, name }: { rec: UnitRecord; name: string }) {
  const life = useMemo(() => unitLife(rec), [rec]);
  return <Lifetime stages={life.stages} current={life.current} label={`Life of ${name}`} />;
}

/** Why there is no live reading: the desktop app reaches one site EMS; a browser reads it in the EMS console. */
const unreachableTip = (where: string) =>
  isDesktop
    ? `This computer can't reach the site EMS at ${where}. Settings › Connections says how to connect.`
    : `A browser can't reach site controllers. The EMS console shows ${where} live (your EMS sign-in).`;

/** The fix next to the badge: Connections in the desktop app, the site's EMS console in a browser. */
function ReachAction({ site }: { site: string }) {
  const url = consoleUrl(site);
  if (!isDesktop && url)
    return (
      <a className="btn ghost sm un-now-act" href={url} target="_blank" rel="noopener noreferrer">
        Open in EMS
      </a>
    );
  return (
    <button type="button" className="btn ghost sm un-now-act" onClick={() => openSettings("connections")}>
      How to connect
    </button>
  );
}

interface NowProps {
  rec: UnitRecord;
  now: Live | null;
  liveError: ConnectError | null;
  lastOk: number | null;
  onShipment(id: string): void;
}

/** One line: a badge for the site EMS (live, unreachable, lost, none), what it's doing or where it is, and since when. */
function NowLine({ rec, now, liveError, lastOk, onShipment }: NowProps) {
  const where = whereabouts({ site: rec.site, slot: rec.slot, status: rec.serial.status }, rec.journey ?? null);
  const ship = useQuery<{ items: { id: string }[] }>(where.shipment ? "/shipments" : null, { reference: where.shipment ?? "", limit: 1 }, { types: ["shipments"] });
  const shipId = ship.data?.items?.[0]?.id ?? null;
  const shipName = where.shipment ? (humanTitle("shipment", { reference: where.shipment }) || where.shipment).replace(/^Shipment/, "shipment") : "";
  const ems = rec.ems;
  const reading = ems?.reachable && now && !liveError ? stateLine(now) : null;
  const ago = lastOk ? Math.max(1, Math.round((Date.now() - lastOk) / 1000)) : null;
  const badge = !ems ? (
    <Badge tip="Not enrolled at a site EMS yet: it goes live once it is.">Not on EMS</Badge>
  ) : !ems.reachable ? (
    <Badge tone={isDesktop ? "warn" : undefined} tip={unreachableTip(emsSiteWords(ems.site, rec.site))}>
      {isDesktop ? "EMS unreachable" : "Live in EMS"}
    </Badge>
  ) : liveError ? (
    <Badge tone="warn" tip={ago ? `No answer from the site EMS for ${ago} s; retrying every ${POLL_MS / 1000} s.` : "The site EMS isn't answering; retrying."}>
      Lost contact
    </Badge>
  ) : (
    <LivePill at={lastOk} loading={!now} label="Live" />
  );
  const since = where.since && (where.future ? <span className="un-future" title="Dated in the future: a simulation clock runs ahead, or the date is wrong">{where.since} · future date</span> : where.since);
  return (
    <p className="un-now" aria-label="Now">
      <span className="un-now-label">Now</span>
      {badge}
      {/* The fix sits with the problem it fixes, not alone at the far end of the line. */}
      {ems && !ems.reachable && <ReachAction site={ems.site} />}
      <span className="un-now-text">
        {reading ? (
          <span data-tone={reading.tone}>{reading.text}</span>
        ) : ems?.reachable && !liveError && !now ? (
          "Asking the site EMS"
        ) : (
          <>
            {where.text}
            {since && " · "}
            {since}
          </>
        )}
        {reading && ` · ${where.text}`}
        {where.shipment && !reading && (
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
  );
}

// ---------- details ----------

function Details({ title, rec, open, onOpen, onRecord }: { title: string; rec: UnitRecord; open: boolean; onOpen(o: boolean): void; onRecord(): void }) {
  const ems = rec.ems;
  const j = rec.journey;
  const ship = [...(j?.moves ?? [])].reverse().find((m) => m.kind === "ship" && m.reference)?.reference;
  const place = rec.site ? [rec.site.name, rec.slot?.name].filter(Boolean).join(", ") : null;
  return (
    <Section
      title={title}
      id="details"
      open={open}
      onOpenChange={onOpen}
      action={
        !rec.notInOmegaStar && (
          <button type="button" className="btn ghost sm" onClick={onRecord} title="Everything Omega Star keeps for this serial">
            Serial record
          </button>
        )
      }
    >
      <dl className="un-facts">
        {!rec.notInOmegaStar && (
          <>
            <dt>Serial number</dt>
            <dd>
              <Code value={rec.serial.serial_no} />
            </dd>
          </>
        )}
        {rec.part && (
          <>
            <dt>Part</dt>
            <dd>{rec.part.name}</dd>
          </>
        )}
        {place && (
          <>
            <dt>Site</dt>
            <dd>{place}</dd>
          </>
        )}
        <dt>Site EMS</dt>
        <dd>{ems ? emsSiteWords(ems.site, rec.site).replace(/^the /, "").replace(/^./, (c) => c.toUpperCase()) : "None yet"}</dd>
        {rec.scenario && (
          <>
            <dt>Simulation</dt>
            <dd>{scenarioName(rec.scenario)}</dd>
          </>
        )}
      </dl>
      <MoreDetails className="un-details">
        <dl className="un-facts">
          {!rec.notInOmegaStar && (
            <>
              <dt>Omega Star id</dt>
              <dd>
                <Code value={rec.serial.id} truncate="middle" />
              </dd>
            </>
          )}
          {rec.part && (
            <>
              <dt>Part number</dt>
              <dd>
                <Code value={rec.part.part_number} />
              </dd>
            </>
          )}
          <dt>Site EMS codes</dt>
          <dd>
            {ems ? (
              <>
                <Code value={ems.site} /> <Code value={ems.system} />
                <span className="un-note"> Found by {VIA[ems.via]}.</span>
              </>
            ) : (
              <>
                Looked for controller id <Code value={conventionSystemId(rec.serial.serial_no)} />
              </>
            )}
          </dd>
          {rec.site && (
            <>
              <dt>Site codes</dt>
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
              <dt>Simulation code</dt>
              <dd>
                <Code value={rec.scenario} />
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
    </Section>
  );
}

// ---------- history ----------

function History({ title, log, onShipment }: { title: string; log: { lines: LogLine[]; gaps: string[] } | null; onShipment(id: string): void }) {
  const [shown, setShown] = useState(PAGE);
  const lines = log?.lines ?? [];
  // The source only says something when there is more than one.
  const many = new Set(lines.map((l) => l.source)).size > 1;
  const alerts = lines.filter((l) => l.level === "critical").length;
  return (
    <Section
      title={title}
      id="history"
      className="un-log"
      count={log ? lines.length : null}
      badges={alerts > 0 ? <Badge tone="bad" count={alerts}>{alerts === 1 ? "alarm" : "alarms"}</Badge> : null}
      defaultOpen={false}
      persistKey="deploy.unit.history"
    >
      {!log ? (
        <div className="un-sk-log" aria-busy="true" aria-label="Getting the history">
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
          {lines.length === 0 && <Empty>Nothing recorded yet</Empty>}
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

// ---------- inside the unit ----------

interface InsideProps {
  title: string;
  rec: UnitRecord;
  now: Live | null;
  /** The controller stopped answering: the tiles hold the reading from this time. */
  staleSince: number | null;
  history: Point[];
  tile: string;
  onTile(id: string): void;
  onPart(p: BuiltPart): void;
}

/** PCU, storage and hives live from the site EMS, its cables, and the parts it was built with. Absent when there's none of these. */
function Inside({ title, rec, now, staleSince, history, tile, onTile, onPart }: InsideProps) {
  // The hive and engine values the sim driver writes: a Sim badge here, unless the whole page is already Sim.
  const [illustrative, setIllustrative] = useState(false);
  useEffect(() => {
    let alive = true;
    if (rec.ems) void simDriven(rec.ems).then((x) => alive && setIllustrative(x));
    return () => {
      alive = false;
    };
  }, [rec.ems]);
  const ts = useMemo(() => (now ? tiles(now, history) : []), [now, history]);
  const attention = ts.filter((t) => t.tone === "bad" || t.tone === "warn");
  const bad = attention.some((t) => t.tone === "bad");
  const parts = builtWith(rec.journey ?? null);
  // Opens itself for a fault or a deep-linked tile; otherwise closed until opened.
  const [own, setOwn] = useState<boolean | null>(null);
  const isOpen = own ?? (attention.length > 0 || !!tile);
  if (!now && !parts.length && !rec.links.length) return null;
  const shownTile = ts.find((t) => t.id === tile) ?? null;
  return (
    <Section
      title={title}
      id="inside"
      className="un-parts"
      count={ts.length + rec.links.length + parts.length}
      badges={
        <>
          {attention.length > 0 && (
            <Badge tone={bad ? "bad" : "warn"} tip={attention.map((t) => `${t.name}: ${t.words}`).join(" · ")}>
              {bad ? "Fault" : "Needs a look"}
            </Badge>
          )}
          {illustrative && !rec.simulated && <Sim compact tip="The hive and engine values come from the simulator." />}
        </>
      }
      open={isOpen}
      onOpenChange={setOwn}
    >
      {now && (
        <>
          <h3>{staleSince ? `Last reading, ${cellTime(new Date(staleSince).toISOString())}` : "Live"}</h3>
          <div className={`un-tiles${staleSince ? " stale" : ""}`}>
            {ts.map((t) => (
              <TileBox key={t.id} t={t} on={tile === t.id} onClick={() => onTile(t.id)} />
            ))}
          </div>
          {shownTile && <Signals t={shownTile} />}
        </>
      )}
      {rec.links.length > 0 && (
        <>
          <h3>Cables</h3>
          <ul className="f-rows">
            {rec.links.map((l, i) => (
              <li key={`link-${i}`}>
                <Row title={l.text} badge={<StatusBadge entity="connection" value={l.status} plain />} fact={fmtM(l.lengthM)} hint={[CLASS_LABEL[l.cls] ?? l.cls, l.peer].filter(Boolean).join(" · ")} />
              </li>
            ))}
          </ul>
        </>
      )}
      {parts.length > 0 && (
        <>
          <h3>Built with</h3>
          <ul className="f-rows un-built">
            {parts.map((b) => (
              <li key={b.id} data-depth={b.depth}>
                <Row
                  title={b.name}
                  fact={b.fittedAt ? `Fitted ${cellTime(b.fittedAt)}` : statusWord("serial", b.status).label}
                  hint={[b.serial, b.part].filter(Boolean).join(" · ")}
                  onOpen={() => onPart(b)}
                />
              </li>
            ))}
          </ul>
        </>
      )}
    </Section>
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

function Trend({ title, history, now }: { title: string; history: Point[]; now: Live | null }) {
  if (!history.length) return null;
  const mins = Math.round((history[history.length - 1].at - history[0].at) / 60_000);
  const kws = history.map((h) => h.kw);
  const rated = now?.metrics?.metrics?.system?.rated_power_kw;
  const hiKw = typeof rated === "number" && rated > 0 ? rated : niceCeil(Math.max(1, ...kws.filter((v): v is number => v !== null)) * 1.2);
  const lastKw = [...kws].reverse().find((v) => v !== null);
  const lastSoc = [...history].reverse().find((h) => h.soc !== null)?.soc;
  return (
    <Section
      title={title}
      id="trend"
      className="un-live"
      defaultOpen={false}
      persistKey="deploy.unit.trend"
      action={<span className="un-caption">{history.length > 1 ? `Last ${Math.max(1, mins)} min` : "Just started"}</span>}
    >
      <div className="un-trend">
        <Spark points={kws} label="Power" value={lastKw === undefined || lastKw === null ? "—" : `${lastKw.toFixed(1)} kW`} lo={0} hi={hiKw} range={`0–${Math.round(hiKw)} kW${typeof rated === "number" ? " (rated)" : ""}`} />
        <Spark points={history.map((h) => h.soc)} label="Heat storage" value={lastSoc === undefined || lastSoc === null ? "—" : `${Math.round(lastSoc)} %`} lo={0} hi={100} range="0–100 %" />
      </div>
    </Section>
  );
}

// ---------- what it's been told to do ----------

function Commands({ title, rec, now }: { title: string; rec: UnitRecord; now: Live }) {
  const mine = now.policy?.attributions?.find((a) => a.subject === rec.ems?.system);
  const supported = canDo(now.status?.supported_commands ?? []);
  const detail = now.status?.mode_detail;
  const control = detail ? (/^AUTO$/i.test(detail.trim()) ? "Under automatic control" : `Under ${controlWords(detail)}`) : null;
  const refused = now.commands.filter((c) => /REJECT|FAIL/i.test(c.state)).length;
  return (
    <Section
      title={title}
      id="commands"
      className="un-doing"
      count={now.commands.length}
      badges={refused > 0 ? <Badge tone="warn" count={refused}>refused</Badge> : null}
      defaultOpen={false}
      persistKey="deploy.unit.commands"
    >
      <p className="un-doing-lead">{sentences(doingSentence(now), control, mine?.detail)}</p>
      {now.policy?.headline && (
        <p className="un-policy">
          <span className="muted">Site policy:</span> {sentences(now.policy.headline, now.policy.blockedReason)}
        </p>
      )}
      {now.commands.length === 0 ? (
        <Empty>None sent to this unit yet</Empty>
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
      {supported.length > 0 && <p className="un-note">{sentences(`The site EMS can ${supported.join(", ")}`)}</p>}
    </Section>
  );
}

// ---------- tiles ----------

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

// ---------- history rows ----------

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
