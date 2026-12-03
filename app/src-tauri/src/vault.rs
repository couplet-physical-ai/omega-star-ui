//! Saved logins in the app (Settings › Passwords, the picker, save offers, the agent tools):
//! wires `crates/omega-vault` to the settings (`passwords.*`), the window (the `vault` and
//! `vault_ui` events, `vault_*` commands) and the webviews a fill goes into. docs/passwords.md.
//!
//! **Pages.** Omega Star's own pages (the main webview) run the watcher from the shell
//! (`app/src/shell/vault/`) and report through `vault_page_event`. Live web tabs and
//! `webview_open` windows (labels `web-…`) get the same watcher injected here on every page
//! load (the inlined `omega-vault` plugin's `on_page_load`), and report through
//! `plugin:omega-vault|page_event` — the one command their remote origin may call
//! (capabilities/vault-web.json). The host a web page is matched against is always its URL's,
//! never what the page says.
//!
//! **Fills.** [`fill_webview`] is the hook for other code (the web-tab chrome, Jev): given a
//! webview label, the origin it should be on, and a credential id, it evaluates the fill script
//! in that webview and returns a report without values. The picker, `omega_sign_in` and
//! `omega_autofill` all go through it.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Weak};
use std::time::Duration;

use omega_core::settings::{PasswordAgentAccess, PasswordSaveTo, PasswordsSettings};
use omega_core::Settings;
use omega_mcp::{BoxFuture, SessionHost};
use omega_vault::fill::{web_init_script, FillReport, PageEvent};
use omega_vault::import::{self, Hint};
use omega_vault::store::{MemoryBox, SecretBox};
#[cfg(not(target_os = "android"))]
use omega_vault::store::{KeyringBox, SERVICE};
use omega_vault::tools::{fill_login, FillHost, FillTarget};
use omega_vault::vault::{ImportSummary, Listed, SaveOutcome, VaultStatus};
use omega_vault::{copper, site, AgentAccess, CredentialId, Policy, Source, Vault, VaultConfig, VaultTools};
use serde::Deserialize;
use serde_json::Value;
use tauri::plugin::TauriPlugin;
use tauri::webview::PageLoadEvent;
use tauri::{AppHandle, Emitter, Manager, State, Webview};
use omega_vault::zeroize::Zeroizing;

use crate::Core;

type Res<T> = Result<T, String>;

/// The main window's webview (Omega Star's own pages).
pub const MAIN: &str = "main";
/// Web tabs (`web-t-…`, webtabs.rs) and `webview_open` windows (`web-<hash>`, commands.rs).
pub const WEB_PREFIX: &str = "web-";
/// Imports read at most this much.
const MAX_IMPORT: u64 = 64 * 1024 * 1024;

/// What the app keeps: the vault and how to reach the window.
pub struct VaultApp {
    pub vault: Arc<Vault>,
}

fn policy(p: &PasswordsSettings) -> Policy {
    Policy {
        save_to: match p.save_to {
            PasswordSaveTo::Keychain => Source::Keychain,
            PasswordSaveTo::Bitwarden => Source::Bitwarden,
            PasswordSaveTo::Onepassword => Source::OnePassword,
        },
        offer_to_save: p.offer_to_save,
        fill_everything: p.fill_everything,
        stay_unlocked: p.stay_unlocked,
        auto_lock_minutes: p.auto_lock_minutes,
        agent_access: match p.agent_access {
            PasswordAgentAccess::Off => AgentAccess::Off,
            PasswordAgentAccess::Shared => AgentAccess::Shared,
            PasswordAgentAccess::All => AgentAccess::All,
        },
    }
}

