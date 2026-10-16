import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, Box, Camera, Check, CheckCircle2, ChevronRight, Copy, ExternalLink, Film, Link2, Loader2, Maximize2, Printer, Radio, RotateCcw, ScanLine, Smartphone, X } from "lucide-react";
import type { PageProps } from "../types";
import { isDesktop } from "../../omega";
import { asset } from "../../omega/platform";
import { useOsStatus } from "../../omega/data";
import { CameraScanner } from "./CameraScanner";
import { P3Model } from "./P3Model";
import { STAGE_MEDIA } from "./media";
import { useDemoSession, type DemoSession, type DemoUnit } from "./session";
import { demoAppBase, demoUrl, LABELS, NEXT, STAGES, time } from "./presentation";
import { QrCode } from "./QrCode";
import "./demo.css";

export default function P3DemoPage({ tab, visible, setParams, setTitle }: PageProps) {
  const id = tab.page.params?.session;
  const controller = tab.page.params?.view === "controller";
  const live = useDemoSession(id, visible);
  const [selected, select] = useState("P3-DEMO-0001");
  const [panel, setPanel] = useState<"pair" | "labels" | null>(null);
  const [camera, setCamera] = useState(false);
  const [notice, setNotice] = useState("");
  const [resetting, setResetting] = useState(false);
  const [copy, setCopy] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const status = useOsStatus();
  const webBase = demoAppBase(location.origin, import.meta.env.BASE_URL, isDesktop ? status.serverUrl : undefined);
  const session = live.session;
  const latest = session?.events.at(-1);

  useEffect(() => { setTitle(controller ? "P3 · iPad controller" : "P3 · Commissioning demo"); }, [controller, setTitle]);
  useEffect(() => { if (latest?.serial) select(latest.serial); }, [latest?.id, latest?.serial]);
  useEffect(() => { if (!visible) setCamera(false); }, [visible]);
  useEffect(() => { setResetting(false); setCamera(false); }, [session?.generation]);

  const enter = async () => {
    try {
      const created = await live.create();
      setParams({ session: created.id, view: "display" });
      if (!isDesktop) history.replaceState(history.state, "", demoUrl(created.id, "display"));
    } catch { /* the transport shows the error */ }
  };
  const scan = useCallback((qr: string) => {
    setCamera(false);
    setNotice("");
    void live.act({ type: "scan", qr: qr.trim() }).then(() => setNotice("QR accepted. The display has the latest registration.")).catch(() => {});
  }, [live.act]);
  const unit = session?.units.find((u) => u.serial === selected) ?? session?.units[0];
  const advance = async () => {
    if (!unit) return;
    setNotice("");
    await live.act({ type: "advance", serial: unit.serial, expectedStage: unit.stage }).catch(() => {});
  };
  const reset = async () => {
    if (!resetting) return setResetting(true);
    await live.act({ type: "reset" }).then(() => setResetting(false)).catch(() => {});
  };
  const pair = session ? demoUrl(session.id, "controller", webBase) : "";
  const copyLink = async () => {
    try { await navigator.clipboard.writeText(pair); setCopy(true); setTimeout(() => setCopy(false), 2000); }
    catch { setNotice("Select and copy the controller link in the pairing panel."); }
  };

  return <div ref={root} className={`page p3d${controller ? " p3d-controller" : ""}`}>
    <div className="p3d-wrap">
      <header className="p3d-header">
        <div className="p3d-brand"><img src={asset("/brand/exowatt-white.png")} alt="" onError={(e) => { e.currentTarget.style.display = "none"; }} /><span>DEPLOYMENT LAB <i>/</i> P3</span></div>
        <div className="p3d-header-actions"><span className="p3d-badge"><span /> Interactive demo</span>{session && <span className={`p3d-sync${live.connected ? " online" : ""}`} role="status"><Radio size={13} />{live.connected ? "Screens synced" : "Reconnecting"}</span>}</div>
      </header>
      {(live.error || notice) && <div className={`p3d-notice${live.error ? " error" : ""}`} role={live.error ? "alert" : "status"}>{live.error || notice}{live.error && <button onClick={live.refresh}>Refresh</button>}</div>}
      {!session || !unit ? <Landing loading={live.loading || live.busy} onStart={() => void enter()} visible={visible} /> : <>
        <div className="p3d-title-row"><div><div className="p3d-eyebrow">{controller ? "IPAD CONTROLLER" : "EXOWATT FIELD EXPERIENCE"} <span>•</span> DEMO SITE 01</div><h1>{controller ? "The next move is yours." : "From one scan to online."}</h1><p>{controller ? "Scan the P3 label. Advance each check. Watch the display respond." : "A real camera. A shared session. The P3 journey, brought to life."}</p></div>
          <div className="p3d-actions">{!controller && <><button className="p3d-btn" onClick={() => setPanel("labels")}><Printer size={16} /> QR labels</button><button className="p3d-btn primary" onClick={() => setPanel("pair")}><Smartphone size={17} /> Pair iPad</button><button className="p3d-icon-btn" title="Present fullscreen" aria-label="Present fullscreen" onClick={() => void root.current?.requestFullscreen?.()}><Maximize2 size={17} /></button></>}{controller && <a className="p3d-btn" href={demoUrl(session.id, "display", webBase)} target="_blank" rel="noreferrer"><ExternalLink size={16} /> Display</a>}</div>
        </div>
        {!controller && <Metrics session={session} />}
        <div className="p3d-main-grid">
          <div className="p3d-stage-column">{controller ? <section className="p3d-card p3d-control-card"><div className="p3d-section-label"><ScanLine size={17} /> FIELD ACTION</div><h2>{unit.stage === "planned" ? "Start with the label." : LABELS[unit.stage]}</h2><p>Use the iPad’s rear camera to read a printed demo P3 label.</p>{camera ? <CameraScanner onCode={scan} onClose={() => setCamera(false)} /> : <button className="p3d-camera-launch" disabled={live.busy || !live.connected} onClick={() => setCamera(true)}><span><Camera size={30} /></span><strong>Scan P3 QR code</strong><small>Open the real camera</small></button>}<ManualScan onScan={scan} disabled={live.busy || !live.connected} /><div className="p3d-control-divider" /><UnitIdentity unit={unit} /><StageAction unit={unit} busy={live.busy} disabled={!live.connected} onAdvance={() => void advance()} /></section> : <StagePlayer unit={unit} visible={visible} />}
            <section className="p3d-card p3d-fleet"><div className="p3d-section-head"><div><span className="p3d-section-label">SITE MANIFEST</span><h2>Six units. One shared view.</h2></div><span className="p3d-muted">Select a P3</span></div><div className="p3d-unit-grid">{session.units.map((u) => <button key={u.serial} className={`p3d-unit${unit.serial === u.serial ? " selected" : ""}`} onClick={() => select(u.serial)} aria-pressed={unit.serial === u.serial}><span className="p3d-unit-top"><Box size={19} /><b>{u.slot}</b><i data-stage={u.stage} /></span><strong>{u.serial.replace("P3-DEMO-", "P3 · ")}</strong><span>{LABELS[u.stage]}</span></button>)}</div></section>
          </div>
          <aside className="p3d-details-column"><section className="p3d-card p3d-record"><div className="p3d-section-label"><Link2 size={16} /> SHARED REGISTRATION</div><UnitIdentity unit={unit} /><Progress unit={unit} /><dl><div><dt>Site</dt><dd>Demo site 01</dd></div><div><dt>Placement</dt><dd>Slot {unit.slot}</dd></div><div><dt>EMS identity</dt><dd>{STAGES.indexOf(unit.stage) >= 2 ? `DEMO-EMS-${unit.slot}` : "Awaiting enrollment"}</dd></div><div><dt>Commissioning</dt><dd>{unit.stage === "commissioned" ? `DEMO-COMMISSION-${unit.slot}` : "Checks in progress"}</dd></div></dl><div className="p3d-record-note"><span />{unit.stage === "planned" ? "Waiting for a QR scan from the iPad." : `Updated at ${time(session.updatedAt)} · revision ${session.revision}`}</div></section>
            <Activity session={session} />
          </aside>
        </div>
        <footer className="p3d-footer"><div><span className="p3d-badge subtle">Demo EMS</span><span>Camera scans and screen updates are live. EMS responses are simulated. Isaac scenes are prerecorded.</span></div><div className="p3d-reset"><span>{status.account?.name || status.account?.email} · {session.id.slice(-8)}</span><button className="p3d-text-btn" disabled={live.busy} onClick={() => void reset()}><RotateCcw size={13} />{resetting ? "Confirm reset" : "Reset demo"}</button>{resetting && <button className="p3d-text-btn" onClick={() => setResetting(false)}>Cancel</button>}</div></footer>
      </>}
    </div>
    {session && panel && <div className="p3d-modal-backdrop" onClick={() => setPanel(null)}><section className={`p3d-modal${panel === "labels" ? " p3d-label-modal" : ""}`} role="dialog" aria-modal="true" aria-label={panel === "pair" ? "Pair your iPad" : "P3 QR labels"} onClick={(e) => e.stopPropagation()}><button className="p3d-icon-btn p3d-modal-close" aria-label="Close dialog" onClick={() => setPanel(null)}><X size={20} /></button>{panel === "pair" ? <><span className="p3d-section-label">TWO SCREENS. ONE EXPERIENCE.</span><h2>Put the demo in your hands.</h2><p>Scan this link with the iPad camera, open Safari, and sign in to Omega Star with the same Exowatt account as this display.</p><div className="p3d-pair-qr"><QrCode value={pair} label="Open the iPad controller" size={220} /><div><span className="p3d-badge"><span /> Session ready</span><h3>Then scan a P3 label.</h3><p>The controller registers the unit and advances the EMS checks. This display follows every action.</p><button className="p3d-btn" onClick={() => { setPanel("labels"); }}><Printer size={16} /> Show unit labels <ChevronRight size={15} /></button></div></div><label className="p3d-link-label">CONTROLLER LINK<input readOnly value={pair} onFocus={(e) => e.target.select()} /></label><div className="p3d-modal-actions"><button className="p3d-btn" onClick={() => void copyLink()}><Copy size={16} />{copy ? "Copied" : "Copy link"}</button><a className="p3d-btn primary" href={pair} target="_blank" rel="noreferrer">Open controller <ArrowRight size={16} /></a></div><p className="p3d-small">Keep both devices on a network that can reach Omega Star. Camera access requires HTTPS and permission in Safari.</p></> : <><span className="p3d-section-label">PRINT · PLACE · SCAN</span><h2>P3 demo labels</h2><p>Print these labels or show them on another screen. Scanning registers the selected unit; later checks use the controller buttons.</p><div className="p3d-labels">{session.units.map((u) => <div key={u.serial} className="p3d-print-label"><QrCode value={u.qr} label={`QR for ${u.serial}`} size={160} /><b>{u.serial}</b><span>DEMO SITE 01 · SLOT {u.slot}</span><small>{u.qr}</small></div>)}</div><div className="p3d-modal-actions"><button className="p3d-btn primary" onClick={() => window.print()}><Printer size={16} /> Print labels</button><button className="p3d-btn" onClick={() => setPanel("pair")}><Smartphone size={16} /> Pair iPad</button></div></>}</section></div>}
  </div>;
}

