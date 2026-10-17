// Deployment › Commission: scan a P3's label and watch it go from "label read" to "online" in one
// card (./RunView.tsx over ./flow.ts and ./words.ts). The run lives in ./live.ts so agents
// (./tools.ts) and people share it; Recent scans come from Omegastar, so every device sees them.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, BookOpen, Camera, Check, ExternalLink, QrCode, ScanQrCode, Settings2, Tablet, X } from "lucide-react";
import { isDesktop } from "../../omega";
import { asConnectError } from "../../omega/connect";
import { COMMISSIONING_TYPES, followTypes } from "../../omega/data/follow";
import { onlineAt, useFleet } from "../../omega/fleet";
import { hasOmegastarKey } from "../../omega/settings";
import { useSettings } from "../../shell/agent/store";
import { copyViewLink, linkFor, shareServer } from "../../shell/share";
import { Empty, LivePill, MoreDetails, Problem, SimBadge, Status, When, type Tone } from "../../ui/human";
import type { PageProps } from "../types";
import { CameraPanel } from "./CameraPanel";
import { nextStep, outcome, type StepId } from "./flow";
import { CommissionGuide } from "./Guide";
import { clear, rerunFrom, resume, start, useCommission } from "./live";
import { parseP3Qr } from "./p3Qr";
import { PairCard } from "./Pair";
import { ActivityList, RunCard, RunDetails, usePersonName, WEB_APP } from "./RunView";
import { liveGaps, liveTransport, viaRelay } from "./runtime";
import { loadAllProvisionings, loadSites, recentScans, type RecentScan } from "./sitesData";
import { builtOn, isSimUnit, outcomeWords, siteName, slotName, unitName } from "./words";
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
  const [qr, setQr] = useState(() => tab.page.params?.qr ?? "");
  const [camera, setCamera] = useState(() => tab.page.params?.camera === "1");
  const [guide, setGuide] = useState(() => tab.page.params?.guide === "1");
  const input = useRef<HTMLInputElement>(null);
  const conn = `${settings?.omegastar.url ?? ""}|${hasOmegastarKey(settings)}`;
  const recent = useRecentScans(canRun, visible, conn, busy);

  // Keep the code's tail (the unit number) in view on a narrow field (#48).
  useEffect(() => {
    const el = input.current;
    if (el && qr) requestAnimationFrame(() => (el.scrollLeft = el.scrollWidth));
  }, [qr]);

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
  // A long code shows its end (the unit number), not its start.
  useEffect(() => {
    const el = input.current;
    if (el && document.activeElement !== el) el.scrollLeft = el.scrollWidth;
  }, [qr]);

  const parsed = useMemo(() => (qr.trim() ? parseP3Qr(qr) : null), [qr]);
  const sameAsRun = !!run && parsed?.ok === true && parsed.qr === run.qr;
  // The run card owns the next action once this code is running; the field only starts new ones.
  const showGo = canRun && parsed?.ok === true && !sameAsRun;

  const refocus = () => requestAnimationFrame(() => input.current?.focus());

  const go = async (opts: { single?: boolean; code?: string } = {}) => {
    const code = (opts.code ?? qr).trim();
    if (!code || busy || !canRun) return;
    setCamera(false);
    try {
      const p = parseP3Qr(code);
      if (run && p.ok && p.qr === run.qr && nextStep(run) && outcome(run) !== "failed" && !opts.code) await resume(tab.id, { settings, single: opts.single ?? stepMode });
      else await start(tab.id, code, { mode: "live", settings, single: opts.single ?? stepMode });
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

  return (
    <div className="page cm">
      <div className="toolbar">
        <ScanQrCode size={16} className="cm-ico" />
        <span className="title">Commission</span>
        <div className="spacer" />
        {pairing && canRun && (
          <button className={`btn ghost cm-tb cm-pair-btn${pair ? " on" : ""}`} aria-pressed={pair} onClick={() => setPair((v) => !v)} aria-label="Open on iPad">
            <Tablet /> <span className="cm-tb-text">Open on iPad</span>
          </button>
        )}
        {canRun ? <LivePill at={recent.at} loading={recent.loading} error={recent.error} onRefresh={recent.reload} /> : <span className="pill warn">Can't commission here</span>}
        <button className="btn ghost cm-tb" onClick={() => setGuide(true)} aria-label="Open the guide">
          <BookOpen /> <span className="cm-tb-text">Guide</span>
        </button>
        {isDesktop && (
          <button className="btn ghost icon" onClick={openSettings} aria-label="Connection settings" title="Settings › Connections">
            <Settings2 />
          </button>
        )}
      </div>

      <div className="cm-scroll">
        <div className="page-pad cm-pad">
          <div className="cm-layout">
            <div className="cm-col">
              <header className="cm-head">
                <h1>Commission a P3</h1>
                <p className="sub">Scan the unit's label to register it at its site and bring it online.</p>
              </header>

              {!canRun && (
                <section className="card cm-blocked" aria-label="Can't commission here">
                  <AlertTriangle size={18} aria-hidden className="cm-blocked-icon" />
                  <div className="cm-blocked-text">
                    {web ? (
                      <>
                        <h2>This browser can't commission</h2>
                        <p>
                          Open Omega Star at omegastar.exowatt.com/app, or use the desktop app.
                          {!touch && <span className="cm-pair-hint"> An iPad works too: point its camera at the code below.</span>}
                        </p>
                      </>
                    ) : (
                      <>
                        <h2>Set up the connection to commission</h2>
                        <p>Add the {gaps.slice(0, 3).join(", ")} in Settings.</p>
                      </>
                    )}
                    <div className="cm-blocked-acts">
                      {web ? (
                        <a className="btn primary" href={WEB_APP} target="_blank" rel="noreferrer">
                          <ExternalLink /> Open the web app
                        </a>
                      ) : (
                        <button type="button" className="btn primary" onClick={openSettings}>
                          <Settings2 /> Open settings
                        </button>
                      )}
                    </div>
                  </div>
                </section>
              )}
              {/* Not on a phone or tablet: it is the device the code would open (R3 P2 6). */}
              {(pair || (!canRun && web && !touch)) && pairCard}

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
                    <label className="cm-qr" data-state={parsed ? (parsed.ok ? "ok" : "bad") : "empty"}>
                      <QrCode size={20} aria-hidden />
                      <input
                        ref={input}
                        autoFocus={canRun}
                        disabled={!canRun}
                        spellCheck={false}
                        autoComplete="off"
                        autoCapitalize="off"
                        aria-label="P3 label code"
                        aria-describedby="cm-parse"
                        aria-invalid={parsed?.ok === false}
                        placeholder="Scan or paste the label code"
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
                    <button type="button" className={`btn cm-cam-btn${camera ? " on" : ""}`} aria-pressed={camera} disabled={!canRun} onClick={() => setCamera((c) => !c)}>
                      <Camera /> Camera
                    </button>
                  </div>
                  <div className="cm-parse-row">
                    <div id="cm-parse" className="cm-parse" aria-live="polite">
                      {!parsed ? (
                        <span className="muted">Point a scanner at the label, use the camera, or paste the code.</span>
                      ) : parsed.ok ? (
                        <span className="cm-parse-ok" title={`Serial ${parsed.serial} · hardware ${parsed.hw}`}>
                          <Check size={15} aria-hidden />
                          <b>{unit}</b>
                          <span className="muted">· built {builtOn(parsed.manufacturedOn)}</span>
                          {isSimUnit(parsed.serial) && <SimBadge compact />}
                        </span>
                      ) : (
                        <span className="cm-parse-bad" title={parsed.error}>
                          <AlertTriangle size={14} aria-hidden /> This code is incomplete or isn't a P3 label. Type the code printed under the QR.
                        </span>
                      )}
                    </div>
                    {showGo && (
                      <button type="submit" className="btn primary cm-go" disabled={busy}>
                        Commission {unit}
                      </button>
                    )}
                  </div>
                </form>
                {camera && canRun && <CameraPanel onCode={onCode} onClose={() => setCamera(false)} />}
                {!run && canRun && (
                  <MoreDetails label="Options" className="cm-options">
                    <label className="cm-check">
                      <input type="checkbox" checked={stepMode} onChange={(e) => setParams({ step: e.target.checked ? "1" : "" })} /> Pause after each step
                    </label>
                  </MoreDetails>
                )}
              </section>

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
            </div>

            {canRun && (
              <aside className="cm-side">
                <RecentScans recent={recent} history={doc.history} onPick={(code) => (setQr(code), input.current?.focus())} onSites={() => open({ kind: "deploy.sites" })} />
              </aside>
            )}
          </div>
        </div>
      </div>
      {guide && (
        <CommissionGuide
          relay={relay || !isDesktop}
          desktop={isDesktop}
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

function RecentScans({ recent, history, onPick, onSites }: { recent: ReturnType<typeof useRecentScans>; history: Hist[]; onPick(qr: string): void; onSites(): void }) {
  const fleet = useFleet();
  const personOf = usePersonName();
  // Runs on this tab that never reached Omegastar (not a label, not planned) show only here.
  const local = history.filter((h) => h.outcome === "failed" && (h.failedStep === "parse" || h.failedStep === "resolve") && Date.now() - Date.parse(h.startedAt) < DAY).slice(0, 3);
  const items = recent.items;
  return (
    <section className="card cm-recent" aria-labelledby="cm-recent-h">
      <div className="cm-recent-head">
        <h3 id="cm-recent-h" className="cm-h3">
          Recent scans
        </h3>
        <span className="muted">{recent.today || !items?.length ? "everyone · last 24 h" : "everyone · none today, the latest"}</span>
        <button type="button" className="cm-link" onClick={onSites}>
          All sites
        </button>
      </div>
      {recent.error && !items ? (
        <Problem error={recent.error} what="the recent scans" onRetry={recent.reload} />
      ) : items === null ? (
        <ul className="cm-recent-list" aria-busy="true">
          {[0, 1, 2].map((i) => (
            <li key={i} className="cm-skel" aria-hidden />
          ))}
        </ul>
      ) : items.length === 0 && local.length === 0 ? (
        <Empty compact title="No scans yet">
          Units to commission are listed on Sites.
        </Empty>
      ) : (
        <ul className="cm-recent-list">
          {items.map(({ row, site, slot }) => {
            // A scan reads Online when it is the unit's live enrollment and the fleet counts the unit online there.
            const online = row.status === "enrolled" && !!row.serialId && onlineAt(fleet.bySerial.get(row.serialId), row.siteId);
            const where = [slotName(slot), site ? siteName(site.name, site.code) : null].filter(Boolean).join(" · ");
            return (
              <li key={row.id}>
                <button type="button" onClick={() => row.qr && onPick(row.qr)} disabled={!row.qr} title={row.qr ? "Put this unit's code in the scan field" : undefined}>
                  <span className="cm-recent-name">
                    <b>{unitName(row.serial)}</b>
                    {isSimUnit(row.serial, row.scenario) && <SimBadge compact scenario={row.scenario} />}
                  </span>
                  {online ? <Status label="Online" tone="ok" value="online" /> : <Status entity="provisioning" value={row.status} />}
                  <span className="cm-recent-where muted">{where}</span>
                  <span className="cm-recent-when muted">
                    <When ts={row.lastScan?.at} sim={!!row.scenario} />
                    {row.lastScan?.operator ? ` · ${personOf(row.lastScan.operator)}` : ""}
                  </span>
                </button>
              </li>
            );
          })}
          {local.map((h) => {
            const w = outcomeWords(h);
            return (
              <li key={h.id}>
                <button type="button" onClick={() => onPick(h.qr)}>
                  <span className="cm-recent-name">
                    <b>{h.serial ? unitName(h.serial) : "Unknown label"}</b>
                  </span>
                  <Status label={w.label} tone={w.tone as Tone} value={h.outcome} />
                  <span className="cm-recent-where muted">Only on this tab</span>
                  <span className="cm-recent-when muted">
                    <When ts={h.startedAt} />
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
