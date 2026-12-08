//! Omegastar in the app: wires `crates/omega-data` to [`Core`] (the `omegastar` settings block,
//! the `omegastarToken` and `omegastarKey` secrets, window events; a new `omegastar.url` or
//! pasted key is followed at once) and exposes what docs/omegastar.md names:
//!
//! * commands `os_status`, `os_sign_in`, `os_sign_in_key {key}`, `os_sign_out`, `os_mirror`,
//!   `os_query {path, query?, maxAgeMs?}`, `os_write {method, path, body?, idempotencyKey?,
//!   agent?}`, `os_sync_now`, `os_sign_in_cancel`, `os_clear_cache`;
//! * events `os_status` (OsStatus), `os_delta` `{seq, upserts, removed, touched}`, `os_reset` `{}`;
//! * MCP tools `omegastar_query` (read-only GET) and `omegastar_status`.
//!
//! Errors reach the window as the server's shape, `{status, code, message, hint}`.

use std::path::Path;
use std::sync::{Arc, Weak};
use std::time::Duration;

use std::sync::Mutex;

use omega_core::settings::{same_server, OmegastarAccount, OmegastarSettings, Settings};
use omega_data::{Account, DataHost, OmegaData, OsStatus, Saved, KEY_SECRET, TOKEN_SECRET};
use omega_mcp::{BoxFuture, Caller, Tool, ToolOutput, ToolProvider};
use serde_json::{json, Value};
use tauri::ipc::Response;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::Core;

type Res<T> = Result<T, CmdError>;

/// A failed `os_*` command as the window gets it (status 0: no answer arrived).
#[derive(Debug, serde::Serialize)]
pub struct CmdError {
    pub(crate) status: u16,
    pub(crate) code: String,
    pub(crate) message: String,
    pub(crate) hint: Option<String>,
}

impl From<omega_data::ApiError> for CmdError {
    fn from(e: omega_data::ApiError) -> CmdError {
        CmdError { status: e.status, code: e.code, message: e.message, hint: e.hint }
    }
}

/// An `omegastar_query` answer longer than this is cut (agents should page with `limit`).
const MCP_MAX_BYTES: usize = 256 * 1024;

// ---------- the host ----------

/// The one callback told of each new Omegastar status.
type Follower = Box<dyn Fn(&omega_account::Omegastar) + Send + Sync>;

/// Who is signed in to Omegastar, for whoever follows it (account.rs: Bingo connects from it).
/// Every `os_status` goes through [`IdentityHook::seen`]; the last one is replayed to a follower
/// that arrives late, so nobody acts on a status from before the saved account was read.
#[derive(Default)]
pub struct IdentityHook {
    last: Mutex<Option<omega_account::Omegastar>>,
    follower: Mutex<Option<Follower>>,
}

impl IdentityHook {
    pub fn follow(&self, f: impl Fn(&omega_account::Omegastar) + Send + Sync + 'static) {
        // Held throughout, so a status seen meanwhile waits and then reaches `f` too.
        let mut follower = self.follower.lock().unwrap();
        let last = self.last.lock().unwrap().clone();
        if let Some(s) = &last {
            f(s);
        }
        *follower = Some(Box::new(f));
    }

    fn seen(&self, status_json: &str) {
        #[derive(serde::Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct Who {
            signed_in: bool,
            account: Option<WhoAccount>,
        }
        #[derive(serde::Deserialize)]
        struct WhoAccount {
            email: Option<String>,
        }
        let Ok(w) = serde_json::from_str::<Who>(status_json) else { return };
        let now = omega_account::Omegastar {
            signed_in: w.signed_in,
            email: w.account.as_ref().and_then(|a| a.email.clone()),
            has_account: w.account.is_some(),
        };
        {
            let mut last = self.last.lock().unwrap();
            if last.as_ref() == Some(&now) {
                return;
            }
            *last = Some(now.clone());
        }
        if let Some(f) = self.follower.lock().unwrap().as_ref() {
            f(&now);
        }
    }
}

struct OsHost {
    app: AppHandle,
    core: Weak<Core>,
    identity: Arc<IdentityHook>,
}

impl DataHost for OsHost {
    fn emit(&self, event: &str, json: String) {
        if event == "os_status" {
            self.identity.seen(&json);
        }
        if let Err(e) = self.app.emit_str(event, json) {
            tracing::warn!("emitting {event}: {e}");
        }
    }

    fn token(&self) -> Option<String> {
        self.core
            .upgrade()?
            .secret(TOKEN_SECRET)
            .filter(|t| !t.is_empty())
    }

