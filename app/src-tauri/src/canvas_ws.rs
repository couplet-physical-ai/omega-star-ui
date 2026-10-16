//! Canvas rooms (app/src/pages/canvas/socket.ts): relays base64 y-websocket frames between a board and
//! `{omegastar}/api/v1/canvases/{id}/ws` with the sign-in's Bearer key, so the key never reaches the window.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use base64::Engine as _;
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
/// The server's own limit (images ride inside updates as `data:` URLs).
const MAX_MESSAGE: usize = 8 << 20;
const MAX_SOCKET_ID: usize = 64;
const USER_AGENT: &str = concat!("omega-star/", env!("CARGO_PKG_VERSION"));
/// Close code for a connection that failed without a close frame.
const ABNORMAL: u16 = 1006;

enum Out {
    Frame(Vec<u8>),
    Close,
}

/// The open sockets by the window's id.
#[derive(Default)]
pub struct CanvasSockets(Mutex<HashMap<String, mpsc::UnboundedSender<Out>>>);

impl CanvasSockets {
    pub fn new() -> Arc<CanvasSockets> {
        Arc::new(CanvasSockets::default())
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

/// One `canvas_ws` event.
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

/// A canvas UUID or `personal`; nothing else reaches the URL.
pub fn valid_canvas(id: &str) -> bool {
    let uuid = id.len() == 36
        && id.char_indices().all(|(i, c)| if matches!(i, 8 | 13 | 18 | 23) { c == '-' } else { c.is_ascii_hexdigit() });
    uuid || id == "personal"
}

fn bad(what: &str) -> ConnectError {
    ConnectError::new(0, "bad_request", what.to_string(), "Open the canvas from the Canvas page.")
}

/// `wss://…/api/v1/canvases/{id}/ws` for the server in use.
pub fn ws_url(base: &str, canvas: &str) -> Result<String, ConnectError> {
    if !valid_canvas(canvas) {
        return Err(bad("that isn't a canvas id"));
    }
    let http = connect::join(base, &format!("/api/v1/canvases/{canvas}/ws"))?;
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
    if let Err(e) = app.emit("canvas_ws", ev) {
        tracing::warn!("emitting canvas_ws: {e}");
    }
}

async fn run(
    app: AppHandle,
    sockets: Arc<CanvasSockets>,
    id: String,
    url: String,
    key: String,
    rx: mpsc::UnboundedReceiver<Out>,
    tx: mpsc::UnboundedSender<Out>,
) {
    let end = match connect_socket(&url, &key).await {
        Ok(ws) => {
            emit_event(&app, Event::new(&id, "open"));
            let emit = |kind, b64| emit_event(&app, Event { b64, ..Event::new(&id, kind) });
            pump(ws, rx, emit).await
        }
        Err(end) => end,
    };
    sockets.forget(&id, &tx);
    tracing::info!("canvas socket closed: {} {}", end.0, end.1);
    emit_event(&app, Event::closed(&id, end));
}

/// Connects; the window picked `socket` and already hears its `canvas_ws` events (open, message, closed).
/// A refused upgrade closes with 4000 + the HTTP status (4401, 4403, 4404), a transport failure with 1006.
#[tauri::command]
pub async fn canvas_ws_open(
    app: AppHandle,
    core: State<'_, Arc<Core>>,
    os: State<'_, Arc<OmegaData>>,
    sockets: State<'_, Arc<CanvasSockets>>,
    socket: String,
    canvas: String,
) -> Result<(), ConnectError> {
    if socket.is_empty() || socket.len() > MAX_SOCKET_ID {
        return Err(bad("bad socket id"));
    }
    let url = ws_url(&os.server(), &canvas)?;
    let hint = "Sign in under Settings › Account, then open the canvas again.";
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

/// Frames for the server, in order (the window batches what queued during the last call); false when
/// that socket is gone or a frame isn't base64 of at most [`MAX_MESSAGE`] bytes.
#[tauri::command]
pub fn canvas_ws_send(sockets: State<'_, Arc<CanvasSockets>>, socket: String, frames: Vec<String>) -> bool {
    frames.iter().all(|b64| match base64::engine::general_purpose::STANDARD.decode(b64.as_bytes()) {
        Ok(frame) if frame.len() <= MAX_MESSAGE => sockets.send(&socket, Out::Frame(frame)),
        _ => false,
    })
}

#[tauri::command]
pub fn canvas_ws_close(sockets: State<'_, Arc<CanvasSockets>>, socket: String) {
    sockets.send(&socket, Out::Close);
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::net::TcpListener;
    use tokio_tungstenite::tungstenite::handshake::server::{Request, Response};

    const ID: &str = "0190a000-0000-7000-8000-00000000000a";

    #[test]
    fn urls_only_for_canvas_ids() {
        assert_eq!(
            ws_url("https://omegastar.exowatt.com/", ID).unwrap(),
            format!("wss://omegastar.exowatt.com/api/v1/canvases/{ID}/ws")
        );
        assert_eq!(
            ws_url("http://127.0.0.1:8080", "personal").unwrap(),
            "ws://127.0.0.1:8080/api/v1/canvases/personal/ws"
        );
        for bad in ["", "../x", &format!("{ID}/ws"), "PERSONAL", &ID.replace('-', "x")] {
            assert!(ws_url("https://omegastar.exowatt.com", bad).is_err(), "{bad}");
        }
        assert!(ws_url("ftp://x", ID).is_err());
    }

    #[test]
    fn closed_events_carry_the_code() {
        let ev = serde_json::to_value(Event::closed("s1", (4403, "revoked".into()))).unwrap();
        assert_eq!(ev, serde_json::json!({"socket": "s1", "kind": "closed", "code": 4403, "reason": "revoked"}));
        let open = serde_json::to_value(Event::new("s1", "open")).unwrap();
        assert_eq!(open, serde_json::json!({"socket": "s1", "kind": "open"}));
    }

    #[test]
    fn a_new_socket_with_the_same_id_closes_the_old_one() {
        let s = CanvasSockets::default();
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

    /// A local server: checks the Bearer header, echoes one frame, then closes with 4403.
    #[allow(clippy::result_large_err)] // tungstenite's handshake callback type, not ours
    async fn serve_once(listener: TcpListener) -> Option<String> {
        let (tcp, _) = listener.accept().await.unwrap();
        let auth = Arc::new(Mutex::new(None));
        let seen = auth.clone();
        let cb = move |req: &Request, res: Response| {
            *seen.lock().unwrap() = req.headers().get("authorization").and_then(|v| v.to_str().ok()).map(String::from);
            Ok(res)
        };
        let mut ws = tokio_tungstenite::accept_hdr_async(tcp, cb).await.unwrap();
        if let Some(Ok(m)) = ws.next().await {
            ws.send(m).await.unwrap();
        }
        let frame = tungstenite::protocol::CloseFrame { code: 4403.into(), reason: "revoked".into() };
        let _ = ws.send(Message::Close(Some(frame))).await;
        let _ = ws.next().await;
        let got = auth.lock().unwrap().clone();
        got
    }

    #[tokio::test]
    async fn relays_frames_with_the_bearer_key_and_reports_the_close() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("ws://{}/api/v1/canvases/{ID}/ws", listener.local_addr().unwrap());
        let server = tokio::spawn(serve_once(listener));
        let ws = connect_socket(&url, "os_secret").await.unwrap();
        let (tx, rx) = mpsc::unbounded_channel();
        tx.send(Out::Frame(vec![0, 0, 1, 0])).unwrap();
        let got = Arc::new(Mutex::new(Vec::new()));
        let sink = got.clone();
        let end = pump(ws, rx, move |kind, b64| sink.lock().unwrap().push((kind, b64))).await;
        assert_eq!(end, (4403, "revoked".to_string()));
        assert_eq!(*got.lock().unwrap(), vec![("message", Some("AAABAA==".to_string()))]);
        assert_eq!(server.await.unwrap().as_deref(), Some("Bearer os_secret"));
    }

    #[tokio::test]
    async fn a_refused_upgrade_closes_with_its_status() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("ws://{}/api/v1/canvases/{ID}/ws", listener.local_addr().unwrap());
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

    /// Against a running Omegastar: `OMEGASTAR_TEST_URL` and `OMEGASTAR_TEST_KEY_A` (see real.test.ts).
    #[tokio::test]
    #[ignore = "needs a running Omegastar"]
    async fn a_real_server_opens_with_sync_step_1() {
        let (Ok(base), Ok(key)) = (std::env::var("OMEGASTAR_TEST_URL"), std::env::var("OMEGASTAR_TEST_KEY_A")) else {
            return;
        };
        let mut ws = connect_socket(&ws_url(&base, "personal").unwrap(), &key).await.unwrap();
        let Some(Ok(Message::Binary(first))) = ws.next().await else { panic!("no first frame") };
        assert_eq!(&first[..2], &[0, 0], "sync step 1");
        let refused = connect_socket(&ws_url(&base, ID).unwrap(), &key).await.err().unwrap();
        assert_eq!(refused.0, 4404);
        let bad = connect_socket(&ws_url(&base, "personal").unwrap(), "os_nope").await.err().unwrap();
        assert_eq!(bad.0, 4401);
    }
}
