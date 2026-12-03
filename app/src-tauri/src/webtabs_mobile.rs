//! Mobile platforms do not support the desktop-only child webviews used for native web tabs.
//! Keep every invoke command present so callers receive a clear platform error.

use std::path::PathBuf;

use serde_json::Value;
use tauri::{AppHandle, State};

pub struct WebTabs;

impl WebTabs {
    pub fn new(_app: AppHandle, _data_dir: PathBuf) -> WebTabs {
        WebTabs
    }
}

fn unavailable<T>() -> Result<T, String> {
    Err("Native child web tabs are unavailable on mobile".into())
}

#[tauri::command]
pub async fn webtab_script_set(
    _tabs: State<'_, WebTabs>,
    _args: Value,
) -> Result<(), String> {
    unavailable()
}

#[tauri::command]
pub async fn webtab_place(
    _tabs: State<'_, WebTabs>,
    _args: Value,
) -> Result<Value, String> {
    unavailable()
}

#[tauri::command]
pub async fn webtab_hide(
    _tabs: State<'_, WebTabs>,
    _args: Value,
) -> Result<(), String> {
    unavailable()
}

#[tauri::command]
pub async fn webtab_close(
    _tabs: State<'_, WebTabs>,
    _args: Value,
) -> Result<(), String> {
    unavailable()
}

#[tauri::command]
pub async fn webtab_nav(
    _tabs: State<'_, WebTabs>,
    _args: Value,
) -> Result<(), String> {
    unavailable()
}

#[tauri::command]
pub async fn webtab_cover(
    _tabs: State<'_, WebTabs>,
    _args: Value,
) -> Result<(), String> {
    unavailable()
}

#[tauri::command]
pub async fn webtab_status(
    _tabs: State<'_, WebTabs>,
    _args: Value,
) -> Result<Value, String> {
    unavailable()
}

#[tauri::command]
pub async fn webtab_op(
    _tabs: State<'_, WebTabs>,
    _args: Value,
) -> Result<Value, String> {
    unavailable()
}
