//! The updater: one state machine shared by the window, the schedule and the MCP tools.
//!
//! idle → checking → idle → installing → ready → restarting. Any step can end in failed.
//!
//! * The signed feed ([`Feed`], `via: feed`): a check that finds an offer is followed by a quiet
//!   download and signature check ([`Updater::stage`], phase installing), which ends in ready with
//!   the bytes kept in memory. A 401 or a missing credential skips quietly (`signedOut`); any other
//!   error is "couldn't check" until the next tick.
//! * Homebrew (`via: brew`, macOS): the fallback while signed out, or in a build without the feed.
//!   Installing runs `brew upgrade --cask` (the bundle on disk is replaced), which ends in ready.
//!
//! Only release.yml's builds (the `release` channel, [`crate::provenance`]) check on a schedule,
//! download in the background or show the pill, and only for a release that is newer by version
//! *and* not older by commit (the feed skips those itself; Homebrew's path asks GitHub). A `dev` build (CI, local) is never offered anything on its own: an
//! explicit check only reports how it compares with the newest release (`lineage`), and
//! [`Updater::install_anyway`] (Settings › Updates, behind a confirm) is the one way to replace
//! it with the release.
//!
//! Nothing ever relaunches on its own: only the person's click on "Relaunch to Update"
//! ([`Updater::restart`]) installs the staged feed update or starts brew's relaunch waiter.
//! `updates.json` keeps the last check and a pending restart, so the next launch can say how
//! the restart went. Every step is a dated line in `update.log`, brew's output too.

use std::fs::OpenOptions;
use std::io::Write;
use std::path::{Path, PathBuf};
#[cfg(unix)]
use std::process::Stdio;
use std::sync::{Arc, Mutex, MutexGuard, Weak};
use std::time::Duration;

use chrono::{DateTime, SecondsFormat, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::brew::{self, BrewRunner, Source, FULL_TOKEN, TAP_REPO};
use crate::feed::{Feed, FeedCheck, Offer};
use crate::provenance::{self, may_offer, Ancestry, BuildInfo, Channel, Lineage, ReleaseProvenance};
use crate::version::{is_newer, Version};

/// The default restart target.
pub const DEFAULT_APP_BUNDLE: &str = "/Applications/Omega Star.app";
pub const STATE_FILE: &str = "updates.json";
/// The repository the release tags, notes and assets live in (since 0.8.2); TAP_REPO is only the Homebrew tap's name.
pub const RELEASE_REPO: &str = "Exowatt-PhysicalAI/omega-star-ui";
pub const RELEASE_URL_PREFIX: &str = "https://github.com/Exowatt-PhysicalAI/omega-star-ui/releases/tag/v";

pub const UNSUPPORTED: &str =
    "This build doesn't update itself (a development build): download the newest installer in Settings › Updates.";
pub const DEV_OFF: &str = "This is a development build (not from release.yml), so it doesn't check, download or install updates on its own: Settings › Updates › Install release anyway replaces it with the release.";
pub const NO_BREW: &str = "Homebrew isn't installed. Install it from https://brew.sh, then run the setup command.";
pub const NOT_TAPPED: &str = "The Omega Star tap isn't set up. Use Set Up Updates, or run the setup command.";

const UPDATE_TIMEOUT: Duration = Duration::from_secs(180);
const INFO_TIMEOUT: Duration = Duration::from_secs(60);
const INSTALL_TIMEOUT: Duration = Duration::from_secs(15 * 60);
const TAP_TIMEOUT: Duration = Duration::from_secs(5 * 60);
const NOTES_TIMEOUT: Duration = Duration::from_secs(20);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Platform {
    Macos,
    Linux,
    Windows,
}

impl Platform {
    pub fn current() -> Platform {
        if cfg!(target_os = "macos") {
            Platform::Macos
        } else if cfg!(windows) {
            Platform::Windows
        } else {
            Platform::Linux
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Platform::Macos => "macos",
            Platform::Linux => "linux",
            Platform::Windows => "windows",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Phase {
    Idle,
    Checking,
    Installing,
    /// The new version is on disk: "Restart to Update".
    Ready,
    Restarting,
    Failed,
}

/// Which path the update in `UpdateStatus` came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Via {
    /// Not checked yet.
    #[default]
    None,
    /// Omegastar's signed feed (tauri-plugin-updater).
    Feed,
    /// The Homebrew tap (macOS).
    Brew,
}

/// What the caller does after [`Updater::restart`] succeeded.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Relaunch {
    /// The feed's update is installed: restart the app in place.
    Restart,
    /// brew's waiter opens the new bundle once this process is gone: just quit.
    Waiter,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FailedStep {
    Check,
    Install,
    Restart,
    Setup,
}

impl FailedStep {
    fn as_str(self) -> &'static str {
        match self {
            FailedStep::Check => "check",
            FailedStep::Install => "install",
            FailedStep::Restart => "restart",
            FailedStep::Setup => "setup",
        }
    }
}

/// What the last restart left behind (shown once, on the next launch).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Outcome {
    pub ok: bool,
    pub detail: String,
    pub at: String,
}

/// Everything the UI and the MCP tools read.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateStatus {
    pub platform: Platform,
    /// Updates run here: the signed feed, or Homebrew on macOS.
    pub supported: bool,
    /// The signed feed is on in this build (an installed bundle).
    pub feed: bool,
    /// Where `latest` / the staged update came from.
    pub via: Via,
    /// The feed's update, downloaded and verified, waiting for "Relaunch to Update".
    pub staged: Option<String>,
    /// The last feed check was skipped: nobody is signed in to Omegastar (or it said 401).
    pub signed_out: bool,
    /// When `latest` was published (RFC 3339), when the feed said.
    pub pub_date: Option<String>,
    /// This copy's version.
    pub current: String,
    pub source: Source,
    /// The cask version brew installed.
    pub installed: Option<String>,
    /// brew's path.
    pub brew: Option<String>,
    pub tapped: bool,
    /// The tap's version at the last check.
    pub latest: Option<String>,
    /// `latest` is newer than `current`.
    pub available: bool,
    pub phase: Phase,
    /// 0..1 while downloading.
    pub progress: Option<f64>,
    pub step: Option<String>,
    pub error: Option<String>,
    pub failed_step: Option<FailedStep>,
    pub warning: Option<String>,
    /// RFC 3339.
    pub checked_at: Option<String>,
    /// The release's notes (markdown), when we could read them.
    pub notes: Option<String>,
    pub release_url: Option<String>,
    /// "Remind Me Later" was clicked for this version (until the next launch).
    pub snoozed: Option<String>,
    pub log_file: String,
    pub setup_command: String,
    pub outcome: Option<Outcome>,
    /// `release` (built by release.yml) or `dev` (CI, local): a dev build gets no automatic
    /// checks, downloads or pill, only Install release anyway.
    pub channel: Channel,
    /// What this copy was built from: commit, its time, branch, CI run.
    pub build: BuildInfo,
    /// The latest release's commit relative to this build's (None: nothing offered yet).
    pub lineage: Option<Lineage>,
    /// The latest release's commit, when it (or GitHub) said.
    pub latest_commit: Option<String>,
    /// The person chose Install release anyway in this run: the release is offered whatever the
    /// channel and lineage say.
    pub overridden: bool,
}

