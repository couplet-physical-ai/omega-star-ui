// Settings › Updates: which Omega Star you have and where it came from, the latest the Homebrew
// cask knows and when that was checked, Check now, Install / Restart to Update, automatic checks,
// the last error with Open log, and how to switch a dmg or dev copy to the cask. Reads the same
// status as the sidebar's update pill (../updates/state.ts); Rust (crates/omega-update) does the
// work. macOS only: on Linux and Windows updates come from the package.

import { useState } from "react";
import { useSettings } from "../agent/store";
import { CopyBox } from "../agent/SettingsKit";
import { updatesApi, type UpdateStatus } from "../updates/api";
import { cueOf, cueTitle, press, setStatus, unsnooze, useUpdates } from "../updates/state";
import { WhatsNew } from "../updates/UpdatePill";
import { Card, Line, Switch } from "./Card";

/** "just now", "5 minutes ago", "yesterday", or a date. */
export function ago(iso: string | null, now = Date.now()): string {
  if (!iso) return "never";
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return iso;
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} minute${m === 1 ? "" : "s"} ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hour${h === 1 ? "" : "s"} ago`;
  const d = Math.round(h / 24);
  if (d === 1) return "yesterday";
  if (d < 14) return `${d} days ago`;
  return new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

const INTERVALS: [number, string][] = [
  [1, "Every hour"],
  [3, "Every 3 hours"],
  [6, "Every 6 hours"],
  [12, "Every 12 hours"],
  [24, "Every day"],
  [72, "Every 3 days"],
  [168, "Every week"],
];

/** The headline under "You have …": what the cask said, in the words of the next step. */
export function latestLine(s: UpdateStatus): string {
  if (s.phase === "checking") return "Checking…";
  if (s.available && s.latest) return `Omega Star ${s.latest} is out` + (s.error && s.failedStep === "check" ? " · couldn't check again just now" : "");
  if (s.error && s.failedStep === "check") return s.error;
  if (!s.checkedAt) return "Not checked yet";
  return `Up to date · checked ${ago(s.checkedAt)}`;
}

export function UpdatesSection() {
  const { status } = useUpdates();
  const [settings, patch] = useSettings();
  const [busy, setBusy] = useState(false);
  const [notes, setNotes] = useState(false);
  const s = status;
  const auto = settings?.updates ?? { autoCheck: true, intervalHours: 6 };
  const run = (p: Promise<UpdateStatus>) => {
    setBusy(true);
    p.then(setStatus, () => {}).finally(() => setBusy(false));
  };

  if (!s) return <p className="set-note">Reading the update status…</p>;

  const checks = (
    <Card title="Automatic checks">
      <Line title="Check for updates automatically" sub={s.supported ? "About 30 seconds after launch, then on the interval below. Nothing installs or restarts on its own." : "Only in the macOS app"} off={!s.supported}>
        <Switch label="Check for updates automatically" checked={auto.autoCheck} disabled={!s.supported || !settings} onChange={(autoCheck) => patch({ updates: { autoCheck } })} />
      </Line>
      <Line title="How often" off={!s.supported || !auto.autoCheck} labelFor="set-upd-interval">
        <select
          id="set-upd-interval"
          className="field"
          value={auto.intervalHours}
          disabled={!s.supported || !auto.autoCheck || !settings}
          onChange={(e) => patch({ updates: { intervalHours: Number(e.target.value) } })}
        >
          {INTERVALS.some(([h]) => h === auto.intervalHours) ? null : <option value={auto.intervalHours}>Every {auto.intervalHours} hours</option>}
          {INTERVALS.map(([h, label]) => (
            <option key={h} value={h}>
              {label}
            </option>
          ))}
        </select>
      </Line>
    </Card>
  );

  if (!s.supported) {
    return (
      <div className="set-page" aria-label="Updates settings">
        <Card title="This Omega Star">
          {s.platform === "web" ? (
            <Line title="Updates are for the desktop app" sub="In a browser, Omega Star is whatever this server serves." />
          ) : (
            <Line
              title={`You have Omega Star ${s.current}`}
              sub={`Updates come from your package (${s.platform === "windows" ? "msi" : "deb"}): install the new one from the release. Omega Star only updates itself on macOS, through Homebrew.`}
            />
          )}
        </Card>
        {checks}
      </div>
    );
  }

  const cue = cueOf(s);
  const working = s.phase === "checking" || s.phase === "installing" || s.phase === "restarting";
  const openLog = () => void updatesApi.openLog();
  const viaCask = s.source === "cask";
  return (
    <div className="set-page" aria-label="Updates settings">
      <Card title="This Omega Star">
        <Line title={`You have Omega Star ${s.current}${viaCask ? "" : " · not from Homebrew"}`} sub={latestLine(s)}>
          <button type="button" className="btn" disabled={working || busy || !s.brew} onClick={() => run(updatesApi.check())}>
            {s.phase === "checking" ? "Checking…" : "Check now"}
          </button>
        </Line>
        {cue?.kind === "downloading" && (
          <Line title={`Installing Omega Star ${cue.version}`} sub={s.step ?? "Homebrew is downloading and installing it"}>
            <div className={`set-progress${cue.progress == null ? " indeterminate" : ""}`} role="progressbar" aria-valuenow={cue.progress == null ? undefined : Math.round(cue.progress * 100)}>
              <span style={cue.progress == null ? undefined : { width: `${Math.round(cue.progress * 100)}%` }} />
            </div>
          </Line>
        )}
        {cue?.kind === "ready" && (
          <Line title={`Omega Star ${cue.version} is installed`} sub="Restart to Update quits this one and opens the new one — a few seconds; your tabs come back.">
            <button type="button" className="btn primary" onClick={press}>
              Restart to Update
            </button>
          </Line>
        )}
        {cue?.kind === "installing" && <Line title="Restarting…" sub={`Opening Omega Star ${cue.version}`} />}
        {cue?.kind === "available" && (
          <Line
            title={`Omega Star ${cue.version} is available`}
            sub={viaCask ? "Homebrew downloads and installs it; Omega Star restarts only when you say so." : "Installing it switches this copy to the Homebrew cask (brew install --cask --force omega-star)."}
          >
            <button type="button" className="btn primary" disabled={busy} onClick={press}>
              Install
            </button>
          </Line>
        )}
        {cue?.kind === "failed" && (
          <Line title={`Couldn't update to Omega Star ${cue.version}`} sub={cue.why}>
            <button type="button" className="btn ghost" onClick={openLog}>
              Open log
            </button>
            <button type="button" className="btn primary" onClick={press}>
              {cueTitle(cue)}
            </button>
          </Line>
        )}
        {s.notes && s.latest && (s.available || cue) && (
          <Line title={`What's new in ${s.latest}`} sub={firstNote(s.notes)}>
            <button type="button" className="btn ghost" onClick={() => setNotes(true)}>
              What's New…
            </button>
          </Line>
        )}
        {s.outcome && !s.outcome.ok && (
          <Line title="The last update didn't finish" sub={`${s.outcome.detail} · ${ago(s.outcome.at)}`}>
            <button type="button" className="btn ghost" onClick={openLog}>
              Open log
            </button>
          </Line>
        )}
        {s.snoozed && (
          <Line title="The pill is hidden until the next launch" sub={`Remind Me Later was chosen for ${s.snoozed}`}>
            <button type="button" className="btn ghost" onClick={unsnooze}>
              Show it again
            </button>
          </Line>
        )}
      </Card>
      {s.error && s.failedStep === "check" && (
        <p className="set-note warn">
          {s.error}{" "}
          <button type="button" className="btn ghost" onClick={openLog}>
            Open log
          </button>
        </p>
      )}
      {s.warning && <p className="set-note warn">{s.warning}</p>}

      {checks}

      <Card title="Homebrew">
        <Line
          title="Installed from"
          sub={viaCask ? `The Homebrew cask omega-star${s.installed ? ` (${s.installed})` : ""} — Homebrew is how this copy updates` : "Not through Homebrew (a dmg or a dev build), so this copy can't update itself"}
        >
          {!viaCask && (
            <button
              type="button"
              className="btn"
              disabled={working || busy || !s.brew}
              title={s.brew ? s.setupCommand : "Install Homebrew first (brew.sh)"}
              onClick={() =>
                confirm("Install Omega Star from the Homebrew cask? It replaces /Applications/Omega Star.app with the cask's copy; this one keeps running until you restart.") &&
                run(updatesApi.setup())
              }
            >
              Set up Homebrew updates
            </button>
          )}
        </Line>
        <Line title="Homebrew" sub={s.brew ?? "Not found in /opt/homebrew or /usr/local — install it from brew.sh"} />
        <Line title="Tap" sub={s.tapped ? "exowatt-exodyne/omega-star (private: Homebrew uses your GitHub access)" : "Not tapped yet"} />
      </Card>
      {!viaCask && (
        <>
          <p className="set-note">Or in Terminal:</p>
          <CopyBox text={s.setupCommand} />
          <p className="set-note">The tap and its releases are private: Homebrew needs your GitHub access (gh auth login, or HOMEBREW_GITHUB_API_TOKEN in your shell).</p>
        </>
      )}
      <p className="set-note">
        {s.checkedAt ? `Last checked ${ago(s.checkedAt)}` : "Not checked yet"}
        {s.outcome?.ok ? ` · ${s.outcome.detail} ${ago(s.outcome.at)}` : ""}
        {s.logFile && (
          <>
            {" · "}
            <button type="button" className="btn ghost" onClick={openLog} title={s.logFile}>
              Open log
            </button>
          </>
        )}
      </p>
      {notes && s.notes && s.latest && <WhatsNew version={s.latest} notes={s.notes} onClose={() => setNotes(false)} />}
    </div>
  );
}

/** The first real line of the release notes (GitHub's "What's Changed" list item). */
export function firstNote(notes: string): string {
  const line = notes
    .split("\n")
    .map((l) => l.trim())
    .find((l) => l && !/^#/.test(l) && !/^\*\*Full Changelog/.test(l));
  return (line ?? "").replace(/^[*-]\s*/, "").replace(/\s+by @\S+ in https?:\/\/\S+$/, "");
}
