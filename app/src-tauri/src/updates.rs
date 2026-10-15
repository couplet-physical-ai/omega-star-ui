//! Updates in the app: wires `crates/omega-update` (Homebrew cask checks and upgrades, the
//! relaunch waiter) to the window and to agents. The status goes to every window as the
//! `updates` event (the sidebar's update pill and Settings › Updates read it); agents get
//! `omega_update_status` / `omega_update_check` / `omega_update_install` in the shared registry.
//! There is deliberately no restart tool: Omega Star never relaunches without a person's click
//! (Restart to Update → `update_restart`).
//!
//! Commands: `update_status`, `update_check`, `update_install`, `update_setup`, `update_restart`,
//! `update_snooze`, `update_open_log`.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use omega_update::{Platform, UpdateStatus, Updater, UpdaterConfig, UpdatesProvider};
use serde::Deserialize;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::Core;

type Res<T> = Result<T, String>;

/// The running bundle (…/Omega Star.app) from the executable's path, if it is in one.
fn app_bundle() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    exe.ancestors().find(|p| p.extension().is_some_and(|e| e == "app")).map(Path::to_path_buf)
}

/// Make the updater, register its MCP tools, emit its status, and start the periodic check
/// (Settings › updates: autoCheck, intervalHours).
pub fn setup(app: &AppHandle, core: &Arc<Core>, dir: &Path) -> Arc<Updater> {
    let logs = app.path().app_log_dir().unwrap_or_else(|_| dir.join("logs"));
    if let Err(e) = std::fs::create_dir_all(&logs) {
        tracing::warn!("updates: {}: {e}", logs.display());
    }
    let updater = Updater::new(UpdaterConfig {
        current_version: app.package_info().version.to_string(),
        platform: Platform::current(),
        data_dir: dir.to_path_buf(),
        log_file: logs.join("update.log"),
        brew: None,
        app_bundle: app_bundle(),
        notes: true,
    });
    let emitter = app.clone();
    updater.set_sink(move |s: &UpdateStatus| {
        if let Err(e) = emitter.emit("updates", s) {
            tracing::warn!("emitting updates: {e}");
        }
    });
    core.tracker().registry().add(Arc::new(UpdatesProvider::new(updater.clone())));
    let weak = Arc::downgrade(core);
    tauri::async_runtime::spawn(Updater::run_schedule(Arc::downgrade(&updater), move || {
        weak.upgrade().map(|c| {
            let u = c.settings().updates;
            (u.auto_check, u.interval_hours)
        }).unwrap_or((false, 24))
    }));
    updater
}

#[tauri::command]
pub fn update_status(u: State<'_, Arc<Updater>>) -> UpdateStatus {
    u.status()
}

#[tauri::command]
pub async fn update_check(u: State<'_, Arc<Updater>>) -> Res<UpdateStatus> {
    let u = u.inner().clone();
    Ok(u.check().await)
}

/// Download and install through Homebrew. Never relaunches.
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

/// Restart to Update — only ever from a person's click on the pill or in Settings › Updates.
/// Starts the waiter (it opens the new Omega Star once this process has gone) and quits.
#[tauri::command]
pub async fn update_restart(app: AppHandle, u: State<'_, Arc<Updater>>) -> Res<()> {
    u.restart(std::process::id())?;
    // Let the `updates` event (Restarting…) reach the window, then quit normally (the session saves).
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_millis(300)).await;
        app.exit(0);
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
