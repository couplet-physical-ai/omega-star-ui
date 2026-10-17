// A commissioning run as a person reads it: one unit card that changes in place (label read →
// found → registered → online) with a single next action, a plain activity list, and the
// technical trace (the seven steps, ids, every server call) behind "More details".

import { useCallback, useEffect, useRef } from "react";
import { AlertTriangle, Check, ChevronRight, ClipboardCheck, Cpu, ExternalLink, Loader2, MapPin, RotateCcw, ScanQrCode, X } from "lucide-react";
import { useLookup } from "../../omega/data";
import { useUnitState } from "../../omega/data/operating";
import type { PageRef } from "../../omega/types";
import { Code, ErrorNote, MoreDetails, SimBadge } from "../../ui/human";
import { fmtMs, nextStep, openItems, outcome, stepsFor, type Exchange, type Run, type StepId, type StepState } from "./flow";
import {
  ACTION_LABEL,
  activity,
  checklistWords,
  FACT_LABEL,
  isSimUnit,
  STEP_WORD,
  WHERE_WORD,
  milestones,
  noLocation,
  nth,
  placeOf,
  problemFor,
  runLede,
  runPill,
  unitName,
  type Milestone,
  type Pill,
  type ProblemAction,
} from "./words";

const EMS_CONSOLE = "https://cloud-ems.dev.example.internal/site-console";
export const WEB_APP = "https://omegastar.exowatt.com/app/p/deploy.commission?space=deployment";
const clock = (iso: string) =>
  iso
    ? new Date(iso).toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      })
    : "";
const clockS = (iso: string) =>
  new Date(iso).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });

export function PillView({ pill }: { pill: Pill }) {
  return (
    <span className={`pill h-status cm-pill${pill.tone !== "neutral" ? ` ${pill.tone}` : ""}`} aria-live="polite">
      {pill.busy ? <Loader2 size={11} className="cm-spin" aria-hidden /> : <span className="h-dot" aria-hidden />}
      {pill.label}
    </span>
  );
}

// ---------- milestones ----------

function Mark({ m, n }: { m: Milestone; n: number }) {
  const st = m.status;
  return (
    <span className="cm-mark" data-status={st} aria-hidden>
      {st === "ok" ? (
        <Check size={14} strokeWidth={2.5} />
      ) : st === "fail" ? (
        <X size={14} strokeWidth={2.5} />
      ) : st === "warn" ? (
        "!"
      ) : st === "running" ? (
        <span className="cm-ring" />
      ) : (
        n
      )}
    </span>
  );
}

const MILESTONE_WORD: Record<Milestone["status"], string> = {
  idle: "not started",
  running: "in progress",
  partial: "in progress",
  ok: "done",
  warn: "done, with a note",
  fail: "stopped",
};

export function Milestones({ items }: { items: Milestone[] }) {
  return (
    <ol className="cm-ms-list" aria-label="Progress">
      {items.map((m, i) => (
        <li key={m.id} className="cm-ms-item" data-status={m.status} aria-label={`${m.title}: ${MILESTONE_WORD[m.status]}. ${m.detail}`}>
          <Mark m={m} n={i + 1} />
          <div className="cm-ms-text">
            <span className="cm-ms-title">{m.title}</span>
            <span className="cm-ms-detail">{m.detail}</span>
          </div>
        </li>
      ))}
    </ol>
  );
}

// ---------- the unit card ----------

export interface RunActions {
  /** Retry the failed step, or take the next one. */
  onContinue(): void;
  onRerunFrom(id: StepId): void;
  onScanNext(): void;
  onOpen(page: PageRef): void;
  onSignIn(): void;
  onSettings(): void;
}

