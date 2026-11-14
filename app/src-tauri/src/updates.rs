//! Updates in the app: wires `crates/omega-update` to the window and to agents.
//!
//! * The signed feed (every OS, in an installed bundle): [`TauriFeed`] implements
//!   [`omega_update::Feed`] with tauri-plugin-updater against Omegastar's
//!   `/api/v1/client/updates/{target}/{arch}/{current_version}` (server repo:
//!   docs/desktop/updates.md). The server is the one Omegastar uses (Settings › Connections,
//!   `OMEGA_STAR_SERVER_URL`), the Bearer is the signed-in credential (`omegastarToken`, else
//!   `omegastarKey`). Downloads are verified with the minisign key in tauri.conf.json and kept in
//!   memory until the person clicks Relaunch to Update.
//! * Homebrew (macOS): crates/omega-update's fallback while signed out, and the only path in a
//!   build without the feed (`OMEGA_STAR_UPDATES_FEED=0`, or a dev build not inside a bundle).
//!
//! * Provenance: build.rs stamps the commit time (`OMEGA_BUILD_COMMIT_TIME`: a release whose commit
//!   is at or before it is never offered, [`older_than_this_build`]) and the SHA, branch, CI run and
//!   channel ([`build_info`]). Only release.yml's builds (`release`) check on a schedule, download in
//!   the background or show the pill; a
//!   CI or local build (`dev`) does none of that — Settings › Updates says how it compares with the
//!   newest release and offers Install release anyway (`update_install_anyway`), behind a confirm.
//!   `OMEGA_STAR_UPDATE_CHANNEL=release|dev` at launch overrides the stamp.
//!
//! The status goes to every window as the `updates` event (the sidebar's update pill and Settings ›
//! Updates read it); agents get `omega_update_status` / `omega_update_check` /
//! `omega_update_install` in the shared registry. There is deliberately no restart tool: Omega Star
//! never relaunches without a person's click (Relaunch to Update → `update_restart`).
//!
//! Commands: `update_status`, `update_check`, `update_install`, `update_setup`, `update_restart`,
//! `update_snooze`, `update_open_log`, `update_latest`, `update_download_installer`,
//! `update_install_anyway`.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, Weak};
use std::time::Duration;

use omega_data::OmegaData;
use omega_update::feed::{self, Checksum};
use omega_update::provenance::read_release;
use omega_update::{
    BuildInfo, Feed, FeedCheck, FeedFuture, LatestInfo, Offer, Platform, Progress, Relaunch, ReleaseFile, UpdateStatus,
    Updater, UpdaterConfig, UpdatesProvider,
};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State, Url};
use tauri_plugin_updater::{Update, UpdaterExt};

use crate::Core;

type Res<T> = Result<T, String>;

/// The check (and Settings' release list); downloads get [`DOWNLOAD_TIMEOUT`].
const CHECK_TIMEOUT: Duration = Duration::from_secs(30);
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(30 * 60);
/// `OMEGA_STAR_UPDATES_FEED=1` turns the feed on in a dev build, `0` off in a release.
const FEED_ENV: &str = "OMEGA_STAR_UPDATES_FEED";
/// `OMEGA_STAR_UPDATE_CHANNEL=release` treats a dev build as a release (to try the updater), `dev`
/// the other way round.
const CHANNEL_ENV: &str = "OMEGA_STAR_UPDATE_CHANNEL";

/// What build.rs stamped into this binary, and the launch-time channel override.
pub fn build_info() -> BuildInfo {
    BuildInfo::from_stamp(
        option_env!("OMEGA_STAR_CHANNEL"),
        option_env!("OMEGA_STAR_BUILD_SHA"),
        Some(BUILD_COMMIT_TIME),
        option_env!("OMEGA_STAR_BUILD_BRANCH"),
        option_env!("OMEGA_STAR_BUILD_RUN"),
    )
    .with_channel_override(std::env::var(CHANNEL_ENV).ok().as_deref())
}

