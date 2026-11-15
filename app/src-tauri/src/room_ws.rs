//! A y-websocket room relay (canvas_ws.rs, docs_ws.rs): base64 frames between a window and an Omegastar
//! WebSocket with the sign-in's Bearer key, so the key never reaches the window.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use base64::Engine as _;
use futures_util::{SinkExt as _, StreamExt as _};
use omega_core::connect::{self, ConnectError, Service};
use serde::Serialize;
use tauri::{AppHandle, Emitter};
use tokio::sync::mpsc;
use tokio_tungstenite::tungstenite::{
    self, Message, client::IntoClientRequest as _, http::HeaderValue, protocol::WebSocketConfig,
};

use crate::Core;

const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
/// The server's own limit (images ride inside updates as `data:` URLs).
pub const MAX_MESSAGE: usize = 8 << 20;
const MAX_SOCKET_ID: usize = 64;
pub const USER_AGENT: &str = concat!("omega-star/", env!("CARGO_PKG_VERSION"));
/// Close code for a connection that failed without a close frame.
const ABNORMAL: u16 = 1006;

pub enum Out {
    Frame(Vec<u8>),
    Close,
}

/// The open sockets by the window's id; each relay keeps its own, so ids never collide across relays.
#[derive(Default)]
pub struct Sockets(Mutex<HashMap<String, mpsc::UnboundedSender<Out>>>);

impl Sockets {
    fn put(&self, id: &str, tx: mpsc::UnboundedSender<Out>) {
        if let Some(old) = self.0.lock().unwrap().insert(id.to_string(), tx) {
            let _ = old.send(Out::Close);
        }
    }

    fn send(&self, id: &str, out: Out) -> bool {
        self.0.lock().unwrap().get(id).is_some_and(|tx| tx.send(out).is_ok())
    }

    fn forget(&self, id: &str, tx: &mpsc::UnboundedSender<Out>) {
        let mut g = self.0.lock().unwrap();
        if g.get(id).is_some_and(|t| t.same_channel(tx)) {
            g.remove(id);
        }
    }
}

/// One room event (`canvas_ws`, `docs_ws`).
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Event {
    socket: String,
    kind: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    b64: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    code: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    reason: Option<String>,
}

impl Event {
    fn new(socket: &str, kind: &'static str) -> Event {
        Event { socket: socket.to_string(), kind, b64: None, code: None, reason: None }
    }
    fn closed(socket: &str, (code, reason): (u16, String)) -> Event {
        Event { code: Some(code), reason: Some(reason), ..Event::new(socket, "closed") }
    }
}

/// A window-chosen socket or stream id: not empty, at most 64 bytes.
pub fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= MAX_SOCKET_ID
}

/// A UUID in its 36-character dashed form, either case.
pub fn is_uuid(id: &str) -> bool {
    id.len() == 36
        && id.char_indices().all(|(i, c)| if matches!(i, 8 | 13 | 18 | 23) { c == '-' } else { c.is_ascii_hexdigit() })
}

/// `ws(s)://…{path}` for the server in use: `https` becomes `wss`, anything else `ws`.
pub fn ws_url(base: &str, path: &str) -> Result<String, ConnectError> {
    let http = connect::join(base, path)?;
    let ws = match http.split_once("://") {
        Some(("https", rest)) => format!("wss://{rest}"),
        Some((_, rest)) => format!("ws://{rest}"),
        None => http,
    };
    Ok(ws)
}

/// The sign-in's key, or a not-configured error carrying `hint`.
pub fn signed_in_key(core: &Core, hint: &str) -> Result<String, ConnectError> {
    core.omegastar_credential().ok_or_else(|| {
        ConnectError::new(
            0,
            "not_configured",
            format!("{} isn't set up: nobody is signed in", Service::Omegastar.name()),
            hint,
        )
    })
}

pub type Socket = tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;

