//! Android stubs for desktop child-webview tabs. Android's Tauri runtime does not expose
//! `Window::add_child` or child-webview visibility/bounds controls; keep the invoke surface
//! registered so the frontend receives a clear capability error instead of an unknown command.

use std::path::PathBuf;

use serde_json::Value;
use tauri::AppHandle;

type Res<T> = Result<T, String>;
const UNAVAILABLE: &str = "Native web tabs are not available on Android";

/// State kept for parity with the desktop setup path.
pub struct WebTabs;

impl WebTabs {
    pub fn new(_app: AppHandle, _data_dir: PathBuf) -> WebTabs {
        WebTabs
    }
}

fn unavailable<T>() -> Res<T> {
    Err(UNAVAILABLE.into())
}

#[tauri::command]
pub async fn webtab_script_set(args: Value) -> Res<Value> {
    let _ = args;
    unavailable()
}

#[tauri::command]
pub async fn webtab_place(args: Value) -> Res<Value> {
    let _ = args;
    unavailable()
}

#[tauri::command]
pub async fn webtab_hide(args: Value) -> Res<Value> {
    let _ = args;
    unavailable()
}

#[tauri::command]
pub async fn webtab_close(args: Value) -> Res<Value> {
    let _ = args;
    unavailable()
}

#[tauri::command]
pub async fn webtab_nav(args: Value) -> Res<Value> {
    let _ = args;
    unavailable()
}

#[tauri::command]
pub async fn webtab_cover(args: Value) -> Res<Value> {
    let _ = args;
    unavailable()
}

#[tauri::command]
pub async fn webtab_status(args: Value) -> Res<Value> {
    let _ = args;
    unavailable()
}

#[tauri::command]
pub async fn webtab_op(args: Value) -> Res<Value> {
    let _ = args;
    unavailable()
}