function Landing({ loading, onStart, visible }: { loading: boolean; onStart(): void; visible: boolean }) {
  return <section className="p3d-landing"><div><span className="p3d-eyebrow">OMEGA STAR / INTERACTIVE COMMISSIONING</span><h1>Meet the P3.<br /><em>Bring it online.</em></h1><p>Take the iPad into the field. Scan a unit. See its registration appear, link its demo EMS identity, and move the whole story forward.</p><button className="p3d-btn primary large" disabled={loading} onClick={onStart}>{loading ? <Loader2 size={19} className="p3d-spin" /> : <ArrowRight size={19} />} {loading ? "Connecting…" : "Start a shared demo"}</button><div className="p3d-landing-notes"><span><Camera size={16} /> Real camera scan</span><span><Radio size={16} /> Shared across screens</span><span><Film size={16} /> Recorded Isaac scenes</span></div></div><div className="p3d-landing-model"><P3Model visible={visible} stage="planned" /></div></section>;
}

function Metrics({ session }: { session: DemoSession }) {
  const registered = session.units.filter((u) => u.stage !== "planned").length;
  const online = session.units.filter((u) => STAGES.indexOf(u.stage) >= 3).length;
  const complete = session.units.filter((u) => u.stage === "commissioned").length;
  return <div className="p3d-metrics">{[{ label: "Units registered", value: registered, detail: "QR identity verified", icon: ScanLine }, { label: "Connected to demo EMS", value: online, detail: "Simulated handshake", icon: Radio }, { label: "Commissioned", value: complete, detail: "Ready for operations", icon: CheckCircle2 }].map(({ label, value, detail, icon: Icon }) => <div className="p3d-metric" key={label}><span className="p3d-metric-icon"><Icon size={20} /></span><div><span>{label}</span><strong>{value}<small>/ 6</small></strong><p>{detail}</p></div><div className="p3d-meter" aria-hidden>{session.units.map((u, i) => <i key={u.serial} className={i < value ? "filled" : ""} />)}</div></div>)}</div>;
}

