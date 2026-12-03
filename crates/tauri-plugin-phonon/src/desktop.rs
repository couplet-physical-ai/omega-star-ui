use serde_json::Value;

use crate::Result;

#[tauri::command]
pub(crate) async fn status() -> Result<Value> {
    Err("unsupported".to_owned())
}

#[tauri::command]
pub(crate) async fn prepare() -> Result<Value> {
    Err("unsupported".to_owned())
}

#[tauri::command]
pub(crate) async fn start(
    _language: Option<String>,
    _dictionary: Option<Vec<String>>,
) -> Result<()> {
    Err("unsupported".to_owned())
}

#[tauri::command]
pub(crate) async fn stop() -> Result<String> {
    Err("unsupported".to_owned())
}

#[tauri::command]
pub(crate) async fn cancel() -> Result<()> {
    Err("unsupported".to_owned())
}
