// Deployment › Commission: scan a P3's label and watch it go Scan → Find slot → Add to site → Online (the
// Lifetime stepper over ./flow.ts via ./words.ts runStages). The run lives in ./live.ts so agents
// (./tools.ts) and people share it; Recent scans come from Omegastar, so every device sees them.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, BookOpen, Camera, Check, MoreHorizontal, QrCode, ScanQrCode, Settings2, Tablet, X } from "lucide-react";
import { isDesktop } from "../../omega";
import { caps } from "../../omega/platform";
import { asConnectError } from "../../omega/connect";
import { COMMISSIONING_TYPES, followTypes } from "../../omega/data/follow";
import { onlineAt, useFleet } from "../../omega/fleet";
import { hasOmegastarKey } from "../../omega/settings";
import { useSettings } from "../../shell/agent/store";
import { openOutside } from "../../shell/external";
import { copyViewLink, linkFor, shareServer } from "../../shell/share";
import { Badge, ErrorLine, FlowPage, GroupedList, Lifetime, PageHeader, Panel, Sim, type GroupDef, type ListRow } from "../../ui/flow";
import { LivePill, MenuButton, statusWord, When } from "../../ui/human";
import type { PageProps } from "../types";
import { CameraPanel } from "./CameraPanel";
import { nextStep, outcome, type StepId } from "./flow";
import { CommissionGuide } from "./Guide";
import { clear, rerunFrom, resume, start, useCommission } from "./live";
import { parseP3Qr } from "./p3Qr";
import { PairCard } from "./Pair";
import { ActivityList, RunCard, RunDetails, usePersonName, useRunOperating, WEB_APP } from "./RunView";
import { devReads, liveGaps, liveTransport, viaRelay } from "./runtime";
import { isDemoMode } from "../../demo/mode";
import { demo } from "./demo";
import { loadAllProvisionings, loadSites, recentScans, type RecentScan } from "./sitesData";
import { builtOn, isSimUnit, outcomeWords, runStages, siteName, slotName, unitName } from "./words";
import "./commission.css";

const openSettings = () => dispatchEvent(new CustomEvent("omega:open-settings", { detail: { section: "connections" } }));
const PAIR_TAB = { page: { kind: "deploy.commission", params: { camera: "1" } }, space: "deployment" };

/** Everyone's scans in the last day, from Omegastar, followed while the tab is on screen. */
function useRecentScans(enabled: boolean, visible: boolean, conn: string, kick: unknown) {
  const [state, setState] = useState<{ items: RecentScan[] | null; today: boolean; at: number | null; error: unknown; loading: boolean }>({
    items: null,
    today: true,
    at: null,
    error: null,
    loading: false,
  });
  const [n, setN] = useState(0);
  useEffect(() => (visible && enabled ? followTypes(COMMISSIONING_TYPES, () => setN((x) => x + 1)) : undefined), [visible, enabled]);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    setState((s) => ({ ...s, loading: true }));
    (async () => {
      const [sites, rows] = await Promise.all([loadSites(liveTransport), loadAllProvisionings(liveTransport)]);
      return recentScans(liveTransport, rows, sites);
    })().then(
      (r) => alive && setState({ ...r, at: Date.now(), error: null, loading: false }),
      (e) => alive && setState((s) => ({ ...s, error: asConnectError(e), loading: false })),
    );
    return () => {
      alive = false;
    };
  }, [enabled, n, conn, kick]);
  return { ...state, reload: useCallback(() => setN((x) => x + 1), []) };
}

