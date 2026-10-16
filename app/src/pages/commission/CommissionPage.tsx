// Deployment › Commission: scan a P3's QR and watch it go into Omegastar and the site EMS, step
// by step (./flow.ts). The run lives in ./live.ts so agents (./tools.ts) and people share it.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle, BookOpen, Camera, Check, ChevronRight, Copy, Cpu, ExternalLink, History, Loader2, QrCode, RotateCcw, ScanQrCode, Settings2, Tablet, X,
} from "lucide-react";
import { isDesktop } from "../../omega";
import { useUnitState } from "../../omega/data/operating";
import { omegastarHost } from "../../omega/osRest";
import { useSettings } from "../../shell/agent/store";
import { webPageUrl } from "../../shell/deepLink";
import type { PageRef } from "../../omega/types";
import type { PageProps } from "../types";
import { CameraPanel } from "./CameraPanel";
import { demo } from "./demo";
import { fmtMs, nextStep, openItems, outcome, shortId, stepsFor, stepInfo, failedStep, type Run, type StepId, type StepState, type Exchange } from "./flow";
import { CommissionGuide } from "./Guide";
import { clear, rerunFrom, resume, start, useCommission } from "./live";
import { parseP3Qr } from "./p3Qr";
import { PairCard } from "./Pair";
import { effectiveMode, liveGaps, viaRelay } from "./runtime";
import "./commission.css";

const SETTINGS_CODES = new Set(["not_configured", "unauthorized", "auth_failed", "tls", "needs_desktop", "forbidden"]);
const openSettings = () => dispatchEvent(new CustomEvent("omega:open-settings", { detail: { section: "connections" } }));
/** Servers write "the site EMS …"; a headline starts with a capital (but never a host or an id). */
const sentence = (t: string) => (/^[a-z]+(\s|$)/.test(t) ? t[0].toUpperCase() + t.slice(1) : t);
const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });

function copy(text: string) {
  void navigator.clipboard?.writeText(text).catch(() => {});
}

/** Where an iPad opens Commission: this web app, or (desktop) the Omegastar in Settings. */
function pairUrl(omegastarUrl: string | undefined): string | null {
  const base = isDesktop ? (omegastarUrl ? `${omegastarUrl.replace(/\/+$/, "")}/app/` : null) : `${location.origin}${import.meta.env.BASE_URL}`;
  return base ? webPageUrl(base, "deploy.commission", { camera: "1" }) : null;
}

