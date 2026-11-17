// Settings › Updates: which Omega Star you have, the newest one Omegastar's signed feed offers
// and when that was checked, Check now, the background download and Restart to update, the
// latest release (date, notes, this computer's installer to Download), automatic checks, the last
// error with Open log, and on macOS the Homebrew fallback. Reads the same status as the sidebar's
// update pill (../updates/state.ts); Rust (src-tauri/src/updates.rs, crates/omega-update) does
// the work. Never asks anyone to sign in: a signed-out check is skipped quietly.
//
// A development build (CI or local; not made by release.yml) gets none of that: it says what it
// was built from and how that compares with the newest release ("Development build (9d3e7b1,
// Oct 14, 2026) — ahead of release v0.3.0; updates off"), and the only way to replace it is Install
// release anyway, behind a confirm. Nothing then relaunches until Restart to update is clicked.

import { useEffect, useState } from "react";
import { useSettings } from "../agent/store";
import { CopyBox } from "../agent/SettingsKit";
import { updatesApi, type BuildInfo, type LatestInfo, type Lineage, type SavedInstaller, type UpdateStatus } from "../updates/api";
import { cueOf, failReason, press, setStatus, unsnooze, useUpdates } from "../updates/state";
import { reloadForRelease, useNewerRelease } from "../updates/release";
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
  if (s.error && s.failedStep === "check") return "Couldn't check just now";
  if (s.signedOut && !s.checkedAt) return "Not checked — sign in to check for updates";
  if (!s.checkedAt) return "Not checked yet";
  return `Up to date · checked ${ago(s.checkedAt)}`;
}

/** "Test build from Oct 14, 2026" or "Release build from …"; the commit and CI run are in buildTip. */
export function buildLabel(b: BuildInfo, web = false): string {
  const when = day(b.committedAt);
  return `${web ? "Web build" : b.channel === "dev" ? "Test build" : "Release build"}${when ? ` from ${when}` : ""}`;
}

/** The tooltip for a build: "Commit 9d3e7b1 · branch mvp · CI run 42". */
export function buildTip(b: BuildInfo): string {
  return [b.sha && `Commit ${b.sha.slice(0, 7)}`, b.branch && `branch ${b.branch}`, b.run && `CI run ${b.run}`].filter(Boolean).join(" · ");
}

/** Where a release stands against this build, in this build's terms: "ahead of release v0.3.0". */
export function lineagePhrase(version: string, lineage: Lineage | null | undefined): string {
  const v = `v${version.replace(/^v/, "")}`;
  switch (lineage) {
    case "older":
      return `ahead of release ${v}`;
    case "same":
      return `the same commit as release ${v}`;
    case "newer":
      return `behind release ${v}`;
    default:
      return `release ${v} is out (couldn't tell which is newer)`;
  }
}

type DevRelease = { version: string; lineage: Lineage | null };

/** The newest release a dev build knows of: Omegastar's release list, else the last explicit check. */
export function devRelease(s: UpdateStatus, info: LatestInfo | null): DevRelease | null {
  if (info?.release) return { version: info.release.version, lineage: info.lineage ?? null };
  if (s.latest && s.lineage) return { version: s.latest, lineage: s.lineage };
  return null;
}

/** "Development build (9d3e7b1, Oct 14, 2026) — ahead of release v0.3.0; updates off". */
export function devLine(b: BuildInfo, rel: DevRelease | null): string {
  return `${buildLabel(b)} — ${rel ? `${lineagePhrase(rel.version, rel.lineage)}; ` : ""}updates off`;
}

/** What Install release anyway asks before it does anything. */
export function anywayConfirm(b: BuildInfo, rel: DevRelease | null): string {
  const what = rel ? `release v${rel.version.replace(/^v/, "")}` : "the newest release";
  const head = `Replace this ${buildLabel(b).replace(/^T/, "t").replace(/^R/, "r")} with ${what}?`;
  const why =
    rel?.lineage === "older" || rel?.lineage === "same"
      ? " The release is older than this build: everything since its commit will be missing until you install a newer build again."
      : rel?.lineage === "newer"
        ? " The release is newer than this build."
        : " Omega Star couldn't tell whether the release is older or newer than this build.";
  return `${head}${why} It downloads now; nothing changes until you click Restart to update.`;
}

/** Where updates come from, in a line. */
function sourceLine(s: UpdateStatus): string {
  if (s.via === "brew") return "Homebrew (the signed feed needs you signed in)";
  if (s.feed) return "Omega Star's signed update feed — downloads in the background, installs when you click Restart to update";
  return "Homebrew";
}

