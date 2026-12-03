//! Signing in to Omegastar: OAuth 2.1 (discovery, dynamic client registration once per install,
//! PKCE S256 + state, desktop loopback and mobile app-scheme callbacks), the token exchange,
//! `/auth/me`, and revoking the key on sign-out.
//!
//! The server matches loopback redirects on any port, so the client registers
//! `http://127.0.0.1/callback` and each sign-in listens on a fresh ephemeral port.

use std::time::Duration;

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use rand::RngCore;
use reqwest::Method;
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{mpsc, oneshot};
use tokio::task::JoinHandle;

use crate::api::{Api, ApiError};

pub const REDIRECT_REGISTERED: &str = "http://127.0.0.1/callback";
/// Private-use redirect handled by the mobile app's deep-link registration.
pub const APP_REDIRECT_SCHEME: &str = "com.exowatt.omegastar";
pub const APP_REDIRECT_REGISTERED: &str = "com.exowatt.omegastar://oauth/callback";
pub const APP_REDIRECT_URIS: [&str; 2] = [REDIRECT_REGISTERED, APP_REDIRECT_REGISTERED];
pub const SCOPE: &str = "omegastar";
/// How long a browser sign-in may take before it gives up.
pub const SIGN_IN_TIMEOUT: Duration = Duration::from_secs(300);
const HEAD_LIMIT: usize = 16 * 1024;
const HEAD_TIMEOUT: Duration = Duration::from_secs(10);
/// How long the callback page waits for the token exchange to say how it went.
const PAGE_WAIT: Duration = Duration::from_secs(30);

/// RFC 8414 metadata (the endpoints this flow needs).
#[derive(Deserialize, Clone, Debug)]
pub struct Discovery {
    pub authorization_endpoint: String,
    pub token_endpoint: String,
    pub registration_endpoint: Option<String>,
}

/// `GET /api/v1/auth/me` (the server's `Actor`).
#[derive(Deserialize, Serialize, Clone, Debug, PartialEq, Eq)]
pub struct Me {
    pub person_id: Option<String>,
    pub person_email: Option<String>,
    pub agent_id: Option<String>,
    pub agent_name: Option<String>,
    pub key_id: Option<String>,
    pub via: String,
}

pub async fn discover(api: &Api) -> Result<Discovery, ApiError> {
    api.send(api.anonymous(Method::GET, "/.well-known/oauth-authorization-server"))
        .await?
        .json()
}

/// RFC 7591 registration as a public client; returns the `client_id`.
pub async fn register(api: &Api, d: &Discovery) -> Result<String, ApiError> {
    #[derive(Deserialize)]
    struct Registered {
        client_id: String,
    }
    let endpoint = d
        .registration_endpoint
        .clone()
        .unwrap_or_else(|| "/oauth/register".into());
    let body = json!({
        "client_name": format!("Omega Star ({})", hostname()),
        "redirect_uris": [REDIRECT_REGISTERED],
        "token_endpoint_auth_method": "none",
        "grant_types": ["authorization_code"],
        "response_types": ["code"],
    });
    let rb = api
        .anonymous(Method::POST, &endpoint)
        .header("Content-Type", "application/json")
        .body(body.to_string());
    Ok(api.send(rb).await?.json::<Registered>()?.client_id)
}

/// Register a separate public client for system-browser sign-in. Existing desktop clients only
/// have the loopback URI; this client advertises both exact redirects so the same authorization
/// client can continue to support desktop loopback sign-in.
pub async fn register_app(api: &Api, d: &Discovery) -> Result<String, ApiError> {
    #[derive(Deserialize)]
    struct Registered {
        client_id: String,
    }
    let endpoint = d
        .registration_endpoint
        .clone()
        .unwrap_or_else(|| "/oauth/register".into());
    let body = json!({
        "client_name": format!("Omega Star ({})", hostname()),
        "redirect_uris": APP_REDIRECT_URIS,
        "token_endpoint_auth_method": "none",
        "grant_types": ["authorization_code"],
        "response_types": ["code"],
    });
    let rb = api
        .anonymous(Method::POST, &endpoint)
        .header("Content-Type", "application/json")
        .body(body.to_string());
    Ok(api.send(rb).await?.json::<Registered>()?.client_id)
}

