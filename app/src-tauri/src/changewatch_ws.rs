//! ChangeWatch's live feed: relays text frames between the window and `{omegastar}/api/v1/changewatch/ws`
//! with the sign-in's Bearer key (never in the window). One socket per tab; the window resumes by seq.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use futures_util::{SinkExt as _, StreamExt as _};
use omega_core::connect::{self, ConnectError, Service};
use omega_data::OmegaData;
use serde::Serialize;
use tauri::{AppHandle, Emitter, State};
use tokio::sync::mpsc;
use tokio_tungstenite::tungstenite::{
    self, Message, client::IntoClientRequest as _, http::HeaderValue, protocol::WebSocketConfig,
};

use crate::Core;

const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
/// A backfill page of 500 changes with their diffs stays well under this.
const MAX_MESSAGE: usize = 4 << 20;
/// The window only sends subscribe frames.
const MAX_OUT: usize = 64 << 10;
const MAX_SOCKET_ID: usize = 64;
const USER_AGENT: &str = concat!("omega-star/", env!("CARGO_PKG_VERSION"));
/// Close code for a connection that failed without a close frame.
const ABNORMAL: u16 = 1006;
const EVENT: &str = "changewatch_ws";

enum Out {
    Frame(String),
    Close,
}

/// The open sockets by the window's id.
#[derive(Default)]
pub struct ChangeWatchSockets(Mutex<HashMap<String, mpsc::UnboundedSender<Out>>>);

impl ChangeWatchSockets {
    pub fn new() -> Arc<ChangeWatchSockets> {
        Arc::new(ChangeWatchSockets::default())
    }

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

/// One `changewatch_ws` event.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Event {
    socket: String,
    kind: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    code: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    reason: Option<String>,
}

impl Event {
    fn new(socket: &str, kind: &'static str) -> Event {
        Event { socket: socket.to_string(), kind, text: None, code: None, reason: None }
    }
    fn closed(socket: &str, (code, reason): (u16, String)) -> Event {
        Event { code: Some(code), reason: Some(reason), ..Event::new(socket, "closed") }
    }
}

fn bad(what: &str) -> ConnectError {
    ConnectError::new(0, "bad_request", what.to_string(), "Reopen the ChangeWatch tab.")
}

/// `wss://…/api/v1/changewatch/ws` for the server in use.
pub fn ws_url(base: &str) -> Result<String, ConnectError> {
    let http = connect::join(base, "/api/v1/changewatch/ws")?;
    let ws = match http.split_once("://") {
        Some(("https", rest)) => format!("wss://{rest}"),
        Some((_, rest)) => format!("ws://{rest}"),
        None => http,
    };
    Ok(ws)
}

type Socket = tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;

/// The close code for a failed connect: a refused upgrade says why (4000 + HTTP status).
fn refused(e: &tungstenite::Error) -> (u16, String) {
    match e {
        tungstenite::Error::Http(r) => {
            (4000 + r.status().as_u16().min(999), format!("the server answered {}", r.status()))
        }
        other => (ABNORMAL, other.to_string()),
    }
}