#[derive(Clone)]
pub struct UpdaterConfig {
    pub current_version: String,
    /// Injectable so tests run the macOS paths anywhere.
    pub platform: Platform,
    /// `updates.json` lives here.
    pub data_dir: PathBuf,
    /// `update.log`: a dated line for every step.
    pub log_file: PathBuf,
    /// None: found with [`brew::find_brew`] and run with [`BrewRunner::for_gui`] (macOS).
    pub brew: Option<BrewRunner>,
    /// The running .app (the restart target); None: [`DEFAULT_APP_BUNDLE`].
    pub app_bundle: Option<PathBuf>,
    /// Read release notes with `gh release view` (when gh is next to brew or on its PATH).
    pub notes: bool,
    /// The signed feed (None: a dev build; macOS falls back to Homebrew, elsewhere nothing).
    pub feed: Option<Arc<dyn Feed>>,
    /// What this copy was built from (the app's build.rs stamp); its channel gates everything.
    pub build: BuildInfo,
}

/// `updates.json`.
#[derive(Debug, Default, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Saved {
    checked_at: Option<String>,
    latest: Option<String>,
    notes: Option<String>,
    notes_for: Option<String>,
    error: Option<String>,
    failed_step: Option<FailedStep>,
    warning: Option<String>,
    pending: Option<Pending>,
    via: Via,
    pub_date: Option<String>,
    latest_commit: Option<String>,
    latest_commit_time: Option<i64>,
}

/// Written just before a restart, settled by the next launch.
#[derive(Debug, Clone, Serialize, Deserialize)]
struct Pending {
    from: String,
    to: String,
    at: String,
}

struct Inner {
    st: UpdateStatus,
    /// A check, install or setup is running.
    busy: bool,
    /// The version `st.notes` belongs to.
    notes_for: Option<String>,
    pending: Option<Pending>,
    /// Where `st.latest` came from.
    release: ReleaseProvenance,
}

type Sink = Arc<dyn Fn(&UpdateStatus) + Send + Sync>;

pub struct Updater {
    current: String,
    platform: Platform,
    data_dir: PathBuf,
    log_file: PathBuf,
    app_bundle: PathBuf,
    notes: bool,
    feed: Option<Arc<dyn Feed>>,
    build: BuildInfo,
    brew_path: Option<PathBuf>,
    runner: Mutex<Option<BrewRunner>>,
    inner: Mutex<Inner>,
    sink: Mutex<Option<Sink>>,
    log_lock: Mutex<()>,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

fn now_string() -> String {
    Utc::now().to_rfc3339_opts(SecondsFormat::Secs, true)
}

fn same_version(a: &str, b: &str) -> bool {
    match (Version::parse(a), Version::parse(b)) {
        (Some(x), Some(y)) => x == y,
        _ => a.trim() == b.trim(),
    }
}

pub fn release_url(version: &str) -> String {
    format!("{RELEASE_URL_PREFIX}{}", version.trim_start_matches('v'))
}

/// Whether a scheduled check is due: auto-check on and `hours` (at least 1) since the last.
pub fn due(now: DateTime<Utc>, checked_at: Option<DateTime<Utc>>, auto: bool, hours: u32) -> bool {
    if !auto {
        return false;
    }
    match checked_at {
        None => true,
        Some(c) => now.signed_duration_since(c) >= chrono::Duration::hours(i64::from(hours.max(1))),
    }
}

fn ready_or_idle(installed: Option<&str>, current: &str) -> Phase {
    if installed.is_some_and(|v| is_newer(v, current)) {
        Phase::Ready
    } else {
        Phase::Idle
    }
}

/// Clears `busy` when a check/install ends (or its future is dropped half way).
struct Busy<'a> {
    u: &'a Updater,
    prev: Phase,
}

impl Drop for Busy<'_> {
    fn drop(&mut self) {
        let interrupted = {
            let mut i = lock(&self.u.inner);
            i.busy = false;
            let mid = matches!(i.st.phase, Phase::Checking | Phase::Installing);
            if mid {
                i.st.phase = self.prev;
                i.st.progress = None;
                i.st.step = None;
            }
            mid
        };
        if interrupted {
            self.u.emit();
        }
    }
}

impl Updater {
    /// Loads `updates.json` and settles a pending restart. Doesn't run brew (cheap: a few stats).
    pub fn new(cfg: UpdaterConfig) -> Arc<Updater> {
        let mac = cfg.platform == Platform::Macos;
        let supported = mac || cfg.feed.is_some();
        let (brew_path, runner) = match (mac, cfg.brew) {
            (false, _) => (None, None),
            (true, Some(r)) => (Some(r.brew.clone()), Some(r)),
            (true, None) => {
                let path = std::env::var_os("PATH");
                (brew::find_brew(&brew::default_brew_candidates(), path.as_deref()), None)
            }
        };
        let saved = load(&cfg.data_dir);
        let prefix = brew_path.as_deref().and_then(brew::brew_prefix);
        let installed = prefix.as_deref().and_then(brew::caskroom_version);
        let source = match (&installed, mac) {
            (_, false) => Source::Unsupported,
            (Some(v), true) => Source::Cask { version: v.clone() },
            (None, true) => Source::Manual,
        };
        let current = cfg.current_version.trim().to_string();
        let latest = saved.latest.clone();
        let check_error = saved.failed_step == Some(FailedStep::Check);
        let build = cfg.build.clone();
        let release = ReleaseProvenance {
            sha: saved.latest_commit.clone(),
            commit_time: saved.latest_commit_time,
            pub_date: saved.pub_date.clone(),
        };
        // Judged again against this build (the saved check may be from the copy before it).
        let lineage =
            latest.as_ref().filter(|l| !same_version(l, &current)).map(|_| provenance::lineage(&build, &release, None));
        let dev = build.channel == Channel::Dev;
        let st = UpdateStatus {
            platform: cfg.platform,
            supported,
            feed: cfg.feed.is_some(),
            via: saved.via,
            staged: None,
            signed_out: false,
            pub_date: saved.pub_date.clone(),
            current: current.clone(),
            source,
            // brew installing a newer cask while this ran: ready. Never for a dev build.
            phase: if dev { Phase::Idle } else { ready_or_idle(installed.as_deref(), &current) },
            installed,
            brew: brew_path.as_ref().map(|p| p.display().to_string()),
            tapped: prefix.as_deref().is_some_and(brew::tap_dir_exists),
            available: latest
                .as_deref()
                .is_some_and(|l| may_offer(&build, l, &current, lineage.unwrap_or(Lineage::Unknown), false)),
            release_url: latest.as_deref().map(release_url),
            notes: saved.notes.clone().filter(|_| saved.notes_for.is_some() && saved.notes_for == latest),
            latest,
            progress: None,
            step: None,
            error: saved.error.clone().filter(|_| check_error),
            failed_step: saved.failed_step.filter(|_| check_error),
            warning: saved.warning.clone(),
            checked_at: saved.checked_at.clone(),
            snoozed: None,
            log_file: cfg.log_file.display().to_string(),
            setup_command: brew::setup_command(),
            outcome: None,
            channel: build.channel,
            build: build.clone(),
            lineage,
            latest_commit: release.sha.clone(),
            overridden: false,
        };
        let u = Updater {
            current,
            platform: cfg.platform,
            data_dir: cfg.data_dir,
            log_file: cfg.log_file,
            app_bundle: cfg.app_bundle.unwrap_or_else(|| PathBuf::from(DEFAULT_APP_BUNDLE)),
            notes: cfg.notes,
            feed: cfg.feed,
            build,
            brew_path,
            runner: Mutex::new(runner),
            inner: Mutex::new(Inner { st, busy: false, notes_for: saved.notes_for, pending: None, release }),
            sink: Mutex::new(None),
            log_lock: Mutex::new(()),
        };
        let s = u.status();
        u.log(format!(
            "launch: Omega Star {} ({}) on {}; feed {}; source {}; brew {}; tapped {}{}",
            s.current,
            u.build.describe(),
            s.platform.as_str(),
            if s.feed { "on" } else { "off" },
            s.source.as_str(),
            s.brew.as_deref().unwrap_or("not found"),
            s.tapped,
            if dev { "; a development build: no automatic checks, downloads or pill" } else { "" }
        ));
        u.settle(saved.pending);
        Arc::new(u)
    }

