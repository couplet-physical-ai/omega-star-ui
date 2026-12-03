//! Mobile stub for the desktop-only self-updater. Keep its Tauri commands registered so the
//! existing frontend and MCP callers receive a clear unsupported-platform result.

use std::path::Path;
use std::sync::Arc;

use serde::Deserialize;
use serde_json::{Value, json};
use tauri::{AppHandle, State};

use crate::Core;

type Res<T> = Result<T, String>;
const UNAVAILABLE: &str = "Software updates are unavailable on mobile; update Omega Star through its app store";

pub struct MobileUpdater;

pub fn setup(_app: &AppHandle, _core: &Arc<Core>, _dir: &Path) -> Arc<MobileUpdater> {
    Arc::new(MobileUpdater)
}

fn unavailable<T>() -> Res<T> {
    Err(UNAVAILABLE.into())
}

#[tauri::command]
pub fn update_status(_updater: State<'_, Arc<MobileUpdater>>) -> Res<Value> {
    unavailable()
}

#[tauri::command]
pub async fn update_check(_updater: State<'_, Arc<MobileUpdater>>) -> Res<Value> {
    unavailable()
}

#[tauri::command]
pub async fn update_install_anyway(_updater: State<'_, Arc<MobileUpdater>>) -> Res<Value> {
    unavailable()
}

#[tauri::command]
pub async fn update_install(_updater: State<'_, Arc<MobileUpdater>>) -> Res<Value> {
    unavailable()
}

#[tauri::command]
pub async fn update_setup(_updater: State<'_, Arc<MobileUpdater>>) -> Res<Value> {
    unavailable()
}

#[tauri::command]
pub async fn update_restart(
    _app: AppHandle,
    _updater: State<'_, Arc<MobileUpdater>>,
) -> Res<()> {
    unavailable()
}

#[derive(Deserialize)]
pub struct SnoozeArgs {
    on: bool,
}

#[tauri::command]
pub fn update_snooze(args: SnoozeArgs, _updater: State<'_, Arc<MobileUpdater>>) -> Res<Value> {
    let _ = args.on;
    unavailable()
}

#[tauri::command]
pub fn update_open_log(_updater: State<'_, Arc<MobileUpdater>>) -> Res<String> {
    unavailable()
}

#[tauri::command]
pub async fn update_latest(
    _app: AppHandle,
    _core: State<'_, Arc<Core>>,
    _updater: State<'_, Arc<MobileUpdater>>,
) -> Res<Value> {
    unavailable()
}

#[tauri::command]
pub async fn update_download_installer(
    _app: AppHandle,
    _core: State<'_, Arc<Core>>,
) -> Res<Value> {
    unavailable()
}

/// Keep the MCP update tool available, but report that mobile has no desktop release feed.
pub(crate) async fn latest(_app: &AppHandle, _core: &Arc<Core>) -> (Value, Option<String>) {
    (json!({ "available": false, "error": UNAVAILABLE }), None)
}

/// Mobile packages are distributed by their platform store rather than this desktop installer.
pub(crate) async fn download_installer(_app: &AppHandle, _core: &Arc<Core>) -> Res<Value> {
    unavailable()
}