export function UpdatesSection() {
  const { status } = useUpdates();
  const [settings, patch] = useSettings();
  const [busy, setBusy] = useState(false);
  const [notes, setNotes] = useState(false);
  const s = status;
  const info = useLatestInfo(s);
  const auto = settings?.updates ?? { autoCheck: true, intervalHours: 6 };
  const run = (p: Promise<UpdateStatus>) => {
    setBusy(true);
    p.then(setStatus, () => {}).finally(() => setBusy(false));
  };

  if (!s) return <p className="set-note">Reading the update status…</p>;

  const dev = s.channel === "dev";
  const autoOff = !s.supported || dev;
  const checks = (
    <Card title="Automatic checks">
      <Line
        title="Check for updates automatically"
        sub={
          dev
            ? "Off in test builds, so an older release can't replace them. Release builds check on their own."
            : s.supported
              ? "About 30 seconds after launch, then on the interval below. Updates download in the background; nothing installs or relaunches until you click Restart to update."
              : "Only in an installed Omega Star"
        }
        off={autoOff}
      >
        <Switch label="Check for updates automatically" checked={auto.autoCheck && !dev} disabled={autoOff || !settings} onChange={(autoCheck) => patch({ updates: { autoCheck } })} />
      </Line>
      <Line title="How often" off={autoOff || !auto.autoCheck} labelFor="set-upd-interval">
        <select
          id="set-upd-interval"
          className="field"
          value={auto.intervalHours}
          disabled={autoOff || !auto.autoCheck || !settings}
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

  if (s.platform === "web") return <WebUpdates s={s} />;

  if (dev && !s.overridden) {
    const rel = devRelease(s, info);
    const anyway = () => {
      if (confirm(anywayConfirm(s.build, rel))) run(updatesApi.installAnyway());
    };
    return (
      <div className="set-page" aria-label="Updates settings">
        <Card title="This Omega Star">
          <Line
            title={<span title={buildTip(s.build) || undefined}>{devLine(s.build, rel)}</span>}
            sub={`You have Omega Star ${s.current}. A test build never checks for or installs updates on its own, so a release can't replace it unless you ask.${s.supported ? "" : " It can't install a release itself: download the installer below."}`}
          >
            {s.supported && (
              <button type="button" className="btn" disabled={busy || s.phase === "checking" || s.phase === "installing"} onClick={anyway}>
                Install release anyway
              </button>
            )}
          </Line>
        </Card>
        <LatestCard info={info} />
        {checks}
      </div>
    );
  }

  if (!s.supported) {
    return (
      <div className="set-page" aria-label="Updates settings">
        <Card title="This Omega Star">
          <Line title={`You have Omega Star ${s.current}`} sub="This Omega Star isn't installed (it's a test build), so it doesn't update itself. Download the installer below to get the newest one." />
        </Card>
        <LatestCard info={info} />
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
        {dev && (
          <Line
            title={`${buildLabel(s.build)} — installing the release, as you asked`}
            sub="It downloads and is verified first; nothing changes until you click Restart to update."
          />
        )}
        <Line title={`You have Omega Star ${s.current}`} sub={<span title={s.error && s.failedStep === "check" ? s.error : undefined}>{latestLine(s)}</span>}>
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
          <Line title={`Omega Star ${cue.version} is ready`} sub="Restart to update quits this one and opens the new one — a few seconds; your tabs come back.">
            <button type="button" className="btn primary" onClick={press}>
              Restart to update
            </button>
          </Line>
        )}
        {cue?.kind === "installing" && <Line title="Restarting…" sub={`Opening Omega Star ${cue.version}`} />}
        {cue?.kind === "available" && (
          <Line
            title={`Omega Star ${cue.version} is available`}
            sub={
              viaCask ? (
                "Homebrew downloads and installs it; Omega Star relaunches only when you say so."
              ) : (
                <span title="brew install --cask --force omega-star">Installing switches Omega Star to Homebrew updates.</span>
              )
            }
          >
            <button type="button" className="btn primary" disabled={busy} onClick={press}>
              Install
            </button>
          </Line>
        )}
        {cue?.kind === "failed" && (
          <Line title={`Couldn't update to Omega Star ${cue.version}`} sub={<span title={cue.why}>{failReason(cue.why)}</span>}>
            <button type="button" className="btn ghost" onClick={openLog}>
              Open log
            </button>
            <button type="button" className="btn primary" onClick={press}>
              Retry
            </button>
          </Line>
        )}
        {s.notes && s.latest && s.available && (
          <Line title={`What's new in ${s.latest}`} sub={[day(s.pubDate), firstNote(s.notes)].filter(Boolean).join(" · ")}>
            <button type="button" className="btn ghost" onClick={() => setNotes(true)}>
              What's new…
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
          <Line title="The pill is hidden until the next launch" sub={`Remind me later was chosen for ${s.snoozed}`}>
            <button type="button" className="btn ghost" onClick={unsnooze}>
              Show it again
            </button>
          </Line>
        )}
      </Card>
      {s.error && s.failedStep === "check" && (
        <p className="set-note warn" title={s.error}>
          Couldn't check for updates just now — it tries again at the next check.{" "}
          <button type="button" className="btn ghost" onClick={openLog}>
            Open log
          </button>
        </p>
      )}
      {s.warning && <p className="set-note warn">{s.warning}</p>}

      <LatestCard info={info} />

      {checks}

      <details className="set-more">
        <summary>How updates are installed</summary>
        <Card>
          <Line title="Updates come from" sub={sourceLine(s)} />
        </Card>
      {mac && (
        <Card title="Homebrew">
          <Line
            title="Installed from"
            sub={
              viaCask
                ? `The Homebrew cask omega-star${s.installed ? ` (${s.installed})` : ""}${s.feed ? " — the signed feed updates it in place" : " — Homebrew is how Omega Star updates"}`
                : s.feed
                  ? "Not through Homebrew (a dmg) — the signed feed keeps it current"
                  : "Not through Homebrew (a dmg or a test build), so Omega Star can't update itself"
            }
          >
            {!viaCask && !s.feed && (
              <button
                type="button"
                className="btn"
                disabled={working || busy || !s.brew}
                title={s.brew ? s.setupCommand : "Install Homebrew first (brew.sh)"}
                onClick={() =>
                  confirm("Install Omega Star from Homebrew? It replaces /Applications/Omega Star.app; this one keeps running until you restart.") &&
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
      </details>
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

/** GET /client/updates/latest (again after each check): the newest release, this computer's
 * installer, and how the release's commit compares with this build's. */
function useLatestInfo(s: UpdateStatus | null): LatestInfo | null {
  const [info, setInfo] = useState<LatestInfo | null>(null);
  const ready = !!s;
  useEffect(() => {
    if (!ready) return;
    let live = true;
    updatesApi.latest().then(
      (i) => live && setInfo(i),
      (e: unknown) => live && setInfo({ platformKey: null, release: null, installer: null, signedOut: false, error: String(e) }),
    );
    return () => {
      live = false;
    };
  }, [ready, s?.checkedAt, s?.signedOut]);
  return info;
}

/** The newest release and this computer's installer, to save by hand. */
function LatestCard({ info }: { info: LatestInfo | null }) {
  const [saving, setSaving] = useState<Saving>({ state: "idle" });
  const [notes, setNotes] = useState(false);

  const download = () => {
    setSaving({ state: "saving" });
    updatesApi.downloadInstaller().then(
      (saved) => setSaving({ state: "saved", saved }),
      (e: unknown) => setSaving({ state: "failed", why: e instanceof Error ? e.message : String(e) }),
    );
  };

  const body = (() => {
    if (!info) return <Line title="Reading the newest release…" />;
    if (info.signedOut) return <Line title="Releases" sub="Sign in to see the newest release." />;
    if (info.error) return <Line title="Couldn't read the newest release" sub={info.error} />;
    const r = info.release;
    if (!r) return <Line title="No release yet" sub="None published yet." />;
    const file = info.installer;
    return (
      <>
        <Line title={`Omega Star ${r.version}`} sub={[day(r.pub_date), r.notes ? firstNote(r.notes) : "", againstThisBuild(info.lineage)].filter(Boolean).join(" · ") || "No notes"}>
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

/** The release against this build, for the release list. */
export function againstThisBuild(lineage: Lineage | null | undefined): string {
  switch (lineage) {
    case "older":
      return "older than this build";
    case "same":
      return "this build's commit";
    case "newer":
      return "newer than this build";
    default:
      return "";
  }
}

/** The first real line of the release notes (GitHub's "What's Changed" list item). */
export function firstNote(notes: string): string {
  const line = notes
    .split("\n")
    .map((l) => l.trim())
    .find((l) => l && !/^#/.test(l) && !/^\*\*Full Changelog/.test(l));
  return (line ?? "").replace(/^[*-]\s*/, "").replace(/\s+by @\S+ in https?:\/\/\S+$/, "");
}

/** Settings › Updates in a browser: the web build this server serves, and Reload once a newer one is there. */
function WebUpdates({ s }: { s: UpdateStatus }) {
  const newer = useNewerRelease();
  const tip = buildTip(s.build);
  return (
    <div className="set-page" aria-label="Updates settings">
      <Card title="This Omega Star">
        <Line
          title={`You have Omega Star ${s.current}`}
          sub={
            <>
              <span title={tip || undefined}>{buildLabel(s.build, true)}</span>. A browser runs the build this server serves: every
              deploy updates it, and open tabs offer Reload.
            </>
          }
        />
        {newer && (
          <Line title="A new version of Omega Star is ready" sub="Reload this tab to use it.">
            <button type="button" className="btn primary" onClick={reloadForRelease}>
              Reload
            </button>
          </Line>
        )}
      </Card>
    </div>
  );
}