    pub fn status(&self) -> UpdateStatus {
        lock(&self.inner).st.clone()
    }

    pub fn supported(&self) -> bool {
        self.platform == Platform::Macos || self.feed.is_some()
    }

    /// Whether updates may happen without the person asking: a release build, or a dev build
    /// after Install release anyway. False means no schedule, no background download, no pill.
    pub fn automatic(&self) -> bool {
        self.build.channel == Channel::Release || lock(&self.inner).st.overridden
    }

    pub fn build(&self) -> &BuildInfo {
        &self.build
    }

    /// Where a release sits relative to this build (Settings › Updates' latest release).
    pub fn lineage_of(&self, release: &ReleaseProvenance) -> Lineage {
        provenance::lineage(&self.build, release, None)
    }

    /// Called with the status after every change (the window emits it as `updates`).
    pub fn set_sink(&self, f: impl Fn(&UpdateStatus) + Send + Sync + 'static) {
        *lock(&self.sink) = Some(Arc::new(f));
    }

    /// Asks the feed (else, on macOS, the tap) what's newest. Single-flight: while a check or
    /// install runs, returns the status as it is. Doesn't download: [`Updater::stage`] does.
    pub async fn check(&self) -> UpdateStatus {
        if !self.supported() {
            return self.refuse();
        }
        let Some(_busy) = self.begin(Phase::Checking, "Checking for updates…") else {
            return self.status();
        };
        self.log("check: start");
        match self.check_steps().await {
            Ok(()) => {
                let s = self.status();
                self.log(format!(
                    "check: via {:?}, latest {}, installed {}, available {}{}",
                    s.via,
                    s.latest.as_deref().unwrap_or("?"),
                    s.installed.as_deref().unwrap_or("none"),
                    s.available,
                    if s.signed_out { ", signed out" } else { "" }
                ));
            }
            Err(e) => self.fail(FailedStep::Check, e),
        }
        self.save();
        self.status()
    }

    /// Gets the update onto this machine: the feed's is downloaded and staged ([`Updater::stage`]);
    /// brew's is installed (`brew upgrade --cask`, or the setup path for a manual install). Never
    /// relaunches. A no-op unless an update is available.
    pub async fn install(&self) -> UpdateStatus {
        if !self.supported() {
            return self.refuse();
        }
        if !self.automatic() {
            self.log("install: a development build; not installing (Install release anyway does)");
            return self.status();
        }
        if self.status().via == Via::Feed {
            return self.stage().await;
        }
        {
            let i = lock(&self.inner);
            if i.st.phase == Phase::Ready || !i.st.available {
                return i.st.clone();
            }
        }
        let Some(_busy) = self.begin(Phase::Installing, "Starting the update…") else {
            return self.status();
        };
        let cask = matches!(self.status().source, Source::Cask { .. });
        self.log(format!("install: start ({})", if cask { "brew upgrade" } else { "switching to the cask" }));
        let res = if cask { self.upgrade().await } else { self.setup_steps(true).await };
        if let Err(e) = res {
            self.fail(FailedStep::Install, e);
        }
        self.save();
        self.status()
    }

    /// The feed's offer, downloaded and its signature verified in the background, then kept for
    /// "Relaunch to Update" (phase ready). A no-op unless the feed offered a version that isn't
    /// staged yet. Never installs and never relaunches.
    pub async fn stage(&self) -> UpdateStatus {
        let Some(feed) = self.feed.clone() else { return self.status() };
        if !self.automatic() {
            return self.status();
        }
        let want = {
            let i = lock(&self.inner);
            let st = &i.st;
            let due = st.via == Via::Feed && st.available && st.staged.is_none();
            st.latest.clone().filter(|_| due)
        };
        let Some(version) = want else { return self.status() };
        let Some(_busy) = self.begin(Phase::Installing, "Downloading…") else {
            return self.status();
        };
        self.log(format!("stage: downloading {version}"));
        let tens = Mutex::new(None::<u32>);
        let progress = |p: Option<f64>| self.on_progress(p, &tens);
        match feed.stage(&progress).await {
            Ok(staged) => {
                self.log(format!("stage: {staged} downloaded and verified; waiting for Relaunch to Update"));
                self.change(|s| {
                    s.staged = Some(staged);
                    s.phase = Phase::Ready;
                    s.progress = None;
                    s.step = None;
                });
            }
            Err(e) => self.fail(FailedStep::Install, format!("Couldn't download {version}: {e}")),
        }
        self.save();
        self.status()
    }

    /// Switches a manual install to the cask: `brew tap` (if needed) and
    /// `brew install --cask --force omega-star`.
    pub async fn setup(&self) -> UpdateStatus {
        if self.platform != Platform::Macos {
            return self.refuse();
        }
        let Some(_busy) = self.begin(Phase::Installing, "Setting up updates…") else {
            return self.status();
        };
        self.log("setup: start");
        if let Err(e) = self.setup_steps(false).await {
            self.fail(FailedStep::Setup, e);
        }
        self.save();
        self.status()
    }