/// Make the vault (passwords in the keychain, or memory with `OMEGA_STAR_SECRETS=memory`),
/// register its tools, follow the settings, start the managers and the minute tick.
pub fn setup(app: &AppHandle, core: &Arc<Core>, dir: &Path) -> Arc<VaultApp> {
    #[cfg(target_os = "android")]
    let secrets: Arc<dyn SecretBox> = Arc::new(MemoryBox::default());
    #[cfg(not(target_os = "android"))]
    let secrets: Arc<dyn SecretBox> = {
        let memory = std::env::var("OMEGA_STAR_SECRETS").is_ok_and(|v| v.trim().eq_ignore_ascii_case("memory"));
        if memory { Arc::new(MemoryBox::default()) } else { Arc::new(KeyringBox::open(SERVICE)) }
    };
    let settings = core.settings();
    let vault = Vault::open(VaultConfig {
        dir: dir.join("passwords"),
        secrets,
        bw_exe: None,
        op_exe: None,
        op_app: None,
        policy: policy(&settings.passwords),
    });
    let emitter = app.clone();
    let weak = Arc::downgrade(&vault);
    vault.on_change(Arc::new(move || {
        if let Some(v) = weak.upgrade() {
            if let Err(e) = emitter.emit("vault", v.status()) {
                tracing::warn!("emitting vault: {e}");
            }
        }
    }));
    let fill: Arc<dyn FillHost> = Arc::new(AppFill { app: app.clone(), core: Arc::downgrade(core) });
    core.tracker().registry().add(Arc::new(VaultTools::new(vault.clone(), fill)));
    let weak = Arc::downgrade(&vault);
    core.on_settings(move |s: &Settings| {
        if let Some(v) = weak.upgrade() {
            v.set_policy(policy(&s.passwords));
        }
    });
    let v = vault.clone();
    tauri::async_runtime::spawn(async move {
        v.start().await;
        let mut every = tokio::time::interval(Duration::from_secs(60));
        every.tick().await;
        let weak = Arc::downgrade(&v);
        drop(v);
        loop {
            every.tick().await;
            let Some(v) = weak.upgrade() else { break };
            v.tick().await;
        }
    });
    Arc::new(VaultApp { vault })
}

// ---------- the webviews ----------

/// Keep `[A-Za-z0-9-_]`, as webtabs.rs does for its labels.
fn web_tab_label(tab_id: &str) -> String {
    let clean: String = tab_id.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_').collect();
    format!("{WEB_PREFIX}{clean}")
}

fn webview(app: &AppHandle, label: &str) -> Option<Webview> {
    app.get_webview(label)
}

/// The host a web webview is on, from its URL (never from the page).
fn webview_host(app: &AppHandle, label: &str) -> Option<String> {
    let url = webview(app, label)?.url().ok()?;
    matches!(url.scheme(), "http" | "https").then(|| site::host_of(url.as_str())).filter(|h| !h.is_empty())
}

/// Evaluate `script` in a webview and wait (10 s) for what it returns.
pub async fn eval(app: &AppHandle, label: &str, script: Zeroizing<String>) -> Res<String> {
    let wv = webview(app, label).ok_or_else(|| format!("{label} isn't open"))?;
    let (tx, rx) = tokio::sync::oneshot::channel::<String>();
    let tx = std::sync::Mutex::new(Some(tx));
    wv.eval_with_callback(script.as_str(), move |raw| {
        if let Some(tx) = tx.lock().unwrap().take() {
            let _ = tx.send(raw);
        }
    })
    .map_err(|e| e.to_string())?;
    drop(script);
    match tokio::time::timeout(Duration::from_secs(10), rx).await {
        Ok(Ok(raw)) => Ok(raw),
        _ => Err("The page didn't answer the fill".into()),
    }
}

struct AppFill {
    app: AppHandle,
    core: Weak<Core>,
}

