//! The Tauri commands, named as in docs/architecture.md. Session ops take `{ args }` and return
//! the whole new session.

use std::hash::Hasher;
use std::sync::Arc;

use base64::Engine;
use omega_core::ops::{
    IdArgs, LayoutSetArgs, NoArgs, SessionReconcileArgs, SessionSweepArgs, SpaceDeleteArgs, SpaceUpdateArgs, SplitSetArgs,
    TabMoveArgs, TabOpenArgs, TabUpdateArgs,
};
use omega_core::{Catalog, Op, Session, Settings};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Manager, State};
#[cfg(desktop)]
use tauri::{WebviewUrl, WebviewWindowBuilder};

use crate::bridge::PageResponse;
use crate::tools::{self, ToolResult};
use crate::Core;

type Res<T> = Result<T, String>;

macro_rules! op_commands {
    ($($name:ident => $variant:ident($args:ty)),* $(,)?) => {$(
        #[tauri::command]
        pub fn $name(core: State<'_, Arc<Core>>, args: $args) -> Res<Session> {
            core.apply(Op::$variant(args)).map_err(|e| e.0)
        }
    )*};
}

op_commands! {
    tab_open => TabOpen(TabOpenArgs),
    tab_select => TabSelect(IdArgs),
    tab_close => TabClose(IdArgs),
    tab_move => TabMove(TabMoveArgs),
    tab_update => TabUpdate(TabUpdateArgs),
    space_select => SpaceSelect(IdArgs),
    space_update => SpaceUpdate(SpaceUpdateArgs),
    space_delete => SpaceDelete(SpaceDeleteArgs),
    split_set => SplitSet(SplitSetArgs),
    layout_set => LayoutSet(LayoutSetArgs),
    session_sweep => SessionSweep(SessionSweepArgs),
    session_reconcile => SessionReconcile(SessionReconcileArgs),
}

#[tauri::command]
pub fn session_get(core: State<'_, Arc<Core>>, args: Option<NoArgs>) -> Res<Session> {
    let _ = args;
    core.apply(Op::SessionGet).map_err(|e| e.0)
}

#[tauri::command]
pub fn tab_reopen(core: State<'_, Arc<Core>>, args: Option<NoArgs>) -> Res<Session> {
    let _ = args;
    core.apply(Op::TabReopen).map_err(|e| e.0)
}

/// The effective catalog (the build's own until the layout sets one): what omega_catalog answers.
#[tauri::command]
pub fn catalog_get(core: State<'_, Arc<Core>>) -> Catalog {
    core.catalog.get().clone()
}

/// Where the effective catalog is kept between starts, in the app's data dir.
pub const CATALOG_FILE: &str = "catalog.json";

#[derive(Deserialize)]
pub struct CatalogSetArgs {
    catalog: Catalog,
}

/// The layout store's effective catalog (CONTRACT §6.2): the ops use it from now on, the session
/// is reconciled with it (new spaces appear, hidden ones keep their tabs), and it is saved.
#[tauri::command]
pub fn catalog_set(core: State<'_, Arc<Core>>, args: CatalogSetArgs) -> Res<Session> {
    if core.catalog.set(args.catalog)? {
        let path = core.dir.join(CATALOG_FILE);
        if let Err(e) = core.catalog.save(&path) {
            tracing::warn!("saving {}: {e}", path.display());
        }
    }
    core.apply(Op::SessionReconcile(Default::default())).map_err(|e| e.0)
}

#[derive(Deserialize)]
pub struct ToolRunArgs {
    tool: String,
    #[serde(default)]
    args: Vec<String>,
    cwd: Option<String>,
}

#[tauri::command]
pub async fn tool_run(args: ToolRunArgs) -> Res<ToolResult> {
    tools::run(&args.tool, &args.args, args.cwd.as_deref()).await
}

#[derive(Deserialize)]
pub struct FileReadArgs {
    path: String,
}

#[tauri::command]
pub async fn file_read(args: FileReadArgs) -> Res<String> {
    let bytes = tokio::fs::read(&args.path).await.map_err(|e| format!("{}: {e}", args.path))?;
    Ok(base64::engine::general_purpose::STANDARD.encode(bytes))
}

#[derive(Deserialize)]
pub struct FileWriteArgs {
    path: String,
    base64: String,
}

#[tauri::command]
pub async fn file_write(args: FileWriteArgs) -> Res<()> {
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(args.base64.as_bytes())
        .map_err(|e| format!("bad base64: {e}"))?;
    let path = std::path::PathBuf::from(&args.path);
    tokio::task::spawn_blocking(move || omega_core::store::write_atomic(&path, &bytes))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| format!("{}: {e}", args.path))
}

#[derive(Serialize)]
pub struct McpInfo {
    url: String,
    token: String,
}

#[tauri::command]
pub fn mcp_info(core: State<'_, Arc<Core>>) -> Res<McpInfo> {
    core.mcp_info()
        .map(|(url, token)| McpInfo { url, token })
        .ok_or_else(|| "the MCP server isn't running (see the log)".into())
}

#[derive(Deserialize)]
pub struct WebviewOpenArgs {
    url: String,
    title: Option<String>,
}

/// A window label for a URL: stable for the same URL, so opening it again focuses it.
fn label_for(url: &str) -> String {
    // FNV-1a: stable across runs and Rust versions (DefaultHasher is not).
    struct Fnv(u64);
    impl Hasher for Fnv {
        fn finish(&self) -> u64 {
            self.0
        }
        fn write(&mut self, bytes: &[u8]) {
            for b in bytes {
                self.0 ^= *b as u64;
                self.0 = self.0.wrapping_mul(0x100000001b3);
            }
        }
    }
    let mut h = Fnv(0xcbf29ce484222325);
    h.write(url.as_bytes());
    format!("web-{:016x}", h.finish())
}

