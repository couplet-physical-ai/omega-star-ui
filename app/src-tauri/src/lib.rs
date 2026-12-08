//! Omega Star desktop app: the session (owned here, in Rust), the Tauri commands the bridge in
//! `app/src/omega` calls, and the MCP server agents use. Both go through [`Core::apply`], which
//! saves the session (debounced) and emits it to every window as the `session` event.
//!
//! [`Core`] also owns the settings (settings.json + the keychain, the `settings` event), the
//! tool registry every agent goes through (session, settings, the page bridge, page tools),
//! and the [`DriverTracker`] that wraps it (the `driver` event). See docs/agents.md.
//!
//! Omegastar (sign-in, the synced mirror, `os_*` commands and events) is [`omegastar`] over
//! `crates/omega-data`. See docs/omegastar.md.
//! Updates (the signed Omegastar feed, Homebrew on macOS, the `updates` event, `update_*` commands) are in updates.rs;
//! Settings › Appearance › Glass (macOS vibrancy behind a transparent window) in glass.rs.
//! The account (signing in to Bingo, the `account` event, `account_*` commands, the remote
//! `plugin:bingo|signed_in` hand-off) is in account.rs.
//! The live UI from a dev server (`--dev-url` / `OMEGA_STAR_DEV_URL`, opt-in at launch) is in
//! dev_ui.rs.

mod account;
mod agent;
mod app_tools; // MCP tools for the panels' own buttons (Omegastar sign-in, releases, the agent pane)
mod bridge;
mod canvas_ws;
mod changewatch_ws;
mod commands;
mod connections;
mod deep_link;
mod dev_ui;
mod docs_events; // Docs' live events: the SSE stream with the Bearer key (EventSource on the web)
mod docs_ws; // Docs pages' live rooms over room_ws.rs
mod favicons; // site icons for web rows: favicon_for, the on-disk cache, what web tabs report
#[cfg(desktop)]
mod glass;
mod omegastar;
mod plugins; // plugin bundles: plugins_sync and the omegaplugin:// scheme (crates/omega-data plugins)
mod room_ws; // the y-websocket relay canvas_ws.rs and docs_ws.rs share
#[cfg(any(desktop, target_os = "ios"))]
mod secrets;
#[cfg(mobile)]
mod signin; // the phone sign-in: private sheet, shared sheet, then Safari, with telemetry
mod share; // Copy Link to This View: the Edit menu item (macOS) and its clipboard write
mod tools;
#[cfg(desktop)]
mod updates;
#[cfg(mobile)]
#[path = "updates_mobile.rs"]
mod updates;
mod vault; // saved logins: Settings › Passwords, the picker, omega_sign_in (crates/omega-vault)
#[cfg(desktop)]
mod webtabs;
#[cfg(mobile)]
#[path = "webtabs_mobile.rs"]
mod webtabs;

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, RwLock, Weak};
use std::time::Duration;

use omega_core::settings::{known_secret, secret_flags, OmegastarSettings, SECRET_NAMES};
use omega_core::catalog::CatalogCell;
use omega_core::{apply, Catalog, Loaded, Op, OpError, Saver, Secrets, Session, Settings, SettingsStore, Store};
use omega_mcp::{
    DriverTracker, McpConfig, McpServer, PageBridge, PageBridgeProvider, PageToolsProvider, SessionHost,
    SessionProvider, SettingsHost, SettingsProvider, ToolRegistry,
};
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager, RunEvent};

type SettingsListener = Box<dyn Fn(&Settings) + Send + Sync>;

/// The one session, shared by the UI commands and the MCP server.
pub struct Core {
    /// The layout's effective catalog (commands::catalog_set), kept in `catalog.json` for the next start.
    catalog: CatalogCell,
    session: Mutex<Session>,
    saver: Saver,
    app: AppHandle,
    dir: PathBuf,
    me: Weak<Core>,
    mcp: Mutex<Option<McpServer>>,
    settings: Mutex<Settings>,
    settings_store: SettingsStore,
    settings_listeners: RwLock<Vec<SettingsListener>>,
    secrets: Arc<dyn Secrets>,
    bridge: Arc<bridge::WindowBridge>,
    page_tools: Arc<PageToolsProvider>,
    tracker: Arc<DriverTracker>,
}