impl FillHost for AppFill {
    fn target<'a>(&'a self, tab: Option<String>) -> BoxFuture<'a, Result<FillTarget, String>> {
        Box::pin(async move {
            let core = self.core.upgrade().ok_or("Omega Star is closing")?;
            let s = core.session();
            let id = match tab {
                Some(t) => t,
                None => s.space(&s.active_space).and_then(|sp| sp.active_tab.clone()).ok_or("No tab is in front")?,
            };
            let t = s.tabs_by_id.get(&id).ok_or_else(|| format!("No tab {id}"))?;
            if t.page.kind == "web" {
                let label = web_tab_label(&id);
                let host = webview_host(&self.app, &label).ok_or("That web tab isn't loaded — show it first (omega_tab_select)")?;
                return Ok(FillTarget { label, host });
            }
            // Omega Star's own page: the form says which site it signs in to.
            Ok(FillTarget { label: MAIN.into(), host: String::new() })
        })
    }

    fn eval<'a>(&'a self, label: &'a str, script: Zeroizing<String>) -> BoxFuture<'a, Result<String, String>> {
        Box::pin(eval(&self.app, label, script))
    }
}

/// **The fill hook** for web-tab code and others: fill the saved login `credential_id` into the
/// webview `label`, which must be on `expected_origin` (a URL or host; the login must be for
/// that site). `what`: "password" (username + password) or "otp". Returns what was filled —
/// never a value.
#[allow(dead_code)] // the hook web-tab chrome (src/webtabs.rs) and Jev call; see docs/passwords.md
pub async fn fill_webview(app: &AppHandle, label: &str, expected_origin: &str, credential_id: &str, what: &str, submit: bool) -> Res<FillReport> {
    let state = app.try_state::<Arc<VaultApp>>().ok_or("Passwords aren't ready")?;
    let id = CredentialId::parse(credential_id).ok_or("Not a saved-login id")?;
    let host = if label == MAIN { String::new() } else { webview_host(app, label).ok_or("That webview isn't on a web page")? };
    let expected = site::host_of(expected_origin);
    if !expected.is_empty() && !host.is_empty() && expected != host {
        return Err(format!("That page moved to {host}"));
    }
    let fill = AppFill { app: app.clone(), core: Weak::new() };
    let t = FillTarget { label: label.into(), host };
    fill_login(&state.vault, &fill, &t, &id, what, submit).await.map(|(r, _)| r)
}

/// The watcher for a web page, wired to the plugin command.
pub fn web_watcher() -> String {
    web_init_script()
}

/// A page event: picker or save offer to the window.
async fn handle(app: &AppHandle, vault: &Vault, label: &str, trusted: Option<&str>, event: PageEvent) {
    if let Some(ui) = vault.page_event(label, trusted, event).await {
        if let Err(e) = app.emit_to(MAIN, "vault_ui", &ui) {
            tracing::warn!("emitting vault_ui: {e}");
        }
    }
}

/// The inlined `omega-vault` plugin: the watcher in every web page (on load) and the one
/// command those pages may call. See build.rs and capabilities/vault-web.json.
pub fn plugin() -> TauriPlugin<tauri::Wry> {
    tauri::plugin::Builder::new("omega-vault")
        .invoke_handler(tauri::generate_handler![page_event])
        .on_page_load(|wv, p| {
            if p.event() == PageLoadEvent::Finished && wv.label().starts_with(WEB_PREFIX) && matches!(p.url().scheme(), "http" | "https") {
                // Injected after load (the web tabs' own builder isn't ours to change); the
                // watcher guards against running twice in one document.
                if let Err(e) = wv.eval(web_watcher()) {
                    tracing::debug!("{}: vault watcher: {e}", wv.label());
                }
            }
        })
        .build()
}

/// `plugin:omega-vault|page_event`, from a web page's watcher only.
#[tauri::command]
async fn page_event(webview: Webview, args: Value) -> Res<()> {
    let label = webview.label().to_string();
    if !label.starts_with(WEB_PREFIX) {
        return Err("not a web page".into());
    }
    let app = webview.app_handle().clone();
    let Some(state) = app.try_state::<Arc<VaultApp>>() else { return Ok(()) };
    let Some(host) = webview_host(&app, &label) else { return Ok(()) };
    let Ok(event) = serde_json::from_value::<PageEvent>(args) else { return Err("not a page event".into()) };
    let vault = state.vault.clone();
    handle(&app, &vault, &label, Some(&host), event).await;
    Ok(())
}

