//! The Tauri commands, named as in docs/architecture.md. Session ops take `{ args }` and return
//! the whole new session.

use std::hash::Hasher;
use std::sync::Arc;

use base64::Engine;
use omega_core::ops::{
    IdArgs, LayoutSetArgs, NoArgs, SpaceCreateArgs, SpaceDeleteArgs, SpaceUpdateArgs, SplitSetArgs, TabMoveArgs,
    TabOpenArgs, TabPinArgs, TabUpdateArgs,
};
use omega_core::{Catalog, Op, Session};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindowBuilder};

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
    tab_pin => TabPin(TabPinArgs),
    tab_move => TabMove(TabMoveArgs),
    tab_update => TabUpdate(TabUpdateArgs),
    space_select => SpaceSelect(IdArgs),
    space_create => SpaceCreate(SpaceCreateArgs),
    space_update => SpaceUpdate(SpaceUpdateArgs),
    space_delete => SpaceDelete(SpaceDeleteArgs),
    split_set => SplitSet(SplitSetArgs),
    layout_set => LayoutSet(LayoutSetArgs),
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

#[tauri::command]
pub fn catalog_get() -> Catalog {
    Catalog::builtin().clone()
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
#[tauri::command]
pub async fn webview_open(app: AppHandle, args: WebviewOpenArgs) -> Res<String> {
    let url: tauri::Url = args.url.parse().map_err(|e| format!("bad url {}: {e}", args.url))?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err(format!("only http(s) urls open in a window, not {}", url.scheme()));
    }
    let label = label_for(url.as_str());
    if let Some(w) = app.get_webview_window(&label) {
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