export function RunCard({ run, busy, web, ...act }: { run: Run; busy: boolean; web: boolean } & RunActions) {
  const o = outcome(run);
  const personOf = usePersonName();
  const serialId = run.resolved?.unit.omegastar_serial_id ?? run.scanned?.unit.omegastar_serial_id ?? null;
  const operating = useUnitState(o === "done" || o === "warn" ? serialId : null).state === "operating";
  const pill = runPill(run, busy, operating);
  const problem = busy ? null : problemFor(run, { web });
  const d = run.resolved?.deployment;
  const place = placeOf(run);
  const scan = run.scanned?.scan;
  const name = unitName(run.serial);
  const sim = isSimUnit(run.serial, d?.scenario);
  const commissioning = run.linked?.commissioningId ?? run.scanned?.commissioning.omegastar_commissioning_id ?? null;
  const emsSite = run.result?.ems_site_id ?? null;
  const checks = checklistWords(run.linked?.checklist ?? []);
  const waiting = !busy && o === "warn" && openItems(run).length > 0;
  const paused = !busy && o === "ready" && !!nextStep(run);
  const sites = () =>
    act.onOpen({
      kind: "deploy.sites",
      params: {
        ...(d?.omegastar_site_id ? { site: d.omegastar_site_id } : {}),
        ...(run.resolved ? { unit: run.resolved.provisioning.omegastar_provisioning_id } : {}),
      },
    });

  const runAction = (a: ProblemAction) => {
    if (a === "scan-again") act.onScanNext();
    else if (a === "retry" || a === "keep-waiting" || a === "continue") act.onContinue();
    else if (a === "sign-in") (web ? act.onSignIn : act.onSettings)();
    else if (a === "open-sites") sites();
    else if (a === "settings") act.onSettings();
  };
  const problemButton =
    problem?.action === "open-web" ? (
      <a className="btn primary" href={WEB_APP} target="_blank" rel="noreferrer">
        <ExternalLink /> {ACTION_LABEL["open-web"]}
      </a>
    ) : problem?.action ? (
      <button type="button" className="btn primary" onClick={() => runAction(problem.action!)}>
        {problem.retryable ? <RotateCcw /> : problem.action === "scan-again" ? <ScanQrCode /> : null}
        {ACTION_LABEL[problem.action]}
      </button>
    ) : null;

  return (
    <section className="card cm-run" aria-label={`${name}: ${pill.label}`}>
      <header className="cm-run-head">
        <div className="cm-run-title">
          <h2>{name}</h2>
          {sim && <SimBadge scenario={d?.scenario} />}
          {run.serial && <Code value={run.serial} />}
        </div>
        <PillView pill={pill} />
      </header>
      {(place || o !== "failed") && (
        <p className="cm-run-lede">
          {place ? (
            <>
              <MapPin size={13} aria-hidden /> {place}
              {scan?.scanned_at && (
                <span className="muted">
                  {" "}
                  · scanned {clock(scan.scanned_at)}
                  {scan.operator ? ` by ${personOf(scan.operator)}` : ""}
                </span>
              )}
            </>
          ) : (
            <span className="muted">Not found yet</span>
          )}
        </p>
      )}
      {!problem && <p className="cm-run-next">{runLede(run, busy, operating)}</p>}

      <Milestones items={milestones(run, { operating })} />

      {!problem && run.steps.locate.status !== "idle" && run.steps.locate.status !== "running" && !run.gps && (
        <p className="cm-run-warn" role="note">
          <AlertTriangle size={14} aria-hidden /> {noLocation(web)}
        </p>
      )}

      {problem && (
        <ErrorNote
          className="cm-problem"
          title={problem.title}
          detail={<span className="cm-problem-detail">{problem.detail}</span>}
          action={
            <div className="cm-problem-acts">
              {problemButton}
              {problem.action !== "scan-again" && (
                <button type="button" className="btn ghost" onClick={act.onScanNext}>
                  Scan another unit
                </button>
              )}
              {problem.action === "scan-again" && run.steps.resolve.status === "fail" && (
                <button type="button" className="btn ghost" onClick={sites}>
                  Open Sites
                </button>
              )}
            </div>
          }
        >
          {problem.fix}
        </ErrorNote>
      )}

      {checks.length > 0 && (
        <div className="cm-checks-row">
          <span className="cm-checks-label">Checklist</span>
          <ul className="cm-checks" aria-label="Commissioning checklist">
            {checks.map((c) => (
              <li key={c.code} data-tone={c.tone} title={c.note ?? `${c.name}: ${c.label}`}>
                {c.status === "pass" ? <Check size={13} strokeWidth={2.5} aria-hidden /> : <span className="cm-check-open" aria-hidden />}
                <span>{c.name}</span>
                {c.status !== "pass" && <span className="cm-check-st">{c.label}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}

      {(run.resolved || !problem) && (
        <div className="cm-run-acts">
          <div className="cm-run-links">
            {run.serial && run.resolved && (
              <button
                type="button"
                className="btn"
                onClick={() =>
                  act.onOpen({
                    kind: "deploy.unit",
                    params: { serial: run.serial! },
                  })
                }
              >
                <Cpu /> Open unit
              </button>
            )}
            {commissioning && (
              <button
                type="button"
                className="btn"
                onClick={() =>
                  act.onOpen({
                    kind: "os.entity",
                    params: { type: "commissioning", id: commissioning },
                  })
                }
              >
                <ClipboardCheck /> Checklist
              </button>
            )}
            {d?.omegastar_site_id && (
              <button
                type="button"
                className="btn"
                onClick={() =>
                  act.onOpen({
                    kind: "os.entity",
                    params: { type: "site", id: d.omegastar_site_id! },
                  })
                }
              >
                <MapPin /> Site
              </button>
            )}
            {emsSite && run.result && (
              <a className="btn" href={`${EMS_CONSOLE}/${encodeURIComponent(emsSite)}/`} target="_blank" rel="noreferrer">
                <ExternalLink /> Open in Cloud EMS
              </a>
            )}
          </div>
          <div className="cm-run-main">
            {paused && (
              <button type="button" className="btn primary" onClick={act.onContinue}>
                Continue
              </button>
            )}
            {waiting && (
              <button type="button" className="btn" onClick={() => act.onRerunFrom("enroll")}>
                <RotateCcw /> Keep waiting
              </button>
            )}
            {!problem && !paused && (
              <button type="button" className={`btn${o === "done" || o === "warn" ? " primary" : ""}`} onClick={act.onScanNext} disabled={busy}>
                <ScanQrCode /> {o === "done" || o === "warn" ? "Scan next unit" : "New scan"}
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

/** Email → the person's name when the mirror has them, else the address's name part ("pprashanth"). */
export function usePersonName(): (email: string | null | undefined) => string {
  const people = useLookup("people", (p) => (p.email ?? "").toLowerCase());
  return useCallback(
    (email) => {
      if (!email) return "";
      const known = people.get(email.toLowerCase())?.name;
      if (known) return known;
      if (!email.includes("@")) return email;
      return email
        .split("@")[0]
        .split(/[._-]+/)
        .filter(Boolean)
        .map((w) => w[0].toUpperCase() + w.slice(1))
        .join(" ");
    },
    [people],
  );
}

// ---------- activity ----------

export function ActivityList({ run, web }: { run: Run; web: boolean }) {
  const o = outcome(run);
  const serialId = run.resolved?.unit.omegastar_serial_id ?? null;
  const operating = useUnitState(o === "done" ? serialId : null).state === "operating";
  const lines = activity(run, { web, operating });
  const box = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const el = box.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines.length]);
  if (!lines.length) return null;
  return (
    <section className="card cm-activity" aria-label="Activity">
      <h3 className="cm-h3">Activity</h3>
      <ol ref={box}>
        {lines.map((l, i) => (
          <li key={i} data-tone={l.tone}>
            <time className="cm-act-time" dateTime={l.at}>
              {clock(l.at)}
            </time>
            <span className="cm-act-dot" aria-hidden>
              {l.tone === "warn" || l.tone === "bad" ? <AlertTriangle size={12} /> : null}
            </span>
            <span className="cm-act-text">{l.text}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

// ---------- more details ----------

const STATUS_WORD: Record<StepState["status"], string> = {
  idle: "Not run",
  running: "Running",
  ok: "Done",
  warn: "Done, with notes",
  fail: "Failed",
};

function Trace({ run, busy, onRerunFrom }: { run: Run; busy: boolean; onRerunFrom(id: StepId): void }) {
  return (
    <ol className="cm-trace" aria-label="Steps">
      {stepsFor(!!run.relay).map((s) => {
        const st = run.steps[s.id];
        return (
          <li key={s.id} data-status={st.status}>
            <div className="cm-trace-head">
              <span className="cm-trace-dot" aria-hidden />
              <span className="cm-trace-title">{STEP_WORD[s.id]}</span>
              <span className="cm-trace-where">{WHERE_WORD[s.where] ?? s.where}</span>
              <span className="cm-trace-st">
                {STATUS_WORD[st.status]}
                {st.tries > 1 && ` · ${nth(st.tries)} try`}
                {st.ms !== undefined && st.status !== "running" && ` · ${fmtMs(st.ms)}`}
              </span>
              {st.status !== "idle" && st.status !== "running" && s.id !== "done" && (
                <button
                  type="button"
                  className="btn ghost cm-redo"
                  onClick={() => onRerunFrom(s.id)}
                  disabled={busy}
                  aria-label={`Run again from ${STEP_WORD[s.id].toLowerCase()}`}
                  title="Run again from here"
                >
                  <RotateCcw />
                </button>
              )}
            </div>
            {st.note && <p className="cm-trace-note">{st.note}</p>}
            {st.facts.length > 0 && (
              <dl className="cm-trace-facts">
                {st.facts.map((f) => (
                  <div key={f.label}>
                    <dt>{FACT_LABEL[f.label] ?? f.label}</dt>
                    <dd className={f.mono ? "mono" : undefined}>{f.value}</dd>
                  </div>
                ))}
              </dl>
            )}
            {st.warnings
              .filter((w) => w !== st.note)
              .map((w) => (
                <p key={w} className="cm-trace-warn">
                  {w}
                </p>
              ))}
            {st.error && (
              <p className="cm-trace-warn mono">
                {[st.error.status || null, st.error.code].filter(Boolean).join(" · ")}: {st.error.message}
              </p>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function Calls({ exchanges }: { exchanges: Exchange[] }) {
  return (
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
                {x.service === "omegastar" ? "To the Omega Star server" : "To the site EMS"} · {STEP_WORD[x.step]}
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
  );
}

function Ids({ run }: { run: Run }) {
  const p = run.resolved?.provisioning;
  const d = run.resolved?.deployment;
  const rows: [string, string | null | undefined][] = [
    ["Provisioning record", p?.omegastar_provisioning_id],
    ["Commissioning record", run.linked?.commissioningId ?? run.scanned?.commissioning.omegastar_commissioning_id],
    ["Site EMS identifier", run.result?.ems_site_id ?? d?.ems_site_id],
    ["Site EMS system identifier", run.result?.ems_system_id ?? p?.ems_system_id],
    ["Controller address", p ? `${p.protocol}://${p.host}:${p.port}` : null],
    ["Controller integration version", p?.plc_contract_version],
    ["EMS module number", p?.module_id === null || p?.module_id === undefined ? null : String(p.module_id)],
    ["Simulation", d?.scenario],
    ["Label code", run.qr],
  ];
  const shown = rows.filter(([, v]) => v);
  if (!shown.length) return null;
  return (
    <dl className="cm-ids">
      {shown.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>
            <Code value={v!} wrap />
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function RunDetails({
  run,
  busy,
  stepMode,
  onStepMode,
  onRerunFrom,
}: {
  run: Run;
  busy: boolean;
  stepMode: boolean;
  onStepMode(on: boolean): void;
  onRerunFrom(id: StepId): void;
}) {
  const total = Object.values(run.steps).reduce((t, s) => t + (s.ms ?? 0), 0);
  const calls = run.exchanges.length;
  return (
    <MoreDetails className="cm-details" label={`More details${calls ? ` · ${calls} server call${calls === 1 ? "" : "s"}` : ""}`}>
      <div className="cm-details-body">
        <label className="cm-check">
          <input type="checkbox" checked={stepMode} onChange={(e) => onStepMode(e.target.checked)} /> Pause after each step
        </label>
        <p className="cm-details-meta">
          Started {clockS(run.startedAt)}
          {total > 0 && <> · took {fmtMs(total)}</>}
          {run.relay ? " · the site relay enrolls" : " · this computer enrolls"}
        </p>
        <Ids run={run} />
        <h4 className="cm-h4">Steps</h4>
        <Trace run={run} busy={busy} onRerunFrom={onRerunFrom} />
        {calls > 0 && (
          <>
            <h4 className="cm-h4">Server calls, as sent and received</h4>
            <Calls exchanges={run.exchanges} />
          </>
        )}
        {run.log.length > 0 && (
          <>
            <h4 className="cm-h4">Log</h4>
            <ol className="cm-rawlog">
              {run.log.map((l, i) => (
                <li key={i} data-level={l.level}>
                  <time className="mono">{clockS(l.at)}</time> {l.text}
                </li>
              ))}
            </ol>
          </>
        )}
      </div>
    </MoreDetails>
  );
}