/// What Install release anyway asks the feed as: older than any release, so the server offers the newest.
const ANY_VERSION: &str = "0.0.0";

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// The running bundle (…/Omega Star.app) from the executable's path, if it is in one.
fn app_bundle() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    exe.ancestors().find(|p| p.extension().is_some_and(|e| e == "app")).map(Path::to_path_buf)
}

/// The feed needs an installed bundle (a .app, .deb or .msi) to replace; a dev build has none.
fn feed_enabled(env: Option<&str>) -> bool {
    match env.map(str::trim) {
        Some("1") => true,
        Some("0") => false,
        _ => {
            let bundled = tauri::utils::platform::bundle_type().is_some();
            bundled && (!cfg!(target_os = "macos") || app_bundle().is_some())
        }
    }
}

/// The plugin's endpoint on `base`; the plugin fills in the `{{…}}` parts.
pub fn feed_endpoint(base: &str) -> String {
    feed_endpoint_as(base, "{{current_version}}")
}

/// The endpoint asking as `version` (Install release anyway asks as [`ANY_VERSION`]).
fn feed_endpoint_as(base: &str, version: &str) -> String {
    format!(
        "{}/api/v1/client/updates/{{{{target}}}}/{{{{arch}}}}/{version}?bundle_type={{{{bundle_type}}}}",
        base.trim_end_matches('/')
    )
}

/// Omegastar's base URL (as the data layer uses it) and the signed-in credential, if any.
fn creds(app: &AppHandle, core: Option<&Arc<Core>>) -> (String, Option<String>) {
    let base =
        app.try_state::<Arc<OmegaData>>().map(|d| d.server()).unwrap_or_else(|| omega_data::DEFAULT_SERVER_URL.into());
    let token = core.and_then(|c| c.omegastar_credential());
    (base.trim_end_matches('/').to_string(), token)
}