    /// Install release anyway (Settings › Updates, after a confirm): replaces a dev build (or any
    /// build) with the newest release whatever its version or commit. The feed is asked for the
    /// newest release as if from 0.0.0 and it is downloaded and verified; signed out on a Mac,
    /// Homebrew installs the cask (`brew install --cask --force`). Ends in ready, waiting for
    /// Relaunch to Update: never relaunches.
    pub async fn install_anyway(&self) -> UpdateStatus {
        if !self.supported() {
            return self.refuse();
        }
        self.change(|s| {
            s.overridden = true;
            s.snoozed = None;
        });
        self.log(format!(
            "install anyway: replacing this build ({}) with the newest release, as asked",
            self.build.describe()
        ));
        let mut brew = self.feed.is_none();
        if let Some(feed) = self.feed.clone() {
            let Some(busy) = self.begin(Phase::Checking, "Looking for the release…") else {
                return self.status();
            };
            match feed.check_release().await {
                Ok(FeedCheck::Offer(offer)) => {
                    self.apply_feed(Some(offer));
                    drop(busy);
                    self.save();
                    return self.stage().await;
                }
                Ok(FeedCheck::UpToDate) => self.fail(FailedStep::Check, "Omegastar has no release to install".into()),
                Ok(FeedCheck::SignedOut) if self.platform == Platform::Macos => brew = true,
                Ok(FeedCheck::SignedOut) => {
                    self.fail(FailedStep::Check, "Sign in to Omegastar to install the release".into())
                }
                Err(e) => self.fail(FailedStep::Check, e),
            }
        }
        if brew && self.platform == Platform::Macos {
            let Some(_busy) = self.begin(Phase::Installing, "Installing the release with Homebrew…") else {
                return self.status();
            };
            self.change(|s| s.via = Via::Brew);
            if let Err(e) = self.setup_steps(false).await {
                self.fail(FailedStep::Install, e);
            }
        }
        self.save();
        self.status()
    }

    /// Remind Me Later: hides the prompt for the latest version until the next launch (or a
    /// newer version).
    pub fn snooze(&self) {
        self.change(|s| s.snoozed = s.latest.clone());
    }

    pub fn unsnooze(&self) {
        self.change(|s| s.snoozed = None);
    }

    /// Only ever called from the person's click on "Relaunch to Update". Records the pending
    /// restart, then either installs the staged feed update ([`Relaunch::Restart`]: the caller
    /// restarts the app; on Windows the installer has already quit it) or starts brew's relaunch
    /// waiter, detached ([`Relaunch::Waiter`]: the caller quits). Blocks while the installer runs
    /// (on Linux, `pkexec dpkg -i` asks for a password), so call it off the async runtime.
    pub fn restart(&self, pid: u32) -> Result<Relaunch, String> {
        if !self.supported() {
            return Err(UNSUPPORTED.into());
        }
        if !self.automatic() {
            return Err(DEV_OFF.into());
        }
        let (staged, to, phase) = {
            let i = lock(&self.inner);
            let to = i.st.installed.clone().or_else(|| i.st.latest.clone()).unwrap_or_else(|| self.current.clone());
            (i.st.staged.clone(), to, i.st.phase)
        };
        if phase == Phase::Installing {
            return Err("An update is still installing".into());
        }
        if let (Some(feed), Some(to)) = (self.feed.clone(), staged) {
            return self.install_staged(feed.as_ref(), pid, to);
        }
        if self.platform != Platform::Macos {
            return Err("Nothing is ready to install yet".into());
        }
        lock(&self.inner).pending = Some(Pending { from: self.current.clone(), to: to.clone(), at: now_string() });
        self.save();
        self.log(format!(
            "restart: {} → {to}; relaunching {} once pid {pid} quits",
            self.current,
            self.app_bundle.display()
        ));
        let res = self.spawn_relaunch(pid);
        self.restarting(res).map(|()| Relaunch::Waiter)
    }

    /// The feed half of [`Updater::restart`]: `install` the verified bytes.
    fn install_staged(&self, feed: &dyn Feed, pid: u32, to: String) -> Result<Relaunch, String> {
        lock(&self.inner).pending = Some(Pending { from: self.current.clone(), to: to.clone(), at: now_string() });
        self.save();
        self.log(format!("restart: installing {} → {to} from the feed (pid {pid}), then relaunching", self.current));
        self.change(|s| s.step = Some("Installing…".into()));
        let res = feed.install();
        self.restarting(res).map(|()| Relaunch::Restart)
    }

    /// After the relaunch was set going: restarting, or failed (and no pending restart).
    fn restarting(&self, res: Result<(), String>) -> Result<(), String> {
        match res {
            Ok(()) => {
                self.change(|s| {
                    s.phase = Phase::Restarting;
                    s.step = Some("Restarting…".into());
                    s.error = None;
                    s.failed_step = None;
                });
                Ok(())
            }
            Err(e) => {
                lock(&self.inner).pending = None;
                self.fail(FailedStep::Restart, e.clone());
                self.save();
                Err(e)
            }
        }
    }

    /// Checks ~30 s after launch (when auto-check is on), then whenever due, and stages what the
    /// feed offered; reads `policy` (autoCheck, intervalHours) at least every 10 minutes. A failed
    /// check waits for the next tick. Ends when the updater is dropped.
    pub async fn run_schedule(me: Weak<Updater>, policy: impl Fn() -> (bool, u32) + Send + Sync + 'static) {
        Self::run_schedule_with(me, policy, Duration::from_secs(30), Duration::from_secs(600)).await
    }

    /// [`Updater::run_schedule`] with the first delay and the longest wait given (tests).
    pub async fn run_schedule_with(
        me: Weak<Updater>,
        policy: impl Fn() -> (bool, u32) + Send + Sync + 'static,
        first: Duration,
        poll: Duration,
    ) {
        tokio::time::sleep(first).await;
        let mut launch = true;
        let mut last_try: Option<DateTime<Utc>> = None;
        loop {
            let Some(u) = me.upgrade() else { return };
            if !u.supported() {
                return;
            }
            if !u.automatic() {
                u.log(format!(
                    "schedule: a development build ({}); no automatic checks or downloads",
                    u.build.describe()
                ));
                return;
            }
            let (auto, hours) = policy();
            let last = u.checked_at().max(last_try);
            if auto && (launch || due(Utc::now(), last, auto, hours)) {
                u.log(if launch { "schedule: launch check" } else { "schedule: check due" });
                last_try = Some(Utc::now());
                u.check().await;
                u.stage().await;
            }
            launch = false;
            let wait = next_wait(Utc::now(), u.checked_at().max(last_try), auto, hours, poll);
            drop(u);
            tokio::time::sleep(wait).await;
        }
    }

    fn checked_at(&self) -> Option<DateTime<Utc>> {
        let s = lock(&self.inner).st.checked_at.clone()?;
        DateTime::parse_from_rfc3339(&s).ok().map(|d| d.with_timezone(&Utc))
    }

    // ---- State ----

    fn emit(&self) {
        let st = self.status();
        let sink = lock(&self.sink).clone();
        if let Some(f) = sink {
            f(&st);
        }
    }

    fn change(&self, f: impl FnOnce(&mut UpdateStatus)) {
        f(&mut lock(&self.inner).st);
        self.emit();
    }