function StagePlayer({ unit, visible }: { unit: DemoUnit; visible: boolean }) {
  const [mode, setMode] = useState<"film" | "model">("film");
  const [state, setState] = useState<"playing" | "ended" | "error">("playing");
  const video = useRef<HTMLVideoElement>(null);
  const clip = STAGE_MEDIA[unit.stage];
  useEffect(() => {
    setState("playing");
    if (mode !== "film" || !visible) return;
    void video.current?.play().catch(() => setState("ended"));
    return () => video.current?.pause();
  }, [clip.src, unit.serial, mode, visible]);
  return <section className="p3d-card p3d-player"><div className="p3d-player-toolbar"><span><span className="p3d-live-dot" />{unit.serial} <i>/</i> {unit.slot}</span><div className="p3d-segments"><button className={mode === "film" ? "active" : ""} onClick={() => setMode("film")}><Film size={14} /> Scene</button><button className={mode === "model" ? "active" : ""} onClick={() => setMode("model")}><Box size={14} /> 3D model</button></div></div><div className="p3d-media">{mode === "model" ? <P3Model visible={visible} stage={unit.stage} /> : <><video key={`${clip.src}:${unit.serial}`} ref={video} src={clip.src} poster={clip.poster} muted playsInline preload="metadata" controls onEnded={() => setState("ended")} onError={() => setState("error")} aria-label={clip.title} /><div className="p3d-media-tag"><Film size={13} /> Recorded Isaac Sim</div>{state === "error" && <div className="p3d-media-error"><p>This recorded scene could not load.</p><button className="p3d-btn" onClick={() => setMode("model")}>View P3 model</button></div>}</>}{mode === "film" && <div className="p3d-scene-caption"><span>{String(STAGES.indexOf(unit.stage) + 1).padStart(2, "0")} / 05</span><div><h2>{clip.title}</h2><p>{clip.description}</p></div></div>}</div><div className="p3d-player-foot"><span><Smartphone size={14} />{unit.stage === "commissioned" ? "Unit complete. Scan the next P3 on the iPad." : unit.stage === "planned" ? "Waiting for the iPad to scan a P3 label." : "Continue on the iPad to reveal the next scene."}</span>{mode === "film" && state === "ended" && <button onClick={() => { if (video.current) { video.current.currentTime = 0; void video.current.play().catch(() => {}); } }}><RotateCcw size={13} /> Replay</button>}</div></section>;
}