// ---------- commands (the window) ----------

#[tauri::command]
pub fn vault_status(v: State<'_, Arc<VaultApp>>) -> VaultStatus {
    v.vault.status()
}

#[derive(Deserialize)]
pub struct QueryArgs {
    #[serde(default)]
    query: String,
}

#[tauri::command]
pub fn vault_list(v: State<'_, Arc<VaultApp>>, args: QueryArgs) -> Vec<Listed> {
    v.vault.list(&args.query)
}

#[derive(Deserialize)]
pub struct IdArgs {
    id: String,
}

fn id_of(s: &str) -> Res<CredentialId> {
    CredentialId::parse(s).ok_or_else(|| "Not a saved-login id".into())
}

#[tauri::command]
pub fn vault_delete(v: State<'_, Arc<VaultApp>>, args: IdArgs) -> Res<()> {
    v.vault.delete(&id_of(&args.id)?)
}

#[derive(Deserialize)]
pub struct ShareArgs {
    id: String,
    on: bool,
}

/// Share one account with agents (Settings only: no tool does this).
#[tauri::command]
pub fn vault_share(v: State<'_, Arc<VaultApp>>, args: ShareArgs) -> Res<()> {
    v.vault.share(&id_of(&args.id)?, args.on);
    Ok(())
}

#[derive(Deserialize)]
pub struct NeverArgs {
    host: String,
    on: bool,
}

#[tauri::command]
pub fn vault_never(v: State<'_, Arc<VaultApp>>, args: NeverArgs) {
    v.vault.set_never(&args.host, args.on);
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveArgs {
    host: String,
    user: String,
    password: Zeroizing<String>,
    #[serde(default)]
    to: Option<String>,
}

/// Settings' "Add a password".
#[tauri::command]
pub async fn vault_save(v: State<'_, Arc<VaultApp>>, args: SaveArgs) -> Res<SaveOutcome> {
    let to = args.to.as_deref().and_then(Source::parse);
    v.vault.save(&args.host, &args.user, &args.password, to).await
}

/// Copy a password to the clipboard from Rust (it never reaches the window), cleared after
/// 30 s if it is still there.
#[tauri::command]
pub async fn vault_copy_password(v: State<'_, Arc<VaultApp>>, args: IdArgs) -> Res<()> {
    let pw = v.vault.password(&id_of(&args.id)?).await?;
    clipboard_set(&pw).await?;
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(30)).await;
        if clipboard_get().await.is_some_and(|now| now.as_str() == pw.as_str()) {
            let _ = clipboard_set("").await;
        }
    });
    Ok(())
}

/// Candidate clipboard programs with their arguments, tried in order.
type Tools = Vec<(&'static str, Vec<&'static str>)>;

/// (copy tools, paste tools) for this OS.
fn clipboard_tools() -> (Tools, Tools) {
    if cfg!(target_os = "macos") {
        (vec![("pbcopy", vec![])], vec![("pbpaste", vec![])])
    } else if cfg!(windows) {
        (vec![("clip", vec![])], vec![])
    } else {
        (
            vec![("wl-copy", vec![]), ("xclip", vec!["-selection", "clipboard"]), ("xsel", vec!["--clipboard", "--input"])],
            vec![("wl-paste", vec!["--no-newline"]), ("xclip", vec!["-selection", "clipboard", "-o"]), ("xsel", vec!["--clipboard", "--output"])],
        )
    }
}

async fn clipboard_set(text: &str) -> Res<()> {
    for (exe, args) in clipboard_tools().0 {
        let Some(path) = omega_vault::cli::locate(exe, "OMEGA_STAR_NO_SUCH_OVERRIDE") else { continue };
        let call = omega_vault::cli::Call::new(args).stdin(text.as_bytes().to_vec()).timeout(Duration::from_secs(5));
        if omega_vault::cli::run(&path, call).await.is_ok_and(|o| o.ok()) {
            return Ok(());
        }
    }
    Err("No clipboard to copy to here".into())
}