    fn begin(&self, phase: Phase, step: &str) -> Option<Busy<'_>> {
        let prev = {
            let mut i = lock(&self.inner);
            if i.busy {
                return None;
            }
            i.busy = true;
            let prev = i.st.phase;
            let st = &mut i.st;
            st.phase = phase;
            st.step = Some(step.into());
            st.progress = None;
            st.error = None;
            st.failed_step = None;
            if phase == Phase::Checking {
                st.warning = None;
            }
            prev
        };
        self.emit();
        Some(Busy { u: self, prev })
    }

    fn refuse(&self) -> UpdateStatus {
        self.change(|s| s.error = Some(UNSUPPORTED.into()));
        self.status()
    }

    /// A failed check with an update already known (or staged) keeps it (only the error shows).
    fn fail(&self, step: FailedStep, msg: String) {
        self.log(format!("{}: failed: {msg}", step.as_str()));
        let current = self.current.clone();
        self.change(|s| {
            s.phase = match (step, s.staged.is_some()) {
                (FailedStep::Check, true) => Phase::Ready,
                (FailedStep::Check, false) if s.available => ready_or_idle(s.installed.as_deref(), &current),
                _ => Phase::Failed,
            };
            s.error = Some(msg);
            s.failed_step = Some(step);
            s.progress = None;
            s.step = None;
        });
    }

    fn settle(&self, pending: Option<Pending>) {
        let Some(p) = pending else { return };
        let (ok, detail) = if same_version(&self.current, &p.to) {
            (true, format!("Updated to {}", p.to))
        } else if same_version(&self.current, &p.from) {
            (false, "The last update didn't finish — see the log".to_string())
        } else {
            (true, format!("Now on {}", self.current))
        };
        self.log(format!("launch: the restart from {} to {} (at {}): {detail}", p.from, p.to, p.at));
        lock(&self.inner).st.outcome = Some(Outcome { ok, detail, at: now_string() });
        self.save();
    }

    fn save(&self) {
        let saved = {
            let i = lock(&self.inner);
            Saved {
                checked_at: i.st.checked_at.clone(),
                latest: i.st.latest.clone(),
                notes: i.st.notes.clone(),
                notes_for: i.notes_for.clone().filter(|_| i.st.notes.is_some()),
                error: i.st.error.clone(),
                failed_step: i.st.failed_step,
                warning: i.st.warning.clone(),
                pending: i.pending.clone(),
                via: i.st.via,
                pub_date: i.st.pub_date.clone(),
                latest_commit: i.release.sha.clone(),
                latest_commit_time: i.release.commit_time,
            }
        };
        if let Err(e) = store(&self.data_dir, &saved) {
            self.log(format!("couldn't save {STATE_FILE}: {e}"));
        }
    }

    fn log(&self, msg: impl AsRef<str>) {
        let msg = msg.as_ref();
        tracing::debug!("omega-update: {msg}");
        let _g = lock(&self.log_lock);
        if let Some(dir) = self.log_file.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(&self.log_file) {
            let _ = writeln!(f, "{} {msg}", now_string());
        }
    }

    // ---- Steps ----

    async fn runner(&self) -> Option<BrewRunner> {
        if let Some(r) = lock(&self.runner).clone() {
            return Some(r);
        }
        let path = self.brew_path.clone()?;
        let r = tokio::task::spawn_blocking(move || BrewRunner::for_gui(path)).await.ok()?;
        let tokens = r.token_names();
        self.log(format!(
            "brew: {} with PATH {}; GitHub token: {}",
            r.brew.display(),
            r.path_var().unwrap_or(""),
            if tokens.is_empty() { "none (brew falls back to `gh auth token`)".into() } else { tokens.join(", ") }
        ));
        *lock(&self.runner) = Some(r.clone());
        Some(r)
    }

    /// The feed first; Homebrew when there is no feed, or (on a Mac with the tap) while signed out.
    async fn check_steps(&self) -> Result<(), String> {
        let Some(feed) = self.feed.clone() else { return self.brew_check_steps().await };
        match feed.check().await? {
            FeedCheck::UpToDate => self.apply_feed(None),
            FeedCheck::Offer(offer) => self.apply_feed(Some(offer)),
            FeedCheck::SignedOut => {
                self.log("check: not signed in to Omegastar; the feed is skipped quietly");
                self.change(|s| {
                    s.signed_out = true;
                    s.phase = if s.staged.is_some() { Phase::Ready } else { Phase::Idle };
                    s.step = None;
                });
                if self.brew_tapped().await {
                    return self.brew_check_steps().await;
                }
            }
        }
        Ok(())
    }

    /// A Mac with brew and the tap: the fallback while signed out (else stay quiet).
    async fn brew_tapped(&self) -> bool {
        if self.platform != Platform::Macos {
            return false;
        }
        let Some(runner) = self.runner().await else { return false };
        let tapped = runner.tapped().await;
        self.change(|s| s.tapped = tapped);
        tapped
    }

    /// What the feed said: `None` is 204 (this copy is the newest).
    fn apply_feed(&self, offer: Option<Offer>) {
        let current = self.current.clone();
        let release = offer.as_ref().map(Offer::provenance).unwrap_or_default();
        let lineage = offer.as_ref().map(|_| provenance::lineage(&self.build, &release, None));
        let refused = {
            let mut i = lock(&self.inner);
            let latest = offer.as_ref().map_or_else(|| current.clone(), |o| o.version.clone());
            if offer.is_some() {
                i.notes_for = Some(latest.clone());
            }
            i.release = release.clone();
            let st = &mut i.st;
            st.lineage = lineage;
            st.latest_commit = release.sha.clone();
            // The feed only offers what isn't older than this build (TauriFeed skips a release whose
            // commit_time is at or before this build's), so here only the channel and the version
            // decide; `lineage` is for Settings and the log.
            let offered = offer.is_some() && may_offer(&self.build, &latest, &current, Lineage::Unknown, st.overridden);
            if st.staged.as_deref().is_some_and(|v| v != latest && offer.is_some()) {
                st.staged = None;
            }
            st.via = Via::Feed;
            st.signed_out = false;
            st.available = offered;
            st.release_url = offer.as_ref().map(|o| release_url(&o.version));
            st.notes = offer.as_ref().and_then(|o| o.notes.clone());
            st.pub_date = offer.as_ref().and_then(|o| o.pub_date.clone());
            st.checked_at = Some(now_string());
            st.warning = None;
            st.phase = if st.staged.is_some() { Phase::Ready } else { Phase::Idle };
            st.step = None;
            st.progress = None;
            if st.snoozed.as_deref().is_some_and(|s| is_newer(&latest, s)) {
                st.snoozed = None;
            }
            let refused = (offer.is_some() && !offered).then(|| latest.clone());
            st.latest = Some(latest);
            refused
        };
        if let Some(v) = refused {
            self.log(self.refusal(&v, &release, lineage));
        }
        self.emit();
    }

    /// The log line for a release that isn't offered to this build.
    fn refusal(&self, version: &str, release: &ReleaseProvenance, lineage: Option<Lineage>) -> String {
        let from = match (&release.sha, release.commit_time.and_then(provenance::rfc3339)) {
            (Some(sha), Some(t)) => format!("commit {}, {t}", &sha[..sha.len().min(7)]),
            (Some(sha), None) => format!("commit {}", &sha[..sha.len().min(7)]),
            (None, _) => format!("published {}", release.pub_date.as_deref().unwrap_or("?")),
        };
        let why = match (self.build.channel, lineage) {
            (Channel::Dev, _) => "a development build is never offered a release on its own",
            (_, Some(Lineage::Older)) => "it is older than this build",
            (_, Some(Lineage::Same)) => "it is this build's own commit",
            _ => "it isn't a newer version",
        };
        format!("check: {version} ({from}) not offered to {}: {why}", self.build.describe())
    }

    /// The feed's download progress, as whole percents (so the sink isn't called for every chunk).
    fn on_progress(&self, p: Option<f64>, tens: &Mutex<Option<u32>>) {
        let whole = p.map(|p| (p.clamp(0.0, 1.0) * 100.0).floor() / 100.0);
        if let Some(t) = whole.map(|w| (w * 10.0).floor() as u32) {
            let mut last = lock(tens);
            if *last != Some(t) {
                *last = Some(t);
                self.log(format!("stage: {}%", t * 10));
            }
        }
        let changed = {
            let mut i = lock(&self.inner);
            let st = &mut i.st;
            let changed = st.progress != whole;
            st.progress = whole;
            changed
        };
        if changed {
            self.emit();
        }
    }

    async fn brew_check_steps(&self) -> Result<(), String> {
        let runner = self.runner().await.ok_or(NO_BREW)?;
        let tapped = runner.tapped().await;
        self.change(|s| s.tapped = tapped);
        if !tapped {
            return Err(NOT_TAPPED.into());
        }
        // The old tap remains recognized so existing installs are found, but migrate to the
        // current-owner tap before looking up or installing the cask.
        self.ensure_current_tap(&runner).await?;
        let warning = match self.run_logged(&runner, &["update", "--quiet"], UPDATE_TIMEOUT).await {
            Ok(_) => None,
            Err(e) => Some(format!("Couldn't refresh the tap (brew update): {e} — showing what the tap last knew")),
        };
        let out = self.run_logged(&runner, &["info", "--json=v2", "--cask", FULL_TOKEN], INFO_TIMEOUT).await?;
        let info = brew::parse_info(&out.stdout)?;
        let (release, ancestry) = self.release_provenance(&runner, &info.version).await;
        self.apply_info(&info, warning, release, ancestry);
        self.fetch_notes(&runner).await;
        Ok(())
    }

    /// The tag's commit (and how it relates to this build's) from GitHub with `gh`, when gh is
    /// there (the same switch as the notes); unknown otherwise, and the version decides.
    async fn release_provenance(&self, runner: &BrewRunner, version: &str) -> (ReleaseProvenance, Option<Ancestry>) {
        let none = (ReleaseProvenance::default(), None);
        if !self.notes {
            return none;
        }
        let Some(gh) = runner.find_program("gh") else { return none };
        let tag = format!("v{}", version.trim_start_matches('v'));
        let commit = format!("repos/{RELEASE_REPO}/commits/{tag}");
        let args = ["api", commit.as_str(), "--jq", ".sha + \" \" + .commit.committer.date"];
        let mut release = ReleaseProvenance::default();
        match runner.run_program(&gh, &args, NOTES_TIMEOUT).await {
            Ok(out) if out.success() => {
                let mut it = out.stdout.split_whitespace();
                release.sha = provenance::hex_sha(it.next());
                release.commit_time = it.next().and_then(provenance::parse_time);
            }
            Ok(out) => self.log(format!("provenance: gh api {commit}: {}", out.reason())),
            Err(e) => self.log(format!("provenance: {e}")),
        }
        let Some(sha) = self.build.sha.as_deref() else { return (release, None) };
        let compare = format!("repos/{RELEASE_REPO}/compare/{sha}...{tag}");
        let ancestry = match runner.run_program(&gh, &["api", compare.as_str(), "--jq", ".status"], NOTES_TIMEOUT).await
        {
            Ok(out) if out.success() => Ancestry::from_github(&out.stdout),
            // This build's commit was never pushed (a local build): the times decide.
            _ => None,
        };
        self.log(format!(
            "provenance: {tag} is commit {} ({}); against this build: {ancestry:?}",
            release.sha.as_deref().unwrap_or("?"),
            release.commit_time.and_then(provenance::rfc3339).unwrap_or_else(|| "?".into())
        ));
        (release, ancestry)
    }

    fn apply_info(
        &self,
        info: &brew::CaskInfo,
        warning: Option<String>,
        release: ReleaseProvenance,
        ancestry: Option<Ancestry>,
    ) {
        let current = self.current.clone();
        let lineage = provenance::lineage(&self.build, &release, ancestry);
        let refused = {
            let mut i = lock(&self.inner);
            let stale_notes = i.notes_for.as_deref() != Some(info.version.as_str());
            i.release = release.clone();
            let st = &mut i.st;
            let offered = may_offer(&self.build, &info.version, &current, lineage, st.overridden);
            st.lineage = Some(lineage);
            st.latest_commit = release.sha.clone();
            st.via = Via::Brew;
            st.staged = None;
            st.pub_date = None;
            st.latest = Some(info.version.clone());
            st.installed = info.installed.clone();
            st.source = match &info.installed {
                Some(v) => Source::Cask { version: v.clone() },
                None => Source::Manual,
            };
            st.available = offered;
            st.release_url = Some(release_url(&info.version));
            st.checked_at = Some(now_string());
            st.warning = warning;
            st.phase = if self.build.channel == Channel::Dev && !st.overridden {
                Phase::Idle
            } else {
                ready_or_idle(st.installed.as_deref(), &current)
            };
            st.step = None;
            st.progress = None;
            if st.snoozed.as_deref().is_some_and(|s| is_newer(&info.version, s)) {
                st.snoozed = None;
            }
            if stale_notes {
                st.notes = None;
            }
            (is_newer(&info.version, &current) && !offered).then(|| info.version.clone())
        };
        if let Some(v) = refused {
            self.log(self.refusal(&v, &release, Some(lineage)));
        }
        self.emit();
    }

    async fn fetch_notes(&self, runner: &BrewRunner) {
        let latest = {
            let i = lock(&self.inner);
            let want = self.notes && i.st.available && (i.st.notes.is_none() || i.notes_for != i.st.latest);
            i.st.latest.clone().filter(|_| want)
        };
        let Some(latest) = latest else { return };
        let Some(gh) = runner.find_program("gh") else {
            self.log("notes: gh not found; no release notes");
            return;
        };
        let tag = format!("v{latest}");
        let args = ["release", "view", tag.as_str(), "-R", RELEASE_REPO, "--json", "body"];
        let body = match runner.run_program(&gh, &args, NOTES_TIMEOUT).await {
            Ok(out) if out.success() => serde_json::from_str::<Value>(&out.stdout)
                .ok()
                .and_then(|v| v.get("body").and_then(Value::as_str).map(|b| b.trim().to_string()))
                .filter(|b| !b.is_empty()),
            Ok(out) => {
                self.log(format!("notes: gh release view {tag}: {}", out.reason()));
                None
            }
            Err(e) => {
                self.log(format!("notes: {e}"));
                None
            }
        };
        let Some(body) = body else { return };
        self.log(format!("notes: read for {tag}"));
        lock(&self.inner).notes_for = Some(latest);
        self.change(|s| s.notes = Some(body));
    }

    async fn upgrade(&self) -> Result<(), String> {
        let runner = self.runner().await.ok_or(NO_BREW)?;
        self.ensure_current_tap(&runner).await?;
        self.stream_logged(&runner, &["install", "--cask", "--force", FULL_TOKEN], INSTALL_TIMEOUT).await?;
        self.finish_install(&runner, true).await
    }

    async fn setup_steps(&self, need_newer: bool) -> Result<(), String> {
        let runner = self.runner().await.ok_or(NO_BREW)?;
        if !runner.current_tap_present().await {
            self.stream_logged(&runner, &["tap", TAP_REPO], TAP_TIMEOUT).await?;
        }
        self.change(|s| s.tapped = true);
        self.stream_logged(&runner, &["install", "--cask", "--force", FULL_TOKEN], INSTALL_TIMEOUT).await?;
        self.finish_install(&runner, need_newer).await
    }

    /// After brew succeeded: what's installed now decides ready (newer than this copy) or idle.
    async fn finish_install(&self, runner: &BrewRunner, need_newer: bool) -> Result<(), String> {
        let installed = runner.installed_version().await.ok_or("Homebrew finished, but omega-star isn't installed")?;
        // Install release anyway: whatever brew put there is what the person asked for.
        let newer = is_newer(&installed, &self.current) || lock(&self.inner).st.overridden;
        self.log(format!("installed: omega-star {installed}{}", if newer { " (restart to use it)" } else { "" }));
        if need_newer && !newer {
            return Err(format!("Homebrew finished, but the installed version is still {installed}"));
        }
        self.change(|s| {
            s.installed = Some(installed.clone());
            s.source = Source::Cask { version: installed };
            s.progress = None;
            s.step = None;
            s.phase = if newer { Phase::Ready } else { Phase::Idle };
        });
        Ok(())
    }

    /// `brew <args>`; Err is a short reason (the full output goes to the log).
    /// Adds the current-owner tap when only the legacy one is present, then trusts it like the
    /// documented install (`brew trust … || true`): the tap ships a private-download helper that
    /// Homebrew skips in untrusted taps. Homebrew without `trust` fails that step, which is ignored.
    async fn ensure_current_tap(&self, runner: &BrewRunner) -> Result<(), String> {
        if !runner.current_tap_present().await {
            self.stream_logged(runner, &["tap", brew::TAP_REPO], TAP_TIMEOUT).await?;
            let _ = self.run_logged(runner, &["trust", brew::TAP], TAP_TIMEOUT).await;
        }
        Ok(())
    }

    async fn run_logged(
        &self,
        runner: &BrewRunner,
        args: &[&str],
        timeout: Duration,
    ) -> Result<brew::BrewOutput, String> {
        let shown = args.join(" ");
        self.log(format!("$ brew {shown}"));
        let out = runner.run(args, timeout).await.inspect_err(|e| self.log(format!("brew: {e}")))?;
        for l in out.stderr.lines().filter(|l| !l.trim().is_empty()) {
            self.log(format!("brew: {l}"));
        }
        if out.success() {
            return Ok(out);
        }
        self.log(format!("brew {shown}: exit {}", out.code.map_or("signal".into(), |c| c.to_string())));
        Err(out.reason())
    }

    /// `brew <args>` with its lines in the log and as step/progress.
    async fn stream_logged(&self, runner: &BrewRunner, args: &[&str], timeout: Duration) -> Result<(), String> {
        let shown = args.join(" ");
        self.log(format!("$ brew {shown}"));
        let mut tens: Option<u32> = None;
        let res = runner.stream(args, timeout, |line| self.on_brew_line(line, &mut tens)).await;
        match res {
            Ok(out) if out.success() => {
                self.log(format!("brew {shown}: done"));
                Ok(())
            }
            Ok(out) => {
                self.log(format!("brew {shown}: exit {}", out.code.map_or("signal".into(), |c| c.to_string())));
                Err(out.reason())
            }
            Err(e) => {
                self.log(format!("brew: {e}"));
                Err(e)
            }
        }
    }

    /// One line of brew output: logged (progress every 10 %), and step/progress for the UI
    /// (progress in whole percents, so the sink isn't called for every redraw).
    fn on_brew_line(&self, line: &str, tens: &mut Option<u32>) {
        let progress = brew::progress_of(line);
        match progress {
            Some(p) => {
                let t = (p * 10.0).floor() as u32;
                if *tens != Some(t) {
                    *tens = Some(t);
                    self.log(format!("brew: {}", line.trim()));
                }
            }
            None => self.log(format!("brew: {line}")),
        }
        let step = brew::step_of(line);
        let changed = {
            let mut i = lock(&self.inner);
            let st = &mut i.st;
            let mut changed = false;
            if let Some(step) = step {
                if st.step.as_deref() != Some(step.as_str()) {
                    if step != "Downloading…" {
                        st.progress = None;
                    }
                    st.step = Some(step);
                    changed = true;
                }
            }
            if let Some(p) = progress {
                let whole = (p * 100.0).floor() / 100.0;
                if st.progress != Some(whole) {
                    st.progress = Some(whole);
                    changed = true;
                }
            }
            changed
        };
        if changed {
            self.emit();
        }
    }

    #[cfg(unix)]
    fn spawn_relaunch(&self, pid: u32) -> Result<(), String> {
        use std::os::unix::process::CommandExt;
        let open_log = || OpenOptions::new().create(true).append(true).open(&self.log_file);
        let out = open_log().map_err(|e| format!("couldn't open the log: {e}"))?;
        let err = open_log().map_err(|e| format!("couldn't open the log: {e}"))?;
        std::process::Command::new("/bin/sh")
            .arg("-c")
            .arg(relaunch_script(pid, &self.app_bundle))
            .stdin(Stdio::null())
            .stdout(out)
            .stderr(err)
            .process_group(0)
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("couldn't start the relaunch: {e}"))
    }

    #[cfg(not(unix))]
    fn spawn_relaunch(&self, _pid: u32) -> Result<(), String> {
        Err("Restart to Update is for macOS".into())
    }
}

