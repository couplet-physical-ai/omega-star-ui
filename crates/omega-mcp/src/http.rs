//! The loopback HTTP listener.
//!
//! * `GET /` and `GET /health` answer without a token: `{name, version, port, mcp}`.
//! * `/mcp` needs `Authorization: Bearer <token>` (or `X-Omega-Token: <token>`).
//!   POST carries JSON-RPC and is answered with JSON (never SSE); GET is 405 (no event
//!   stream); DELETE (end of session) is 200.
//! * `initialize` hands out an `Mcp-Session-Id` and remembers the client's `clientInfo.name`;
//!   later requests carrying that header call tools as `Caller{id: session id, name, kind: Mcp}`
//!   (that's the name on the driver pill).
//! * A request with a browser `Origin` other than a local one is refused, so a web page can't
//!   drive the workspace even if it guessed the token.

use std::collections::HashMap;
use std::io;
use std::net::SocketAddr;
use std::sync::{Arc, Mutex};

use axum::body::Bytes;
use axum::extract::State;
use axum::http::{HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Json, Router};
use serde_json::{json, Value};
use tokio::net::TcpListener;
use tokio::sync::oneshot;

use crate::drivers::DriverTracker;
use crate::provider::{Caller, CallerKind};
use crate::rpc;

pub const DEFAULT_PORT: u16 = 4124;
/// 4124, then the next ports up to 4134.
pub const PORT_TRIES: u16 = 11;
pub const PATH: &str = "/mcp";

#[derive(Clone, Debug)]
pub struct McpConfig {
    /// The first port to try; 0 = any free port (tests).
    pub port: u16,
    /// How many ports to try, counting up from `port`.
    pub port_tries: u16,
    pub token: String,
    pub version: String,
}

impl McpConfig {
    pub fn new(token: impl Into<String>) -> Self {
        McpConfig {
            port: DEFAULT_PORT,
            port_tries: PORT_TRIES,
            token: token.into(),
            version: env!("CARGO_PKG_VERSION").into(),
        }
    }
}

/// A running server. [`McpServer::shutdown`] (or dropping it) stops it.
pub struct McpServer {
    pub port: u16,
    pub token: String,
    stop: Option<oneshot::Sender<()>>,
}

impl McpServer {
    pub fn url(&self) -> String {
        format!("http://127.0.0.1:{}{PATH}", self.port)
    }

    pub fn shutdown(mut self) {
        if let Some(s) = self.stop.take() {
            let _ = s.send(());
        }
    }
}

impl Drop for McpServer {
    fn drop(&mut self) {
        if let Some(s) = self.stop.take() {
            let _ = s.send(());
        }
    }
}

struct Shared {
    tracker: Arc<DriverTracker>,
    token: String,
    version: String,
    port: u16,
    /// Mcp-Session-Id → the client's name (from initialize).
    sessions: Mutex<HashMap<String, String>>,
}

/// Sessions kept at most (oldest forgotten first is not worth tracking: a client that comes
/// back after a purge just shows as "MCP client").
const MAX_SESSIONS: usize = 256;

async fn bind(port: u16, tries: u16) -> io::Result<TcpListener> {
    if port == 0 {
        return TcpListener::bind(("127.0.0.1", 0)).await;
    }
    let mut last = None;
    for p in port..port.saturating_add(tries.max(1)) {
        match TcpListener::bind(("127.0.0.1", p)).await {
            Ok(l) => return Ok(l),
            Err(e) => {
                tracing::info!(target: "omega_mcp", "port {p} is taken ({e}); trying the next");
                last = Some(e);
            }
        }
    }
    Err(last.unwrap_or_else(|| io::Error::other("no port to try")))
}