/// The close code for a failed connect: a refused upgrade says why (4000 + HTTP status, and the server's error code
/// as the reason when its body names one: 429 is too many sockets or refused updates).
fn refused(e: &tungstenite::Error) -> (u16, String) {
    match e {
        tungstenite::Error::Http(r) => {
            let code = r.body().as_deref().and_then(error_code);
            (4000 + r.status().as_u16().min(999), code.unwrap_or_else(|| format!("the server answered {}", r.status())))
        }
        other => (ABNORMAL, other.to_string()),
    }
}

/// `error.code` of the standard error body, when it is one.
fn error_code(body: &[u8]) -> Option<String> {
    let v: serde_json::Value = serde_json::from_slice(body).ok()?;
    v.get("error")?.get("code")?.as_str().map(str::to_owned)
}

pub async fn connect_socket(url: &str, key: &str) -> Result<Socket, (u16, String)> {
    let mut req = url.into_client_request().map_err(|e| refused(&e))?;
    let auth = HeaderValue::from_str(&format!("Bearer {key}"))
        .map_err(|_| (ABNORMAL, "the key isn't a header value".to_string()))?;
    req.headers_mut().insert("Authorization", auth);
    req.headers_mut().insert("User-Agent", HeaderValue::from_static(USER_AGENT));
    let config = WebSocketConfig::default().max_message_size(Some(MAX_MESSAGE)).max_frame_size(Some(MAX_MESSAGE));
    let connecting = tokio_tungstenite::connect_async_with_config(req, Some(config), true);
    match tokio::time::timeout(CONNECT_TIMEOUT, connecting).await {
        Ok(Ok((ws, _))) => Ok(ws),
        Ok(Err(e)) => Err(refused(&e)),
        Err(_) => Err((ABNORMAL, "the connection timed out".to_string())),
    }
}

/// What the page sent: false ends the pump with a normal close.
async fn outgoing(
    sink: &mut futures_util::stream::SplitSink<Socket, Message>,
    out: Option<Out>,
) -> Option<(u16, String)> {
    match out {
        Some(Out::Frame(b)) => sink.send(Message::Binary(b.into())).await.err().map(|e| (ABNORMAL, e.to_string())),
        Some(Out::Close) | None => {
            let _ = sink.send(Message::Close(None)).await;
            Some((1000, "closed".to_string()))
        }
    }
}