/// How long the schedule sleeps: until the next check is due, between a minute (or `poll`
/// if shorter) and `poll`.
fn next_wait(now: DateTime<Utc>, last: Option<DateTime<Utc>>, auto: bool, hours: u32, poll: Duration) -> Duration {
    let floor = poll.min(Duration::from_secs(60));
    let (true, Some(last)) = (auto, last) else { return poll };
    let next = last + chrono::Duration::hours(i64::from(hours.max(1)));
    let left = next.signed_duration_since(now).to_std().unwrap_or(Duration::ZERO);
    left.clamp(floor, poll)
}

fn sh_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', r"'\''"))
}

/// The detached relaunch waiter: waits up to 60 s for `pid` to exit, up to 10 s more for
/// LaunchServices to forget it, then `open -n` the bundle (3 tries). Logs each step.
pub fn relaunch_script(pid: u32, bundle: &Path) -> String {
    let app = sh_quote(&bundle.display().to_string());
    format!(
        r#"log() {{ printf '%s omega-update: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }}
pid={pid}
app={app}
log "waiting for pid $pid to quit"
i=0
while kill -0 "$pid" 2>/dev/null; do
  i=$((i + 1))
  if [ "$i" -ge 600 ]; then log "pid $pid still running after 60 s; relaunching anyway"; break; fi
  sleep 0.1
done
if [ -x /usr/bin/lsappinfo ]; then
  j=0
  while /usr/bin/lsappinfo find pid="$pid" 2>/dev/null | grep -q ASN; do
    j=$((j + 1))
    if [ "$j" -ge 100 ]; then log "LaunchServices still lists pid $pid after 10 s"; break; fi
    sleep 0.1
  done
fi
sleep 0.5
n=1
while :; do
  if /usr/bin/open -n "$app"; then log "opened $app"; exit 0; fi
  if [ "$n" -ge 3 ]; then log "couldn't open $app after 3 tries"; exit 1; fi
  log "open $app failed (try $n); retrying in $n s"
  sleep "$n"
  n=$((n + 1))
done
"#
    )
}