/// Open an internal web app in its own window (for sites that refuse to be framed). Returns
/// the window label. These windows get no Tauri capabilities (capabilities/default.json
/// names only "main").
#[cfg(desktop)]
#[tauri::command]
pub async fn webview_open(app: AppHandle, args: WebviewOpenArgs) -> Res<String> {
    let url: tauri::Url = args.url.parse().map_err(|e| format!("bad url {}: {e}", args.url))?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err(format!("only http(s) urls open in a window, not {}", url.scheme()));
    }
    let label = label_for(url.as_str());
    if let Some(w) = app.get_webview_window(&label) {
        #[cfg(not(target_os = "android"))]
        let _ = w.unminimize();
        let _ = w.show();
        w.set_focus().map_err(|e| e.to_string())?;
        return Ok(label);
    }
    let title = args.title.filter(|t| !t.trim().is_empty()).unwrap_or_else(|| url.to_string());
    WebviewWindowBuilder::new(&app, &label, WebviewUrl::External(url))
        .title(title)
        .inner_size(1280.0, 860.0)
        .min_inner_size(640.0, 480.0)
        .build()
        .map_err(|e| e.to_string())?;
    Ok(label)
}

#[cfg(mobile)]
#[tauri::command]
pub async fn webview_open(app: AppHandle, args: WebviewOpenArgs) -> Res<String> {
    let _ = (app, args);
    Err("Opening web apps in a separate window is unavailable on mobile".into())
}

#[derive(Deserialize)]
pub struct OpenExternalArgs {
    url: String,
}

/// Open an http(s) address in the person's default browser, outside Omega Star (the "Other
/// Exowatt apps ↗" rows, shell/external.ts).
#[tauri::command]
pub fn open_external(args: OpenExternalArgs) -> Res<()> {
    let url: tauri::Url = args.url.parse().map_err(|e| format!("bad url {}: {e}", args.url))?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err(format!("only http(s) urls open in the browser, not {}", url.scheme()));
    }
    crate::omegastar::open_in_browser(url.as_str())
}

// ---------- settings (docs/agents.md › Settings) ----------

#[tauri::command]
pub fn settings_get(core: State<'_, Arc<Core>>) -> Settings {
    core.settings()
}

#[derive(Deserialize)]
pub struct SettingsSetArgs {
    patch: Value,
}

/// Deep merge, validated and clamped, unknown keys refused; returns the new settings.
#[tauri::command]
pub async fn settings_set(core: State<'_, Arc<Core>>, args: SettingsSetArgs) -> Res<Settings> {
    let core = core.inner().clone();
    tauri::async_runtime::spawn_blocking(move || core.set_settings(&args.patch)).await.map_err(|e| e.to_string())?
}

#[derive(Deserialize)]
pub struct SecretSetArgs {
    name: String,
    value: Option<String>,
}

/// Store a secret in the keychain (value null forgets it); returns the settings (secrets as flags).
#[tauri::command]
pub async fn secret_set(core: State<'_, Arc<Core>>, args: SecretSetArgs) -> Res<Settings> {
    let core = core.inner().clone();
    tauri::async_runtime::spawn_blocking(move || core.set_secret(&args.name, args.value.as_deref()))
        .await
        .map_err(|e| e.to_string())?
}

// ---------- the page bridge (docs/agents.md › The page bridge) ----------

/// The window's answer to a `page_request`.
#[tauri::command]
pub fn page_response(core: State<'_, Arc<Core>>, args: PageResponse) {
    let id = args.id.clone();
    if !core.bridge.respond(args) {
        tracing::debug!("page_response {id}: nobody waiting (timed out?)");
    }
}

#[derive(Deserialize)]
pub struct PageToolsSetArgs {
    tools: Vec<Value>,
}

/// The window's page tools (app/src/pages/tools.ts), served over MCP. Also says the bridge is up.
#[tauri::command]
pub fn page_tools_set(core: State<'_, Arc<Core>>, args: PageToolsSetArgs) -> usize {
    let n = core.page_tools.set_tools(&args.tools);
    core.bridge.set_ready();
    tracing::info!("page tools: {n} from the window");
    n
}

// ---------- drivers (docs/agents.md › Drivers) ----------

/// The `driver` event payload as it is now.
#[tauri::command]
pub fn driver_list(core: State<'_, Arc<Core>>) -> Value {
    core.tracker.snapshot()
}

#[derive(Deserialize)]
pub struct DriverArgs {
    id: String,
}

/// The person's Stop: that driver's acting calls are refused for 30 s (a Jev run ends).
#[tauri::command]
pub fn driver_stop(core: State<'_, Arc<Core>>, args: DriverArgs) -> bool {
    core.tracker.stop(&args.id)
}

/// Let a stopped driver back in early.
#[tauri::command]
pub fn driver_resume(core: State<'_, Arc<Core>>, args: DriverArgs) -> bool {
    core.tracker.resume(&args.id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn labels_are_stable_and_valid() {
        let a = label_for("https://gate.apps.exowatt.com/");
        assert_eq!(a, label_for("https://gate.apps.exowatt.com/"));
        assert_ne!(a, label_for("https://forge.apps.exowatt.com/"));
        assert!(a.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'));
    }
}