async fn connect_socket(url: &str, key: &str) -> Result<Socket, (u16, String)> {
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

/// What the window sent: a close (or the window gone) ends the pump with a normal close.
async fn outgoing(
    sink: &mut futures_util::stream::SplitSink<Socket, Message>,
    out: Option<Out>,
) -> Option<(u16, String)> {
    match out {
        Some(Out::Frame(t)) => sink.send(Message::Text(t.into())).await.err().map(|e| (ABNORMAL, e.to_string())),
        Some(Out::Close) | None => {
            let _ = sink.send(Message::Close(None)).await;
            Some((1000, "closed".to_string()))
        }
    }
}

/// What the server sent: text frames go to the window; a close or an error ends the pump.
fn incoming(
    msg: Option<Result<Message, tungstenite::Error>>,
    emit: &impl Fn(&'static str, Option<String>),
) -> Option<(u16, String)> {
    match msg {
        Some(Ok(Message::Text(t))) => {
            emit("message", Some(t.to_string()));
            None
        }
        Some(Ok(Message::Binary(b))) => {
            emit("message", Some(String::from_utf8_lossy(&b).into_owned()));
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
async fn pump(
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

fn emit_event(app: &AppHandle, ev: Event) {
    if let Err(e) = app.emit(EVENT, ev) {
        tracing::warn!("emitting {EVENT}: {e}");
    }
}

async fn run(
    app: AppHandle,
    sockets: Arc<ChangeWatchSockets>,
    id: String,
    url: String,
    key: String,
    rx: mpsc::UnboundedReceiver<Out>,
    tx: mpsc::UnboundedSender<Out>,
) {
    let end = match connect_socket(&url, &key).await {
        Ok(ws) => {
            emit_event(&app, Event::new(&id, "open"));
            let emit = |kind, text| emit_event(&app, Event { text, ..Event::new(&id, kind) });
            pump(ws, rx, emit).await
        }
        Err(end) => end,
    };
    sockets.forget(&id, &tx);
    tracing::info!("changewatch socket closed: {} {}", end.0, end.1);
    emit_event(&app, Event::closed(&id, end));
}

/// Connects `socket` (the window already hears its events). A refused upgrade closes with 4000 + the
/// HTTP status (4401, 4403, 4404), a transport failure with 1006.
#[tauri::command]
pub async fn changewatch_ws_open(
    app: AppHandle,
    core: State<'_, Arc<Core>>,
    os: State<'_, Arc<OmegaData>>,
    sockets: State<'_, Arc<ChangeWatchSockets>>,
    socket: String,
) -> Result<(), ConnectError> {
    if socket.is_empty() || socket.len() > MAX_SOCKET_ID {
        return Err(bad("bad socket id"));
    }
    let url = ws_url(&os.server())?;
    let hint = "Sign in under Settings › Account; ChangeWatch reconnects by itself.";
    let key = core.omegastar_credential().ok_or_else(|| {
        ConnectError::new(
            0,
            "not_configured",
            format!("{} isn't set up: nobody is signed in", Service::Omegastar.name()),
            hint,
        )
    })?;
    let (tx, rx) = mpsc::unbounded_channel();
    sockets.put(&socket, tx.clone());
    tauri::async_runtime::spawn(run(app, sockets.inner().clone(), socket, url, key, rx, tx));
    Ok(())
}

/// Text frames for the server, in order (the window batches what queued during the last call); false
/// when that socket is gone or a frame is over [`MAX_OUT`] bytes.
#[tauri::command]
pub fn changewatch_ws_send(sockets: State<'_, Arc<ChangeWatchSockets>>, socket: String, frames: Vec<String>) -> bool {
    frames.into_iter().all(|t| t.len() <= MAX_OUT && sockets.send(&socket, Out::Frame(t)))
}

#[tauri::command]
pub fn changewatch_ws_close(sockets: State<'_, Arc<ChangeWatchSockets>>, socket: String) {
    sockets.send(&socket, Out::Close);
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::net::TcpListener;
    use tokio_tungstenite::tungstenite::handshake::server::{Request, Response};

    #[test]
    fn the_url_follows_the_server() {
        assert_eq!(ws_url("https://omegastar.exowatt.com/").unwrap(), "wss://omegastar.exowatt.com/api/v1/changewatch/ws");
        assert_eq!(ws_url("http://127.0.0.1:8080").unwrap(), "ws://127.0.0.1:8080/api/v1/changewatch/ws");
        assert!(ws_url("ftp://x").is_err());
    }

    #[test]
    fn events_carry_text_and_close_codes() {
        let ev = serde_json::to_value(Event::closed("s1", (4401, "signed out".into()))).unwrap();
        assert_eq!(ev, serde_json::json!({"socket": "s1", "kind": "closed", "code": 4401, "reason": "signed out"}));
        let msg = Event { text: Some("{\"type\":\"ping\"}".into()), ..Event::new("s1", "message") };
        assert_eq!(
            serde_json::to_value(msg).unwrap(),
            serde_json::json!({"socket": "s1", "kind": "message", "text": "{\"type\":\"ping\"}"})
        );
    }

    #[test]
    fn a_new_socket_with_the_same_id_closes_the_old_one() {
        let s = ChangeWatchSockets::default();
        let (a, mut ra) = mpsc::unbounded_channel();
        let (b, _rb) = mpsc::unbounded_channel();
        s.put("x", a.clone());
        s.put("x", b.clone());
        assert!(matches!(ra.try_recv(), Ok(Out::Close)));
        s.forget("x", &a);
        assert!(s.send("x", Out::Frame("{}".into())), "the newer socket stays");
        s.forget("x", &b);
        assert!(!s.send("x", Out::Frame("{}".into())));
    }

    /// A local server: checks the Bearer header, answers the subscribe with hello, then closes with 4403.
    #[allow(clippy::result_large_err)] // tungstenite's handshake callback type, not ours
    async fn serve_once(listener: TcpListener) -> (Option<String>, Option<String>) {
        let (tcp, _) = listener.accept().await.unwrap();
        let auth = Arc::new(Mutex::new(None));
        let seen = auth.clone();
        let cb = move |req: &Request, res: Response| {
            *seen.lock().unwrap() = req.headers().get("authorization").and_then(|v| v.to_str().ok()).map(String::from);
            Ok(res)
        };
        let mut ws = tokio_tungstenite::accept_hdr_async(tcp, cb).await.unwrap();
        let sub = match ws.next().await {
            Some(Ok(Message::Text(t))) => Some(t.to_string()),
            _ => None,
        };
        ws.send(Message::Text("{\"type\":\"hello\",\"head\":42}".into())).await.unwrap();
        let frame = tungstenite::protocol::CloseFrame { code: 4403.into(), reason: "revoked".into() };
        let _ = ws.send(Message::Close(Some(frame))).await;
        let _ = ws.next().await;
        let got = auth.lock().unwrap().clone();
        (got, sub)
    }

    #[tokio::test]
    async fn relays_text_frames_with_the_bearer_key_and_reports_the_close() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("ws://{}/api/v1/changewatch/ws", listener.local_addr().unwrap());
        let server = tokio::spawn(serve_once(listener));
        let ws = connect_socket(&url, "os_secret").await.unwrap();
        let (tx, rx) = mpsc::unbounded_channel();
        let sub = "{\"type\":\"subscribe\",\"after\":7}";
        tx.send(Out::Frame(sub.into())).unwrap();
        let got = Arc::new(Mutex::new(Vec::new()));
        let sink = got.clone();
        let end = pump(ws, rx, move |kind, text| sink.lock().unwrap().push((kind, text))).await;
        assert_eq!(end, (4403, "revoked".to_string()));
        assert_eq!(*got.lock().unwrap(), vec![("message", Some("{\"type\":\"hello\",\"head\":42}".to_string()))]);
        let (auth, seen) = server.await.unwrap();
        assert_eq!(auth.as_deref(), Some("Bearer os_secret"));
        assert_eq!(seen.as_deref(), Some(sub));
    }

    #[tokio::test]
    async fn a_refused_upgrade_closes_with_its_status() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("ws://{}/api/v1/changewatch/ws", listener.local_addr().unwrap());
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