fn http() -> Res<reqwest::Client> {
    reqwest::Client::builder()
        .user_agent(concat!("omega-star/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|e| e.to_string())
}

// ---------- the feed ----------

/// The update downloaded and verified, waiting for the click.
struct Staged {
    update: Update,
    bytes: Vec<u8>,
}

/// [`Feed`] over tauri-plugin-updater.
struct TauriFeed {
    app: AppHandle,
    core: Weak<Core>,
    /// The last check's offer.
    offered: Mutex<Option<Update>>,
    staged: Mutex<Option<Staged>>,
}

impl TauriFeed {
    /// `any`: Install release anyway — ask as 0.0.0 and take whatever version comes back.
    fn updater(&self, base: &str, token: &str, any: bool) -> Res<tauri_plugin_updater::Updater> {
        let endpoint = if any { feed_endpoint_as(base, ANY_VERSION) } else { feed_endpoint(base) };
        let url = Url::parse(&endpoint).map_err(|e| format!("bad Omegastar URL {base}: {e}"))?;
        let core = self.core.clone();
        let builder = self.app.updater_builder();
        let builder = if any { builder.version_comparator(|_, _| true) } else { builder };
        builder
            .endpoints(vec![url])
            .map_err(|e| e.to_string())?
            .header("Authorization", format!("Bearer {token}"))
            .map_err(|e| e.to_string())?
            .timeout(CHECK_TIMEOUT)
            // Windows: the MSI installer quits the app; save the session first.
            .on_before_exit(move || {
                if let Some(c) = core.upgrade() {
                    let _ = c.saver.close();
                }
            })
            .build()
            .map_err(|e| e.to_string())
    }

    /// The plugin turns every non-2xx into "release not found": ask once more for the status.
    async fn probe(&self, base: &str, token: &str, any: bool) -> Res<FeedCheck> {
        let key = feed::platform_key().ok_or("this computer isn't a shipped platform")?;
        let (os, arch) = key.split_once('-').unwrap_or((key.as_str(), ""));
        let version = if any { ANY_VERSION.to_string() } else { self.app.package_info().version.to_string() };
        let url = format!("{base}/api/v1/client/updates/{os}/{arch}/{version}");
        let res = http()?
            .get(url)
            .bearer_auth(token)
            .timeout(CHECK_TIMEOUT)
            .send()
            .await
            .map_err(|e| format!("couldn't reach Omegastar: {e}"))?;
        let status = res.status().as_u16();
        let body = res.bytes().await.unwrap_or_default();
        feed::from_status(status, &body)
    }
}

/// This build's commit time (unix seconds; empty outside git): see build.rs.
const BUILD_COMMIT_TIME: &str = env!("OMEGA_BUILD_COMMIT_TIME");

/// The offered release was built from a commit no newer than this build's (a local or CI build
/// ahead of the release): installing it would be a downgrade whatever the version numbers say.
fn older_than_this_build(raw: &serde_json::Value) -> bool {
    older_than(raw, BUILD_COMMIT_TIME.parse().unwrap_or(0))
}

fn older_than(raw: &serde_json::Value, mine: i64) -> bool {
    let theirs = raw.get("commit_time").and_then(serde_json::Value::as_i64);
    mine > 0 && theirs.is_some_and(|t| t <= mine)
}

/// The feed's answer as an offer, with the release's commit and its time when the manifest has
/// them (release.yml writes `commit` / `commit_time`).
fn offer_of(u: &Update) -> Offer {
    let prov = read_release(&u.raw_json);
    Offer {
        version: u.version.clone(),
        notes: u.body.clone(),
        pub_date: prov.pub_date,
        commit: prov.sha,
        commit_time: prov.commit_time,
    }
}

impl TauriFeed {
    async fn ask(&self, any: bool) -> Result<FeedCheck, String> {
        let (base, Some(token)) = creds(&self.app, self.core.upgrade().as_ref()) else {
            return Ok(FeedCheck::SignedOut);
        };
        let updater = self.updater(&base, &token, any)?;
        match updater.check().await {
            Ok(None) => {
                *lock(&self.offered) = None;
                Ok(FeedCheck::UpToDate)
            }
            // Never a downgrade (Felipe's rule): a release whose commit is at or before this build's
            // is up to date. Install release anyway (`any`) is the person's explicit exception.
            Ok(Some(u)) if !any && older_than_this_build(&u.raw_json) => {
                tracing::info!("updates: {} is older than this build; never a downgrade", u.version);
                *lock(&self.offered) = None;
                Ok(FeedCheck::UpToDate)
            }
            Ok(Some(u)) => {
                let offer = offer_of(&u);
                *lock(&self.offered) = Some(u);
                Ok(FeedCheck::Offer(offer))
            }
            Err(tauri_plugin_updater::Error::ReleaseNotFound) => self.probe(&base, &token, any).await,
            Err(e) => Err(e.to_string()),
        }
    }
}

impl Feed for TauriFeed {
    fn check(&self) -> FeedFuture<'_, Result<FeedCheck, String>> {
        Box::pin(self.ask(false))
    }

    fn check_release(&self) -> FeedFuture<'_, Result<FeedCheck, String>> {
        Box::pin(self.ask(true))
    }

    fn stage<'a>(&'a self, progress: Progress<'a>) -> FeedFuture<'a, Result<String, String>> {
        Box::pin(async move {
            let update = lock(&self.offered).clone().ok_or("nothing was offered; check again")?;
            let mut got = 0u64;
            let chunk = |n: usize, total: Option<u64>| {
                got += n as u64;
                progress(total.filter(|t| *t > 0).map(|t| (got as f64 / t as f64).min(1.0)));
            };
            // download() follows the 302 to S3 and checks the minisign signature.
            let bytes = tokio::time::timeout(DOWNLOAD_TIMEOUT, update.download(chunk, || {}))
                .await
                .map_err(|_| "the download took longer than 30 minutes".to_string())?
                .map_err(|e| e.to_string())?;
            let version = update.version.clone();
            *lock(&self.staged) = Some(Staged { update, bytes });
            Ok(version)
        })
    }

    fn install(&self) -> Result<(), String> {
        let staged = lock(&self.staged);
        let s = staged.as_ref().ok_or("nothing is downloaded yet")?;
        s.update.install(&s.bytes).map_err(|e| e.to_string())
    }
}