impl Core {
    fn new(app: AppHandle, dir: PathBuf) -> Arc<Core> {
        let catalog = CatalogCell::load(&dir.join(commands::CATALOG_FILE));
        let store = Store::in_dir(&dir);
        let (session, how) = store.load(catalog.get());
        tracing::info!("session {} ({how:?})", store.path().display());
        if how != Loaded::Ok {
            if let Err(e) = store.save(&session) {
                tracing::error!("saving {}: {e}", store.path().display());
            }
        }
        let settings_store = SettingsStore::in_dir(&dir);
        let settings = settings_store.load();
        let secrets = secrets_store();
        let bridge = Arc::new(bridge::WindowBridge::new(app.clone()));
        let page_tools = Arc::new(PageToolsProvider::new(bridge.clone()));
        Arc::new_cyclic(|me: &Weak<Core>| {
            // Every tool agents (and the agent pane) see, in one registry.
            let registry = ToolRegistry::new();
            registry.add(Arc::new(SessionProvider::new(Arc::new(HostRef(me.clone())))));
            registry.add(Arc::new(SettingsProvider::new(Arc::new(HostRef(me.clone())))));
            registry.add(Arc::new(PageBridgeProvider::new(bridge.clone())));
            registry.add(page_tools.clone());
            let tracker = DriverTracker::new(registry);
            tracker.set_announce(settings.mcp.announce);
            let emitter = app.clone();
            tracker.set_sink(move |payload| {
                if let Err(e) = emitter.emit("driver", payload) {
                    tracing::warn!("emitting driver: {e}");
                }
            });
            Core {
                catalog,
                session: Mutex::new(session),
                saver: Saver::spawn(store, Duration::from_millis(250)),
                app,
                dir,
                me: me.clone(),
                mcp: Mutex::new(None),
                settings: Mutex::new(settings),
                settings_store,
                settings_listeners: RwLock::new(Vec::new()),
                secrets,
                bridge,
                page_tools,
                tracker,
            }
        })
    }

    /// Apply an op; on a change, save soon and tell every window.
    pub fn apply(&self, op: Op) -> Result<Session, OpError> {
        let mutates = op.mutates();
        let mut current = self.session.lock().unwrap();
        let next = apply(self.catalog.get(), &current, op)?;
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

    // ---------- for the agent pane (crates/omega-agent via agent.rs) ----------

    /// Every tool call goes through this: the registry plus who's driving.
    pub fn tracker(&self) -> Arc<DriverTracker> {
        self.tracker.clone()
    }

    /// The page bridge (page ops such as `text`, `jev_observe`, `jev_act`).
    pub fn page_bridge(&self) -> Arc<dyn PageBridge> {
        self.bridge.clone()
    }

    /// The keychain (or memory, when there is none).
    pub fn secrets(&self) -> Arc<dyn Secrets> {
        self.secrets.clone()
    }

    /// A secret by name (`anthropicKey`, `omegastarToken`, `omegastarKey`, `siteEmsPassword`,
    /// `siteEmsApiKey`, `bingoKey`).
    pub fn secret(&self, name: &str) -> Option<String> {
        self.secrets.secret(name)
    }

    /// The settings, with `secrets` flags filled in.
    pub fn settings(&self) -> Settings {
        let mut s = self.settings.lock().unwrap().clone();
        s.secrets = secret_flags(self.secrets.as_ref());
        s
    }

    /// `settings_set`: validate, merge, save, apply live, emit `settings`.
    pub fn set_settings(&self, patch: &Value) -> Result<Settings, String> {
        let (old, new) = {
            let mut cur = self.settings.lock().unwrap();
            let next = cur.apply_patch(patch).map_err(|e| e.0)?;
            let old = std::mem::replace(&mut *cur, next.clone());
            (old, next)
        };
        self.settings_changed(&old, &new);
        Ok(self.settings())
    }

    /// Signing in to or out of Omegastar writes `omegastar` (not patchable from the UI or MCP).
    pub fn set_omegastar(&self, omegastar: OmegastarSettings) -> Settings {
        let (old, new) = {
            let mut cur = self.settings.lock().unwrap();
            let old = cur.clone();
            cur.set_omegastar(omegastar);
            (old, cur.clone())
        };
        self.settings_changed(&old, &new);
        self.settings()
    }

    /// The one Omegastar identity every call uses: the sign-in's token, else the pasted key.
    pub fn omegastar_credential(&self) -> Option<String> {
        omega_data::credential(self.secret(omega_data::TOKEN_SECRET), self.secret(omega_data::KEY_SECRET))
    }

    /// The Omegastar key, kept or forgotten by signing in and out (only omegastar.rs calls this).
    fn set_omegastar_token(&self, value: Option<&str>) -> Result<(), String> {
        self.secrets.set_secret(omega_data::TOKEN_SECRET, value)?;
        self.emit_settings(&self.settings());
        Ok(())
    }

    /// `secret_set`: store or forget a secret, emit `settings`.
    pub fn set_secret(&self, name: &str, value: Option<&str>) -> Result<Settings, String> {
        if !known_secret(name) {
            return Err(format!("no secret {name}; secrets: {}", SECRET_NAMES.join(", ")));
        }
        if name == omega_data::TOKEN_SECRET {
            return Err(format!("{name} is set by signing in to Omegastar (os_sign_in) and cleared by os_sign_out; paste a key as omegastarKey instead"));
        }
        self.secrets.set_secret(name, value)?;
        let s = self.settings();
        self.emit_settings(&s);
        Ok(s)
    }

    /// Called with the new settings after every change (settings or secrets).
    pub fn on_settings(&self, f: impl Fn(&Settings) + Send + Sync + 'static) {
        self.settings_listeners.write().unwrap().push(Box::new(f));
    }

    fn emit_settings(&self, s: &Settings) {
        if let Err(e) = self.app.emit("settings", s) {
            tracing::warn!("emitting settings: {e}");
        }
        for l in self.settings_listeners.read().unwrap().iter() {
            l(s);
        }
    }

    fn settings_changed(&self, old: &Settings, new: &Settings) {
        if old == new {
            return;
        }
        if let Err(e) = self.settings_store.save(new) {
            tracing::error!("saving {}: {e}", self.settings_store.path().display());
        }
        self.tracker.set_announce(new.mcp.announce);
        if old.mcp.enabled != new.mcp.enabled || old.mcp.port != new.mcp.port {
            if let Some(core) = self.me.upgrade() {
                // After this call's answer has gone out (it may be an MCP call on this server).
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(Duration::from_millis(150)).await;
                    restart_mcp(&core).await;
                });
            }
        }
        self.emit_settings(&self.settings());
    }
}