    fn set_token(&self, token: Option<&str>) -> Result<(), String> {
        let core = self.core.upgrade().ok_or("Omega Star's core is gone")?;
        core.set_omegastar_token(token)
    }

    fn key(&self) -> Option<String> {
        self.core.upgrade()?.secret(KEY_SECRET).filter(|k| !k.is_empty())
    }

    fn set_key(&self, key: Option<&str>) -> Result<(), String> {
        let core = self.core.upgrade().ok_or("Omega Star's core is gone")?;
        core.set_secret(KEY_SECRET, key).map(|_| ())
    }

    fn saved(&self) -> Saved {
        self.core
            .upgrade()
            .map(|c| to_saved(c.settings().omegastar))
            .unwrap_or_default()
    }

    fn save(&self, saved: Saved) {
        if let Some(core) = self.core.upgrade() {
            core.set_omegastar(from_saved(saved));
        }
    }

    fn open_url(&self, url: &str) -> Result<(), String> {
        open_in_browser(url)
    }

    /// Back from the browser: bring the app forward (the tab says it can be closed).
    fn sign_in_ended(&self) {
        if let Some(main) = self.app.get_webview_window("main") {
            #[cfg(desktop)]
            let _ = main.unminimize();
            let _ = main.set_focus();
        }
    }
}

/// The default browser, where Google's session (or saved password) already is. As agent.rs opens
/// files (`rundll32` on Windows: `start` would split the URL at `&`).
pub(crate) fn open_in_browser(url: &str) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    let child = std::process::Command::new("open").arg(url).spawn();
    #[cfg(target_os = "linux")]
    let child = std::process::Command::new("xdg-open").arg(url).spawn();
    #[cfg(target_os = "windows")]
    let child = std::process::Command::new("rundll32")
        .args(["url.dll,FileProtocolHandler", url])
        .spawn();
    #[cfg(not(any(target_os = "macos", target_os = "linux", target_os = "windows")))]
    let child: std::io::Result<std::process::Child> = {
        let _ = url;
        Err(std::io::Error::other("no browser opener on this platform"))
    };
    let mut child = child.map_err(|e| e.to_string())?;
    std::thread::spawn(move || child.wait());
    Ok(())
}

fn to_saved(o: OmegastarSettings) -> Saved {
    let account = o.account.map(|a| Account {
        email: a.email,
        name: a.name,
        person_id: a.person_id,
        key_id: a.key_id,
        via: a.via,
    });
    Saved {
        url: o.url,
        client_id: o.client_id,
        account,
    }
}

fn from_saved(s: Saved) -> OmegastarSettings {
    let account = s.account.map(|a| OmegastarAccount {
        email: a.email,
        name: a.name,
        person_id: a.person_id,
        key_id: a.key_id,
        via: a.via,
    });
    OmegastarSettings {
        url: s.url,
        client_id: s.client_id,
        account,
    }
}

/// Build the client for the configured server, register the MCP tools and start (in the
/// background: the cached mirror loads off-thread, then `os_reset`; never waits on the network).
pub fn setup(app: &AppHandle, core: &Arc<Core>, dir: &Path) -> Arc<OmegaData> {
    let saved = to_saved(core.settings().omegastar);
    let server = omega_data::server_url(&saved);
    let identity = Arc::new(IdentityHook::default());
    app.manage(identity.clone());
    let host: Arc<dyn DataHost> = Arc::new(OsHost {
        app: app.clone(),
        core: Arc::downgrade(core),
        identity,
    });
    let version = app.package_info().version.to_string();
    let data = OmegaData::new(host, dir, &server, &version);
    tracing::info!("omegastar: {server}");
    core.tracker()
        .registry()
        .add(Arc::new(OsTools(Arc::downgrade(&data))));
    follow_settings(core, &data);
    let d = data.clone();
    tauri::async_runtime::spawn(async move { d.start() });
    data
}

/// Settings › Connections moved the URL or pasted / removed a key: [`OmegaData::reconcile`].
fn follow_settings(core: &Arc<Core>, data: &Arc<OmegaData>) {
    let seen = Mutex::new((core.settings().omegastar.url, core.secret(KEY_SECRET)));
    let (c, d) = (Arc::downgrade(core), Arc::downgrade(data));
    core.on_settings(move |s: &Settings| {
        let key = c.upgrade().and_then(|c| c.secret(KEY_SECRET));
        let Some(url) = changed(&mut seen.lock().unwrap(), s, key) else { return };
        let Some(d) = d.upgrade() else { return };
        tauri::async_runtime::spawn(async move { d.reconcile(url.as_deref()).await });
    });
}