// ---------- setup ----------

/// Make the updater, register its MCP tools, emit its status, and start the periodic check
/// (Settings › updates: autoCheck, intervalHours).
pub fn setup(app: &AppHandle, core: &Arc<Core>, dir: &Path) -> Arc<Updater> {
    let logs = app.path().app_log_dir().unwrap_or_else(|_| dir.join("logs"));
    if let Err(e) = std::fs::create_dir_all(&logs) {
        tracing::warn!("updates: {}: {e}", logs.display());
    }
    let feed = feed_enabled(std::env::var(FEED_ENV).ok().as_deref()).then(|| {
        Arc::new(TauriFeed {
            app: app.clone(),
            core: Arc::downgrade(core),
            offered: Mutex::new(None),
            staged: Mutex::new(None),
        }) as Arc<dyn Feed>
    });
    let updater = Updater::new(UpdaterConfig {
        current_version: app.package_info().version.to_string(),
        platform: Platform::current(),
        data_dir: dir.to_path_buf(),
        log_file: logs.join("update.log"),
        brew: None,
        app_bundle: app_bundle(),
        notes: true,
        feed,
        build: build_info(),
    });
    let emitter = app.clone();
    updater.set_sink(move |s: &UpdateStatus| {
        if let Err(e) = emitter.emit("updates", s) {
            tracing::warn!("emitting updates: {e}");
        }
    });
    core.tracker().registry().add(Arc::new(UpdatesProvider::new(updater.clone())));
    follow_sign_in(core, &updater);
    let weak = Arc::downgrade(core);
    tauri::async_runtime::spawn(Updater::run_schedule(Arc::downgrade(&updater), move || {
        weak.upgrade()
            .map(|c| {
                let u = c.settings().updates;
                (u.auto_check, u.interval_hours)
            })
            .unwrap_or((false, 24))
    }));
    updater
}

/// A check skipped quietly while signed out runs again right after the next sign-in (or pasted key).
fn follow_sign_in(core: &Arc<Core>, updater: &Arc<Updater>) {
    let has = |s: &omega_core::Settings| s.secrets.omegastar_token || s.secrets.omegastar_key;
    let was = Mutex::new(has(&core.settings()));
    let u = Arc::downgrade(updater);
    core.on_settings(move |s| {
        let now = has(s);
        let signed_in = !std::mem::replace(&mut *lock(&was), now) && now;
        // A dev build never checks on its own (crates/omega-update/src/provenance.rs).
        let Some(u) = u.upgrade().filter(|u| signed_in && u.status().signed_out && u.automatic()) else { return };
        tauri::async_runtime::spawn(async move {
            u.check().await;
            u.stage().await;
        });
    });
}

// ---------- commands ----------

#[tauri::command]
pub fn update_status(u: State<'_, Arc<Updater>>) -> UpdateStatus {
    u.status()
}

/// Check now. A feed offer is then downloaded in the background (the status events follow it).
#[tauri::command]
pub async fn update_check(u: State<'_, Arc<Updater>>) -> Res<UpdateStatus> {
    let u = u.inner().clone();
    let s = u.check().await;
    // A release build downloads what it was offered; a dev build never does (stage() says no).
    if u.automatic() {
        let bg = u.clone();
        tauri::async_runtime::spawn(async move { bg.stage().await });
    }
    Ok(s)
}

/// Settings › Updates › Install release anyway (after the person confirmed): replace this build
/// with the newest release whatever its version or commit. Downloads and verifies it (or brew
/// installs it, signed out on a Mac), then waits for Relaunch to Update. Never relaunches.
#[tauri::command]
pub async fn update_install_anyway(u: State<'_, Arc<Updater>>) -> Res<UpdateStatus> {
    let u = u.inner().clone();
    Ok(u.install_anyway().await)
}