impl SessionHost for Core {
    fn catalog(&self) -> &Catalog {
        self.catalog.get()
    }

    fn session(&self) -> Session {
        self.session.lock().unwrap().clone()
    }

    fn apply(&self, op: Op) -> Result<Session, OpError> {
        Core::apply(self, op)
    }
}

/// The providers hold Core weakly (Core holds them).
struct HostRef(Weak<Core>);

impl HostRef {
    fn core(&self) -> Arc<Core> {
        self.0.upgrade().expect("Omega Star's core is gone")
    }
}

impl SessionHost for HostRef {
    fn catalog(&self) -> &Catalog {
        self.core().catalog.get()
    }
    fn session(&self) -> Session {
        self.core().session.lock().unwrap().clone()
    }
    fn apply(&self, op: Op) -> Result<Session, OpError> {
        self.core().apply(op)
    }
}

impl SettingsHost for HostRef {
    fn settings(&self) -> Settings {
        self.core().settings()
    }
    fn set_settings(&self, patch: &Value) -> Result<Settings, String> {
        self.core().set_settings(patch)
    }
    fn set_secret(&self, name: &str, value: Option<&str>) -> Result<Settings, String> {
        self.core().set_secret(name, value)
    }
    fn secrets_backend(&self) -> &'static str {
        self.core().secrets.backend()
    }
}

/// `OMEGA_STAR_DATA_DIR` (tests, a throwaway profile), else the platform app data dir.
fn data_dir(app: &AppHandle) -> PathBuf {
    if let Some(d) = std::env::var_os("OMEGA_STAR_DATA_DIR").filter(|d| !d.is_empty()) {
        return PathBuf::from(d);
    }
    app.path().app_data_dir().unwrap_or_else(|_| std::env::temp_dir().join("omega-star"))
}

/// `OMEGA_STAR_SECRETS=memory` (tests, a throwaway profile, a scripted run on a machine whose
/// keychain must not be touched): secrets live in memory for this run and the OS keychain is
/// never opened, not even probed. Otherwise the keychain (memory only when there is none).
fn secrets_store() -> Arc<dyn Secrets> {
    if secrets_in_memory(std::env::var("OMEGA_STAR_SECRETS").ok().as_deref()) {
        tracing::info!("secrets: in memory for this run (OMEGA_STAR_SECRETS=memory); the OS keychain isn't opened");
        return Arc::new(omega_core::settings::MemorySecrets::default());
    }
    #[cfg(target_os = "android")]
    {
        tracing::warn!("secrets: Android has no keychain backend; values are kept in memory until Omega Star quits");
        Arc::new(omega_core::settings::MemorySecrets::default())
    }
    #[cfg(not(target_os = "android"))]
    {
        // macOS, iOS and the other desktop platforms use their native keychain backend.
        Arc::new(secrets::KeychainSecrets::open())
    }
}