/// What the server sent: binary frames go to the window; a close or an error ends the pump.
fn incoming(
    msg: Option<Result<Message, tungstenite::Error>>,
    emit: &impl Fn(&'static str, Option<String>),
) -> Option<(u16, String)> {
    match msg {
        Some(Ok(Message::Binary(b))) => {
            emit("message", Some(base64::engine::general_purpose::STANDARD.encode(&b)));
            None
        }
        Some(Ok(Message::Close(f))) => {
            Some(f.map_or((1005, String::new()), |f| (u16::from(f.code), f.reason.to_string())))
        }
        Some(Ok(_)) => None,
        Some(Err(e)) => Some((ABNORMAL, e.to_string())),
        None => Some((ABNORMAL, "the connection ended".to_string())),
    }
}

/// Relays until either side closes; the close code and reason.
pub async fn pump(
    ws: Socket,
    mut rx: mpsc::UnboundedReceiver<Out>,
    emit: impl Fn(&'static str, Option<String>),
) -> (u16, String) {
    let (mut sink, mut stream) = ws.split();
    loop {
        let end = tokio::select! {
            out = rx.recv() => outgoing(&mut sink, out).await,
            msg = stream.next() => incoming(msg, &emit),
        };
        if let Some(end) = end {
            return end;
        }
    }
}

/// One relay's socket: the Tauri event it reports on, the window's id, where it connects and with what key.
struct Room {
    event: &'static str,
    id: String,
    url: String,
    key: String,
}

fn emit_event(app: &AppHandle, event: &str, ev: Event) {
    if let Err(e) = app.emit(event, ev) {
        tracing::warn!("emitting {event}: {e}");
    }
}

async fn run(
    app: AppHandle,
    sockets: Arc<Sockets>,
    room: Room,
    rx: mpsc::UnboundedReceiver<Out>,
    tx: mpsc::UnboundedSender<Out>,
) {
    let Room { event, id, url, key } = room;
    let end = match connect_socket(&url, &key).await {
        Ok(ws) => {
            emit_event(&app, event, Event::new(&id, "open"));
            let emit = |kind, b64| emit_event(&app, event, Event { b64, ..Event::new(&id, kind) });
            pump(ws, rx, emit).await
        }
        Err(end) => end,
    };
    sockets.forget(&id, &tx);
    tracing::info!("{event} socket closed: {} {}", end.0, end.1);
    emit_event(&app, event, Event::closed(&id, end));
}

/// Connects in the background; `event` carries the socket's open, message and closed events. A socket
/// already open under `socket` closes first.
pub fn open(app: AppHandle, sockets: &Arc<Sockets>, event: &'static str, socket: String, url: String, key: String) {
    let (tx, rx) = mpsc::unbounded_channel();
    sockets.put(&socket, tx.clone());
    let room = Room { event, id: socket, url, key };
    tauri::async_runtime::spawn(run(app, sockets.clone(), room, rx, tx));
}

/// Frames for the server, in order; false when that socket is gone or a frame isn't base64 of at
/// most [`MAX_MESSAGE`] bytes.
pub fn send_frames(sockets: &Sockets, socket: &str, frames: &[String]) -> bool {
    frames.iter().all(|b64| match base64::engine::general_purpose::STANDARD.decode(b64.as_bytes()) {
        Ok(frame) if frame.len() <= MAX_MESSAGE => sockets.send(socket, Out::Frame(frame)),
        _ => false,
    })
}

pub fn close(sockets: &Sockets, socket: &str) {
    sockets.send(socket, Out::Close);
}

/// A local room for the relays' tests.
#[cfg(test)]
pub mod testing {
    use super::*;
    use tokio::net::TcpListener;
    use tokio_tungstenite::tungstenite::handshake::server::{Request, Response};

    /// Accepts one socket: the path and Bearer header it asked with; echoes one frame, then closes with 4403.
    #[allow(clippy::result_large_err)] // tungstenite's handshake callback type, not ours
    pub async fn serve_once(listener: TcpListener) -> (String, Option<String>) {
        let (tcp, _) = listener.accept().await.unwrap();
        let seen = Arc::new(Mutex::new((String::new(), None)));
        let sink = seen.clone();
        let cb = move |req: &Request, res: Response| {
            let auth = req.headers().get("authorization").and_then(|v| v.to_str().ok()).map(String::from);
            let path = req.uri().path_and_query().map_or_else(|| req.uri().path().to_string(), |p| p.to_string());
            *sink.lock().unwrap() = (path, auth);
            Ok(res)
        };
        let mut ws = tokio_tungstenite::accept_hdr_async(tcp, cb).await.unwrap();
        if let Some(Ok(m)) = ws.next().await {
            ws.send(m).await.unwrap();
        }
        let frame = tungstenite::protocol::CloseFrame { code: 4403.into(), reason: "revoked".into() };
        let _ = ws.send(Message::Close(Some(frame))).await;
        let _ = ws.next().await;
        let got = seen.lock().unwrap().clone();
        got
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::net::TcpListener;

    #[test]
    fn closed_events_carry_the_code() {
        let ev = serde_json::to_value(Event::closed("s1", (4403, "revoked".into()))).unwrap();
        assert_eq!(ev, serde_json::json!({"socket": "s1", "kind": "closed", "code": 4403, "reason": "revoked"}));
        let open = serde_json::to_value(Event::new("s1", "open")).unwrap();
        assert_eq!(open, serde_json::json!({"socket": "s1", "kind": "open"}));
    }

    #[test]
    fn a_refused_upgrade_says_its_status_and_the_servers_error_code() {
        let body = br#"{"error":{"code":"room_update_refused","message":"Too many refused updates","hint":""}}"#;
        let res = tungstenite::http::Response::builder().status(429).body(Some(body.to_vec())).unwrap();
        assert_eq!(refused(&tungstenite::Error::Http(Box::new(res))), (4429, "room_update_refused".to_string()));
        let bare = tungstenite::http::Response::builder().status(403).body(None).unwrap();
        assert_eq!(
            refused(&tungstenite::Error::Http(Box::new(bare))),
            (4403, "the server answered 403 Forbidden".to_string())
        );
    }

    #[test]
    fn a_new_socket_with_the_same_id_closes_the_old_one() {
        let s = Sockets::default();
        let (a, mut ra) = mpsc::unbounded_channel();
        let (b, _rb) = mpsc::unbounded_channel();
        s.put("x", a.clone());
        s.put("x", b.clone());
        assert!(matches!(ra.try_recv(), Ok(Out::Close)));
        s.forget("x", &a);
        assert!(s.send("x", Out::Frame(vec![1])), "the newer socket stays");
        s.forget("x", &b);
        assert!(!s.send("x", Out::Frame(vec![1])));
    }

    #[test]
    fn frames_must_be_base64_for_an_open_socket() {
        let s = Sockets::default();
        assert!(!send_frames(&s, "x", &["AAE=".to_string()]), "no such socket");
        let (tx, mut rx) = mpsc::unbounded_channel();
        s.put("x", tx);
        assert!(send_frames(&s, "x", &["AAE=".to_string()]));
        assert!(matches!(rx.try_recv(), Ok(Out::Frame(f)) if f == [0, 1]));
        assert!(!send_frames(&s, "x", &["not base64!".to_string()]));
        close(&s, "x");
        assert!(matches!(rx.try_recv(), Ok(Out::Close)));
    }

    #[test]
    fn ids_and_uuids() {
        assert!(valid_id("cs1") && valid_id(&"a".repeat(64)));
        assert!(!valid_id("") && !valid_id(&"a".repeat(65)));
        assert!(is_uuid("0190a000-0000-7000-8000-00000000000a") && is_uuid("0190A000-0000-7000-8000-00000000000A"));
        assert!(!is_uuid("0190a000-0000-7000-8000-00000000000g") && !is_uuid("0190a000x0000-7000-8000-00000000000a"));
        assert!(!is_uuid("0190a000-0000-7000-8000-00000000000"));
    }

    #[tokio::test]
    async fn relays_frames_with_the_bearer_key_and_reports_the_close() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("ws://{}/api/v1/canvases/personal/ws", listener.local_addr().unwrap());
        let server = tokio::spawn(testing::serve_once(listener));
        let ws = connect_socket(&url, "os_secret").await.unwrap();
        let (tx, rx) = mpsc::unbounded_channel();
        tx.send(Out::Frame(vec![0, 0, 1, 0])).unwrap();
        let got = Arc::new(Mutex::new(Vec::new()));
        let sink = got.clone();
        let end = pump(ws, rx, move |kind, b64| sink.lock().unwrap().push((kind, b64))).await;
        assert_eq!(end, (4403, "revoked".to_string()));
        assert_eq!(*got.lock().unwrap(), vec![("message", Some("AAABAA==".to_string()))]);
        assert_eq!(server.await.unwrap().1.as_deref(), Some("Bearer os_secret"));
    }

    #[tokio::test]
    async fn a_refused_upgrade_closes_with_its_status() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("ws://{}/api/v1/canvases/personal/ws", listener.local_addr().unwrap());
        tokio::spawn(async move {
            use tokio::io::{AsyncReadExt as _, AsyncWriteExt as _};
            let (mut tcp, _) = listener.accept().await.unwrap();
            let mut buf = [0u8; 2048];
            let _ = tcp.read(&mut buf).await;
            let _ = tcp.write_all(b"HTTP/1.1 404 Not Found\r\ncontent-length: 0\r\n\r\n").await;
        });
        let err = connect_socket(&url, "k").await.err().unwrap();
        assert_eq!(err.0, 4404);
    }
}