/// `None`: nothing to follow; `Some(Some(url))`: a new server; `Some(None)`: the key changed.
fn changed(seen: &mut (String, Option<String>), s: &Settings, key: Option<String>) -> Option<Option<String>> {
    let moved = !same_server(&seen.0, &s.omegastar.url);
    if !moved && seen.1 == key {
        return None;
    }
    *seen = (s.omegastar.url.clone(), key);
    Some(moved.then(|| s.omegastar.url.clone()))
}

// ---------- MCP tools ----------

struct OsTools(Weak<OmegaData>);

impl ToolProvider for OsTools {
    fn tools(&self) -> Vec<Tool> {
        vec![
            Tool::new(
                "omegastar_query",
                "Read Omegastar, Exowatt's shared hardware records (parts, BOMs, inventory, lots, serials and genealogy, work orders, faults, NCRs, sites, people), as the person signed in to Omega Star. GET any /api/v1 path, e.g. /parts?part_number=HIVE-LENS, /search?q=hive&kinds=part, /lots/{id}/where-used, /serials/{id}/trace. Read-only; returns the server's JSON (from the app's cache when fresh).",
                json!({
                    "path": { "type": "string", "description": "An /api/v1 path, with or without the /api/v1 prefix; may carry ?query." },
                    "query": { "type": "object", "description": "More query parameters, e.g. {\"limit\": 50, \"status\": \"open\"} (arrays join with commas)." },
                    "maxAgeMs": { "type": "integer", "minimum": 0, "description": "Accept a cached answer up to this old (default 30000; 0 always asks the server)." }
                }),
                &["path"],
                false,
            ),
            Tool::new(
                "omegastar_status",
                "Whether Omega Star is signed in to Omegastar and as whom, the server, and the local mirror: seq, rows per type, online, last sync, the last error.",
                json!({}),
                &[],
                false,
            ),
        ]
    }

    fn call<'a>(
        &'a self,
        name: &'a str,
        args: Value,
        _caller: &'a Caller,
    ) -> Option<BoxFuture<'a, ToolOutput>> {
        match name {
            "omegastar_query" => Some(Box::pin(async move { self.query(&args).await })),
            "omegastar_status" => Some(Box::pin(async move {
                match self.0.upgrade() {
                    Some(d) => {
                        ToolOutput::json(&serde_json::to_value(d.status()).unwrap_or_default())
                    }
                    None => ToolOutput::error("Omegastar isn't running"),
                }
            })),
            _ => None,
        }
    }
}

impl OsTools {
    async fn query(&self, args: &Value) -> ToolOutput {
        let Some(d) = self.0.upgrade() else {
            return ToolOutput::error("Omegastar isn't running");
        };
        let Some(path) = args.get("path").and_then(Value::as_str) else {
            return ToolOutput::error("path is required, e.g. /parts?limit=20");
        };
        let max_age = args
            .get("maxAgeMs")
            .and_then(Value::as_u64)
            .map(Duration::from_millis);
        match d.query(path, args.get("query"), max_age).await {
            Ok(body) => ToolOutput::text(clip(&body)),
            Err(e) => ToolOutput::error(e.to_string()),
        }
    }
}

/// The body, or its first [`MCP_MAX_BYTES`] with a note on how to ask for less.
fn clip(body: &str) -> String {
    if body.len() <= MCP_MAX_BYTES {
        return body.to_string();
    }
    let mut end = MCP_MAX_BYTES;
    while !body.is_char_boundary(end) {
        end -= 1;
    }
    let kb = body.len() / 1024;
    format!(
        "{}\n…(cut: the answer is {kb} KB; ask for less with limit, filters or the next cursor)",
        &body[..end]
    )
}

// ---------- commands ----------

fn err(e: omega_data::ApiError) -> CmdError {
    e.into()
}


#[tauri::command]
pub async fn os_status(os: State<'_, Arc<OmegaData>>) -> Res<OsStatus> {
    Ok(os.status())
}

/// The desktop browser sign-in; resolves when the loopback callback arrives.
#[cfg(not(mobile))]
#[tauri::command]
pub async fn os_sign_in(os: State<'_, Arc<OmegaData>>) -> Res<OsStatus> {
    os.inner().clone().sign_in().await.map_err(err)
}