fn hostname() -> String {
    let h = gethostname::gethostname()
        .to_string_lossy()
        .trim()
        .to_string();
    let h = h.strip_suffix(".local").unwrap_or(&h).to_string();
    if h.is_empty() {
        "desktop".into()
    } else {
        h
    }
}

/// PKCE (RFC 7636): a 43-character verifier and its S256 challenge.
pub struct Pkce {
    pub verifier: String,
    pub challenge: String,
}

impl Pkce {
    pub fn new() -> Pkce {
        let verifier = random_b64(32);
        let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
        Pkce {
            verifier,
            challenge,
        }
    }
}

impl Default for Pkce {
    fn default() -> Self {
        Pkce::new()
    }
}

/// `n` random bytes, base64url without padding.
pub fn random_b64(n: usize) -> String {
    let mut buf = vec![0u8; n];
    rand::rng().fill_bytes(&mut buf);
    URL_SAFE_NO_PAD.encode(buf)
}

/// Where the browser goes: the authorize endpoint with every parameter the server requires.
pub fn authorize_url(
    d: &Discovery,
    client_id: &str,
    redirect: &str,
    pkce: &Pkce,
    state: &str,
) -> Result<String, ApiError> {
    let mut url = url::Url::parse(&d.authorization_endpoint).map_err(|e| {
        ApiError::invalid(format!("the server's authorize endpoint isn't a URL: {e}"))
    })?;
    url.query_pairs_mut()
        .append_pair("response_type", "code")
        .append_pair("client_id", client_id)
        .append_pair("redirect_uri", redirect)
        .append_pair("code_challenge", &pkce.challenge)
        .append_pair("code_challenge_method", "S256")
        .append_pair("state", state)
        .append_pair("scope", SCOPE)
        // A fresh Google sign-in instead of Omegastar's MCP-client consent page (server: authorize.rs).
        .append_pair("prompt", "login");
    Ok(url.into())
}

/// One mobile authorization attempt. The state and verifier stay in Rust while the native
/// authentication session is open; only `authorize_url` is handed to the system browser.
pub struct AppFlow {
    pub authorize_url: String,
    pub state: String,
    pub verifier: String,
    client_id: String,
    redirect_uri: String,
    discovery: Discovery,
}

/// Build the system-browser authorization URL and retain the secrets needed to finish its
/// one-shot callback. Mobile uses a separate client because older saved desktop registrations
/// contain only the loopback URI.
pub fn begin_app_flow(
    discovery: &Discovery,
    client_id: &str,
    redirect: &str,
) -> Result<AppFlow, ApiError> {
    let parsed = url::Url::parse(redirect)
        .map_err(|_| ApiError::invalid("the mobile OAuth redirect isn't a URL"))?;
    if !is_app_redirect(redirect, &parsed) || parsed.query().is_some() {
        return Err(ApiError::invalid(
            "the mobile OAuth redirect must be com.exowatt.omegastar://oauth/callback",
        ));
    }
    let pkce = Pkce::new();
    let state = random_b64(24);
    let authorize_url = authorize_url(discovery, client_id, redirect, &pkce, &state)?;
    Ok(AppFlow {
        authorize_url,
        state,
        verifier: pkce.verifier,
        client_id: client_id.to_owned(),
        redirect_uri: redirect.to_owned(),
        discovery: discovery.clone(),
    })
}

fn is_app_redirect(raw: &str, url: &url::Url) -> bool {
    let authority = raw
        .strip_prefix("com.exowatt.omegastar://")
        .and_then(|rest| rest.split('/').next());
    url.scheme() == APP_REDIRECT_SCHEME
        && url.host_str() == Some("oauth")
        && authority == Some("oauth")
        && url.path() == "/callback"
        && url.username().is_empty()
        && url.password().is_none()
        && url.port().is_none()
        && url.fragment().is_none()
}