/// The feed: download and verify. Homebrew: download and install. Never relaunches.
#[tauri::command]
pub async fn update_install(u: State<'_, Arc<Updater>>) -> Res<UpdateStatus> {
    let u = u.inner().clone();
    Ok(u.install().await)
}

/// Switch a dmg or dev copy to the cask (brew tap + brew install --cask --force).
#[tauri::command]
pub async fn update_setup(u: State<'_, Arc<Updater>>) -> Res<UpdateStatus> {
    let u = u.inner().clone();
    Ok(u.setup().await)
}

/// Relaunch to Update — only ever from a person's click on the pill or in Settings › Updates.
/// The feed: installs the staged update (Linux asks for a password, Windows' installer quits the
/// app), then restarts. Homebrew: starts the waiter (it opens the new bundle once this process
/// has gone) and quits.
#[tauri::command]
pub async fn update_restart(app: AppHandle, u: State<'_, Arc<Updater>>) -> Res<()> {
    let u = u.inner().clone();
    let pid = std::process::id();
    let how = tauri::async_runtime::spawn_blocking(move || u.restart(pid)).await.map_err(|e| e.to_string())??;
    // Let the `updates` event (Restarting…) reach the window, then quit normally (the session saves).
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(300)).await;
        match how {
            Relaunch::Restart => app.request_restart(),
            Relaunch::Waiter => app.exit(0),
        }
    });
    Ok(())
}

#[derive(Deserialize)]
pub struct SnoozeArgs {
    on: bool,
}

/// Remind Me Later (on) or show it again (off): until the next launch, for this version.
#[tauri::command]
pub fn update_snooze(args: SnoozeArgs, u: State<'_, Arc<Updater>>) -> UpdateStatus {
    if args.on {
        u.snooze();
    } else {
        u.unsnooze();
    }
    u.status()
}

/// Opens update.log (Console on macOS).
#[tauri::command]
pub fn update_open_log(u: State<'_, Arc<Updater>>) -> Res<String> {
    let path = PathBuf::from(u.status().log_file);
    if !path.exists() {
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        std::fs::write(&path, b"").map_err(|e| format!("{}: {e}", path.display()))?;
    }
    let shown = path.display().to_string();
    #[cfg(target_os = "macos")]
    let _ = std::process::Command::new("open").arg(&path).spawn();
    #[cfg(target_os = "linux")]
    let _ = std::process::Command::new("xdg-open").arg(&path).spawn();
    #[cfg(target_os = "windows")]
    let _ = std::process::Command::new("cmd").args(["/C", "start", "", &shown]).spawn();
    Ok(shown)
}

/// `GET /api/v1/client/updates/latest`, read (never an Err: signed out, none yet and errors are fields).
pub(crate) async fn latest(app: &AppHandle, core: &Arc<Core>) -> (LatestInfo, Option<String>) {
    let key = feed::platform_key();
    let (base, token) = creds(app, Some(core));
    let Some(token) = token else {
        return (LatestInfo { platform_key: key, signed_out: true, ..LatestInfo::default() }, None);
    };
    let sent = match http() {
        Ok(c) => {
            c.get(format!("{base}/api/v1/client/updates/latest"))
                .bearer_auth(&token)
                .timeout(CHECK_TIMEOUT)
                .send()
                .await
        }
        Err(e) => return (LatestInfo { platform_key: key, error: Some(e), ..LatestInfo::default() }, None),
    };
    let info = match sent {
        Ok(r) => {
            let status = r.status().as_u16();
            let body = r.bytes().await.unwrap_or_default();
            feed::latest_from(status, &body, key)
        }
        Err(e) => LatestInfo {
            platform_key: key,
            error: Some(format!("Couldn't reach Omegastar: {e}")),
            ..LatestInfo::default()
        },
    };
    (info, Some(token))
}

