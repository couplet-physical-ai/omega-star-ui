// Settings › Updates: which Omega Star you have, the newest one Omegastar's signed feed offers
// and when that was checked, Check now, the background download and Relaunch to Update, the
// latest release (date, notes, this computer's installer to Download), automatic checks, the last
// error with Open log, and on macOS the Homebrew fallback. Reads the same status as the sidebar's
// update pill (../updates/state.ts); Rust (src-tauri/src/updates.rs, crates/omega-update) does
// the work. Never asks anyone to sign in: a signed-out check is skipped quietly.

import { useEffect, useState } from "react";
import { useSettings } from "../agent/store";
import { CopyBox } from "../agent/SettingsKit";
import { updatesApi, type LatestInfo, type SavedInstaller, type UpdateStatus } from "../updates/api";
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

/** A release date as "Oct 20, 2026" (or nothing). */
export function day(iso: string | null | undefined): string {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "";
}

/** 48.2 MB, 912 KB. */
export function bytes(n: number): string {
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(n / 1e3))} KB`;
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

/** The headline under "You have …": what the last check said, in the words of the next step. */
export function latestLine(s: UpdateStatus): string {
  if (s.phase === "checking") return "Checking…";
  const again = s.error && s.failedStep === "check" ? " · couldn't check again just now" : "";
  if (s.staged) return `Omega Star ${s.staged} is downloaded and ready` + again;
  if (s.available && s.latest) return `Omega Star ${s.latest} is out` + again;
  if (s.error && s.failedStep === "check") return `Couldn't check: ${s.error}`;
  if (s.signedOut && !s.checkedAt) return "Not checked — the update feed is for signed-in Omegastar accounts";
  if (!s.checkedAt) return "Not checked yet";
  return `Up to date · checked ${ago(s.checkedAt)}`;
}

