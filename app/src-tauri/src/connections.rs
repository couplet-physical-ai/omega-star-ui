//! The window's two outside connections, for the Commission and Sites pages (docs/architecture.md
//! › Connections). The webview can't call them itself: Omegastar sends no CORS headers, a site
//! EMS is often `https://<ip>` with its own CA, and the keys must stay in the keychain. So the
//! page asks Rust:
//!
//! * `omegastar_request {method, path, body?}` → the Omegastar server in use (Settings ›
//!   omegastar.url) + `path`, as the one Omegastar identity: `Authorization: Bearer` the sign-in's
//!   `omegastarToken`, else the pasted `omegastarKey` (the same key omegastar.rs syncs with).
//! * `site_ems_request {method, path, body?}` → Settings › siteEms.url + `path`, signed in either
//!   with email + the `siteEmsPassword` secret (POST /api/v1/auth/login → `access_token`, kept in
//!   memory until it expires or is refused) or with the `siteEmsApiKey` secret as `X-API-Key`.
//!   `siteEms.acceptSelfSigned` accepts that one host's self-signed certificate; that client
//!   never follows redirects, so the relaxed check can't carry over to another host.
//! * `connections_reset` forgets the cached site token (Settings › Connections › Sign out).
//!
//! Paths must be `/api/v1/…` (omega_core::connect::api_path). Answers are `{status, body,
//! contentType, ms}`; failures are omega_core::connect::ConnectError `{status, code, message,
//! hint, body?, ms}`. Requests (failed ones too) are logged as method, path, status and time;
//! never headers, bodies or secrets. Omegastar gets 20 s, a site EMS 60 s (a loaded site
//! controller answers an enrollment in 10 s or more).

use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use omega_core::connect::{self, ConnectError, Service};
use omega_core::settings::SiteAuth;
use omega_data::OmegaData;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::State;

use crate::Core;

const CONNECT_TIMEOUT: Duration = Duration::from_secs(8);
const TIMEOUT: Duration = Duration::from_secs(20);
/// A site controller under load takes its time: POST /enrollments waits for the unit's first OPC
/// UA read, and a busy sandbox answers plain reads in 5-10 s. (The p3_commission CLI allows 30 s.)
const SITE_TIMEOUT: Duration = Duration::from_secs(60);
const USER_AGENT: &str = concat!("omega-star/", env!("CARGO_PKG_VERSION"));
/// Answers bigger than this are refused (a QR label is a few kB; a page of provisionings less).
const MAX_BODY: usize = 8 * 1024 * 1024;

