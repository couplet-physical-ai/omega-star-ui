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
//! * `omegastar_blob_upload` (raw IPC body; `x-content-type`, `x-filename`, `x-blob-kind` headers) →
//!   `POST /api/v1/blobs`, and `omegastar_blob_content {id}` → the bytes of `/api/v1/blobs/<uuid>/content`:
//!   plugin files (the SDK's coreUpload/coreBlob), same identity, 64 MiB and 180 s each.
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
use tauri::ipc::Response;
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

/// Omegastar answers with no hint of their own: a read may simply go again; a write may have landed, so the
/// person looks first (never "safe to repeat"). Site-EMS keeps its own words (Commission's steps are idempotent).
const READ_AGAIN: &str = "Try again in a moment.";
const LOOK_FIRST: &str = "It may have gone through. Check before you try again.";
fn omegastar_hint(t: &Target<'_>, mut e: ConnectError, said_by_server: bool) -> ConnectError {
    let unsure = e.status >= 500 || e.code == "network" || e.code == "timeout";
    if t.service != Service::Omegastar || said_by_server || !unsure {
        return e;
    }
    let read = t.method.eq_ignore_ascii_case("GET") || t.method.eq_ignore_ascii_case("HEAD");
    e.hint = (if read { READ_AGAIN } else { LOOK_FIRST }).to_string();
    e
}

struct Target<'a> {
    service: Service,
    client: &'a reqwest::Client,
    url: String,
    method: String,
    /// The path as asked for (for the log line).
    path: String,
    /// Auth plus any request headers (never logged).
    headers: Vec<(&'static str, String)>,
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

/// One answer as it arrived: status, content type, the bytes and the time taken.
struct Answer {
    status: u16,
    content_type: String,
    bytes: Vec<u8>,
    ms: u64,
}

/// What a request carries: nothing, a JSON body, or raw bytes (a plugin's file).
enum Payload<'b> {
    None,
    Json(&'b Value),
    Raw(Vec<u8>),
}

/// A call's time limit and the largest answer it takes.
type Limits = (Duration, usize);

/// Send one request and read the whole answer (any status); a transport failure → ConnectError.
async fn exchange(t: &Target<'_>, payload: Payload<'_>, (timeout, cap): Limits) -> Result<Answer, ConnectError> {
    let started = Instant::now();
    let method = reqwest::Method::from_bytes(t.method.as_bytes()).map_err(|_| ConnectError::new(0, "bad_request", "bad method", "Use GET, POST, PUT, PATCH or DELETE."))?;
    let mut req = t.client.request(method, &t.url).timeout(timeout).header("Accept", "application/json, image/svg+xml;q=0.9, */*;q=0.5");
    for (k, v) in &t.headers {
        req = req.header(*k, v);
    }
    req = match payload {
        Payload::None => req,
        Payload::Json(b) => req.json(b),
        Payload::Raw(b) => req.body(b),
    };
    let failed = |e: ConnectError| {
        let e = omegastar_hint(t, e, false);
        log_failure(t, &e);
        e
    };
    let resp = req.send().await.map_err(|e| failed(transport(t.service, &e, started)))?;
    let status = resp.status().as_u16();
    let content_type = resp.headers().get(reqwest::header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
    let bytes = resp.bytes().await.map_err(|e| failed(transport(t.service, &e, started)))?;
    let ms = started.elapsed().as_millis() as u64;
    tracing::info!("{} {} {} → {status} in {ms} ms", t.service.name(), t.method, t.path);
    if bytes.len() > cap {
        let mut e = ConnectError::new(status, "too_large", format!("the answer was {} bytes", bytes.len()), "Ask for less (a smaller page or a filter).");
        e.ms = ms;
        return Err(e);
    }
    Ok(Answer { status, content_type, bytes: bytes.to_vec(), ms })
}

/// The body names a hint itself (`{"error": {"hint"}}` or a bare `{"hint"}`).
fn server_hint(b: &Value) -> bool {
    let obj = b.get("error").filter(|e| e.is_object()).unwrap_or(b);
    obj.get("hint").and_then(Value::as_str).is_some_and(|h| !h.trim().is_empty())
}

/// JSON when it parses, else the text; nothing → null.
fn parsed(bytes: &[u8]) -> Value {
    if bytes.is_empty() {
        return Value::Null;
    }
    serde_json::from_slice(bytes).unwrap_or_else(|_| Value::String(String::from_utf8_lossy(bytes).into_owned()))
}

/// A 2xx answer as is; anything else → the server's error as a ConnectError.
fn ok(t: &Target<'_>, a: Answer) -> Result<Answer, ConnectError> {
    if (200..300).contains(&a.status) {
        return Ok(a);
    }
    let body = Some(parsed(&a.bytes)).filter(|v| !v.is_null());
    let said = body.as_ref().is_some_and(server_hint);
    let mut e = connect::error_from_response(t.service, a.status, body);
    e.ms = a.ms;
    Err(omegastar_hint(t, e, said))
}

fn reply(t: &Target<'_>, a: Answer) -> Result<Reply, ConnectError> {
    let a = ok(t, a)?;
    Ok(Reply { status: a.status, body: parsed(&a.bytes), content_type: a.content_type, ms: a.ms })
}

/// Send one request; 2xx → Reply, anything else → ConnectError.
async fn send(t: &Target<'_>, body: Option<&Value>) -> Result<Reply, ConnectError> {
    let payload = body.map_or(Payload::None, Payload::Json);
    reply(t, exchange(t, payload, (timeout_for(t.service), MAX_BODY)).await?)
}

fn not_configured(service: Service, what: &str) -> ConnectError {
    let hint = match service {
        Service::Omegastar => "Sign in under Settings › Account (or paste a key in Settings › Connections), then Retry.",
        _ => "Open Settings › Connections, fill it in, and Retry.",
    };
    ConnectError::new(0, "not_configured", format!("{} isn't set up: {what}", service.name()), hint)
}

/// A call to the Omegastar server in use, as its one signed-in identity.
fn omegastar_target<'a>(
    core: &Core,
    os: &OmegaData,
    conns: &'a Connections,
    method: &str,
    path: &str,
) -> Result<Target<'a>, ConnectError> {
    let method = connect::method(method)?;
    let url = connect::join(&os.server(), path)?;
    let key = core.omegastar_credential().ok_or_else(|| not_configured(Service::Omegastar, "nobody is signed in and no key is pasted"))?;
    Ok(Target {
        service: Service::Omegastar,
        client: &conns.strict,
        url,
        method,
        path: path.to_string(),
        headers: vec![("Authorization", format!("Bearer {key}"))],
    })
}