/// Bind and serve on the current tokio runtime. Tools are listed and called through `tracker`.
pub async fn start(tracker: Arc<DriverTracker>, config: McpConfig) -> io::Result<McpServer> {
    let listener = bind(config.port, config.port_tries).await?;
    let port = listener.local_addr()?.port();
    let shared = Arc::new(Shared {
        tracker,
        token: config.token.clone(),
        version: config.version,
        port,
        sessions: Mutex::new(HashMap::new()),
    });
    let app = Router::new()
        .route("/", get(health))
        .route("/health", get(health))
        .route(PATH, get(mcp_get).post(mcp_post).delete(mcp_delete))
        .fallback(not_found)
        .with_state(shared);
    let (stop, stopped) = oneshot::channel::<()>();
    tokio::spawn(async move {
        let serve = axum::serve(listener, app.into_make_service_with_connect_info::<SocketAddr>())
            .with_graceful_shutdown(async move {
                let _ = stopped.await;
            });
        if let Err(e) = serve.await {
            tracing::error!(target: "omega_mcp", "server stopped: {e}");
        }
    });
    tracing::info!(target: "omega_mcp", "MCP server on http://127.0.0.1:{port}{PATH}");
    Ok(McpServer { port, token: config.token, stop: Some(stop) })
}

fn err(status: StatusCode, text: &str) -> Response {
    (status, Json(json!({ "error": text }))).into_response()
}

/// Whether a request's Origin may reach the server: none (an MCP client), or a local page.
pub fn origin_allowed(origin: Option<&str>) -> bool {
    let Some(o) = origin else { return true };
    let o = o.to_ascii_lowercase();
    let Some((scheme, rest)) = o.split_once("://") else { return false };
    let host = rest.split(['/', ':']).next().unwrap_or("");
    matches!(scheme, "http" | "https" | "tauri") && matches!(host, "127.0.0.1" | "localhost" | "tauri.localhost")
}

fn ct_eq(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/// Whether the request carries the token (`Authorization: Bearer …` or `X-Omega-Token`).
pub fn authorised(headers: &HeaderMap, token: &str) -> bool {
    if token.is_empty() {
        return false;
    }
    let bearer = headers
        .get("authorization")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.split_once(' '))
        .filter(|(scheme, _)| scheme.eq_ignore_ascii_case("bearer"))
        .map(|(_, t)| t.trim());
    let header = headers.get("x-omega-token").and_then(|v| v.to_str().ok()).map(str::trim);
    bearer.is_some_and(|t| ct_eq(t, token)) || header.is_some_and(|t| ct_eq(t, token))
}

/// The refusal to send, if any (boxed: a Response is large).
fn gate(headers: &HeaderMap, shared: &Shared) -> Result<(), Box<Response>> {
    if !origin_allowed(headers.get("origin").and_then(|v| v.to_str().ok())) {
        return Err(Box::new(err(StatusCode::FORBIDDEN, "forbidden origin")));
    }
    if !authorised(headers, &shared.token) {
        return Err(Box::new(err(
            StatusCode::UNAUTHORIZED,
            "token required: Authorization: Bearer <token> (Omega Star › Settings › Agents)",
        )));
    }
    Ok(())
}

async fn health(State(shared): State<Arc<Shared>>, headers: HeaderMap) -> Response {
    if !origin_allowed(headers.get("origin").and_then(|v| v.to_str().ok())) {
        return err(StatusCode::FORBIDDEN, "forbidden origin");
    }
    Json(json!({ "name": "omega-star", "version": shared.version, "port": shared.port, "mcp": PATH })).into_response()
}

async fn not_found() -> Response {
    err(StatusCode::NOT_FOUND, "not found")
}

async fn mcp_get(State(shared): State<Arc<Shared>>, headers: HeaderMap) -> Response {
    if let Err(r) = gate(&headers, &shared) {
        return *r;
    }
    err(StatusCode::METHOD_NOT_ALLOWED, "no event stream: POST JSON-RPC messages here")
}

async fn mcp_delete(State(shared): State<Arc<Shared>>, headers: HeaderMap) -> Response {
    if let Err(r) = gate(&headers, &shared) {
        return *r;
    }
    if let Some(sid) = session_header(&headers) {
        shared.sessions.lock().unwrap().remove(&sid);
    }
    StatusCode::OK.into_response()
}

