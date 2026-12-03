//! Android stubs for desktop self-updates. Android packages are distributed by their store;
//! keep the Tauri invoke/MCP surface available and answer with a clear platform error.

use std::path::Path;
use std::sync::Arc;

use serde_json::{json, Value};
use tauri::{AppHandle, State};

use crate::Core;

type Res<T> = Result<T, String>;
const UNAVAILABLE: &str =
    "Desktop self-updates are not available on Android; update Omega Star through its app store";

pub struct MobileUpdates;

pub fn setup(_app: &AppHandle, _core: &Arc<Core>, _dir: &Path) -> Arc<MobileUpdates> {
    Arc::new(MobileUpdates)
}

fn unavailable<T>() -> Res<T> {
    Err(UNAVAILABLE.into())
}

#[tauri::command]
pub fn update_status(_updates: State<'_, Arc<MobileUpdates>>) -> Res<Value> {
    unavailable()
}

#[tauri::command]
pub async fn update_check(_updates: State<'_, Arc<MobileUpdates>>) -> Res<Value> {
    unavailable()
}

#[tauri::command]
pub async fn update_install(_updates: State<'_, Arc<MobileUpdates>>) -> Res<Value> {
    unavailable()
}

#[tauri::command]
pub async fn update_setup(_updates: State<'_, Arc<MobileUpdates>>) -> Res<Value> {
    unavailable()
}

#[tauri::command]
pub async fn update_restart(
    _app: AppHandle,
    _updates: State<'_, Arc<MobileUpdates>>,
) -> Res<Value> {
    unavailable()
}

#[tauri::command]
pub fn update_snooze(args: Value, _updates: State<'_, Arc<MobileUpdates>>) -> Res<Value> {
    let _ = args;
    unavailable()
}

#[tauri::command]
pub fn update_open_log(_updates: State<'_, Arc<MobileUpdates>>) -> Res<Value> {
    unavailable()
}

#[tauri::command]
pub async fn update_latest(
    _app: AppHandle,
    _core: State<'_, Arc<Core>>,
    _updates: State<'_, Arc<MobileUpdates>>,
) -> Res<Value> {
    unavailable()
}

#[tauri::command]
pub async fn update_download_installer(_app: AppHandle, _core: State<'_, Arc<Core>>) -> Res<Value> {
    unavailable()
}

#[tauri::command]
pub async fn update_install_anyway(_updates: State<'_, Arc<MobileUpdates>>) -> Res<Value> {
    unavailable()
}

/// The app's MCP tool still needs a response when a client asks for the desktop update feed.
pub(crate) async fn latest(_app: &AppHandle, _core: &Arc<Core>) -> (Value, Option<String>) {
    (json!({ "available": false, "error": UNAVAILABLE }), None)
}

/// No APK/installer download path is exposed in the Android build.
pub(crate) async fn download_installer(_app: &AppHandle, _core: &Arc<Core>) -> Res<Value> {
    unavailable()
}