/** Where updates come from on this copy, in a line. */
function sourceLine(s: UpdateStatus): string {
  if (s.via === "brew") return "Homebrew (the signed feed is skipped while you aren't signed in to Omegastar)";
  if (s.feed) return "Omegastar's signed update feed — downloads in the background, installs when you click Relaunch to Update";
  return "Homebrew";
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
      <Line
        title="Check for updates automatically"
        sub={s.supported ? "About 30 seconds after launch, then on the interval below. Updates download in the background; nothing installs or relaunches until you click Relaunch to Update." : "Only in an installed Omega Star"}
        off={!s.supported}
      >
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

  if (s.platform === "web") {
    return (
      <div className="set-page" aria-label="Updates settings">
        <Card title="This Omega Star">
          <Line title="Updates are for the desktop app" sub="In a browser, Omega Star is whatever this server serves." />
        </Card>
      </div>
    );
  }

  if (!s.supported) {
    return (
      <div className="set-page" aria-label="Updates settings">
        <Card title="This Omega Star">
          <Line title={`You have Omega Star ${s.current}`} sub="This copy isn't an installed Omega Star (a dev build), so it doesn't update itself. Download the installer below to get the newest one." />
        </Card>
        <LatestCard status={s} />
        {checks}
      </div>
    );
  }

  const cue = cueOf(s);
  const working = s.phase === "checking" || s.phase === "installing" || s.phase === "restarting";
  const openLog = () => void updatesApi.openLog();
  const feedDownloading = s.via === "feed" && s.phase === "installing";
  const feedWaiting = s.via === "feed" && s.available && !s.staged && s.phase === "idle";
  const viaCask = s.source === "cask";
  const mac = s.platform === "macos";
  return (
    <div className="set-page" aria-label="Updates settings">
      <Card title="This Omega Star">
        <Line title={`You have Omega Star ${s.current}${mac && !viaCask && !s.feed ? " · not from Homebrew" : ""}`} sub={latestLine(s)}>
          <button type="button" className="btn" disabled={working || busy || (!s.feed && !s.brew)} onClick={() => run(updatesApi.check())}>
            {s.phase === "checking" ? "Checking…" : "Check now"}
          </button>
        </Line>
        {(cue?.kind === "downloading" || feedDownloading) && <Progress status={s} />}
        {feedWaiting && (
          <Line title={`Omega Star ${s.latest} is available`} sub="It downloads in the background and is verified against Omega Star's signing key; nothing changes until you relaunch.">
            <button type="button" className="btn" disabled={busy} onClick={() => run(updatesApi.install())}>
              Download now
            </button>
          </Line>
        )}
        {cue?.kind === "ready" && (
          <Line title={`Omega Star ${cue.version} is ready`} sub="Relaunch to Update quits this one and opens the new one — a few seconds; your tabs come back.">
            <button type="button" className="btn primary" onClick={press}>
              Relaunch to Update
            </button>
          </Line>
        )}
        {cue?.kind === "installing" && <Line title="Restarting…" sub={`Opening Omega Star ${cue.version}`} />}
        {cue?.kind === "available" && (
          <Line
            title={`Omega Star ${cue.version} is available`}
            sub={viaCask ? "Homebrew downloads and installs it; Omega Star relaunches only when you say so." : "Installing it switches this copy to the Homebrew cask (brew install --cask --force omega-star)."}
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
        {s.notes && s.latest && s.available && (
          <Line title={`What's new in ${s.latest}`} sub={[day(s.pubDate), firstNote(s.notes)].filter(Boolean).join(" · ")}>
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
        <Line title="Updates come from" sub={sourceLine(s)} />
      </Card>
      {s.error && s.failedStep === "check" && (
        <p className="set-note warn">
          Couldn't check for updates: {s.error} — it tries again at the next check.{" "}
          <button type="button" className="btn ghost" onClick={openLog}>
            Open log
          </button>
        </p>
      )}
      {s.warning && <p className="set-note warn">{s.warning}</p>}

      <LatestCard status={s} />

      {checks}

      {mac && (
        <Card title="Homebrew">
          <Line
            title="Installed from"
            sub={
              viaCask
                ? `The Homebrew cask omega-star${s.installed ? ` (${s.installed})` : ""}${s.feed ? " — the feed updates it in place; the cask says auto_updates, so brew upgrade leaves it be" : " — Homebrew is how this copy updates"}`
                : s.feed
                  ? "Not through Homebrew (a dmg) — the signed feed keeps it current"
                  : "Not through Homebrew (a dmg or a dev build), so this copy can't update itself"
            }
          >
            {!viaCask && !s.feed && (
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
      )}
      {mac && !viaCask && !s.feed && (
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

/** The download under way: brew's install, or the feed's quiet download (which the pill doesn't show). */
function Progress({ status: s }: { status: UpdateStatus }) {
  const p = s.progress;
  const feed = s.via === "feed";
  return (
    <Line title={`${feed ? "Downloading" : "Installing"} Omega Star ${s.latest ?? ""}`} sub={s.step ?? (feed ? "In the background; you can keep working" : "Homebrew is downloading and installing it")}>
      <div className={`set-progress${p == null ? " indeterminate" : ""}`} role="progressbar" aria-label="Update progress" aria-valuenow={p == null ? undefined : Math.round(p * 100)}>
        <span style={p == null ? undefined : { width: `${Math.round(p * 100)}%` }} />
      </div>
    </Line>
  );
}

type Saving = { state: "idle" } | { state: "saving" } | { state: "saved"; saved: SavedInstaller } | { state: "failed"; why: string };

/** GET /client/updates/latest: the newest release and this computer's installer, to save by hand. */
function LatestCard({ status: s }: { status: UpdateStatus }) {
  const [info, setInfo] = useState<LatestInfo | null>(null);
  const [saving, setSaving] = useState<Saving>({ state: "idle" });
  const [notes, setNotes] = useState(false);
  useEffect(() => {
    let live = true;
    updatesApi.latest().then(
      (i) => live && setInfo(i),
      (e: unknown) => live && setInfo({ platformKey: null, release: null, installer: null, signedOut: false, error: String(e) }),
    );
    return () => {
      live = false;
    };
  }, [s.checkedAt, s.signedOut]);

  const download = () => {
    setSaving({ state: "saving" });
    updatesApi.downloadInstaller().then(
      (saved) => setSaving({ state: "saved", saved }),
      (e: unknown) => setSaving({ state: "failed", why: e instanceof Error ? e.message : String(e) }),
    );
  };

  const body = (() => {
    if (!info) return <Line title="Reading the newest release…" />;
    if (info.signedOut) return <Line title="Releases" sub="The release list is for signed-in Omegastar accounts." />;
    if (info.error) return <Line title="Couldn't read the newest release" sub={info.error} />;
    const r = info.release;
    if (!r) return <Line title="No release yet" sub="Omegastar hasn't published one." />;
    const file = info.installer;
    return (
      <>
        <Line title={`Omega Star ${r.version}`} sub={[day(r.pub_date), r.notes ? firstNote(r.notes) : ""].filter(Boolean).join(" · ") || "No notes"}>
          {r.notes && (
            <button type="button" className="btn ghost" onClick={() => setNotes(true)}>
              Release Notes…
            </button>
          )}
        </Line>
        <Line
          title="Installer for this computer"
          sub={file ? <span className="mono">{`${file.file} · ${bytes(file.size)}`}</span> : `None in this release for ${info.platformKey ?? "this computer"}`}
        >
          {file && (
            <button type="button" className="btn" disabled={saving.state === "saving"} onClick={download}>
              {saving.state === "saving" ? "Downloading…" : "Download"}
            </button>
          )}
        </Line>
        {saving.state === "saved" && (
          <Line title={`Saved ${saving.saved.file}`} sub={<span className="mono">{`${saving.saved.path} · SHA-256 checked`}</span>} />
        )}
        {saving.state === "failed" && <Line title="Couldn't download the installer" sub={saving.why} />}
        {notes && r.notes && <WhatsNew version={r.version} notes={r.notes} onClose={() => setNotes(false)} />}
      </>
    );
  })();

  return <Card title="Latest release">{body}</Card>;
}

/** The first real line of the release notes (GitHub's "What's Changed" list item). */
export function firstNote(notes: string): string {
  const line = notes
    .split("\n")
    .map((l) => l.trim())
    .find((l) => l && !/^#/.test(l) && !/^\*\*Full Changelog/.test(l));
  return (line ?? "").replace(/^[*-]\s*/, "").replace(/\s+by @\S+ in https?:\/\/\S+$/, "");
}