fn secrets_in_memory(v: Option<&str>) -> bool {
    v.is_some_and(|v| v.trim().eq_ignore_ascii_case("memory"))
}

/// `OMEGA_STAR_BACKGROUND=1` (scripted runs next to someone's work): start without taking
/// focus. The app activates at launch only when no other app is active, and the main window
/// opens unfocused (behind the active app's windows on macOS).
fn background_launch(v: Option<&str>) -> bool {
    v.is_some_and(|v| v.trim() == "1")
}

/// `OMEGA_STAR_MCP_PORT` overrides Settings › mcp.port.
fn mcp_port(s: &Settings) -> u16 {
    std::env::var("OMEGA_STAR_MCP_PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(s.mcp.port)
}

async fn start_mcp(core: &Arc<Core>, dir: &Path) {
    let settings = core.settings();
    if !settings.mcp.enabled {
        tracing::info!("agents: the MCP server is off (Settings › Agents)");
        return;
    }
    let token = match omega_mcp::load_or_create_token(dir) {
        Ok(t) => t,
        Err(e) => {
            tracing::error!("MCP token in {}: {e}; the MCP server is off", dir.display());
            return;
        }
    };
    let mut cfg = McpConfig::new(token);
    cfg.version = core.app.package_info().version.to_string();
    cfg.port = mcp_port(&settings);
    match omega_mcp::start(core.tracker.clone(), cfg).await {
        Ok(server) => {
            tracing::info!("agents: {} (token in {})", server.url(), dir.join(omega_mcp::TOKEN_FILE).display());
            *core.mcp.lock().unwrap() = Some(server);
        }
        Err(e) => tracing::error!("MCP server: no free port from {} ({e})", cfg_port_note(&settings)),
    }
}

fn cfg_port_note(s: &Settings) -> String {
    let p = mcp_port(s);
    format!("{p} to {}", p.saturating_add(omega_mcp::PORT_TRIES - 1))
}

/// Settings › mcp changed: stop the server and start it again as the settings say.
async fn restart_mcp(core: &Arc<Core>) {
    let old = core.mcp.lock().unwrap().take();
    if let Some(s) = old {
        s.shutdown();
        // Let the listener close before binding the same port again.
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    start_mcp(core, &core.dir).await;
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let _ = tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info")),
        )
        .try_init();

    let background = background_launch(std::env::var("OMEGA_STAR_BACKGROUND").ok().as_deref());
    if background {
        tracing::info!("launch: in the background (OMEGA_STAR_BACKGROUND=1); the window opens unfocused");
    }
    // The live UI from a dev server: asked for at launch only (dev_ui.rs says why and how).
    let (dev, dev_refused) = match dev_ui::DevUi::from_launch() {
        Some(Ok(d)) => (Some(d), None),
        Some(Err(e)) => {
            tracing::error!("dev UI refused: {e}; the bundled UI loads");
            (None, Some(e))
        }
        None => (None, None),
    };
    let builder = tauri::Builder::default().register_asynchronous_uri_scheme_protocol(plugins::SCHEME, plugins::handler());
    let builder = match &dev {
        Some(d) => builder.register_asynchronous_uri_scheme_protocol(dev_ui::SCHEME, dev_ui::handler(d.clone())),
        None => builder,
    };
    #[cfg(target_os = "macos")]
    let builder = builder.activate_ignoring_other_apps(!background);
    // First: a second launch (a clicked omegastar:// link) hands its URL over and exits.
    #[cfg(any(target_os = "linux", target_os = "windows"))]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| deep_link::focus_main(app)));
    let builder = builder
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_dialog::init());
    #[cfg(mobile)]
    let builder = builder
        .plugin(tauri_plugin_auth_session::init())
        .plugin(tauri_plugin_phonon::init());
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().build()); // the signed feed (src/updates.rs)
    let app = builder
        .plugin(account::plugin()) // plugin:bingo|signed_in, for the Bingo sign-in window only
        .plugin(vault::plugin()) // plugin:omega-vault|page_event + the watcher in web pages (src/vault.rs)
        .setup(move |app| {
            let handle = app.handle().clone();
            let dir = data_dir(&handle);
            std::fs::create_dir_all(&dir)?;
            let core = Core::new(handle, dir.clone());
            tauri::async_runtime::block_on(start_mcp(&core, &dir));
            tauri::async_runtime::spawn(DriverTracker::run_sweeper(Arc::downgrade(&core.tracker)));
            app.manage(agent::setup(app.handle(), &core, &dir)); // the agent pane, Jev, Omegastar's keys
            app.manage(omegastar::setup(app.handle(), &core, &dir)); // Omegastar: sign-in, the mirror
            app.manage(updates::setup(app.handle(), &core, &dir)); // the signed feed (+ brew), the update pill
            app.manage(account::setup(app.handle(), &core, &dir)); // signed in to Bingo, the account row
            app.manage(vault::setup(app.handle(), &core, &dir)); // saved logins (Settings › Passwords)
            core.tracker().registry().add(Arc::new(app_tools::AppTools::new(app.handle().clone())));
            #[cfg(desktop)]
            let settings = core.settings();
            #[cfg(desktop)]
            {
                // Settings › Appearance › Glass and the theme reach the window live (src/glass.rs).
                let handle = app.handle().clone();
                let last = std::sync::Mutex::new((settings.appearance.glass, settings.appearance.theme));
                core.on_settings(move |s| {
                    let now = (s.appearance.glass, s.appearance.theme);
                    let mut l = last.lock().unwrap();
                    if *l != now {
                        *l = now;
                        // get_window: with web tabs (child webviews) it is no longer a webview window.
                        if let Some(w) = handle.get_window("main") {
                            glass::apply(&w, s);
                        }
                    }
                });
            }
            app.manage(core);
            let icons = app.path().app_cache_dir().unwrap_or_else(|_| dir.join("cache")).join("favicons");
            app.manage(favicons::Favicons::new(icons, Some(app.handle().clone()))); // site icons (favicon_for)
            app.manage(webtabs::WebTabs::new(app.handle().clone(), dir.clone())); // web tabs (child webviews)
            app.manage(connections::Connections::new()); // Omegastar + site-EMS calls (Commission, Sites)
            app.manage(canvas_ws::CanvasSockets::new()); // canvas rooms (pages/canvas)
            app.manage(docs_ws::DocsSockets::new()); // docs page rooms (src/docs)
            app.manage(docs_events::DocsStreams::new()); // docs live events (src/docs)
            app.manage(changewatch_ws::ChangeWatchSockets::new()); // the live change feed (pages/changewatch)
            // Before the window: a launch link is held, and the page's `deep_link_take` finds the state.
            deep_link::setup(app.handle()); // omegastar://open/{type}/{id}
            share::install_menu(app.handle())?; // Edit › Copy Link to This View (⇧⌘C)
            // The main window is made here, after the state exists, so the page's first
            // `session_get` always finds it ("create": false in tauri.conf.json).
            let config = app.config().app.windows.iter().find(|w| w.label == "main").cloned();
            if let Some(mut config) = config {
                if background {
                    config.focus = false;
                }
                #[cfg(desktop)]
                glass::prepare(&mut config, &settings);
                let badge = match (&dev, &dev_refused) {
                    (Some(d), _) if tauri::async_runtime::block_on(d.reachable()) => {
                        tracing::warn!("dev UI: the main window shows {} (live, with hot reload)", d.origin);
                        config.url = tauri::WebviewUrl::CustomProtocol(dev_ui::page_url());
                        config.title = format!("{} · DEV UI {}", config.title, d.label);
                        Some(dev_ui::badge_js(&format!("DEV UI · {}", d.label), false))
                    }
                    (Some(d), _) => Some(dev_ui::badge_js(&format!("DEV UI unreachable ({}) · bundled UI", d.label), true)),
                    (None, Some(_)) => Some(dev_ui::badge_js("DEV UI refused (not loopback or Tailscale) · bundled UI", true)),
                    (None, None) => None,
                };
                let mut builder = tauri::WebviewWindowBuilder::from_config(app.handle(), &config)?
                    .on_page_load(|w, p| {
                        if p.event() == tauri::webview::PageLoadEvent::Started {
                            deep_link::page_loading(w.app_handle());
                        }
                    });
                if let Some(js) = badge {
                    builder = builder.initialization_script(js);
                }
                #[cfg(desktop)]
                let window = builder.build()?;
                #[cfg(mobile)]
                builder.build()?;
                #[cfg(desktop)]
                glass::apply(&window.as_ref().window(), &settings);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::session_get,
            commands::catalog_get,
            commands::catalog_set,
            commands::tab_open,
            commands::tab_select,
            commands::tab_close,
            commands::tab_reopen,
            commands::tab_move,
            commands::tab_update,
            commands::space_select,
            commands::space_update,
            commands::space_delete,
            commands::split_set,
            commands::layout_set,
            commands::session_sweep,
            commands::session_reconcile,
            commands::tool_run,
            commands::file_read,
            commands::file_write,
            commands::mcp_info,
            commands::webview_open,
            commands::open_external,
            commands::settings_get,
            commands::settings_set,
            commands::secret_set,
            commands::page_response,
            commands::page_tools_set,
            commands::driver_list,
            commands::driver_stop,
            commands::driver_resume,
            connections::omegastar_request,
            connections::omegastar_blob_upload,
            connections::docs_attachment_upload,
            connections::omegastar_blob_content,
            connections::site_ems_request,
            connections::connections_reset,
            canvas_ws::canvas_ws_open,
            canvas_ws::canvas_ws_send,
            canvas_ws::canvas_ws_close,
            docs_ws::docs_ws_open,
            docs_ws::docs_ws_send,
            docs_ws::docs_ws_close,
            docs_events::docs_events_open,
            docs_events::docs_events_close,
            changewatch_ws::changewatch_ws_open,
            changewatch_ws::changewatch_ws_send,
            changewatch_ws::changewatch_ws_close,
            updates::update_status,
            updates::update_check,
            updates::update_install,
            updates::update_setup,
            updates::update_restart,
            updates::update_snooze,
            updates::update_open_log,
            updates::update_latest,
            updates::update_download_installer,
            updates::update_install_anyway,
            account::account_status,
            account::account_sign_in,
            account::account_sign_out,
            account::account_refresh,
            agent::agent_ask,
            agent::agent_stop,
            agent::agent_new_chat,
            agent::agent_chat_get,
            agent::agent_servers_reload,
            agent::agent_test,
            agent::agent_open_mcp_json,
            agent::intelligence_status,
            agent::intelligence_refresh,
            webtabs::webtab_script_set,
            webtabs::webtab_place,
            webtabs::webtab_hide,
            webtabs::webtab_close,
            webtabs::webtab_nav,
            webtabs::webtab_cover,
            webtabs::webtab_status,
            webtabs::webtab_op,
            favicons::favicon_for,
            vault::vault_status,
            vault::vault_list,
            vault::vault_delete,
            vault::vault_share,
            vault::vault_never,
            vault::vault_save,
            vault::vault_copy_password,
            vault::vault_page_event,
            vault::vault_fill,
            vault::vault_offer_answer,
            vault::vault_import,
            vault::vault_copper_info,
            vault::vault_copper_bitwarden,
            vault::vault_copper_keychain,
            vault::vault_bw_server,
            vault::vault_bw_login,
            vault::vault_bw_code,
            vault::vault_bw_apikey,
            vault::vault_bw_unlock,
            vault::vault_bw_action,
            vault::vault_op_signin,
            vault::vault_op_action,
            vault::vault_op_save_vault,
            omegastar::os_status,
            omegastar::os_sign_in,
            omegastar::os_sign_in_key,
            omegastar::os_sign_out,
            omegastar::os_mirror,
            omegastar::os_query,
            omegastar::os_survey_media,
            omegastar::os_write,
            omegastar::os_sync_now,
            omegastar::os_sign_in_cancel,
            omegastar::os_clear_cache,
            plugins::plugins_sync,
            deep_link::deep_link_take,
            share::share_copy_text,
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
            if let Some(os) = app.try_state::<Arc<omega_data::OmegaData>>() {
                os.shutdown();
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::{background_launch, secrets_in_memory};

    #[test]
    fn env_overrides() {
        assert!(secrets_in_memory(Some("memory")) && secrets_in_memory(Some(" Memory ")));
        assert!(!secrets_in_memory(None) && !secrets_in_memory(Some("")) && !secrets_in_memory(Some("keychain")));
        assert!(background_launch(Some("1")));
        assert!(!background_launch(None) && !background_launch(Some("0")) && !background_launch(Some("yes")));
    }
}