/// Settings › Updates: the newest release (version, date, notes, this computer's installer) and
/// how its commit compares with this build's.
#[tauri::command]
pub async fn update_latest(app: AppHandle, core: State<'_, Arc<Core>>, u: State<'_, Arc<Updater>>) -> Res<LatestInfo> {
    let mut info = latest(&app, core.inner()).await.0;
    info.lineage = info.release.as_ref().map(|r| u.lineage_of(&r.provenance()));
    Ok(info)
}

/// Where Download put the installer.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedInstaller {
    pub path: String,
    pub file: String,
    pub version: String,
    pub sha256: String,
    pub size: u64,
}

/// Settings › Updates › Download: this computer's installer, with the Bearer (the 302 to S3
/// drops it), saved to Downloads and checked against the release's SHA-256 and size.
#[tauri::command]
pub async fn update_download_installer(app: AppHandle, core: State<'_, Arc<Core>>) -> Res<SavedInstaller> {
    download_installer(&app, core.inner()).await
}

/// What Download does (also `omega_update_download_installer`, app_tools.rs).
pub(crate) async fn download_installer(app: &AppHandle, core: &Arc<Core>) -> Res<SavedInstaller> {
    let (info, token) = latest(app, core).await;
    if info.signed_out {
        return Err("Sign in to Omegastar first: releases are for signed-in people".into());
    }
    if let Some(e) = info.error {
        return Err(e);
    }
    let release = info.release.ok_or("No release has been published yet")?;
    let file = info.installer.ok_or("The newest release has no installer for this computer")?;
    if !feed::safe_file_name(&file.file) {
        return Err(format!("Omegastar named the installer {:?}, which isn't a plain file name", file.file));
    }
    let dir = app.path().download_dir().map_err(|e| format!("No Downloads folder: {e}"))?;
    let token = token.unwrap_or_default();
    let saved = tokio::time::timeout(DOWNLOAD_TIMEOUT, save_installer(&file, &token, &dir))
        .await
        .map_err(|_| "the download took longer than 30 minutes".to_string())??;
    tracing::info!("updates: saved {} ({}) to {}", file.file, saved.1, saved.0.display());
    Ok(SavedInstaller {
        path: saved.0.display().to_string(),
        file: file.file,
        version: release.version,
        sha256: saved.1,
        size: file.size,
    })
}

/// Streams `file.url` to `<dir>/<file>.part` while hashing, then renames it to a free name.
async fn save_installer(file: &ReleaseFile, token: &str, dir: &Path) -> Res<(PathBuf, String)> {
    let mut res = http()?
        .get(&file.url)
        .bearer_auth(token)
        .send()
        .await
        .map_err(|e| format!("Couldn't download {}: {e}", file.file))?;
    if !res.status().is_success() {
        let status = res.status().as_u16();
        let body = res.bytes().await.unwrap_or_default();
        return Err(feed::server_says(status, &body));
    }
    std::fs::create_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    let part = dir.join(format!("{}.part", file.file));
    let written = write_part(&mut res, &part).await;
    let checked = written.and_then(|sum| sum.finish(file));
    let sha = match checked {
        Ok(sha) => sha,
        Err(e) => {
            let _ = std::fs::remove_file(&part);
            return Err(e);
        }
    };
    let dest = feed::free_path(dir, &file.file);
    std::fs::rename(&part, &dest).map_err(|e| format!("{}: {e}", dest.display()))?;
    Ok((dest, sha))
}