/// The mobile sign-in; PKCE state stays in Rust. A private sheet first, then the shared sheet, then
/// Safari (src/signin.rs), so one stuck path never strands anyone. Each step reports to /auth/telemetry.
#[cfg(mobile)]
#[tauri::command]
pub async fn os_sign_in(app: AppHandle, os: State<'_, Arc<OmegaData>>) -> Res<OsStatus> {
    use crate::signin::{self, Mode};
    let data = os.inner().clone();
    let tel = signin::Telemetry::new(data.server());
    tel.send("begin", None, None);
    let mut pending = match data.begin_app_sign_in().await {
        Ok(p) => p,
        Err(e) => {
            tel.send("begin_failed", None, Some(&e.message));
            return Err(err(e));
        }
    };
    let deadline = tokio::time::sleep(omega_data::auth::SIGN_IN_TIMEOUT);
    tokio::pin!(deadline);
    let mut mode = Mode::Private;
    let mut cancels = 0;
    let callback = loop {
        tel.send("open", Some(mode), None);
        let url = pending.authorize_url.clone();
        let outcome = tokio::select! {
            r = signin::attempt(&app, mode, &url) => r,
            _ = pending.cancelled() => {
                let _ = tauri_plugin_auth_session::cancel(app.clone()).await;
                tel.send("cancelled_by_app", Some(mode), None);
                return Err(CmdError { status: 0, code: "cancelled".into(), message: "the sign-in was cancelled".into(), hint: None });
            }
            _ = &mut deadline => {
                let _ = tauri_plugin_auth_session::cancel(app.clone()).await;
                tel.send("timed_out", Some(mode), None);
                return Err(CmdError { status: 0, code: "auth_session".into(), message: "the sign-in timed out".into(), hint: None });
            }
        };
        match outcome {
            Ok(url) => {
                tel.send("returned", Some(mode), None);
                break url;
            }
            Err(e) => {
                if e == "cancelled" {
                    cancels += 1;
                }
                tel.send("failed", Some(mode), Some(&e));
                match signin::next_after(mode, &e, cancels) {
                    Some(next) => mode = next,
                    None => return Err(signin::failed(e)),
                }
            }
        }
    };
    match data.finish_app_sign_in(&callback, pending).await {
        Ok(status) => {
            tel.send("signed_in", Some(mode), None);
            Ok(status)
        }
        Err(e) => {
            tel.send("exchange_failed", Some(mode), Some(&e.message));
            Err(err(e))
        }
    }
}

#[tauri::command]
pub async fn os_sign_in_key(os: State<'_, Arc<OmegaData>>, key: String) -> Res<OsStatus> {
    os.inner().clone().sign_in_key(&key).await.map_err(err)
}

#[tauri::command]
pub async fn os_sign_out(os: State<'_, Arc<OmegaData>>) -> Res<OsStatus> {
    Ok(os.inner().clone().sign_out().await)
}

/// `{seq, mirror, entities: {type: [rows]}}`, handed over as JSON text (no re-serialising).
#[tauri::command]
pub async fn os_mirror(os: State<'_, Arc<OmegaData>>) -> Res<Response> {
    Ok(Response::new(os.mirror_json().as_str().to_owned()))
}

#[tauri::command]
pub async fn os_query(
    os: State<'_, Arc<OmegaData>>,
    path: String,
    query: Option<Value>,
    max_age_ms: Option<u64>,
    network_only: Option<bool>,
) -> Res<Response> {
    let body = if network_only.unwrap_or(false) {
        os.query_network(&path, query.as_ref()).await
    } else {
        os.query(&path, query.as_ref(), max_age_ms.map(Duration::from_millis)).await
    }
    .map_err(err)?;
    Ok(Response::new(body.as_str().to_owned()))
}

/// A document's recorded video bytes (survey camera, or the scene clip `blob_id` names).
#[tauri::command]
pub async fn os_survey_media(
    os: State<'_, Arc<OmegaData>>,
    document_id: String,
    blob_id: Option<String>,
) -> Res<Response> {
    let bytes = os.document_media(&document_id, blob_id.as_deref()).await.map_err(err)?;
    Ok(Response::new(bytes.to_vec()))
}

#[tauri::command]
pub async fn os_write(
    os: State<'_, Arc<OmegaData>>,
    method: String,
    path: String,
    body: Option<Value>,
    idempotency_key: Option<String>,
    agent: Option<String>,
) -> Res<Response> {
    let out = os
        .write(
            &method,
            &path,
            body.as_ref(),
            idempotency_key.as_deref(),
            agent.as_deref(),
        )
        .await
        .map_err(err)?;
    Ok(Response::new(out))
}

#[tauri::command]
pub async fn os_sync_now(os: State<'_, Arc<OmegaData>>) -> Res<()> {
    os.sync_now();
    Ok(())
}