fn session_header(headers: &HeaderMap) -> Option<String> {
    headers.get("mcp-session-id").and_then(|v| v.to_str().ok()).map(str::trim).filter(|s| !s.is_empty()).map(str::to_string)
}

/// Who a request is from: its session's client, or an anonymous client.
fn caller_for(shared: &Shared, sid: Option<&str>) -> Caller {
    match sid {
        Some(sid) => {
            let name = shared.sessions.lock().unwrap().get(sid).cloned().unwrap_or_else(|| "MCP client".into());
            Caller::new(sid, name, CallerKind::Mcp)
        }
        None => Caller::new("mcp", "MCP client", CallerKind::Mcp),
    }
}

/// A friendlier name for well-known clients.
fn display_name(client: &str) -> String {
    match client {
        "claude-code" => "Claude Code".into(),
        "claude-ai" | "claude.ai" => "Claude".into(),
        "codex" | "codex-mcp-client" => "Codex".into(),
        "cursor" | "cursor-vscode" => "Cursor".into(),
        "" | "?" => "MCP client".into(),
        other => other.into(),
    }
}

async fn mcp_post(State(shared): State<Arc<Shared>>, headers: HeaderMap, body: Bytes) -> Response {
    if let Err(r) = gate(&headers, &shared) {
        return *r;
    }
    let Ok(parsed) = serde_json::from_slice::<Value>(&body) else {
        return (StatusCode::BAD_REQUEST, Json(rpc::error(&Value::Null, -32700, "Parse error"))).into_response();
    };
    // initialize (alone or in a batch) opens a session named after the client.
    let init = match &parsed {
        Value::Array(many) => many.iter().find(|m| m.get("method").and_then(Value::as_str) == Some("initialize")),
        one => (one.get("method").and_then(Value::as_str) == Some("initialize")).then_some(one),
    };
    let mut sid = session_header(&headers);
    let mut new_sid = None;
    if let Some(init) = init {
        let client = init.pointer("/params/clientInfo/name").and_then(Value::as_str).unwrap_or("");
        let id = sid.clone().unwrap_or_else(|| hex::encode(rand::random::<[u8; 16]>()));
        let mut sessions = shared.sessions.lock().unwrap();
        if sessions.len() >= MAX_SESSIONS {
            sessions.clear();
        }
        sessions.insert(id.clone(), display_name(client));
        if sid.is_none() {
            new_sid = Some(id.clone());
        }
        sid = Some(id);
    }
    let caller = caller_for(&shared, sid.as_deref());
    let ctx = rpc::Ctx { tracker: &shared.tracker, version: &shared.version, caller: &caller };
    let answer = rpc::handle_body(&ctx, &parsed).await;
    match answer {
        None => StatusCode::ACCEPTED.into_response(),
        Some(v) => {
            let mut r = Json(v).into_response();
            r.headers_mut().insert("cache-control", HeaderValue::from_static("no-store"));
            if let Some(sid) = new_sid.and_then(|s| HeaderValue::from_str(&s).ok()) {
                r.headers_mut().insert("mcp-session-id", sid);
            }
            r
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn origins_and_tokens() {
        assert!(origin_allowed(None));
        assert!(origin_allowed(Some("http://localhost:5288")));
        assert!(origin_allowed(Some("tauri://localhost")));
        assert!(!origin_allowed(Some("https://evil.test")));
        assert!(!origin_allowed(Some("http://localhost.evil.test")));
        assert!(!origin_allowed(Some("null")));
        let mut h = HeaderMap::new();
        assert!(!authorised(&h, "abc"));
        h.insert("authorization", "Bearer abc".parse().unwrap());
        assert!(authorised(&h, "abc"));
        assert!(!authorised(&h, ""));
        assert!(!authorised(&h, "abd"));
        let mut h = HeaderMap::new();
        h.insert("x-omega-token", "abc".parse().unwrap());
        assert!(authorised(&h, "abc"));
    }
}