fn load(dir: &Path) -> Saved {
    std::fs::read_to_string(dir.join(STATE_FILE)).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()
}

/// tmp + rename, so a crash never leaves half a file.
fn store(dir: &Path, saved: &Saved) -> std::io::Result<()> {
    std::fs::create_dir_all(dir)?;
    let tmp = dir.join(format!("{STATE_FILE}.tmp"));
    let json = serde_json::to_vec_pretty(saved).map_err(std::io::Error::other)?;
    std::fs::write(&tmp, json)?;
    std::fs::rename(&tmp, dir.join(STATE_FILE))
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    fn at(h: u32) -> DateTime<Utc> {
        Utc.with_ymd_and_hms(2026, 10, 15, h, 0, 0).unwrap()
    }

    #[test]
    fn due_table() {
        let cases = [
            (at(12), None, true, 24, true),
            (at(12), None, false, 24, false),
            (at(12), Some(at(11)), true, 24, false),
            (at(12), Some(at(11)), true, 1, true),
            (at(12), Some(at(11)), false, 1, false),
            (at(12), Some(at(10)), true, 3, false),
            (at(12), Some(at(9)), true, 3, true),
            (at(12), Some(at(12)), true, 0, false),
            (at(13), Some(at(12)), true, 0, true),
        ];
        for (now, checked, auto, hours, want) in cases {
            assert_eq!(due(now, checked, auto, hours), want, "{now} {checked:?} auto={auto} hours={hours}");
        }
    }

    #[test]
    fn next_wait_is_bounded() {
        let poll = Duration::from_secs(600);
        assert_eq!(next_wait(at(12), None, false, 24, poll), poll);
        assert_eq!(next_wait(at(12), Some(at(11)), true, 24, poll), poll);
        assert_eq!(next_wait(at(12), Some(at(11)), true, 1, poll), Duration::from_secs(60));
        let almost = at(11) + chrono::Duration::minutes(55);
        assert_eq!(next_wait(almost, Some(at(11)), true, 1, poll), Duration::from_secs(300));
    }

    #[test]
    fn relaunch_script_waits_then_opens_the_quoted_bundle() {
        let s = relaunch_script(4242, Path::new("/Applications/Omega Star.app"));
        assert!(s.contains("pid=4242\n"));
        assert!(s.contains("app='/Applications/Omega Star.app'\n"), "{s}");
        assert!(s.contains("while kill -0 \"$pid\""));
        assert!(s.contains("-ge 600"));
        assert!(s.contains("/usr/bin/lsappinfo find pid=\"$pid\""));
        assert!(s.contains("grep -q ASN"));
        assert!(s.contains("-ge 100"));
        assert!(s.contains("sleep 0.5"));
        assert!(s.contains("/usr/bin/open -n \"$app\""));
        assert!(s.contains("-ge 3"));
        assert!(s.contains("omega-update: %s"));
        let odd = relaunch_script(1, Path::new("/tmp/it's here/Omega Star.app"));
        assert!(odd.contains(r"app='/tmp/it'\''s here/Omega Star.app'"), "{odd}");
    }

    #[cfg(unix)]
    #[test]
    fn relaunch_script_is_valid_sh_and_quotes_survive() {
        let s = relaunch_script(1, Path::new("/tmp/it's here/Omega Star.app"));
        let head: String = s.lines().take(3).collect::<Vec<_>>().join("\n");
        let out = std::process::Command::new("/bin/sh")
            .arg("-c")
            .arg(format!("{head}\nprintf '%s' \"$app\""))
            .output()
            .unwrap();
        assert_eq!(String::from_utf8_lossy(&out.stdout), "/tmp/it's here/Omega Star.app");
        let check = std::process::Command::new("/bin/sh").arg("-n").arg("-c").arg(&s).status().unwrap();
        assert!(check.success());
    }

    #[test]
    fn status_serialises_in_camel_case() {
        let t = tempfile::tempdir().unwrap();
        let u = Updater::new(UpdaterConfig {
            current_version: "0.1.0".into(),
            platform: Platform::Linux,
            data_dir: t.path().into(),
            log_file: t.path().join("update.log"),
            brew: None,
            app_bundle: None,
            notes: false,
            feed: None,
            build: BuildInfo::from_stamp(
                Some("dev"),
                Some("abcdef1234567890"),
                Some("1791936000"),
                Some("mvp"),
                Some("42"),
            ),
        });
        let v = serde_json::to_value(u.status()).unwrap();
        for k in [
            "platform",
            "supported",
            "feed",
            "via",
            "staged",
            "signedOut",
            "pubDate",
            "current",
            "source",
            "installed",
            "brew",
            "tapped",
            "latest",
            "available",
            "phase",
            "progress",
            "step",
            "error",
            "failedStep",
            "warning",
            "checkedAt",
            "notes",
            "releaseUrl",
            "snoozed",
            "logFile",
            "setupCommand",
            "outcome",
            "channel",
            "build",
            "lineage",
            "latestCommit",
            "overridden",
        ] {
            assert!(v.get(k).is_some(), "missing {k} in {v}");
        }
        assert_eq!(v["platform"], "linux");
        assert_eq!(v["source"], "unsupported");
        assert_eq!(v["phase"], "idle");
        assert_eq!(v["via"], "none");
        assert_eq!(v["supported"], false);
        assert_eq!(v["channel"], "dev");
        assert_eq!(v["build"]["sha"], "abcdef1234567890");
        assert_eq!(v["build"]["committedAt"], "2026-10-14T00:00:00Z");
        assert_eq!(v["build"]["branch"], "mvp");
        assert_eq!(release_url("v0.2.0"), "https://github.com/Exowatt-PhysicalAI/omega-star-ui/releases/tag/v0.2.0");
    }
}