async fn clipboard_get() -> Option<Zeroizing<String>> {
    for (exe, args) in clipboard_tools().1 {
        let Some(path) = omega_vault::cli::locate(exe, "OMEGA_STAR_NO_SUCH_OVERRIDE") else { continue };
        if let Ok(o) = omega_vault::cli::run(&path, omega_vault::cli::Call::new(args).timeout(Duration::from_secs(5))).await {
            if o.ok() {
                return Some(o.text());
            }
        }
    }
    None
}

#[derive(Deserialize)]
pub struct PageEventArgs {
    event: Value,
}

/// From the main window's watcher (Omega Star's own pages).
#[tauri::command]
pub async fn vault_page_event(app: AppHandle, v: State<'_, Arc<VaultApp>>, args: PageEventArgs) -> Res<()> {
    let event: PageEvent = serde_json::from_value(args.event).map_err(|_| "not a page event".to_string())?;
    let vault = v.vault.clone();
    handle(&app, &vault, MAIN, None, event).await;
    Ok(())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FillArgs {
    /// The webview ("main" or a `web-…` label).
    label: String,
    id: String,
    /// "password" (default), "otp", "card" or "identity".
    #[serde(default)]
    what: Option<String>,
    #[serde(default)]
    submit: bool,
}

/// A pick in the picker.
#[tauri::command]
pub async fn vault_fill(app: AppHandle, v: State<'_, Arc<VaultApp>>, args: FillArgs) -> Res<FillReport> {
    let id = id_of(&args.id)?;
    let what = args.what.unwrap_or_else(|| "password".into());
    if what == "card" || what == "identity" {
        let script = v.vault.autofill_script(&id, &what, args.submit)?;
        let raw = eval(&app, &args.label, script).await?;
        let r: FillReport = omega_vault::fill::parse_result(&raw);
        return match r.error {
            Some(e) => Err(e),
            None => Ok(r),
        };
    }
    let host = if args.label == MAIN { String::new() } else { webview_host(&app, &args.label).ok_or("That webview isn't on a web page")? };
    let fill = AppFill { app: app.clone(), core: Weak::new() };
    let t = FillTarget { label: args.label.clone(), host };
    fill_login(&v.vault, &fill, &t, &id, &what, args.submit).await.map(|(r, _)| r)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OfferArgs {
    id: String,
    /// "save", "never" or "dismiss".
    action: String,
    #[serde(default)]
    to: Option<String>,
}

#[tauri::command]
pub async fn vault_offer_answer(v: State<'_, Arc<VaultApp>>, args: OfferArgs) -> Res<Option<SaveOutcome>> {
    v.vault.answer_offer(&args.id, &args.action, args.to.as_deref().and_then(Source::parse)).await
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportArgs {
    path: PathBuf,
    #[serde(default)]
    hint: Hint,
    #[serde(default)]
    password: Option<Zeroizing<String>>,
}

/// Read a chosen export file once (off the main thread) into the keychain store.
#[tauri::command]
pub async fn vault_import(v: State<'_, Arc<VaultApp>>, args: ImportArgs) -> Res<ImportSummary> {
    let vault = v.vault.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let meta = std::fs::metadata(&args.path).map_err(|_| "Couldn't open that file".to_string())?;
        if meta.len() > MAX_IMPORT {
            return Err("That file is too big to be a passwords export".to_string());
        }
        let bytes = Zeroizing::new(std::fs::read(&args.path).map_err(|_| "Couldn't read that file".to_string())?);
        let name = args.path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        let parsed = import::parse(&bytes, &name, args.hint, args.password.as_deref().map(|p| p.as_str()));
        Ok(vault.import(parsed))
    })
    .await
    .map_err(|e| e.to_string())?
}

fn home() -> PathBuf {
    PathBuf::from(std::env::var("HOME").unwrap_or_default())
}

/// Copper on this computer: its Bitwarden / 1Password connections and keychain logins
/// (attributes only; nothing is asked).
#[tauri::command]
pub async fn vault_copper_info() -> Res<copper::CopperInfo> {
    tauri::async_runtime::spawn_blocking(|| copper::discover(&home(), &copper::SystemRunner)).await.map_err(|e| e.to_string())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CopperBitwardenArgs {
    /// Also take Copper's kept session (opens without the master password).
    #[serde(default)]
    session: bool,
}

/// Reuse Copper's Bitwarden sign-in (its CLI data copied into Omega Star's own folder).
#[tauri::command]
pub async fn vault_copper_bitwarden(v: State<'_, Arc<VaultApp>>, args: CopperBitwardenArgs) -> Res<VaultStatus> {
    let info = tauri::async_runtime::spawn_blocking(|| copper::discover(&home(), &copper::SystemRunner)).await.map_err(|e| e.to_string())?;
    let dir = info.bitwarden.app_data.filter(|_| info.bitwarden.signed_in).ok_or("Copper isn't signed in to Bitwarden on this computer")?;
    v.vault.bitwarden.adopt_from(Path::new(&dir), args.session).await?;
    Ok(v.vault.status())
}

/// Read Copper's own saved logins out of the macOS keychain into Omega Star's store. macOS asks
/// once per password ("security wants to use your confidential information…"); three refusals
/// in a row stop it.
#[tauri::command]
pub async fn vault_copper_keychain(v: State<'_, Arc<VaultApp>>) -> Res<ImportSummary> {
    let vault = v.vault.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let runner = copper::SystemRunner;
        let logins = copper::keychain_logins(&runner)?;
        let mut parsed = import::Parsed::default();
        let mut refused_in_a_row = 0;
        for l in logins {
            match copper::keychain_secret(&runner, &l.host, &l.user) {
                Ok(pw) if !pw.is_empty() => {
                    refused_in_a_row = 0;
                    parsed.logins.push(import::ImportedLogin { url: format!("https://{}", l.host), host: l.host.clone(), name: l.host, username: l.user, password: pw, totp: None });
                }
                _ => {
                    parsed.skipped += 1;
                    refused_in_a_row += 1;
                    if refused_in_a_row >= 3 {
                        break;
                    }
                }
            }
        }
        Ok(vault.import(parsed))
    })
    .await
    .map_err(|e| e.to_string())?
}