export default function CommissionPage({ tab, setParams, open, visible }: PageProps) {
  const [settings] = useSettings();
  const gaps = liveGaps(settings);
  const canRun = gaps.length === 0;
  const relay = viaRelay(settings);
  const web = !isDesktop;
  const touch = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
  const pairing = linkFor(PAIR_TAB, shareServer());
  const [pair, setPair] = useState(false);
  const stepMode = tab.page.params?.step === "1";
  const { doc, busy } = useCommission(tab.id);
  const run = doc.current;
  const operating = useRunOperating(run);
  const [qr, setQr] = useState(() => tab.page.params?.qr ?? "");
  const [camera, setCamera] = useState(() => tab.page.params?.camera === "1");
  const [guide, setGuide] = useState(() => tab.page.params?.guide === "1");
  const input = useRef<HTMLInputElement>(null);
  const conn = `${settings?.omegastar.url ?? ""}|${hasOmegastarKey(settings)}`;
  // Reads work wherever Omegastar answers (the dev server's proxy too), even where scanning can't.
  const reads = canRun || devReads();
  const recent = useRecentScans(reads, visible, conn, busy);

  // Opened with a code (Sites › Commission): put it in the field (it never runs by itself).
  const paramQr = tab.page.params?.qr;
  useEffect(() => {
    if (paramQr) setQr(paramQr);
  }, [paramQr]);
  useEffect(() => {
    if (tab.page.params?.guide === "1") setGuide(true);
  }, [tab.page.params?.guide]);
  // Opened from the pairing code (camera=1): straight to the camera, once.
  const paramCamera = tab.page.params?.camera === "1";
  useEffect(() => {
    if (!paramCamera) return;
    setCamera(true);
    setParams({ camera: "" });
  }, [paramCamera, setParams]);

  // Coming back to a tab with a run: show its code (unless something else was typed).
  const runQr = run?.qr;
  useEffect(() => {
    if (!runQr) return;
    setQr((cur) => cur || runQr);
  }, [runQr]);
  // A long code shows its end (the unit number), not its start (#48).
  useEffect(() => {
    const el = input.current;
    if (el && qr && document.activeElement !== el) requestAnimationFrame(() => (el.scrollLeft = el.scrollWidth));
  }, [qr]);

  const parsed = useMemo(() => (qr.trim() ? parseP3Qr(qr) : null), [qr]);
  const sameAsRun = !!run && parsed?.ok === true && parsed.qr === run.qr;
  // The run card owns the next action once this code is running; the field only starts new ones.
  const showGo = canRun && parsed?.ok === true && !sameAsRun;

  // On a phone, focusing the field again would pop the keyboard over the run.
  const refocus = () => !touch && requestAnimationFrame(() => input.current?.focus());

  const go = async (opts: { single?: boolean; code?: string } = {}) => {
    const code = (opts.code ?? qr).trim();
    if (!code || busy || !canRun) return;
    setCamera(false);
    try {
      const p = parseP3Qr(code);
      if (run && p.ok && p.qr === run.qr && nextStep(run) && outcome(run) !== "failed" && !opts.code) await resume(tab.id, { settings, single: opts.single ?? stepMode });
      else await start(tab.id, code, { mode: isDemoMode() ? "demo" : "live", settings, single: opts.single ?? stepMode });
    } finally {
      refocus();
    }
  };

  const onContinue = () => void resume(tab.id, { settings, single: stepMode }).finally(refocus);
  const onRerunFrom = (id: StepId) => void rerunFrom(tab.id, id, { settings, single: stepMode }).finally(refocus);
  const onScanNext = () => {
    clear(tab.id);
    setQr("");
    if (tab.page.params?.qr) setParams({ qr: "" });
    refocus();
  };

  // The camera calls back once per code; through a ref so it always runs the latest `go`.
  const goRef = useRef(go);
  goRef.current = go;
  const onCode = useCallback((code: string) => {
    setQr(code);
    setCamera(false);
    void goRef.current({ code });
  }, []);

  const unit = parsed?.ok ? unitName(parsed.serial) : "";
  const pairCard = pairing ? <PairCard url={pairing} onCopy={() => void copyViewLink(PAIR_TAB)} onClose={canRun ? () => setPair(false) : undefined} /> : null;
  const stages = runStages(run, { operating });

  const header = (
    <PageHeader
      title="Commission"
      icon={<ScanQrCode size={18} aria-hidden />}
      // Can't commission here: the one blocked line below says so (a header badge would repeat it).
      badges={reads ? <LivePill at={recent.at} loading={recent.loading} error={recent.error} onRefresh={recent.reload} /> : null}
      actions={
        <>
          {pairing && canRun && !touch && (
            <button type="button" className={`btn${pair ? " on" : ""}`} aria-pressed={pair} onClick={() => setPair((v) => !v)}>
              <Tablet /> Open on iPad
            </button>
          )}
          <button type="button" className="btn" onClick={() => setGuide(true)}>
            <BookOpen /> Guide
          </button>
        </>
      }
      tip="Scan a P3's label to put it on its site and bring it online. Scanning again is always safe."
    />
  );

  const scanCard = (
    <section className="card cm-scan" aria-label="Scan a label">
      <form
        className="cm-form"
        onSubmit={(e) => {
          e.preventDefault();
          // A scanner types the code and Enter: the same code again continues or restarts it.
          if (canRun && parsed?.ok && !busy) void go();
        }}
      >
        <div className="cm-form-row">
          <button type="button" className={`btn primary cm-cam-btn${camera ? " on" : ""}`} aria-pressed={camera} disabled={!canRun} onClick={() => setCamera((c) => !c)}>
            <Camera /> {camera ? "Close camera" : "Scan with camera"}
          </button>
          <label className="cm-qr" data-state={parsed ? (parsed.ok ? "ok" : "bad") : "empty"}>
            <QrCode size={20} aria-hidden />
            <input
              ref={input}
              autoFocus={canRun && !touch}
              disabled={!canRun}
              spellCheck={false}
              autoComplete="off"
              autoCapitalize="off"
              aria-label="P3 label code"
              aria-describedby="cm-parse"
              aria-invalid={parsed?.ok === false}
              placeholder="…or scan / paste the label code"
              value={qr}
              onChange={(e) => setQr(e.target.value)}
              onFocus={(e) => e.currentTarget.select()}
              onBlur={(e) => (e.currentTarget.scrollLeft = e.currentTarget.scrollWidth)}
            />
            {qr && canRun && (
              <button type="button" className="btn ghost icon cm-clear" aria-label="Clear the code" onClick={() => (setQr(""), input.current?.focus())}>
                <X />
              </button>
            )}
          </label>
        </div>
        {/* The run card already names the unit its code belongs to. */}
        {((parsed && !(sameAsRun && parsed.ok)) || showGo) && (
          <div className="cm-parse-row">
            <div id="cm-parse" className="cm-parse" aria-live="polite">
              {parsed?.ok ? (
                <span className="cm-parse-ok" title={`Serial ${parsed.serial} · hardware ${parsed.hw}`}>
                  <Check size={15} aria-hidden />
                  <b>{unit}</b>
                  <span className="muted">· built {builtOn(parsed.manufacturedOn)}</span>
                  {isSimUnit(parsed.serial) && <Sim compact />}
                </span>
              ) : parsed ? (
                <span className="cm-parse-bad" title={parsed.error}>
                  <AlertTriangle size={14} aria-hidden /> Not a P3 label. Type the code printed under the QR.
                </span>
              ) : null}
            </div>
            {showGo && (
              <button type="submit" className="btn primary cm-go" disabled={busy}>
                Commission {unit}
              </button>
            )}
          </div>
        )}
      </form>
      {camera && canRun && <CameraPanel onCode={onCode} onClose={() => setCamera(false)} />}
      {isDemoMode() && !run && (
        <div className="cm-samples" role="group" aria-label="Sample units">
          <p className="muted">Demo workspace: no unit at hand? Commission a sample one.</p>
          {demo.samples().slice(0, 3).map((x) => (
            <button key={x.serial} type="button" className="btn ghost" disabled={busy} onClick={() => void go({ code: x.qr })}>
              {x.serial} · {x.note}
            </button>
          ))}
        </div>
      )}
    </section>
  );

  const blocked = !canRun && (
    <div className="f-error cm-blocked" role="alert" title={web ? "Scanning needs the Omega Star web app, an iPad or the desktop app." : undefined}>
      <AlertTriangle size={14} aria-hidden className="f-error-icon" />
      <span className="f-error-text">{web ? "Can't commission here" : `Add the ${gaps.slice(0, 3).join(", ")} to commission`}</span>
      {web ? (
        <button type="button" className="btn primary" onClick={() => openOutside(WEB_APP)}>
          Open the web app ↗
        </button>
      ) : (
        <button type="button" className="btn primary" onClick={openSettings}>
          <Settings2 /> Open settings
        </button>
      )}
    </div>
  );

  const main = (
    <>
      {/* Where nothing can scan, the steps and the scan field would only read as broken. */}
      {(canRun || run) && <Lifetime stages={stages} label={run ? `Commissioning ${unitName(run.serial)}` : "Commissioning steps"} className="cm-life" />}
      {blocked}
      {/* Not on a phone or tablet: it is the device the code would open (R3 P2 6). */}
      {(pair || (!canRun && web && !touch && !run)) && pairCard}
      {canRun && scanCard}
      {run && (
        <>
          <RunCard
            run={run}
            busy={busy}
            web={web}
            onContinue={onContinue}
            onRerunFrom={onRerunFrom}
            onScanNext={onScanNext}
            onOpen={(page) => open(page)}
            onSignIn={() => location.reload()}
            onSettings={openSettings}
          />
          <ActivityList run={run} web={web} />
          <RunDetails run={run} busy={busy} stepMode={stepMode} onStepMode={(on) => setParams({ step: on ? "1" : "" })} onRerunFrom={onRerunFrom} />
        </>
      )}
    </>
  );

  // A scan row puts its code in the field; where nothing can scan, it opens the unit instead.
  const pick = (code: string, serial: string) => {
    if (canRun) return void (setQr(code), input.current?.focus());
    if (serial && serial !== "—") open({ kind: "deploy.unit", params: { serial } });
  };
  const side = reads ? (
    <RecentScans
      recent={recent}
      history={doc.history}
      stepMode={stepMode}
      onStepMode={run || !canRun ? undefined : (on) => setParams({ step: on ? "1" : "" })}
      onPick={pick}
      onSites={() => open({ kind: "deploy.sites" })}
    />
  ) : undefined;

  return (
    <div className="cm-root">
      <FlowPage className="cm">
        {header}
        {main}
        {side}
      </FlowPage>
      {guide && (
        <CommissionGuide
          relay={relay || !isDesktop}
          desktop={isDesktop && caps.directSiteEms}
          onClose={() => {
            setGuide(false);
            if (tab.page.params?.guide) setParams({ guide: "" });
          }}
        />
      )}
    </div>
  );
}

