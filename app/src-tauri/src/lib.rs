//! Omega Star desktop app: the session (owned here, in Rust), the Tauri commands the bridge in
//! `app/src/omega` calls, and the MCP server agents use. Both go through [`Core::apply`], which
//! saves the session (debounced) and emits it to every window as the `session` event.

mod commands;
mod tools;

use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use omega_core::{apply, Catalog, Loaded, Op, OpError, Saver, Session, Store};
use omega_mcp::{McpConfig, McpServer, SessionHost};
use tauri::{AppHandle, Emitter, Manager, RunEvent};

/// The one session, shared by the UI commands and the MCP server.
pub struct Core {
    catalog: &'static Catalog,
    session: Mutex<Session>,
    saver: Saver,
    app: AppHandle,
    mcp: Mutex<Option<McpServer>>,
}

impl Core {
    fn new(app: AppHandle, dir: PathBuf) -> Arc<Core> {
        let catalog = Catalog::builtin();
        let store = Store::in_dir(&dir);
        let (session, how) = store.load(catalog);
        tracing::info!("session {} ({how:?})", store.path().display());
        if how != Loaded::Ok {
            if let Err(e) = store.save(&session) {
                tracing::error!("saving {}: {e}", store.path().display());
            }
        }
        Arc::new(Core {
            catalog,
            session: Mutex::new(session),
            saver: Saver::spawn(store, Duration::from_millis(250)),
            app,
            mcp: Mutex::new(None),
        })
    }

    /// Apply an op; on a change, save soon and tell every window.
    pub fn apply(&self, op: Op) -> Result<Session, OpError> {
        let mutates = op.mutates();
        let mut current = self.session.lock().unwrap();
        let next = apply(self.catalog, &current, op)?;
        if mutates && next != *current {
            *current = next.clone();
            self.saver.schedule(next.clone());
            // Emitted under the lock so windows see changes in the order they were made.
            if let Err(e) = self.app.emit("session", &next) {
                tracing::warn!("emitting session: {e}");
            }
        }
        Ok(next)
    }

    fn mcp_info(&self) -> Option<(String, String)> {
        self.mcp.lock().unwrap().as_ref().map(|s| (s.url(), s.token.clone()))
    }
}

impl SessionHost for Core {
    fn catalog(&self) -> &Catalog {
        self.catalog
    }

    fn session(&self) -> Session {
        self.session.lock().unwrap().clone()
    }

    fn apply(&self, op: Op) -> Result<Session, OpError> {
        Core::apply(self, op)
    }
}

/// `OMEGA_STAR_DATA_DIR` (tests, a throwaway profile), else the platform app data dir.
fn data_dir(app: &AppHandle) -> PathBuf {
    if let Some(d) = std::env::var_os("OMEGA_STAR_DATA_DIR").filter(|d| !d.is_empty()) {
        return PathBuf::from(d);
    }
    app.path().app_data_dir().unwrap_or_else(|_| std::env::temp_dir().join("omega-star"))
}

fn start_mcp(core: &Arc<Core>, dir: &std::path::Path, version: String) {
    let token = match omega_mcp::load_or_create_token(dir) {
        Ok(t) => t,
        Err(e) => {
            tracing::error!("MCP token in {}: {e}; the MCP server is off", dir.display());
            return;
        }
    };
    let mut cfg = McpConfig::new(token);
    cfg.version = version;
    if let Some(p) = std::env::var("OMEGA_STAR_MCP_PORT").ok().and_then(|p| p.parse().ok()) {
        cfg.port = p;
    }
    let host: Arc<dyn SessionHost> = core.clone();
    match tauri::async_runtime::block_on(omega_mcp::start(host, cfg)) {
        Ok(server) => {
            tracing::info!("agents: {} (token in {})", server.url(), dir.join(omega_mcp::TOKEN_FILE).display());
            *core.mcp.lock().unwrap() = Some(server);
        }
        Err(e) => tracing::error!("MCP server: no free port from 4124 to 4134 ({e})"),
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let _ = tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info")),
        )
        .try_init();

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let handle = app.handle().clone();
            let dir = data_dir(&handle);
            std::fs::create_dir_all(&dir)?;
            let core = Core::new(handle, dir.clone());
            start_mcp(&core, &dir, app.package_info().version.to_string());
            app.manage(core);
            // The main window is made here, after the state exists, so the page's first
            // `session_get` always finds it ("create": false in tauri.conf.json).
            let config = app.config().app.windows.iter().find(|w| w.label == "main").cloned();
            if let Some(config) = config {
                tauri::WebviewWindowBuilder::from_config(app.handle(), &config)?.build()?;
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::session_get,
            commands::catalog_get,
            commands::tab_open,
            commands::tab_select,
            commands::tab_close,
            commands::tab_reopen,
            commands::tab_pin,
            commands::tab_move,
            commands::tab_update,
            commands::space_select,
            commands::space_create,
            commands::space_update,
            commands::space_delete,
            commands::split_set,
            commands::layout_set,
            commands::tool_run,
            commands::file_read,
            commands::file_write,
            commands::mcp_info,
            commands::webview_open,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Omega Star");

    app.run(|app, event| {
        if let RunEvent::Exit = event {
            if let Some(core) = app.try_state::<Arc<Core>>() {
                if let Err(e) = core.saver.close() {
                    tracing::error!("saving the session on exit: {e}");
                }
                if let Some(server) = core.mcp.lock().unwrap().take() {
                    server.shutdown();
                }
            }
        }
    });
}