async fn write_part(res: &mut reqwest::Response, part: &Path) -> Res<Checksum> {
    let mut out = std::fs::File::create(part).map_err(|e| format!("{}: {e}", part.display()))?;
    let mut sum = Checksum::default();
    while let Some(chunk) = res.chunk().await.map_err(|e| format!("the download stopped: {e}"))? {
        sum.update(&chunk);
        out.write_all(&chunk).map_err(|e| format!("{}: {e}", part.display()))?;
    }
    out.flush().map_err(|e| format!("{}: {e}", part.display()))?;
    Ok(sum)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_release_older_than_this_build_is_never_offered() {
        let at = |t: i64| serde_json::json!({ "version": "9.9.9", "commit_time": t });
        assert!(older_than(&at(100), 200), "older release: skipped");
        assert!(older_than(&at(200), 200), "the same commit: skipped");
        assert!(!older_than(&at(300), 200), "newer release: offered");
        assert!(!older_than(&serde_json::json!({ "version": "9.9.9" }), 200), "no commit_time: the version decides");
        assert!(!older_than(&at(100), 0), "a build outside git: the version decides");
        let source = env!("OMEGA_BUILD_COMMIT_TIME_SOURCE");
        if source != "none" {
            assert!(BUILD_COMMIT_TIME.parse::<i64>().is_ok_and(|t| t > 0), "build.rs sets the commit time ({source})");
        }
    }

    const CONF: &str = include_str!("../tauri.conf.json");

    #[test]
    fn the_endpoint_follows_the_configured_server() {
        assert_eq!(
            feed_endpoint("http://localhost:8080/"),
            "http://localhost:8080/api/v1/client/updates/{{target}}/{{arch}}/{{current_version}}?bundle_type={{bundle_type}}"
        );
        // Url keeps the placeholders the plugin replaces (encoded in the path, as is in the query).
        let u = Url::parse(&feed_endpoint("https://omegastar.exowatt.com")).unwrap();
        assert_eq!(u.path(), "/api/v1/client/updates/%7B%7Btarget%7D%7D/%7B%7Barch%7D%7D/%7B%7Bcurrent_version%7D%7D");
        assert_eq!(u.query(), Some("bundle_type={{bundle_type}}"));
    }

    #[test]
    fn tauri_conf_signs_and_points_at_omegastar() {
        let v: serde_json::Value = serde_json::from_str(CONF).unwrap();
        assert_eq!(v["bundle"]["createUpdaterArtifacts"], true);
        let up = &v["plugins"]["updater"];
        // What the plugin parses at launch (a bad config would stop the app from starting).
        let parsed: tauri_plugin_updater::Config = serde_json::from_value(up.clone()).unwrap();
        assert_eq!(parsed.endpoints.len(), 1);
        assert!(!parsed.dangerous_insecure_transport_protocol);
        assert_eq!(up["endpoints"][0], feed_endpoint(omega_data::DEFAULT_SERVER_URL));
        assert_eq!(up["windows"]["installMode"], "passive");
        // The minisign public key, base64 of "untrusted comment: minisign public key …".
        use base64::Engine as _;
        let key = base64::engine::general_purpose::STANDARD.decode(up["pubkey"].as_str().unwrap()).unwrap();
        assert!(String::from_utf8_lossy(&key).starts_with("untrusted comment: minisign public key"));
    }

    #[test]
    fn install_anyway_asks_as_the_oldest_version() {
        let u = Url::parse(&feed_endpoint_as("https://omegastar.exowatt.com", ANY_VERSION)).unwrap();
        assert_eq!(u.path(), "/api/v1/client/updates/%7B%7Btarget%7D%7D/%7B%7Barch%7D%7D/0.0.0");
    }

    #[test]
    fn this_build_is_stamped() {
        let b = build_info();
        // Tests build like any local build: dev, unless CI said otherwise; the commit from git.
        if std::env::var(CHANNEL_ENV).is_err() && option_env!("OMEGA_STAR_CHANNEL") != Some("release") {
            assert_eq!(b.channel, omega_update::Channel::Dev);
        }
        if let Some(sha) = &b.sha {
            assert!(sha.len() >= 7 && sha.bytes().all(|c| c.is_ascii_hexdigit()), "{sha}");
            assert!(b.commit_time.is_some(), "a commit has a time");
        }
    }

    #[test]
    fn the_env_switch_wins() {
        assert!(feed_enabled(Some("1")));
        assert!(!feed_enabled(Some("0")));
        // A test binary is in no bundle (on macOS, in no .app).
        assert!(!feed_enabled(None));
    }
}