#[tauri::command]
pub async fn omegastar_request(core: State<'_, Arc<Core>>, os: State<'_, Arc<OmegaData>>, conns: State<'_, Arc<Connections>>, args: RequestArgs) -> Result<Reply, ConnectError> {
    let t = omegastar_target(&core, &os, &conns, &args.method, &args.path)?;
    send(&t, args.body.as_ref()).await
}

// ---------- plugin files (the SDK's coreUpload / coreBlob): raw bytes, fixed paths ----------

/// The server's upload limit, both ways, and time enough to move it.
const BLOB_LIMITS: Limits = (Duration::from_secs(180), 64 * 1024 * 1024);

/// `id` lowercased when it is a UUID.
fn lower_uuid(id: &str) -> Option<String> {
    let dash = |i: usize| matches!(i, 8 | 13 | 18 | 23);
    let uuid = id.len() == 36 && id.char_indices().all(|(i, c)| if dash(i) { c == '-' } else { c.is_ascii_hexdigit() });
    uuid.then(|| id.to_ascii_lowercase())
}

/// `id` when it is a UUID (lowercased); nothing but `/api/v1/blobs/<uuid>/content` is reachable.
fn blob_id(id: &str) -> Result<String, ConnectError> {
    lower_uuid(id).ok_or_else(|| ConnectError::new(0, "bad_request", format!("{id:?} isn't a file id"), "Blob ids are UUIDs."))
}

