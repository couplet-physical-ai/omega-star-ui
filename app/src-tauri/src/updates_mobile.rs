//! Mobile stub for the desktop-only self-updater. Keep its Tauri commands registered so the
//! existing frontend can report a clear unsupported-platform error instead of losing a command.

use std::path::Path;
use std::sync::Arc;

use serde::Deserialize;
use serde_json::{Value, json};
use tauri::{AppHandle, State};

use crate::Core;

type Res<T> = Result<T, String>;
const UNAVAILABLE: &str = "Software updates are unavailable on mobile";

pub struct MobileUpdater;

pub fn setup(_app: &AppHandle, _core: &Arc<Core>, _dir: &Path) -> MobileUpdater {
    MobileUpdater
}

pub async fn latest(_app: &AppHandle, _core: &Arc<Core>) -> (Value, Option<String>) {
    (json!({"error": UNAVAILABLE}), None)
}

pub async fn download_installer(_app: &AppHandle, _core: &Arc<Core>) -> Res<Value> {
    Err(UNAVAILABLE.into())
}

fn unavailable<T>() -> Res<T> {
    Err(UNAVAILABLE.into())
}

#[tauri::command]
pub fn update_status(_u: State<'_, MobileUpdater>) -> Res<Value> {
    unavailable()
}

#[tauri::command]
pub async fn update_check(_u: State<'_, MobileUpdater>) -> Res<Value> {
    unavailable()
}

#[tauri::command]
pub async fn update_install_anyway(_u: State<'_, MobileUpdater>) -> Res<Value> {
    unavailable()
}

#[tauri::command]
pub async fn update_install(_u: State<'_, MobileUpdater>) -> Res<Value> {
    unavailable()
}

#[tauri::command]
pub async fn update_setup(_u: State<'_, MobileUpdater>) -> Res<Value> {
    unavailable()
}

#[tauri::command]
pub async fn update_restart(_app: AppHandle, _u: State<'_, MobileUpdater>) -> Res<()> {
    unavailable()
}

#[derive(Deserialize)]
pub struct SnoozeArgs {
    on: bool,
}

#[tauri::command]
pub fn update_snooze(args: SnoozeArgs, _u: State<'_, MobileUpdater>) -> Res<Value> {
    let _ = args.on;
    unavailable()
}

#[tauri::command]
pub fn update_open_log(_u: State<'_, MobileUpdater>) -> Res<Value> {
    unavailable()
}

#[tauri::command]
pub async fn update_latest(
    _app: AppHandle,
    _core: State<'_, Arc<Core>>,
    _u: State<'_, MobileUpdater>,
) -> Res<Value> {
    unavailable()
}

#[tauri::command]
pub async fn update_download_installer(_app: AppHandle, _core: State<'_, Arc<Core>>) -> Res<Value> {
    unavailable()
}
