use serde::Deserialize;
use serde_json::{json, Map, Value};
use tauri::{
    plugin::{mobile::PluginInvokeError, PluginApi, PluginHandle},
    AppHandle, Runtime, State,
};

use crate::Result;

#[cfg(target_os = "android")]
const PLUGIN_IDENTIFIER: &str = "com.exowatt.omegastar.phonon";

#[cfg(target_os = "ios")]
tauri::ios_plugin_binding!(init_plugin_phonon);

pub(crate) struct Phonon<R: Runtime>(PluginHandle<R>);

pub(crate) fn init<R: Runtime, C: serde::de::DeserializeOwned>(
    _app: &AppHandle<R>,
    api: PluginApi<R, C>,
) -> std::result::Result<Phonon<R>, PluginInvokeError> {
    #[cfg(target_os = "android")]
    let handle = api.register_android_plugin(PLUGIN_IDENTIFIER, "PhononPlugin")?;
    #[cfg(target_os = "ios")]
    let handle = api.register_ios_plugin(init_plugin_phonon)?;
    Ok(Phonon(handle))
}

#[derive(Deserialize)]
struct StopResponse {
    text: String,
}

#[tauri::command]
pub(crate) async fn status<R: Runtime>(
    _app: AppHandle<R>,
    phonon: State<'_, Phonon<R>>,
) -> Result<Value> {
    phonon
        .0
        .run_mobile_plugin_async("status", json!({}))
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub(crate) async fn prepare<R: Runtime>(
    _app: AppHandle<R>,
    phonon: State<'_, Phonon<R>>,
) -> Result<Value> {
    phonon
        .0
        .run_mobile_plugin_async("prepare", json!({}))
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub(crate) async fn start<R: Runtime>(
    _app: AppHandle<R>,
    phonon: State<'_, Phonon<R>>,
    language: Option<String>,
    dictionary: Option<Vec<String>>,
) -> Result<()> {
    let mut payload = Map::new();
    if let Some(language) = language {
        payload.insert("language".into(), Value::String(language));
    }
    if let Some(dictionary) = dictionary {
        payload.insert("dictionary".into(), json!(dictionary));
    }
    phonon
        .0
        .run_mobile_plugin_async::<Value>("start", Value::Object(payload))
        .await
        .map_err(|error| error.to_string())?;
    Ok(())
}

#[tauri::command]
pub(crate) async fn stop<R: Runtime>(
    _app: AppHandle<R>,
    phonon: State<'_, Phonon<R>>,
) -> Result<String> {
    let response: StopResponse = phonon
        .0
        .run_mobile_plugin_async("stop", json!({}))
        .await
        .map_err(|error| error.to_string())?;
    Ok(response.text)
}

#[tauri::command]
pub(crate) async fn cancel<R: Runtime>(
    _app: AppHandle<R>,
    phonon: State<'_, Phonon<R>>,
) -> Result<()> {
    phonon
        .0
        .run_mobile_plugin_async::<Value>("cancel", json!({}))
        .await
        .map_err(|error| error.to_string())?;
    Ok(())
}