#[derive(Deserialize)]
pub struct RequestArgs {
    method: String,
    path: String,
    #[serde(default)]
    body: Option<Value>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Reply {
    status: u16,
    /// JSON when the server sent JSON, else the text (an SVG label).
    body: Value,
    content_type: String,
    ms: u64,
}

struct SiteToken {
    /// Which login it belongs to (url + email); a settings change makes it stale.
    login: String,
    token: String,
    until: Instant,
}

/// Clients and the site's token, shared by every call.
pub struct Connections {
    strict: reqwest::Client,
    relaxed: reqwest::Client,
    site_token: Mutex<Option<SiteToken>>,
}

fn client(accept_invalid: bool) -> reqwest::Client {
    let mut b = reqwest::Client::builder().user_agent(USER_AGENT).connect_timeout(CONNECT_TIMEOUT).timeout(TIMEOUT);
    if accept_invalid {
        b = b.danger_accept_invalid_certs(true).redirect(reqwest::redirect::Policy::none());
    }
    b.build().expect("a reqwest client")
}

impl Connections {
    pub fn new() -> Arc<Connections> {
        Arc::new(Connections { strict: client(false), relaxed: client(true), site_token: Mutex::new(None) })
    }
}

/// The error chain in one line (reqwest's own Display hides the TLS cause).
fn chain(e: &reqwest::Error) -> String {
    let mut s = e.to_string();
    let mut src = std::error::Error::source(e);
    while let Some(c) = src {
        s.push_str(": ");
        s.push_str(&c.to_string());
        src = c.source();
    }
    s
}

fn transport(service: Service, e: &reqwest::Error, started: Instant) -> ConnectError {
    let mut err = connect::transport_error(service, e.is_timeout(), e.is_connect(), &chain(e));
    err.ms = started.elapsed().as_millis() as u64;
    err
}

struct Target<'a> {
    service: Service,
    client: &'a reqwest::Client,
    url: String,
    method: String,
    /// The path as asked for (for the log line).
    path: String,
    auth: Vec<(&'static str, String)>,
}

fn timeout_for(service: Service) -> Duration {
    match service {
        Service::SiteEms => SITE_TIMEOUT,
        Service::Omegastar => TIMEOUT,
    }
}

/// The log line for a call that got no answer or an error status (never a body or a header).
fn log_failure(t: &Target<'_>, e: &ConnectError) {
    tracing::warn!("{} {} {} → {} {} in {} ms", t.service.name(), t.method, t.path, if e.status == 0 { "no answer".to_string() } else { e.status.to_string() }, e.code, e.ms);
}

/// Send one request; 2xx → Reply, anything else → ConnectError.
async fn send(t: &Target<'_>, body: Option<&Value>) -> Result<Reply, ConnectError> {
    let started = Instant::now();
    let method = reqwest::Method::from_bytes(t.method.as_bytes()).map_err(|_| ConnectError::new(0, "bad_request", "bad method", "Use GET, POST, PUT, PATCH or DELETE."))?;
    let mut req = t.client.request(method, &t.url).timeout(timeout_for(t.service)).header("Accept", "application/json, image/svg+xml;q=0.9, */*;q=0.5");
    for (k, v) in &t.auth {
        req = req.header(*k, v);
    }
    if let Some(b) = body {
        req = req.json(b);
    }
    let failed = |e: ConnectError| {
        log_failure(t, &e);
        e
    };
    let resp = req.send().await.map_err(|e| failed(transport(t.service, &e, started)))?;
    let status = resp.status().as_u16();
    let content_type = resp.headers().get(reqwest::header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
    let bytes = resp.bytes().await.map_err(|e| failed(transport(t.service, &e, started)))?;
    let ms = started.elapsed().as_millis() as u64;
    tracing::info!("{} {} {} → {status} in {ms} ms", t.service.name(), t.method, t.path);
    if bytes.len() > MAX_BODY {
        let mut e = ConnectError::new(status, "too_large", format!("the answer was {} bytes", bytes.len()), "Ask for less (a smaller page or a filter).");
        e.ms = ms;
        return Err(e);
    }
    let parsed: Value = if bytes.is_empty() {
        Value::Null
    } else {
        serde_json::from_slice(&bytes).unwrap_or_else(|_| Value::String(String::from_utf8_lossy(&bytes).into_owned()))
    };
    if (200..300).contains(&status) {
        Ok(Reply { status, body: parsed, content_type, ms })
    } else {
        let mut e = connect::error_from_response(t.service, status, Some(parsed).filter(|v| !v.is_null()));
        e.ms = ms;
        Err(e)
    }
}

fn not_configured(service: Service, what: &str) -> ConnectError {
    let hint = match service {
        Service::Omegastar => "Sign in under Settings › Account (or paste a key in Settings › Connections), then Retry. Or switch the page to demo mode.",
        _ => "Open Settings › Connections, fill it in, and Retry. Or switch the page to demo mode.",
    };
    ConnectError::new(0, "not_configured", format!("{} isn't set up: {what}", service.name()), hint)
}

#[tauri::command]
pub async fn omegastar_request(core: State<'_, Arc<Core>>, os: State<'_, Arc<OmegaData>>, conns: State<'_, Arc<Connections>>, args: RequestArgs) -> Result<Reply, ConnectError> {
    let method = connect::method(&args.method)?;
    let url = connect::join(&os.server(), &args.path)?;
    let key = core.omegastar_credential().ok_or_else(|| not_configured(Service::Omegastar, "nobody is signed in and no key is pasted"))?;
    let t = Target {
        service: Service::Omegastar,
        client: &conns.strict,
        url,
        method,
        path: args.path.clone(),
        auth: vec![("Authorization", format!("Bearer {key}"))],
    };
    send(&t, args.body.as_ref()).await
}

/// A fresh or cached site bearer (auth: password).
async fn site_login(core: &Core, conns: &Connections, client: &reqwest::Client, base: &str, force: bool) -> Result<String, ConnectError> {
    let s = core.settings();
    let email = s.site_ems.email.clone().ok_or_else(|| not_configured(Service::SiteEms, "no login email"))?;
    let login = format!("{base}\n{email}");
    if !force {
        if let Some(t) = conns.site_token.lock().unwrap().as_ref() {
            if t.login == login && t.until > Instant::now() {
                return Ok(t.token.clone());
            }
        }
    }
    let password = core.secret("siteEmsPassword").ok_or_else(|| not_configured(Service::SiteEms, "no password"))?;
    let t = Target {
        service: Service::SiteEms,
        client,
        url: connect::join(base, "/api/v1/auth/login")?,
        method: "POST".into(),
        path: "/api/v1/auth/login".into(),
        auth: vec![],
    };
    let reply = send(&t, Some(&json!({ "email": email, "password": password }))).await.map_err(|mut e| {
        if e.status == 401 {
            e.code = "auth_failed".into();
            e.message = format!("The site EMS refused the login for {email}");
            e.hint = "Check the email and password in Settings › Connections (site logins are per site).".into();
        }
        e
    })?;
    let token = reply
        .body
        .get("access_token")
        .and_then(Value::as_str)
        .filter(|t| !t.is_empty())
        .map(str::to_string)
        .ok_or_else(|| ConnectError::new(reply.status, "auth_failed", "The site's login answer had no access_token", "Check that the URL points at the site API (…/site-api)."))?;
    // Keep it a little less than the site says (expires_at), or 30 min when it doesn't say.
    let ttl = reply
        .body
        .get("expires_at")
        .and_then(Value::as_str)
        .and_then(|e| chrono::DateTime::parse_from_rfc3339(e).ok())
        .map(|e| (e.with_timezone(&chrono::Utc) - chrono::Utc::now()).num_seconds())
        .filter(|s| *s > 120)
        .map(|s| Duration::from_secs((s - 60) as u64))
        .unwrap_or(Duration::from_secs(30 * 60));
    *conns.site_token.lock().unwrap() = Some(SiteToken { login, token: token.clone(), until: Instant::now() + ttl });
    Ok(token)
}

#[tauri::command]
pub async fn site_ems_request(core: State<'_, Arc<Core>>, conns: State<'_, Arc<Connections>>, args: RequestArgs) -> Result<Reply, ConnectError> {
    let s = core.settings();
    let method = connect::method(&args.method)?;
    let base = s.site_ems.url.clone().ok_or_else(|| not_configured(Service::SiteEms, "no site-EMS URL"))?;
    let url = connect::join(&base, &args.path)?;
    let client = if s.site_ems.accept_self_signed { &conns.relaxed } else { &conns.strict };
    let mut t = Target { service: Service::SiteEms, client, url, method, path: args.path.clone(), auth: vec![] };
    match s.site_ems.auth {
        SiteAuth::ApiKey => {
            let key = core.secret("siteEmsApiKey").ok_or_else(|| not_configured(Service::SiteEms, "no exwk_ API key"))?;
            t.auth = vec![("X-API-Key", key)];
            send(&t, args.body.as_ref()).await
        }
        SiteAuth::Password => {
            let token = site_login(&core, &conns, client, &base, false).await?;
            t.auth = vec![("Authorization", format!("Bearer {token}"))];
            match send(&t, args.body.as_ref()).await {
                // The cached token expired or was revoked: sign in again once.
                Err(e) if e.status == 401 => {
                    let token = site_login(&core, &conns, client, &base, true).await?;
                    t.auth = vec![("Authorization", format!("Bearer {token}"))];
                    send(&t, args.body.as_ref()).await
                }
                other => other,
            }
        }
    }
}

/// Forget the cached site token (the next site call signs in again).
#[tauri::command]
pub fn connections_reset(conns: State<'_, Arc<Connections>>) {
    *conns.site_token.lock().unwrap() = None;
}
