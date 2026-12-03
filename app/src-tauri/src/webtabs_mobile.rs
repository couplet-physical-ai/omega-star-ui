//! Mobile platforms do not support the desktop-only child webviews used for native web tabs.
//! Keep the invoke surface present so the existing frontend gets a specific error.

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
pub async fn webtab_script_set(tabs: State<'_, WebTabs>, args: Value) -> Result<(), String> {
    let _ = (tabs, args);
    unavailable()
}

#[tauri::command]
pub async fn webtab_place(tabs: State<'_, WebTabs>, args: Value) -> Result<Value, String> {
    let _ = (tabs, args);
    unavailable()
}

#[tauri::command]
pub async fn webtab_hide(tabs: State<'_, WebTabs>, args: Value) -> Result<(), String> {
    let _ = (tabs, args);
    unavailable()
}

#[tauri::command]
pub async fn webtab_close(tabs: State<'_, WebTabs>, args: Value) -> Result<(), String> {
    let _ = (tabs, args);
    unavailable()
}

#[tauri::command]
pub async fn webtab_nav(tabs: State<'_, WebTabs>, args: Value) -> Result<(), String> {
    let _ = (tabs, args);
    unavailable()
}

#[tauri::command]
pub async fn webtab_cover(tabs: State<'_, WebTabs>, args: Value) -> Result<(), String> {
    let _ = (tabs, args);
    unavailable()
}

#[tauri::command]
pub async fn webtab_status(tabs: State<'_, WebTabs>, args: Value) -> Result<Value, String> {
    let _ = (tabs, args);
    unavailable()
}

#[tauri::command]
pub async fn webtab_op(tabs: State<'_, WebTabs>, args: Value) -> Result<Value, String> {
    let _ = (tabs, args);
    unavailable()
}