/// The window's headers renamed for the server (`from` → `to`); anything else stays behind.
fn mapped_headers(h: &tauri::http::HeaderMap, map: &[(&str, &'static str)]) -> Vec<(&'static str, String)> {
    map.iter()
        .filter_map(|&(from, to)| h.get(from).and_then(|v| v.to_str().ok()).map(|v| (to, v.to_string())))
        .collect()
}

/// The server's upload headers from the window's: the IPC body must be octet-stream, so the type comes as `x-content-type`.
fn upload_headers(h: &tauri::http::HeaderMap) -> Vec<(&'static str, String)> {
    mapped_headers(h, &[("x-content-type", "Content-Type"), ("x-filename", "x-filename"), ("x-blob-kind", "x-blob-kind")])
}

/// A Docs attachment's headers: its type, and its name as the window percent-encoded it.
fn attachment_headers(h: &tauri::http::HeaderMap) -> Vec<(&'static str, String)> {
    mapped_headers(h, &[("x-content-type", "Content-Type"), ("x-filename", "X-Filename")])
}

/// `/api/v1/docs/pages/<uuid>/attachments` for the window's `x-page-id`; nothing else is reachable.
fn attachment_path(h: &tauri::http::HeaderMap) -> Result<String, ConnectError> {
    let page = h.get("x-page-id").and_then(|v| v.to_str().ok()).unwrap_or("");
    let page = lower_uuid(page).ok_or_else(|| {
        ConnectError::new(0, "bad_request", format!("{page:?} isn't a docs page id"), "Send the page's UUID as x-page-id.")
    })?;
    Ok(format!("/api/v1/docs/pages/{page}/attachments"))
}

/// The raw IPC body of an upload, at most 64 MiB.
fn raw_upload<'r>(request: &'r tauri::ipc::Request<'_>) -> Result<&'r Vec<u8>, ConnectError> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err(ConnectError::new(0, "bad_request", "the file didn't arrive as bytes", "Send a Uint8Array."));
    };
    if bytes.len() > BLOB_LIMITS.1 {
        return Err(ConnectError::new(
            0,
            "too_large",
            format!("the file is {} bytes", bytes.len()),
            "Pick a smaller file (64 MiB at most).",
        ));
    }
    Ok(bytes)
}

/// `POST /api/v1/blobs` with the raw IPC body → the blob row (201 new, 200 already stored).
#[tauri::command]
pub async fn omegastar_blob_upload(
    core: State<'_, Arc<Core>>,
    os: State<'_, Arc<OmegaData>>,
    conns: State<'_, Arc<Connections>>,
    request: tauri::ipc::Request<'_>,
) -> Result<Reply, ConnectError> {
    let bytes = raw_upload(&request)?;
    let mut t = omegastar_target(&core, &os, &conns, "POST", "/api/v1/blobs")?;
    t.headers.extend(upload_headers(request.headers()));
    reply(&t, exchange(&t, Payload::Raw(bytes.clone()), BLOB_LIMITS).await?)
}

/// `POST /api/v1/docs/pages/<x-page-id>/attachments` with the raw IPC body (`x-content-type`, `x-filename`
/// headers) → the attachment row; same identity and limits as plugin files.
#[tauri::command]
pub async fn docs_attachment_upload(
    core: State<'_, Arc<Core>>,
    os: State<'_, Arc<OmegaData>>,
    conns: State<'_, Arc<Connections>>,
    request: tauri::ipc::Request<'_>,
) -> Result<Reply, ConnectError> {
    let bytes = raw_upload(&request)?;
    let path = attachment_path(request.headers())?;
    let mut t = omegastar_target(&core, &os, &conns, "POST", &path)?;
    t.headers.extend(attachment_headers(request.headers()));
    reply(&t, exchange(&t, Payload::Raw(bytes.clone()), BLOB_LIMITS).await?)
}