/// Abort the pending desktop browser sign-in; the loopback listener closes and rejects `cancelled`.
#[cfg(not(mobile))]
#[tauri::command]
pub async fn os_sign_in_cancel(os: State<'_, Arc<OmegaData>>) -> Res<()> {
    os.cancel_sign_in();
    Ok(())
}

/// Abort the pending mobile sign-in and dismiss the native system authentication session.
#[cfg(mobile)]
#[tauri::command]
pub async fn os_sign_in_cancel(app: AppHandle, os: State<'_, Arc<OmegaData>>) -> Res<()> {
    os.cancel_sign_in();
    let _ = tauri_plugin_auth_session::cancel(app).await;
    Ok(())
}

/// Drop the query cache and this account's mirror (memory and disk), then re-sync.
#[tauri::command]
pub async fn os_clear_cache(os: State<'_, Arc<OmegaData>>) -> Res<OsStatus> {
    Ok(os.inner().clone().clear_cache())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_identity_hook_passes_on_changes_and_replays_the_last_to_a_late_follower() {
        let hook = IdentityHook::default();
        hook.seen(r#"{"signedIn":true,"account":{"email":"ada@exowatt.com","name":"Ada","personId":"p"},"online":true}"#);
        let got = Arc::new(Mutex::new(Vec::new()));
        let g = got.clone();
        hook.follow(move |s| g.lock().unwrap().push(s.clone()));
        hook.seen(r#"{"signedIn":true,"account":{"email":"ada@exowatt.com"},"syncing":true}"#); // same who: nothing
        hook.seen(r#"{"signedIn":false,"account":null}"#);
        hook.seen("not json");
        let got = got.lock().unwrap();
        assert_eq!(got.len(), 2, "{got:?}");
        assert_eq!(got[0], omega_account::Omegastar { signed_in: true, email: Some("ada@exowatt.com".into()), has_account: true });
        assert_eq!(got[1], omega_account::Omegastar { signed_in: false, email: None, has_account: false });
    }

    #[test]
    fn settings_and_client_agree_on_the_shape() {
        let account = OmegastarAccount {
            email: "ada@exowatt.com".into(),
            name: "Ada".into(),
            person_id: "p1".into(),
            key_id: Some("k1".into()),
            via: Some("oauth_key".into()),
        };
        let o = OmegastarSettings {
            url: "http://localhost:8080".into(),
            client_id: Some("c".into()),
            account: Some(account),
        };
        let saved = to_saved(o.clone());
        assert_eq!(
            serde_json::to_value(&saved).unwrap(),
            serde_json::to_value(&o).unwrap()
        );
        assert_eq!(from_saved(saved), o);
        assert_eq!(
            serde_json::to_value(Saved::default()).unwrap(),
            serde_json::to_value(OmegastarSettings::default()).unwrap()
        );
    }

    #[test]
    fn only_a_new_server_or_key_is_followed() {
        let mut s = Settings::default();
        let mut seen = (s.omegastar.url.clone(), None);
        assert_eq!(changed(&mut seen, &s, None), None);
        assert_eq!(changed(&mut seen, &s, Some("os_a".into())), Some(None));
        assert_eq!(changed(&mut seen, &s, Some("os_a".into())), None);
        s.omegastar.url = "https://OMEGASTAR.exowatt.com/".into();
        assert_eq!(changed(&mut seen, &s, Some("os_a".into())), None, "the same server");
        s.omegastar.url = "http://localhost:8080".into();
        assert_eq!(changed(&mut seen, &s, Some("os_a".into())), Some(Some("http://localhost:8080".into())));
    }

    #[test]
    fn errors_reach_the_window_with_their_hint() {
        let mut e = omega_data::ApiError::new(401, "unauthorized", "bad key");
        e.hint = Some("sign in again".into());
        let v = serde_json::to_value(err(e)).unwrap();
        assert_eq!(v, json!({"status": 401, "code": "unauthorized", "message": "bad key", "hint": "sign in again"}));
    }

    #[test]
    fn long_answers_are_cut_on_a_char_boundary() {
        assert_eq!(clip("{}"), "{}");
        let big = "é".repeat(MCP_MAX_BYTES);
        let c = clip(&big);
        assert!(c.len() < MCP_MAX_BYTES + 200 && c.contains("cut: the answer is"));
    }

    #[test]
    fn tools_are_read_only() {
        let tools = OsTools(Weak::new()).tools();
        let names: Vec<&str> = tools.iter().map(|t| t.name.as_str()).collect();
        assert_eq!(names, ["omegastar_query", "omegastar_status"]);
        assert!(tools
            .iter()
            .all(|t| !t.acts && t.input_schema["properties"]["reason"].is_object()));
    }
}