// --- Bitwarden ---

#[derive(Deserialize)]
pub struct BwServerArgs {
    url: String,
}

#[tauri::command]
pub async fn vault_bw_server(v: State<'_, Arc<VaultApp>>, args: BwServerArgs) -> Res<VaultStatus> {
    v.vault.bitwarden.configure_server(&args.url).await?;
    Ok(v.vault.status())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BwLoginArgs {
    email: String,
    password: Zeroizing<String>,
    #[serde(default)]
    code: Option<String>,
    #[serde(default)]
    method: Option<u8>,
    #[serde(default)]
    server: Option<String>,
}

#[tauri::command]
pub async fn vault_bw_login(v: State<'_, Arc<VaultApp>>, args: BwLoginArgs) -> Res<omega_vault::bitwarden::login::Outcome> {
    if let Some(s) = args.server.as_deref().filter(|s| !s.trim().is_empty()) {
        if v.vault.bitwarden.status().state == omega_vault::bitwarden::State::SignedOut {
            v.vault.bitwarden.configure_server(s).await?;
        }
    }
    v.vault.bitwarden.login(&args.email, &args.password, args.code.as_deref(), args.method).await
}

#[derive(Deserialize)]
pub struct CodeArgs {
    code: String,
}

#[tauri::command]
pub async fn vault_bw_code(v: State<'_, Arc<VaultApp>>, args: CodeArgs) -> Res<omega_vault::bitwarden::login::Outcome> {
    v.vault.bitwarden.submit_code(&args.code).await
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiKeyArgs {
    client_id: String,
    client_secret: Zeroizing<String>,
    password: Zeroizing<String>,
}

#[tauri::command]
pub async fn vault_bw_apikey(v: State<'_, Arc<VaultApp>>, args: ApiKeyArgs) -> Res<VaultStatus> {
    v.vault.bitwarden.login_api_key(&args.client_id, &args.client_secret, &args.password).await?;
    Ok(v.vault.status())
}

#[derive(Deserialize)]
pub struct PasswordArgs {
    #[serde(default)]
    password: Zeroizing<String>,
}

#[tauri::command]
pub async fn vault_bw_unlock(v: State<'_, Arc<VaultApp>>, args: PasswordArgs) -> Res<VaultStatus> {
    v.vault.bitwarden.unlock(&args.password).await?;
    Ok(v.vault.status())
}

#[derive(Deserialize)]
pub struct ActionArgs {
    /// "cancel", "lock", "logout" or "sync".
    action: String,
}

#[tauri::command]
pub async fn vault_bw_action(v: State<'_, Arc<VaultApp>>, args: ActionArgs) -> Res<VaultStatus> {
    let bw = &v.vault.bitwarden;
    match args.action.as_str() {
        "cancel" => bw.cancel().await,
        "lock" => bw.lock().await,
        "logout" => bw.logout().await,
        "sync" => bw.sync().await?,
        "refresh" => {
            bw.start().await;
        }
        other => return Err(format!("no Bitwarden action {other}")),
    }
    Ok(v.vault.status())
}

// --- 1Password ---

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpSigninArgs {
    /// "app", "password", "add" or "service".
    how: String,
    #[serde(default)]
    account: Option<String>,
    #[serde(default)]
    password: Zeroizing<String>,
    #[serde(default)]
    address: String,
    #[serde(default)]
    email: String,
    #[serde(default)]
    secret_key: Zeroizing<String>,
    #[serde(default)]
    token: Zeroizing<String>,
}

#[tauri::command]
pub async fn vault_op_signin(v: State<'_, Arc<VaultApp>>, args: OpSigninArgs) -> Res<VaultStatus> {
    let op = &v.vault.onepassword;
    match args.how.as_str() {
        "app" => op.unlock_with_app(args.account.as_deref()).await?,
        "password" => op.sign_in(&args.password, args.account.as_deref()).await?,
        "add" => op.add_account(&args.address, &args.email, &args.secret_key, &args.password).await?,
        "service" => op.connect_service(&args.token).await?,
        "unlock" => op.unlock(Some(&args.password)).await?,
        other => return Err(format!("no 1Password sign-in {other}")),
    }
    Ok(v.vault.status())
}

#[tauri::command]
pub async fn vault_op_action(v: State<'_, Arc<VaultApp>>, args: ActionArgs) -> Res<VaultStatus> {
    let op = &v.vault.onepassword;
    match args.action.as_str() {
        "lock" => op.lock().await,
        "signout" => op.sign_out().await,
        "sync" => op.sync().await?,
        "refresh" => op.refresh_accounts().await,
        other => return Err(format!("no 1Password action {other}")),
    }
    Ok(v.vault.status())
}

#[derive(Deserialize)]
pub struct VaultIdArgs {
    vault: String,
}

#[tauri::command]
pub fn vault_op_save_vault(v: State<'_, Arc<VaultApp>>, args: VaultIdArgs) -> Res<VaultStatus> {
    v.vault.onepassword.set_save_vault(&args.vault)?;
    Ok(v.vault.status())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn labels_and_policy() {
        assert_eq!(web_tab_label("t-a/b c"), "web-t-abc");
        let p = policy(&PasswordsSettings { save_to: PasswordSaveTo::Onepassword, agent_access: PasswordAgentAccess::Shared, ..PasswordsSettings::default() });
        assert_eq!((p.save_to, p.agent_access), (Source::OnePassword, AgentAccess::Shared));
        assert!(web_watcher().contains("plugin:omega-vault|page_event"));
    }
}