export default function CommissionPage({ tab, space, setParams, open }: PageProps) {
  const [settings] = useSettings();
  const mode = effectiveMode(settings);
  const gaps = liveGaps(settings);
  const relay = mode === "live" && viaRelay();
  const pairing = mode === "live" ? pairUrl(settings?.omegastar.url) : null;
  const [pair, setPair] = useState(false);
  const stepMode = tab.page.params?.step === "1";
  const { doc, busy } = useCommission(tab.id);
  const run = doc.current;
  const [qr, setQr] = useState(() => tab.page.params?.qr ?? "");
  const [camera, setCamera] = useState(() => tab.page.params?.camera === "1");
  const [guide, setGuide] = useState(() => tab.page.params?.guide === "1");
  const input = useRef<HTMLInputElement>(null);

  // Opened with a code (Sites › Commission this unit): put it in the field.
  const paramQr = tab.page.params?.qr;
  useEffect(() => {
    if (paramQr) setQr(paramQr);
  }, [paramQr]);
  useEffect(() => {
    if (tab.page.params?.guide === "1") setGuide(true);
  }, [tab.page.params?.guide]);
  // Opened from the pairing code (/app/?open=deploy.commission&camera=1): straight to the camera, once.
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
    requestAnimationFrame(() => document.activeElement === input.current && input.current?.select());
  }, [runQr]);

  const parsed = useMemo(() => (qr.trim() ? parseP3Qr(qr) : null), [qr]);
  const sameAsRun = !!run && parsed?.ok === true && parsed.qr === run.qr;
  const pending = run ? nextStep(run) : null;
  const canContinue = sameAsRun && !!pending && !busy;

  const refocus = () => requestAnimationFrame(() => input.current?.select());

  const go = async (opts: { single?: boolean; code?: string } = {}) => {
    const code = (opts.code ?? qr).trim();
    if (!code || busy) return;
    setCamera(false);
    try {
      if (run && parseP3Qr(code).ok && parseP3Qr(code).qr === run.qr && nextStep(run) && !opts.code) await resume(tab.id, { settings, single: opts.single ?? stepMode });
      else await start(tab.id, code, { mode, settings, single: opts.single ?? stepMode });
    } finally {
      refocus();
    }
  };

  const retry = (id: StepId) => void (async () => {
    try {
      if (run?.steps[id].status === "fail") await resume(tab.id, { settings, single: stepMode });
      else await rerunFrom(tab.id, id, { settings, single: stepMode });
    } finally {
      refocus();
    }
  })();

  // The camera calls back once per code; through a ref so it always runs the latest `go`.
  const goRef = useRef(go);
  goRef.current = go;
  const onCode = useCallback((code: string) => {
    setQr(code);
    setCamera(false);
    void goRef.current({ code });
  }, []);

  const primaryLabel = busy ? "Running…" : canContinue ? (run!.steps[pending!].status === "fail" ? `Retry ${stepInfo(pending!).verb}` : stepMode ? "Next step" : "Continue") : stepMode ? "Start" : "Commission";

  return (
    <div className="page cm">
      <div className="toolbar">
        <ScanQrCode size={16} className="cm-ico" />
        <span className="title">Commission</span>
        <div className="cm-seg" role="group" aria-label="How to run">
          <button className={`btn ghost${!stepMode ? " on" : ""}`} aria-pressed={!stepMode} onClick={() => setParams({ step: "" })}>
            Run all
          </button>
          <button className={`btn ghost${stepMode ? " on" : ""}`} aria-pressed={stepMode} onClick={() => setParams({ step: "1" })}>
            Step through
          </button>
        </div>
        <div className="spacer" />
        {pairing && (
          <button className={`btn ghost${pair ? " on" : ""}`} aria-pressed={pair} onClick={() => setPair((v) => !v)} title="Open this page on an iPad">
            <Tablet /> iPad
          </button>
        )}
        <ModeBadge mode={mode} host={omegastarHost(settings)} relay={relay} />
        <button className="btn ghost" onClick={() => setGuide(true)} aria-label="Open the guide">
          <BookOpen /> Guide
        </button>
        <button className="btn ghost icon" onClick={openSettings} aria-label="Connection settings" title="Settings › Connections">
          <Settings2 />
        </button>
      </div>

      <div className="cm-scroll">
      <div className="page-pad cm-pad">
        <div className="page-head">
          <div>
            <div className="eyebrow">{space.name}</div>
            <h1>Commission a P3</h1>
            <p className="sub">Scan the unit's QR. One scan records it in Omegastar and enrolls it in the site EMS.</p>
          </div>
        </div>

        {pair && pairing && <PairCard url={pairing} onClose={() => setPair(false)} />}

        <section className="card cm-scan" aria-label="Scan">
          {relay && (
            <div className="cm-demo-note cm-relay-note">
              <span className="cm-dot" aria-hidden />
              <span>
                <b>Live.</b> Omegastar records the scan, then the site relay enrolls the unit on its site EMS; this page follows it until the unit is online.
                Units on a simulated site are labelled with their scenario.
              </span>
            </div>
          )}
          {mode === "demo" && (
            <div className="cm-demo-note">
              <span className="cm-dot" aria-hidden />
              <span>
                <b>Demo mode.</b> Simulated Omegastar and site EMS, scenario <code>p3-qr-sim</code>; nothing leaves this machine.
                {!isDesktop && !viaRelay() ? (
                  <> Live runs in the desktop app or the Omega Star web app.</>
                ) : (
                  gaps.length > 0 &&
                  settings?.commission.mode !== "demo" && (
                    <>
                      {" "}To go live, add the {gaps.slice(0, 3).join(", ")} in{" "}
                      <button className="cm-link" onClick={openSettings}>
                        Settings › Connections
                      </button>
                      .
                    </>
                  )
                )}
              </span>
            </div>
          )}
          <form
            className="cm-form"
            onSubmit={(e) => {
              e.preventDefault();
              void go();
            }}
          >
            <label className="cm-qr" data-state={parsed ? (parsed.ok ? "ok" : "bad") : "empty"}>
              <QrCode size={18} aria-hidden />
              <input
                ref={input}
                autoFocus
                spellCheck={false}
                autoComplete="off"
                autoCapitalize="off"
                aria-label="P3 QR code"
                aria-describedby="cm-parse"
                placeholder="Scan or paste a P3 QR code"
                value={qr}
                onChange={(e) => setQr(e.target.value)}
                onFocus={(e) => e.currentTarget.select()}
              />
              {qr && (
                <button type="button" className="btn ghost icon cm-clear" aria-label="Clear the code" onClick={() => (setQr(""), input.current?.focus())}>
                  <X />
                </button>
              )}
            </label>
            <button type="button" className={`btn cm-cam-btn${camera ? " on" : ""}`} aria-pressed={camera} aria-label="Scan with the camera" onClick={() => setCamera((c) => !c)}>
              <Camera /> Camera
            </button>
            <button type="submit" className="btn primary cm-go" disabled={busy || !parsed} aria-label={primaryLabel}>
              {busy ? <Loader2 className="cm-spin" /> : null}
              {primaryLabel}
            </button>
          </form>
          <div id="cm-parse" className="cm-parse" aria-live="polite">
            {!parsed ? (
              <span className="muted">
                A scanner types the code and presses Enter. The label reads like <code>exowatt://p3-v0-5-1-20261015-P3-SIM-0101</code>.
              </span>
            ) : parsed.ok ? (
              <span className="cm-parse-ok">
                <Check size={14} aria-hidden />
                <span>
                  Serial <b className="mono">{parsed.serial}</b>
                  <i>·</i>hardware <span className="mono">{parsed.hw}</span>
                  <i>·</i>built <span className="mono">{parsed.manufacturedOn}</span>
                </span>
              </span>
            ) : (
              <span className="cm-parse-bad">
                <AlertTriangle size={14} aria-hidden /> {parsed.error}
              </span>
            )}
          </div>
          {mode === "demo" && (
            <div className="cm-samples" aria-label="Sample codes">
              <span className="cm-samples-label">Samples</span>
              {demo.samples().map((s) => (
                <button key={s.serial} type="button" className="cm-sample" onClick={() => (setQr(s.qr), input.current?.focus())} title={s.qr} aria-label={`Use sample ${s.serial}: ${s.note}`}>
                  <span className="mono">{s.serial}</span>
                  <span className="muted">{s.note}</span>
                </button>
              ))}
            </div>
          )}
          {camera && <CameraPanel onCode={onCode} onClose={() => setCamera(false)} />}
        </section>

        <div className="cm-main">
          <div className="cm-col">
            <Stepper run={run} relay={run?.relay ?? relay} busy={busy} onRetry={retry} />
            {run && run.exchanges.length > 0 && <Payload exchanges={run.exchanges} />}
          </div>
          <aside className="cm-side">
            {run ? (
              <ResultCard
                run={run}
                busy={busy}
                live={mode === "live"}
                onOpen={(page) => open(page)}
                onNew={() => (clear(tab.id), setQr(""), input.current?.focus())}
              />
            ) : (
              <Recent history={doc.history} onPick={(code) => (setQr(code), input.current?.focus())} />
            )}
            {run && <Log run={run} />}
          </aside>
        </div>
      </div>
      </div>
      {guide && (
        <CommissionGuide
          onClose={() => {
            setGuide(false);
            if (tab.page.params?.guide) setParams({ guide: "" });
          }}
        />
      )}
    </div>
  );
}

