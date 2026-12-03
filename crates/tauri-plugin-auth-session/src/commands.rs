use serde::{Deserialize, Serialize};
#[cfg(mobile)]
use tauri::{AppHandle, Runtime};

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Callback {
    pub callback_url: String,
}

#[cfg(mobile)]
#[tauri::command]
pub(crate) async fn authenticate<R: Runtime>(
    app: AppHandle<R>,
    url: String,
    callback_scheme: String,
) -> Result<Callback, String> {
    crate::authenticate(app, url, callback_scheme).await
}

#[cfg(desktop)]
#[tauri::command]
pub(crate) async fn authenticate(url: String, callback_scheme: String) -> Result<Callback, String> {
    crate::desktop::authenticate(&url, &callback_scheme)
}