/// `GET /api/v1/blobs/<id>/content?stream=true` → the file's bytes.
#[tauri::command]
pub async fn omegastar_blob_content(
    core: State<'_, Arc<Core>>,
    os: State<'_, Arc<OmegaData>>,
    conns: State<'_, Arc<Connections>>,
    id: String,
) -> Result<Response, ConnectError> {
    let path = format!("/api/v1/blobs/{}/content?stream=true", blob_id(&id)?);
    let t = omegastar_target(&core, &os, &conns, "GET", &path)?;
    let a = ok(&t, exchange(&t, Payload::None, BLOB_LIMITS).await?)?;
    Ok(Response::new(a.bytes))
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
        headers: vec![],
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
    let mut t = Target { service: Service::SiteEms, client, url, method, path: args.path.clone(), headers: vec![] };
    match s.site_ems.auth {
        SiteAuth::ApiKey => {
            let key = core.secret("siteEmsApiKey").ok_or_else(|| not_configured(Service::SiteEms, "no exwk_ API key"))?;
            t.headers = vec![("X-API-Key", key)];
            send(&t, args.body.as_ref()).await
        }
        SiteAuth::Password => {
            let token = site_login(&core, &conns, client, &base, false).await?;
            t.headers = vec![("Authorization", format!("Bearer {token}"))];
            match send(&t, args.body.as_ref()).await {
                // The cached token expired or was revoked: sign in again once.
                Err(e) if e.status == 401 => {
                    let token = site_login(&core, &conns, client, &base, true).await?;
                    t.headers = vec![("Authorization", format!("Bearer {token}"))];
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plugin_files_reach_only_blob_ids_and_the_upload_headers() {
        assert_eq!(blob_id("0199AAAA-0000-7000-8000-000000000001").unwrap(), "0199aaaa-0000-7000-8000-000000000001");
        for bad in [
            "../api-keys",
            "0199aaaa-0000-7000-8000-00000000000",
            "0199aaaa-0000-7000-8000-00000000000/",
            "0199aaaa00000-7000-8000-000000000001",
        ] {
            assert_eq!(blob_id(bad).unwrap_err().code, "bad_request", "{bad}");
        }
        let mut h = tauri::http::HeaderMap::new();
        h.insert("x-content-type", "image/png".parse().unwrap());
        h.insert("x-filename", "plate.png".parse().unwrap());
        h.insert("authorization", "Bearer nope".parse().unwrap());
        assert_eq!(
            upload_headers(&h),
            vec![("Content-Type", "image/png".to_string()), ("x-filename", "plate.png".to_string())]
        );
    }

    #[test]
    fn docs_attachments_reach_only_page_ids_with_their_upload_headers() {
        let mut h = tauri::http::HeaderMap::new();
        assert_eq!(attachment_path(&h).unwrap_err().code, "bad_request", "no x-page-id");
        h.insert("x-page-id", "0199AAAA-0000-7000-8000-000000000001".parse().unwrap());
        assert_eq!(attachment_path(&h).unwrap(), "/api/v1/docs/pages/0199aaaa-0000-7000-8000-000000000001/attachments");
        for bad in ["../spaces", "0199aaaa-0000-7000-8000-00000000000", "0199aaaa-0000-7000-8000-000000000001/x", ""] {
            h.insert("x-page-id", bad.parse().unwrap());
            assert_eq!(attachment_path(&h).unwrap_err().code, "bad_request", "{bad}");
        }
        h.insert("x-content-type", "image/png".parse().unwrap());
        h.insert("x-filename", "plate%20%C3%A9.png".parse().unwrap());
        h.insert("x-blob-kind", "plugin".parse().unwrap());
        h.insert("authorization", "Bearer nope".parse().unwrap());
        assert_eq!(
            attachment_headers(&h),
            vec![("Content-Type", "image/png".to_string()), ("X-Filename", "plate%20%C3%A9.png".to_string())]
        );
    }
    #[test]
    fn an_omegastar_answer_without_a_hint_never_says_safe_to_repeat_a_write() {
        let client = reqwest::Client::new();
        let target = |service, method: &str| Target { service, client: &client, url: String::new(), method: method.into(), path: "/x".into(), headers: vec![] };
        let answer = |status, body: &str| Answer { status, content_type: "application/json".into(), bytes: body.as_bytes().to_vec(), ms: 1 };
        let hint = |t: &Target<'_>, status, body: &str| ok(t, answer(status, body)).err().expect("an error status").hint;
        let (get, post) = (target(Service::Omegastar, "GET"), target(Service::Omegastar, "POST"));
        assert_eq!(hint(&get, 502, ""), "Try again in a moment.");
        assert_eq!(hint(&post, 500, r#"{"error":{"code":"x"}}"#), "It may have gone through. Check before you try again.");
        assert_eq!(hint(&target(Service::Omegastar, "patch"), 503, ""), "It may have gone through. Check before you try again.");
        assert_eq!(hint(&post, 500, r#"{"error":{"code":"x","hint":"Wait for the import."}}"#), "Wait for the import.");
        assert_eq!(hint(&post, 409, ""), connect::default_hint(Service::Omegastar, 409));
        assert!(hint(&target(Service::SiteEms, "POST"), 500, "").contains("idempotent"), "Commission's words stay");
        let net = omegastar_hint(&post, ConnectError::new(0, "network", "x", "Retry; it is safe, every step is idempotent."), false);
        assert_eq!(net.hint, "It may have gone through. Check before you try again.");
    }
}