/// Validate an app-scheme callback before exchanging its code. Codes are never included in errors
/// or logs. OAuth errors (including a person's `access_denied`) are returned without a token call.
fn app_callback_code(callback_url: &str, expected_state: &str) -> Result<String, ApiError> {
    let invalid = || ApiError::new(0, "callback", "the mobile sign-in callback is invalid");
    let url = url::Url::parse(callback_url).map_err(|_| invalid())?;
    if !is_app_redirect(callback_url, &url) {
        return Err(invalid());
    }

    let mut state = None;
    let mut code = None;
    let mut error = None;
    let mut error_description = None;
    for (key, value) in url.query_pairs() {
        match key.as_ref() {
            "state" if state.is_none() => state = Some(value.into_owned()),
            "code" if code.is_none() => code = Some(value.into_owned()),
            "error" if error.is_none() => error = Some(value.into_owned()),
            "error_description" if error_description.is_none() => {
                error_description = Some(value.into_owned())
            }
            "state" | "code" | "error" | "error_description" => return Err(invalid()),
            _ => {}
        }
    }
    if state.as_deref() != Some(expected_state) {
        return Err(ApiError::new(
            0,
            "state_mismatch",
            "the mobile sign-in state did not match",
        ));
    }
    if let Some(error) = error {
        let (code, message) = if error == "access_denied" {
            (
                "access_denied",
                "the person cancelled or declined mobile sign-in",
            )
        } else {
            // Do not echo callback-provided text: it is untrusted and never contains a code.
            (
                "authorization_error",
                "the mobile authorization request failed",
            )
        };
        let _ = error_description;
        return Err(ApiError::new(0, code, message));
    }
    code.filter(|code| !code.is_empty()).ok_or_else(invalid)
}

/// Finish an app-scheme callback, exchanging its code with the PKCE verifier kept by
/// [`begin_app_flow`]. Returns the Omegastar `os_…` key.
pub async fn finish_app_flow(
    api: &Api,
    callback_url: &str,
    pending: AppFlow,
) -> Result<String, ApiError> {
    let code = app_callback_code(callback_url, &pending.state)?;
    exchange(
        api,
        &pending.discovery,
        &pending.client_id,
        &code,
        &pending.verifier,
        &pending.redirect_uri,
    )
    .await
}

/// `authorization_code` + PKCE at the token endpoint (form-encoded); returns the `os_…` key.
pub async fn exchange(
    api: &Api,
    d: &Discovery,
    client_id: &str,
    code: &str,
    verifier: &str,
    redirect: &str,
) -> Result<String, ApiError> {
    #[derive(Deserialize)]
    struct Token {
        access_token: String,
    }
    let form = url::form_urlencoded::Serializer::new(String::new())
        .append_pair("grant_type", "authorization_code")
        .append_pair("code", code)
        .append_pair("code_verifier", verifier)
        .append_pair("client_id", client_id)
        .append_pair("redirect_uri", redirect)
        .finish();
    let rb = api
        .anonymous(Method::POST, &d.token_endpoint)
        .header("Content-Type", "application/x-www-form-urlencoded")
        .body(form);
    Ok(api.send(rb).await?.json::<Token>()?.access_token)
}

/// Who `token` is (or the signed-in key when `None`).
pub async fn me(api: &Api, token: Option<&str>) -> Result<Me, ApiError> {
    api.send(api.authed(Method::GET, "/api/v1/auth/me", token)?)
        .await?
        .json()
}

/// The person's display name (`GET /people/{id}`), if the server will say.
pub async fn person_name(api: &Api, token: &str, person_id: &str) -> Option<String> {
    #[derive(Deserialize)]
    struct Person {
        name: Option<String>,
    }
    let rb = api
        .authed(
            Method::GET,
            &format!("/api/v1/people/{person_id}"),
            Some(token),
        )
        .ok()?;
    let p: Person = api
        .send(rb.timeout(Duration::from_secs(5)))
        .await
        .ok()?
        .json()
        .ok()?;
    p.name.filter(|n| !n.trim().is_empty())
}

/// `POST /api-keys/{key_id}/revoke` with the key itself.
pub async fn revoke(api: &Api, token: &str, key_id: &str) -> Result<(), ApiError> {
    let rb = api.authed(
        Method::POST,
        &format!("/api/v1/api-keys/{key_id}/revoke"),
        Some(token),
    )?;
    api.send(rb.timeout(Duration::from_secs(5)))
        .await
        .map(|_| ())
}