function ModeBadge({ mode, host, relay }: { mode: "demo" | "live"; host: string; relay: boolean }) {
  if (mode === "demo")
    return (
      <span className="pill warn cm-mode" title="Simulated Omegastar and site EMS">
        Demo
      </span>
    );
  return (
    <span className="pill ok cm-mode" title={relay ? `Live: ${host}; the site relay enrolls` : `Live: ${host}`}>
      Live · {host}
    </span>
  );
}

// ---------- stepper ----------

function Mark({ n, st }: { n: number; st: StepState["status"] }) {
  return (
    <span className="cm-mark" data-status={st} aria-hidden>
      {st === "ok" ? <Check size={13} strokeWidth={2.5} /> : st === "fail" ? <X size={13} strokeWidth={2.5} /> : st === "warn" ? "!" : st === "running" ? <span className="cm-ring" /> : n}
    </span>
  );
}

const STATUS_WORD: Record<StepState["status"], string> = { idle: "Waiting", running: "Running", ok: "Done", warn: "Done, with notes", fail: "Failed" };

function Stepper({ run, relay, busy, onRetry }: { run: Run | null; relay: boolean; busy: boolean; onRetry(id: StepId): void }) {
  return (
    <ol className="cm-steps" aria-label="Steps">
      {stepsFor(relay).map((s, i) => {
        const st: StepState = run?.steps[s.id] ?? { status: "idle", facts: [], warnings: [], tries: 0 };
        const ran = st.status !== "idle";
        return (
          <li key={s.id} className="cm-step" data-status={st.status} aria-label={`${s.title}: ${STATUS_WORD[st.status]}`}>
            <Mark n={i + 1} st={st.status} />
            <div className="cm-step-body">
              <div className="cm-step-head">
                <span className="cm-step-title">{s.title}</span>
                <span className="cm-where">{s.where}</span>
                <span className="cm-step-meta">
                  {st.tries > 1 && <span className="cm-tries">try {st.tries}</span>}
                  {st.ms !== undefined && st.status !== "running" && <span className="cm-ms">{fmtMs(st.ms)}</span>}
                  {st.status === "running" && <span className="cm-ms">…</span>}
                  {ran && st.status !== "fail" && st.status !== "running" && s.id !== "done" && !busy ? (
                    <button className="btn ghost cm-redo" onClick={() => onRetry(s.id)} aria-label={`Run again from ${s.title}`} title="Run again from here">
                      <RotateCcw />
                    </button>
                  ) : (
                    <span className="cm-redo-ph" aria-hidden />
                  )}
                </span>
              </div>
              {!ran ? (
                <p className="cm-blurb">{s.blurb}</p>
              ) : st.status === "fail" && st.error ? (
                <div className="cm-error" role="alert">
                  <div className="cm-error-head">
                    <strong>{sentence(st.error.message)}</strong>
                    <span className="cm-code">
                      {st.error.status ? `${st.error.status} · ` : ""}
                      {st.error.code}
                    </span>
                  </div>
                  {st.error.hint && <p className="cm-hint">{st.error.hint}</p>}
                  <div className="cm-error-actions">
                    <button className="btn" onClick={() => onRetry(s.id)} disabled={busy} aria-label={`Retry from ${s.title}`}>
                      <RotateCcw /> Retry from here
                    </button>
                    {SETTINGS_CODES.has(st.error.code) && (
                      <button className="btn ghost" onClick={openSettings}>
                        <Settings2 /> Settings › Connections
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <>
                  {st.note && <p className="cm-note">{st.note}</p>}
                  {st.facts.length > 0 && (
                    <dl className="cm-facts">
                      {st.facts.map((f) => (
                        <div key={f.label} className={`cm-fact${f.wide ? " wide" : ""}`} data-tone={f.tone}>
                          <dt>{f.label}</dt>
                          <dd className={f.mono ? "mono" : undefined} title={f.value}>
                            {f.value}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  )}
                  {s.id === "link" && run?.linked && run.linked.checklist.length > 0 && st.status !== "running" && (
                    <ul className="cm-checks" aria-label="Commissioning checklist">
                      {run.linked.checklist.map((c) => (
                        <li key={c.code} data-status={c.status} title={c.title}>
                          {c.status === "pass" ? <Check size={13} strokeWidth={2.5} aria-hidden /> : <span className="cm-check-open" aria-hidden />}
                          <span className="mono">{c.code}</span>
                          <span className="cm-check-st">{c.status}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                  {st.warnings.length > 0 && (
                    <ul className="cm-warns">
                      {st.warnings.map((w) => (
                        <li key={w}>
                          <AlertTriangle size={13} aria-hidden /> {w}
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

// ---------- result, recent, log, payload ----------

function IdRow({ label, value, href }: { label: string; value: string | null | undefined; href?: string }) {
  return (
    <div className="cm-id">
      <dt>{label}</dt>
      <dd>
        <span className="mono" title={value ?? undefined}>
          {value ? shortId(value) : "—"}
        </span>
        {value && (
          <span className="cm-id-acts">
            <button className="btn ghost icon" onClick={() => copy(value)} aria-label={`Copy ${label}`} title="Copy">
              <Copy />
            </button>
            {href && (
              <a className="btn ghost icon" href={href} target="_blank" rel="noreferrer" aria-label={`Open ${label}`} title="Open">
                <ExternalLink />
              </a>
            )}
          </span>
        )}
      </dd>
    </div>
  );
}

function ResultCard({ run, busy, live, onOpen, onNew }: { run: Run; busy: boolean; live: boolean; onOpen(page: PageRef): void; onNew(): void }) {
  const [settings] = useSettings();
  const o = outcome(run);
  const failed = failedStep(run);
  const open = openItems(run);
  const total = Object.values(run.steps).reduce((t, s) => t + (s.ms ?? 0), 0);
  const base = (settings?.omegastar.url ?? "").replace(/\/$/, "");
  const prov = run.resolved?.provisioning.omegastar_provisioning_id ?? null;
  const commissioning = run.linked?.commissioningId ?? run.scanned?.commissioning.omegastar_commissioning_id ?? null;
  const emsSite = run.result?.ems_site_id ?? run.resolved?.deployment.ems_site_id ?? null;
  // Live and done: once the mirror shows the unit installed, commissioned, EMS-ONLINE and linked, it is operating (OS 2.6).
  const serialId = run.resolved?.unit.omegastar_serial_id ?? run.scanned?.unit.omegastar_serial_id ?? null;
  const operating = useUnitState(live && o === "done" ? serialId : null).state === "operating";
  const pill =
    o === "done" ? <span className="pill ok">{operating ? "Operating · EMS online" : "Commissioned"}</span>
    : o === "warn" ? (
      open.length ? <span className="pill warn">Enrolled · {open.map((c) => c.code).join(", ")} open</span> : <span className="pill warn">Commissioned, with notes</span>
    )
    : o === "failed" ? <span className="pill bad">Stopped at {stepInfo(failed!).verb}</span>
    : busy || o === "running" ? <span className="pill">Running</span>
    : <span className="pill">Paused before {stepInfo(nextStep(run)!).verb}</span>;
  const d = run.resolved?.deployment;
  return (
    <section className="card cm-result" aria-label="Result">
      <div className="cm-result-head">
        <div className="eyebrow">Unit</div>
        {pill}
      </div>
      <div className="cm-serial mono">{run.serial ?? "—"}</div>
      <div className="cm-where-line muted">
        {d ? (
          <>
            {d.site_name ?? d.site_code} <ChevronRight size={12} aria-hidden /> {d.slot_code ?? "—"}
          </>
        ) : (
          "Not resolved yet"
        )}
      </div>
      <dl className="cm-ids">
        <IdRow label="Provisioning" value={prov} href={live && prov ? `${base}/api/v1/provisionings/${prov}` : undefined} />
        <IdRow label="Commissioning" value={commissioning} href={live && commissioning ? `${base}/api/v1/commissionings/${commissioning}` : undefined} />
        <IdRow label="EMS site" value={emsSite} href={live && emsSite ? `https://cloud-ems.dev.example.internal/site-console/${emsSite}/` : undefined} />
        <IdRow label="EMS system" value={run.result?.ems_system_id ?? run.resolved?.provisioning.ems_system_id} />
      </dl>
      {live && serialId && run.serial && run.scanned && (
        <div className="cm-result-links">
          <button className="btn ghost" onClick={() => onOpen({ kind: "deploy.unit", params: { serial: run.serial! } })}>
            <Cpu /> Unit
          </button>
          <button className="btn ghost" onClick={() => onOpen({ kind: "os.entity", params: { type: "serial", id: serialId, at: "timeline" } })}>
            <History /> History
          </button>
        </div>
      )}
      <div className="cm-result-foot">
        <span className="muted">
          {run.mode === "demo" ? "Demo" : "Live"} · {clock(run.startedAt)}
          {total > 0 && <> · {fmtMs(total)}</>}
        </span>
        <button className="btn" onClick={onNew} disabled={busy}>
          New scan
        </button>
      </div>
    </section>
  );
}

function Recent({ history, onPick }: { history: { id: string; qr: string; serial: string | null; outcome: string; startedAt: string; failedStep: StepId | null }[]; onPick(qr: string): void }) {
  return (
    <section className="card cm-recent" aria-label="Recent scans">
      <div className="eyebrow">Recent scans</div>
      {history.length === 0 ? (
        <p className="muted cm-recent-empty">Units you commission on this tab show up here.</p>
      ) : (
        <ul>
          {history.slice(0, 8).map((h) => (
            <li key={h.id}>
              <button onClick={() => onPick(h.qr)} title={h.qr}>
                <span className="mono">{h.serial ?? h.qr}</span>
                <span className={`cm-out cm-out-${h.outcome}`}>{h.outcome === "done" ? "commissioned" : h.outcome === "warn" ? "with notes" : h.outcome === "failed" ? `failed at ${h.failedStep}` : "paused"}</span>
                <span className="muted cm-recent-time">{clock(h.startedAt)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Log({ run }: { run: Run }) {
  const box = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const el = box.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [run.log.length]);
  return (
    <section className="card cm-log" aria-label="Log">
      <div className="eyebrow">Log</div>
      <ol ref={box}>
        {run.log.map((l, i) => (
          <li key={i} data-level={l.level}>
            <time className="mono">{clock(l.at)}</time>
            <span className="cm-log-dot" aria-hidden />
            <span className="cm-log-text" title={l.text}>
              {l.text}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Payload({ exchanges }: { exchanges: Exchange[] }) {
  return (
    <details className="card cm-payload">
      <summary>
        <ChevronRight size={14} className="cm-chev" aria-hidden />
        <span className="cm-payload-title">Payload</span>
        <span className="muted">
          {exchanges.length} call{exchanges.length === 1 ? "" : "s"}, exactly as sent and received
        </span>
      </summary>
      <ol className="cm-xs">
        {exchanges.map((x) => (
          <li key={x.id}>
            <details>
              <summary>
                <ChevronRight size={13} className="cm-chev" aria-hidden />
                <span className="cm-method">{x.method}</span>
                <span className="cm-path mono">{x.path}</span>
                <span className={`cm-status ${x.ok ? "ok" : "bad"}`}>{x.status || "no answer"}</span>
                <span className="cm-ms">{fmtMs(x.ms)}</span>
              </summary>
              <div className="cm-x-body">
                <div className="cm-x-label">
                  {x.service === "omegastar" ? "To Omegastar" : "To the site EMS"} · {stepInfo(x.step).title}
                </div>
                {x.request !== undefined && (
                  <>
                    <div className="cm-x-label">Sent</div>
                    <pre>{JSON.stringify(x.request, null, 2)}</pre>
                  </>
                )}
                <div className="cm-x-label">Received</div>
                <pre>{typeof x.response === "string" ? x.response : JSON.stringify(x.response, null, 2)}</pre>
              </div>
            </details>
          </li>
        ))}
      </ol>
    </details>
  );
}