// ---------- recent scans ----------

type Hist = ReturnType<typeof useCommission>["doc"]["history"][number];
const DAY = 86_400_000;
const LOCAL = "\u0000local";

interface RecentProps {
  recent: ReturnType<typeof useRecentScans>;
  history: Hist[];
  stepMode: boolean;
  /** Absent while a run is on screen (its More details has the same switch). */
  onStepMode?(on: boolean): void;
  onPick(qr: string, serial: string): void;
  onSites(): void;
}

/** Recent scans by site: unit · status · when. A row puts the unit's code in the scan field. */
export function recentGroups(
  items: readonly RecentScan[],
  local: readonly Hist[],
  isOnline: (r: RecentScan) => boolean,
  onPick: (qr: string, serial: string) => void,
  who: (email: string | null | undefined) => string,
): GroupDef[] {
  const bySite = new Map<string, { label: string; rows: ListRow[]; failed: number; newest: string }>();
  for (const it of items) {
    const { row, site, slot } = it;
    const key = site?.id ?? row.siteId ?? "?";
    const g = bySite.get(key) ?? { label: site ? siteName(site.name, site.code) : "No site", rows: [], failed: 0, newest: "" };
    const online = isOnline(it);
    const w = statusWord("provisioning", row.status);
    if (row.status === "failed") g.failed += 1;
    g.newest = g.newest || (row.lastScan?.at ?? "");
    g.rows.push({
      key: row.id,
      title: unitName(row.serial),
      sim: isSimUnit(row.serial, row.scenario),
      badge: online ? <Badge tone="good" plain>Online</Badge> : <Badge tone={row.status === "failed" ? "bad" : row.status === "enrolled" ? "info" : "neutral"} plain>{w.label}</Badge>,
      fact: <When ts={row.lastScan?.at} sim={!!row.scenario} />,
      hint: [slotName(slot), row.serial, row.lastScan?.operator ? `scanned by ${who(row.lastScan.operator)}` : ""].filter(Boolean).join(" · "),
      onOpen: row.qr ? () => onPick(row.qr!, row.serial) : undefined,
    });
    bySite.set(key, g);
  }
  const groups: GroupDef[] = [...bySite.entries()].map(([key, g], i) => ({
    key,
    label: g.label,
    rows: g.rows,
    mix: g.failed ? [{ label: "failed", count: g.failed, tone: "bad" as const }] : undefined,
    attention: g.failed > 0,
    // The site with the newest scan opens: it is where the person is working.
    open: i === 0,
  }));
  if (local.length)
    groups.push({
      key: LOCAL,
      label: "On this device only",
      attention: true,
      rows: local.map((h) => {
        const w = outcomeWords(h);
        return {
          key: h.id,
          title: h.serial ? unitName(h.serial) : "Unknown label",
          badge: <Badge tone={w.tone === "ok" ? "good" : w.tone === "bad" || w.tone === "warn" || w.tone === "info" ? w.tone : "neutral"} plain>{w.label}</Badge>,
          fact: <When ts={h.startedAt} />,
          hint: "Never reached Omega Star: not a P3 label, or not planned at any site",
          onOpen: () => onPick(h.qr, h.serial ?? ""),
        };
      }),
    });
  return groups;
}