// ---------- the loopback callback ----------

/// How the callback page ends: signed in as someone, or not.
pub enum Page {
    Signed(String),
    Failed(String),
}

/// A browser came back to `/callback` with the right `state`.
pub struct Arrival {
    /// The authorization code, or the OAuth error the server sent instead.
    pub code: Result<String, String>,
    reply: oneshot::Sender<Page>,
}

impl Arrival {
    /// Answer the waiting browser tab.
    pub fn finish(self, page: Page) {
        let _ = self.reply.send(page);
    }
}

/// A listener on `127.0.0.1:0` that answers `GET /callback` once the `state` matches.
pub struct Callback {
    port: u16,
    rx: mpsc::Receiver<Arrival>,
    task: JoinHandle<()>,
}

impl Drop for Callback {
    fn drop(&mut self) {
        self.task.abort();
    }
}

impl Callback {
    pub async fn bind(state: String) -> std::io::Result<Callback> {
        let listener = TcpListener::bind(("127.0.0.1", 0)).await?;
        let port = listener.local_addr()?.port();
        let (tx, rx) = mpsc::channel(1);
        let task = tokio::spawn(accept_loop(listener, state, tx));
        Ok(Callback { port, rx, task })
    }

    pub fn port(&self) -> u16 {
        self.port
    }

    pub fn redirect_uri(&self) -> String {
        format!("http://127.0.0.1:{}/callback", self.port)
    }

    /// The first browser that comes back with our `state`.
    pub async fn arrival(&mut self) -> Option<Arrival> {
        self.rx.recv().await
    }
}

// Each connection on its own task: a browser's idle preconnect must not hold up the real request.
async fn accept_loop(listener: TcpListener, state: String, tx: mpsc::Sender<Arrival>) {
    while let Ok((stream, _)) = listener.accept().await {
        tokio::spawn(serve(stream, state.clone(), tx.clone()));
    }
}

async fn serve(mut stream: TcpStream, state: String, tx: mpsc::Sender<Arrival>) {
    let Ok(Ok(target)) = tokio::time::timeout(HEAD_TIMEOUT, read_target(&mut stream)).await else {
        return;
    };
    let page = match parse_callback(&target, &state) {
        Target::Other(status) => {
            return respond(
                &mut stream,
                status,
                &page_html(&Page::Failed("Not found.".into())),
            )
            .await
        }
        Target::Stale => {
            Page::Failed("This sign-in link is out of date. Start again from Omega Star.".into())
        }
        Target::Back(code) => {
            let (reply, wait) = oneshot::channel();
            if tx.send(Arrival { code, reply }).await.is_err() {
                Page::Failed(
                    "Omega Star stopped waiting for this sign-in. Start again from the app.".into(),
                )
            } else {
                tokio::time::timeout(PAGE_WAIT, wait)
                    .await
                    .ok()
                    .and_then(Result::ok)
                    .unwrap_or_else(|| {
                        Page::Failed(
                            "Omega Star didn't finish signing in. Try again from the app.".into(),
                        )
                    })
            }
        }
    };
    respond(&mut stream, "200 OK", &page_html(&page)).await;
}

/// The request target of `GET <target> HTTP/1.1`.
async fn read_target(stream: &mut TcpStream) -> std::io::Result<String> {
    let mut buf = Vec::with_capacity(1024);
    let mut chunk = [0u8; 1024];
    while !buf.windows(4).any(|w| w == b"\r\n\r\n") && buf.len() < HEAD_LIMIT {
        let n = stream.read(&mut chunk).await?;
        if n == 0 {
            break;
        }
        buf.extend_from_slice(&chunk[..n]);
    }
    let head = String::from_utf8_lossy(&buf);
    let line = head.lines().next().unwrap_or_default();
    let mut parts = line.split_whitespace();
    match (parts.next(), parts.next()) {
        (Some("GET"), Some(target)) => Ok(target.to_string()),
        _ => Err(std::io::Error::other("not a GET")),
    }
}