function UnitIdentity({ unit }: { unit: DemoUnit }) {
  return <div className="p3d-identity"><div><span className="p3d-muted">EXOWATT P3 · SLOT {unit.slot}</span><h2>{unit.serial}</h2></div><span className="p3d-stage-badge" data-stage={unit.stage}>{unit.stage === "commissioned" && <Check size={13} />}{LABELS[unit.stage]}</span></div>;
}

function Progress({ unit }: { unit: DemoUnit }) {
  const current = STAGES.indexOf(unit.stage);
  return <ol className="p3d-progress">{STAGES.map((stage, i) => <li key={stage} data-state={i < current ? "done" : i === current ? "current" : "pending"}><span>{i < current || stage === "commissioned" && current === 4 ? <Check size={13} /> : i + 1}</span><div><strong>{LABELS[stage]}</strong><small>{["Printed QR label", "Serial + slot matched", "Demo EMS identity linked", "Demo connection verified", "Checklist complete"][i]}</small></div></li>)}</ol>;
}

function StageAction({ unit, busy, disabled, onAdvance }: { unit: DemoUnit; busy: boolean; disabled: boolean; onAdvance(): void }) {
  const next = NEXT[unit.stage];
  if (unit.stage === "planned") return <p className="p3d-action-hint"><ScanLine size={17} /> Scan this unit’s printed label to register it.</p>;
  if (!next) return <div className="p3d-complete"><CheckCircle2 size={24} /><div><strong>This P3 is commissioned.</strong><p>Scan the next unit to keep the demo moving.</p></div></div>;
  return <div className="p3d-next-action"><p>{next.detail}</p><button className="p3d-btn primary large" disabled={busy || disabled} onClick={onAdvance}>{busy ? <Loader2 size={19} className="p3d-spin" /> : <ArrowRight size={19} />}{busy ? "Updating both screens…" : next.title}</button><span>Simulated EMS · saved to this shared demo</span></div>;
}

function ManualScan({ onScan, disabled }: { onScan(qr: string): void; disabled: boolean }) {
  const [qr, setQr] = useState("");
  return <details className="p3d-manual"><summary>Use a USB scanner or paste a code</summary><form onSubmit={(e) => { e.preventDefault(); if (qr.trim()) { onScan(qr); setQr(""); } }}><label htmlFor="p3d-scan-input">P3 QR contents</label><input id="p3d-scan-input" value={qr} onChange={(e) => setQr(e.target.value)} placeholder="exowatt://p3-v…" autoComplete="off" disabled={disabled} /><button className="p3d-btn" disabled={disabled || !qr.trim()} type="submit">Register QR <ArrowRight size={14} /></button></form></details>;
}

function Activity({ session }: { session: DemoSession }) {
  return <section className="p3d-card p3d-activity"><div className="p3d-section-head"><span className="p3d-section-label">SESSION ACTIVITY</span><span className="p3d-pulse" /></div><ol aria-live="polite" aria-relevant="additions">{session.events.slice(-5).reverse().map((event) => <li key={event.id}><span className="p3d-event-dot" /><div><p>{event.message}</p><time dateTime={event.at}>{time(event.at)}</time></div></li>)}</ol></section>;
}