function RecentScans({ recent, history, stepMode, onStepMode, onPick, onSites }: RecentProps) {
  const fleet = useFleet();
  const personOf = usePersonName();
  // Runs on this tab that never reached Omegastar (not a label, not planned) show only here.
  const local = history.filter((h) => h.outcome === "failed" && (h.failedStep === "parse" || h.failedStep === "resolve") && Date.now() - Date.parse(h.startedAt) < DAY).slice(0, 3);
  const items = recent.items;
  // A scan reads Online when it is the unit's live enrollment and the fleet counts the unit online there.
  const isOnline = ({ row }: RecentScan) => row.status === "enrolled" && !!row.serialId && onlineAt(fleet.bySerial.get(row.serialId), row.siteId);
  const groups = useMemo(() => recentGroups(items ?? [], local, isOnline, onPick, personOf), [items, local.length, fleet, onPick, personOf]); // eslint-disable-line react-hooks/exhaustive-deps
  const total = (items?.length ?? 0) + local.length;
  const more = [
    { key: "sites", label: "All sites", onSelect: onSites },
    ...(onStepMode ? [{ key: "step", label: "Pause after each step", checked: stepMode, onSelect: () => onStepMode(!stepMode), separator: true }] : []),
  ];
  return (
    <Panel
      title={recent.today || !items?.length ? "Recent scans" : "Latest scans"}
      count={items ? total : null}
      className="cm-recent"
      action={<MenuButton label="Recent scans options" button={<MoreHorizontal size={16} aria-hidden />} buttonClass="btn ghost icon" align="end" items={more} />}
    >
      {recent.error && !items ? (
        <ErrorLine error={recent.error} what="the recent scans" onRetry={recent.reload} />
      ) : items === null ? (
        <ul className="cm-recent-list" aria-busy="true">
          {[0, 1, 2].map((i) => (
            <li key={i} className="cm-skel" aria-hidden />
          ))}
        </ul>
      ) : (
        <GroupedList groups={groups} label="Recent scans by site" empty="No scans yet" />
      )}
    </Panel>
  );
}