enum Target {
    Other(&'static str),
    Stale,
    Back(Result<String, String>),
}

fn parse_callback(target: &str, state: &str) -> Target {
    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    if path != "/callback" {
        return Target::Other("404 Not Found");
    }
    let mut got = std::collections::HashMap::new();
    for (k, v) in url::form_urlencoded::parse(query.as_bytes()) {
        got.insert(k.into_owned(), v.into_owned());
    }
    if got.get("state").map(String::as_str) != Some(state) {
        return Target::Stale;
    }
    if let Some(code) = got.remove("code").filter(|c| !c.is_empty()) {
        return Target::Back(Ok(code));
    }
    let error = got
        .remove("error")
        .unwrap_or_else(|| "no code came back".into());
    let why = got
        .remove("error_description")
        .map(|d| format!("{error}: {d}"))
        .unwrap_or(error);
    Target::Back(Err(why))
}

async fn respond(stream: &mut TcpStream, status: &str, html: &str) {
    let head = format!(
        "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n\r\n",
        html.len()
    );
    let _ = stream.write_all(head.as_bytes()).await;
    let _ = stream.write_all(html.as_bytes()).await;
    let _ = stream.shutdown().await;
}

fn escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

/// The small page the browser shows: Exowatt dark, the gradient Fresnel mark, no outside assets.
pub fn page_html(page: &Page) -> String {
    let (title, line) = match page {
        Page::Signed(who) => (
            "Signed in".to_string(),
            format!(
                "Omega Star is signed in as <b>{}</b>. You can close this tab.",
                escape(who)
            ),
        ),
        Page::Failed(why) => ("Sign-in didn't finish".to_string(), escape(why)),
    };
    format!(
        r#"<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>{title} · Omega Star</title><style>
:root{{color-scheme:dark}}body{{margin:0;min-height:100vh;display:grid;place-items:center;background:#0E1015;color:#F6F8FA;font:15px/1.5 "Helvetica Neue",Inter,system-ui,-apple-system,sans-serif}}
main{{max-width:420px;padding:40px 36px;border:1px solid #20232D;border-radius:14px;background:#161922;text-align:center}}
.mark{{width:44px;height:44px;margin:0 auto 20px;border-radius:50%;background:repeating-radial-gradient(circle,#FF1010 0 3px,#0000 3px 6px),linear-gradient(45deg,#FF1010,#FF4111 50%,#FF7212);-webkit-mask:radial-gradient(circle,#000 70%,#0000 71%)}}
h1{{margin:0 0 8px;font-size:20px;font-weight:700}}p{{margin:0;color:#CDD0D5}}b{{color:#fff;font-weight:600}}small{{display:block;margin-top:22px;color:#868C98;letter-spacing:.08em;text-transform:uppercase;font-size:11px}}
</style></head><body><main><div class="mark" aria-hidden="true"></div><h1>{title}</h1><p>{line}</p><small>Exowatt · Omega Star</small></main></body></html>"#
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pkce_is_s256_of_the_verifier() {
        let p = Pkce::new();
        assert!((43..=128).contains(&p.verifier.len()));
        assert_eq!(
            p.challenge,
            URL_SAFE_NO_PAD.encode(Sha256::digest(p.verifier.as_bytes()))
        );
        assert_ne!(Pkce::new().verifier, p.verifier);
        // RFC 7636 appendix B.
        let rfc = URL_SAFE_NO_PAD.encode(Sha256::digest(
            b"dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk",
        ));
        assert_eq!(rfc, "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
    }

    #[test]
    fn authorize_url_carries_everything() {
        let d = Discovery {
            authorization_endpoint: "https://os.example/oauth/authorize".into(),
            token_endpoint: "https://os.example/oauth/token".into(),
            registration_endpoint: None,
        };
        let p = Pkce::new();
        let u = authorize_url(&d, "cid", "http://127.0.0.1:5555/callback", &p, "st").unwrap();
        let parsed = url::Url::parse(&u).unwrap();
        let q: std::collections::HashMap<_, _> = parsed.query_pairs().into_owned().collect();
        assert_eq!(q["response_type"], "code");
        assert_eq!(q["redirect_uri"], "http://127.0.0.1:5555/callback");
        assert_eq!(q["code_challenge"], p.challenge);
        assert_eq!(q["code_challenge_method"], "S256");
        assert_eq!(
            (
                q["state"].as_str(),
                q["scope"].as_str(),
                q["client_id"].as_str()
            ),
            ("st", "omegastar", "cid")
        );
    }

    #[test]
    fn app_flow_builds_the_authorize_url_with_the_app_redirect() {
        let d = Discovery {
            authorization_endpoint: "https://os.example/oauth/authorize".into(),
            token_endpoint: "https://os.example/oauth/token".into(),
            registration_endpoint: None,
        };
        let flow = begin_app_flow(&d, "mobile-client", APP_REDIRECT_REGISTERED).unwrap();
        let url = url::Url::parse(&flow.authorize_url).unwrap();
        let q: std::collections::HashMap<_, _> = url.query_pairs().into_owned().collect();
        let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(flow.verifier.as_bytes()));
        assert_eq!(q["redirect_uri"], APP_REDIRECT_REGISTERED);
        assert_eq!(q["client_id"], "mobile-client");
        assert_eq!(q["state"], flow.state);
        assert_eq!(q["code_challenge"], challenge);
        assert_eq!(q["code_challenge_method"], "S256");
    }

    #[test]
    fn app_callback_rejects_a_state_mismatch() {
        let error = app_callback_code(
            "com.exowatt.omegastar://oauth/callback?code=secret-code&state=wrong",
            "expected",
        )
        .unwrap_err();
        assert_eq!(error.code, "state_mismatch");
        assert!(!error.message.contains("secret-code"));
    }

    #[test]
    fn app_callback_handles_access_denied_without_exposing_a_code() {
        let error = app_callback_code(
            "com.exowatt.omegastar://oauth/callback?error=access_denied&error_description=private-description&state=s",
            "s",
        )
        .unwrap_err();
        assert_eq!(error.code, "access_denied");
        assert!(!error.message.contains("private-description"));
    }

    #[test]
    fn mobile_redirect_choice_is_exact_and_registers_both_redirect_kinds() {
        assert_eq!(
            APP_REDIRECT_URIS,
            [REDIRECT_REGISTERED, APP_REDIRECT_REGISTERED]
        );
        assert_ne!(APP_REDIRECT_SCHEME, "omegastar");
        let valid = url::Url::parse(APP_REDIRECT_REGISTERED).unwrap();
        assert!(is_app_redirect(APP_REDIRECT_REGISTERED, &valid));
        for wrong in [
            "com.exowatt.omegastar://oauth/not-callback",
            "com.exowatt.omegastar://other/callback",
            "com.exowatt.omegastar://@oauth/callback",
            "omegastar://oauth/callback",
            "com.exowatt.omegastar:/oauth/callback",
        ] {
            let url = url::Url::parse(wrong).unwrap();
            assert!(!is_app_redirect(wrong, &url), "{wrong}");
        }
        assert!(begin_app_flow(
            &Discovery {
                authorization_endpoint: "https://os.example/oauth/authorize".into(),
                token_endpoint: "https://os.example/oauth/token".into(),
                registration_endpoint: None,
            },
            "cid",
            "com.exowatt.omegastar://oauth/not-callback",
        )
        .is_err());
    }

    #[test]
    fn callbacks_are_checked() {
        assert!(matches!(
            parse_callback("/favicon.ico", "s"),
            Target::Other(_)
        ));
        assert!(matches!(
            parse_callback("/callback?code=c&state=other", "s"),
            Target::Stale
        ));
        assert!(
            matches!(parse_callback("/callback?code=c&state=s", "s"), Target::Back(Ok(c)) if c == "c")
        );
    }

    #[test]
    fn a_denied_sign_in_says_why() {
        let denied = parse_callback(
            "/callback?error=access_denied&error_description=no&state=s",
            "s",
        );
        assert!(matches!(denied, Target::Back(Err(e)) if e == "access_denied: no"));
        assert!(page_html(&Page::Signed("<x>".into())).contains("&lt;x&gt;"));
    }
}
