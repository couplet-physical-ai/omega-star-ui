//! Docs' live events: holds `GET {omegastar}/api/v1/docs/events` (Server-Sent Events; EventSource on the web)
//! with the sign-in's Bearer key, which never reaches the window, and emits each event as `docs_events`.

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use omega_core::connect::{self, ConnectError};
use omega_data::OmegaData;
use reqwest::header::{ACCEPT, CACHE_CONTROL, CONTENT_TYPE, HeaderValue};
use serde::Serialize;
use tauri::{AppHandle, Emitter, State};
use tokio::sync::oneshot;

use crate::Core;
use crate::room_ws;

const EVENT: &str = "docs_events";
const PATH: &str = "/api/v1/docs/events";
const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
const KEEPALIVE: Duration = Duration::from_secs(30);
/// An event (or a line still without its end) past this ends the stream.
const MAX_EVENT: usize = 8 << 20;
const MAX_LAST_ID: usize = 1024;
/// The close code when no HTTP status says why (connect, TLS, a dropped or unusable stream).
const TRANSPORT: u16 = 0;
const NORMAL: u16 = 1000;
const STREAM_TYPE: &str = "text/event-stream";

/// One dispatched Server-Sent Event.
#[derive(Debug, Clone, PartialEq)]
pub struct SseEvent {
    /// The `event:` field, `message` when there was none.
    pub event: String,
    /// The `data:` lines joined with `\n`.
    pub data: String,
    /// The last `id:` seen on the stream so far, if not empty.
    pub id: Option<String>,
}

/// The `text/event-stream` parser of the HTML spec: bytes in, whole events out, any chunking.
#[derive(Default)]
pub struct SseParser {
    line: Vec<u8>,
    after_cr: bool,
    started: bool,
    event: String,
    data: String,
    last_id: String,
}

impl SseParser {
    /// Feeds the next chunk: the events it completes. Lines end in `\n`, `\r\n` or `\r`.
    pub fn push(&mut self, chunk: &[u8]) -> Vec<SseEvent> {
        let mut rest = self.skip_lf_after_cr(chunk);
        let mut out = Vec::new();
        while let Some(i) = rest.iter().position(|&b| b == b'\n' || b == b'\r') {
            self.line.extend_from_slice(&rest[..i]);
            out.extend(self.end_line());
            let crlf = rest[i] == b'\r' && rest.get(i + 1) == Some(&b'\n');
            self.after_cr = rest[i] == b'\r' && i + 1 == rest.len();
            rest = &rest[i + 1 + usize::from(crlf)..];
        }
        self.line.extend_from_slice(rest);
        out
    }

    /// Bytes held for an event not yet dispatched.
    pub fn buffered(&self) -> usize {
        self.line.len() + self.data.len()
    }

    /// The `\n` of a `\r\n` split across chunks.
    fn skip_lf_after_cr<'a>(&mut self, chunk: &'a [u8]) -> &'a [u8] {
        if chunk.is_empty() {
            return chunk;
        }
        let skip = std::mem::take(&mut self.after_cr) && chunk.first() == Some(&b'\n');
        &chunk[usize::from(skip)..]
    }

    fn end_line(&mut self) -> Option<SseEvent> {
        let bytes = std::mem::take(&mut self.line);
        let text = String::from_utf8_lossy(&bytes);
        let first = !std::mem::replace(&mut self.started, true);
        let line = if first { text.strip_prefix('\u{feff}').unwrap_or(&text) } else { &text };
        if line.is_empty() {
            return self.dispatch();
        }
        self.field(line);
        None
    }

    /// One `name: value` line; comments (`:…`), `retry` and unknown names change nothing.
    fn field(&mut self, line: &str) {
        let (name, value) = match line.split_once(':') {
            Some((name, value)) => (name, value.strip_prefix(' ').unwrap_or(value)),
            None => (line, ""),
        };
        match name {
            "event" => value.clone_into(&mut self.event),
            "data" => {
                self.data.push_str(value);
                self.data.push('\n');
            }
            "id" if !value.contains('\0') => value.clone_into(&mut self.last_id),
            _ => {}
        }
    }

    /// A blank line: the event so far, unless it had no `data:` line.
    fn dispatch(&mut self) -> Option<SseEvent> {
        let event = std::mem::take(&mut self.event);
        let mut data = std::mem::take(&mut self.data);
        if data.is_empty() {
            return None;
        }
        data.pop();
        let event = if event.is_empty() { "message".to_string() } else { event };
        let id = (!self.last_id.is_empty()).then(|| self.last_id.clone());
        Some(SseEvent { event, data, id })
    }
}

struct Open {
    serial: u64,
    stop: Option<oneshot::Sender<()>>,
}

/// The open streams by the window's id.
#[derive(Default)]
pub struct DocsStreams {
    next: AtomicU64,
    open: Mutex<HashMap<String, Open>>,
}

impl DocsStreams {
    pub fn new() -> Arc<DocsStreams> {
        Arc::new(DocsStreams::default())
    }

    /// Takes `id`, stopping a stream already open under it: the new stream's serial and stop signal.
    fn put(&self, id: &str) -> (u64, oneshot::Receiver<()>) {
        let (stop, rx) = oneshot::channel();
        let serial = self.next.fetch_add(1, Ordering::Relaxed);
        let old = self.open.lock().unwrap().insert(id.to_string(), Open { serial, stop: Some(stop) });
        if let Some(stop) = old.and_then(|o| o.stop) {
            let _ = stop.send(());
        }
        (serial, rx)
    }

    /// Stops `id`'s stream (it still reports `closed`); false when there's none running.
    fn stop(&self, id: &str) -> bool {
        let stop = self.open.lock().unwrap().get_mut(id).and_then(|o| o.stop.take());
        stop.is_some_and(|s| s.send(()).is_ok())
    }

    /// The stream `serial` ended: true when it still held `id` (a newer open didn't take it).
    fn forget(&self, id: &str, serial: u64) -> bool {
        let mut g = self.open.lock().unwrap();
        let mine = g.get(id).is_some_and(|o| o.serial == serial);
        if mine {
            g.remove(id);
        }
        mine
    }
}

/// One `docs_events` event.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Event {
    stream: String,
    kind: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    event: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    data: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    code: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    reason: Option<String>,
}

impl Event {
    fn new(stream: &str, kind: &'static str) -> Event {
        Event { stream: stream.to_string(), kind, event: None, data: None, id: None, code: None, reason: None }
    }
    fn sse(stream: &str, ev: SseEvent) -> Event {
        Event { event: Some(ev.event), data: Some(ev.data), id: ev.id, ..Event::new(stream, "event") }
    }
    fn closed(stream: &str, (code, reason): (u16, String)) -> Event {
        Event { code: Some(code), reason: Some(reason), ..Event::new(stream, "closed") }
    }
}

fn bad(what: &str) -> ConnectError {
    ConnectError::new(0, "bad_request", what.to_string(), "Reopen Docs; if it keeps happening, restart Omega Star.")
}

/// No total timeout: the stream stays open as long as the server keeps it.
fn client() -> Result<reqwest::Client, ConnectError> {
    let b = reqwest::Client::builder().user_agent(room_ws::USER_AGENT).connect_timeout(CONNECT_TIMEOUT);
    b.tcp_keepalive(KEEPALIVE).build().map_err(|e| bad(&format!("the HTTP client didn't start: {e}")))
}

/// The stream's request: the Bearer key, and `Last-Event-ID` to resume after `last_id`.
fn request(
    client: &reqwest::Client,
    url: &str,
    key: &str,
    last_id: Option<&str>,
) -> Result<reqwest::RequestBuilder, ConnectError> {
    let req = client.get(url).bearer_auth(key).header(ACCEPT, STREAM_TYPE).header(CACHE_CONTROL, "no-cache");
    let Some(id) = last_id.filter(|id| !id.is_empty()) else {
        return Ok(req);
    };
    let value = HeaderValue::from_str(id).ok().filter(|_| id.len() <= MAX_LAST_ID);
    Ok(req.header("Last-Event-ID", value.ok_or_else(|| bad("that isn't an event id"))?))
}

/// The error and its causes in one line (reqwest's own Display hides the TLS cause).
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

/// Why a response isn't a stream to read: a non-2xx status (its code), or another content type (0).
fn refusal(res: &reqwest::Response) -> Option<(u16, String)> {
    let status = res.status();
    if !status.is_success() {
        return Some((status.as_u16(), format!("the server answered {status}")));
    }
    let kind = res.headers().get(CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or("");
    let stream = kind.get(..STREAM_TYPE.len()).is_some_and(|k| k.eq_ignore_ascii_case(STREAM_TYPE));
    (!stream).then(|| (TRANSPORT, format!("the server answered {kind:?}, not an event stream")))
}

async fn connect(req: reqwest::RequestBuilder) -> Result<reqwest::Response, (u16, String)> {
    let res = req.send().await.map_err(|e| (TRANSPORT, chain(&e)))?;
    refusal(&res).map_or(Ok(res), Err)
}

/// Reads events until the body ends or fails: the close code and reason.
async fn read(mut res: reqwest::Response, stream: &str, emit: &impl Fn(Event)) -> (u16, String) {
    let mut parser = SseParser::default();
    loop {
        let chunk = match res.chunk().await {
            Ok(Some(chunk)) => chunk,
            Ok(None) => return (NORMAL, "the server ended the stream".to_string()),
            Err(e) => return (TRANSPORT, chain(&e)),
        };
        parser.push(&chunk).into_iter().for_each(|ev| emit(Event::sse(stream, ev)));
        if parser.buffered() > MAX_EVENT {
            return (TRANSPORT, "an event over 8 MiB".to_string());
        }
    }
}

async fn follow(req: reqwest::RequestBuilder, stream: &str, emit: &impl Fn(Event)) -> (u16, String) {
    match connect(req).await {
        Ok(res) => {
            emit(Event::new(stream, "open"));
            read(res, stream, emit).await
        }
        Err(end) => end,
    }
}

/// Follows the stream until it ends or the window stops it; one replaced by a newer open of the same
/// id ends without a word.
async fn run(
    streams: Arc<DocsStreams>,
    stream: String,
    serial: u64,
    req: reqwest::RequestBuilder,
    stop: oneshot::Receiver<()>,
    emit: impl Fn(Event),
) {
    let end = tokio::select! {
        end = follow(req, &stream, &emit) => end,
        _ = stop => (NORMAL, "closed".to_string()),
    };
    if streams.forget(&stream, serial) {
        tracing::info!("docs events closed: {} {}", end.0, end.1);
        emit(Event::closed(&stream, end));
    }
}

fn emit_event(app: &AppHandle, ev: Event) {
    if let Err(e) = app.emit(EVENT, ev) {
        tracing::warn!("emitting {EVENT}: {e}");
    }
}

/// Opens the stream; the window picked `stream` and already hears its `docs_events` (open, event, closed).
/// `last_id` resumes after that event. A refusal closes with the HTTP status, a transport failure with 0.
#[tauri::command]
pub async fn docs_events_open(
    app: AppHandle,
    core: State<'_, Arc<Core>>,
    os: State<'_, Arc<OmegaData>>,
    streams: State<'_, Arc<DocsStreams>>,
    stream: String,
    last_id: Option<String>,
) -> Result<(), ConnectError> {
    if !room_ws::valid_id(&stream) {
        return Err(bad("bad stream id"));
    }
    let url = connect::join(&os.server(), PATH)?;
    let key = room_ws::signed_in_key(&core, "Sign in under Settings › Account, then open Docs again.")?;
    let req = request(&client()?, &url, &key, last_id.as_deref())?;
    let (serial, stop) = streams.put(&stream);
    let streams = streams.inner().clone();
    tauri::async_runtime::spawn(run(streams, stream, serial, req, stop, move |ev| emit_event(&app, ev)));
    Ok(())
}

/// Stops the stream: it reports `closed` with 1000 unless a newer open took its id.
#[tauri::command]
pub fn docs_events_close(streams: State<'_, Arc<DocsStreams>>, stream: String) {
    streams.stop(&stream);
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use tokio::io::{AsyncReadExt as _, AsyncWriteExt as _};
    use tokio::net::{TcpListener, TcpStream};

    const OK_HEAD: &[u8] = b"HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ncache-control: no-cache\r\n\r\n";
    /// A BOM, a comment, `retry`, CRLF, CR and LF line ends, a value's one leading space, a bare `id`
    /// and `data`, an event without data and a two-byte character.
    const STREAM: &[u8] =
        b"\xEF\xBB\xBF: hello\r\nretry: 3000\r\nid: 1\r\nevent: tree\r\ndata: {\"space\":\"ENG\"}\r\n\r\n\
data: one\rdata: two\r\rdata:  sp\n\nid\ndata\n\nevent: ping\n\ndata: caf\xC3\xA9\n\n";

    fn ev(event: &str, data: &str, id: Option<&str>) -> SseEvent {
        SseEvent { event: event.into(), data: data.into(), id: id.map(String::from) }
    }

    fn parse(chunks: &[&[u8]]) -> Vec<SseEvent> {
        let mut p = SseParser::default();
        chunks.iter().flat_map(|c| p.push(c)).collect()
    }

    #[test]
    fn dispatches_on_blank_lines_with_type_data_and_id() {
        assert_eq!(parse(&[b"data: hello\n\n"]), [ev("message", "hello", None)]);
        let got = parse(&[b"id: 7\nevent: tree\ndata: a\ndata: b\n\ndata: c\n\n"]);
        assert_eq!(got, [ev("tree", "a\nb", Some("7")), ev("message", "c", Some("7"))]);
    }

    #[test]
    fn every_line_end_and_any_chunking_give_the_same_events() {
        let want = [
            ev("tree", "{\"space\":\"ENG\"}", Some("1")),
            ev("message", "one\ntwo", Some("1")),
            ev("message", " sp", Some("1")),
            ev("message", "", None),
            ev("message", "café", None),
        ];
        assert_eq!(parse(&[STREAM]), want);
        let bytes: Vec<&[u8]> = STREAM.chunks(1).collect();
        assert_eq!(parse(&bytes), want);
        for at in 0..=STREAM.len() {
            let (a, b) = STREAM.split_at(at);
            assert_eq!(parse(&[a, b]), want, "split at {at}");
        }
    }

    #[test]
    fn a_crlf_split_across_chunks_is_one_line_end() {
        assert_eq!(parse(&[b"data: a\r", b"", b"\ndata: b\r\n\r\n"]), [ev("message", "a\nb", None)]);
        assert_eq!(parse(&[b"data: a\r", b"\rdata: b\n\n"]), [ev("message", "a", None), ev("message", "b", None)]);
    }

    #[test]
    fn comments_retry_unknown_fields_and_dataless_events_dispatch_nothing() {
        assert!(
            parse(&[b": keepalive\n\n", b"retry: 1000\n\n", b"event: ping\n\n", b"foo: bar\n\n", b"\n\n"]).is_empty()
        );
        assert_eq!(parse(&[b"event: ping\n\ndata: x\n\n"]), [ev("message", "x", None)], "the type resets");
        assert_eq!(parse(&[b":c\ndata:x\nretry: 5\nDATA: no\ndata: y\n\n"]), [ev("message", "x\ny", None)]);
    }

    #[test]
    fn ids_persist_reset_and_skip_nul() {
        let got = parse(&[b"id: 1\ndata: a\n\ndata: b\n\nid: x\0y\ndata: c\n\nid:\ndata: d\n\n"]);
        let want = [ev("message", "a", Some("1")), ev("message", "b", Some("1")), ev("message", "c", Some("1"))];
        assert_eq!(got[..3], want);
        assert_eq!(got[3], ev("message", "d", None));
    }

    #[test]
    fn an_unfinished_event_is_held_not_dispatched() {
        let mut p = SseParser::default();
        assert!(p.push(b"data: partial\ndata: more").is_empty());
        assert_eq!(p.buffered(), "partial\n".len() + "data: more".len());
        assert_eq!(p.push(b"\n\n"), [ev("message", "partial\nmore", None)]);
        assert_eq!(p.buffered(), 0);
    }

    #[test]
    fn bad_utf8_is_replaced_and_a_bom_only_counts_first() {
        assert_eq!(parse(&[b"data: \xFF\n\n"]), [ev("message", "\u{FFFD}", None)]);
        let got = parse(&[b"\xEF\xBB", b"\xBFdata: a\n\ndata: \xEF\xBB\xBFb\n\n"]);
        assert_eq!(got, [ev("message", "a", None), ev("message", "\u{feff}b", None)]);
    }

    #[test]
    fn events_serialize_for_the_window() {
        assert_eq!(serde_json::to_value(Event::new("s1", "open")).unwrap(), json!({"stream": "s1", "kind": "open"}));
        let e = serde_json::to_value(Event::sse("s1", ev("tree", "{}", Some("9")))).unwrap();
        assert_eq!(e, json!({"stream": "s1", "kind": "event", "event": "tree", "data": "{}", "id": "9"}));
        let closed = serde_json::to_value(Event::closed("s1", (401, "refused".into()))).unwrap();
        assert_eq!(closed, json!({"stream": "s1", "kind": "closed", "code": 401, "reason": "refused"}));
    }

    #[test]
    fn a_new_stream_with_the_same_id_stops_the_old_one() {
        let s = DocsStreams::default();
        let (a, mut ra) = s.put("x");
        let (b, mut rb) = s.put("x");
        assert!(ra.try_recv().is_ok(), "the old one is told to stop");
        assert!(!s.forget("x", a), "and ends without a word");
        assert!(rb.try_recv().is_err());
        assert!(s.stop("x") && rb.try_recv().is_ok());
        assert!(!s.stop("x"), "once");
        assert!(s.forget("x", b));
        assert!(!s.stop("x"));
    }

    #[test]
    fn last_ids_must_be_header_values() {
        let c = client().unwrap();
        let url = "http://127.0.0.1:9/api/v1/docs/events";
        assert!(request(&c, url, "k", Some("bad\nid")).is_err());
        assert!(request(&c, url, "k", Some(&"9".repeat(MAX_LAST_ID + 1))).is_err());
        assert!(request(&c, url, "k", Some("0190a000-0000-7000-8000-00000000000a")).is_ok());
        assert!(request(&c, url, "k", Some("")).is_ok() && request(&c, url, "k", None).is_ok());
    }

    async fn read_head(tcp: &mut TcpStream) -> String {
        let mut head = Vec::new();
        let mut buf = [0u8; 1024];
        while !head.windows(4).any(|w| w == b"\r\n\r\n") {
            let n = tcp.read(&mut buf).await.unwrap();
            if n == 0 {
                break;
            }
            head.extend_from_slice(&buf[..n]);
        }
        String::from_utf8_lossy(&head).into_owned()
    }

    fn header<'a>(head: &'a str, name: &str) -> Option<&'a str> {
        let mut fields = head.lines().filter_map(|l| l.split_once(':'));
        fields.find(|(n, _)| n.eq_ignore_ascii_case(name)).map(|(_, v)| v.trim())
    }

    /// One raw HTTP/1.1 exchange: writes `parts` one at a time, then holds on until the client hangs up
    /// when asked. The request head it read.
    async fn serve(listener: &TcpListener, parts: &[&[u8]], hold: bool) -> String {
        let (mut tcp, _) = listener.accept().await.unwrap();
        let head = read_head(&mut tcp).await;
        for part in parts {
            tcp.write_all(part).await.unwrap();
            tcp.flush().await.unwrap();
            tokio::time::sleep(Duration::from_millis(30)).await;
        }
        if hold {
            let _ = tcp.read(&mut [0u8; 64]).await;
        }
        head
    }

    type Seen = Arc<Mutex<Vec<Event>>>;

    async fn listen() -> (TcpListener, String) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = connect::join(&format!("http://{}", listener.local_addr().unwrap()), PATH).unwrap();
        (listener, url)
    }

    fn start(
        streams: &Arc<DocsStreams>,
        id: &str,
        url: &str,
        last_id: Option<&str>,
    ) -> (tokio::task::JoinHandle<()>, Seen) {
        let req = request(&client().unwrap(), url, "os_secret", last_id).unwrap();
        let (serial, stop) = streams.put(id);
        let seen = Seen::default();
        let sink = seen.clone();
        let emit = move |ev| sink.lock().unwrap().push(ev);
        (tokio::spawn(run(streams.clone(), id.to_string(), serial, req, stop, emit)), seen)
    }

    async fn within<T>(f: impl std::future::Future<Output = T>) -> T {
        tokio::time::timeout(Duration::from_secs(10), f).await.expect("within 10 s")
    }

    async fn wait_for(seen: &Seen, n: usize) {
        within(async {
            while seen.lock().unwrap().len() < n {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await;
    }

    #[tokio::test]
    async fn relays_a_stream_sent_in_two_chunks_with_the_bearer_key() {
        let (listener, url) = listen().await;
        let body: [&[u8]; 3] =
            [OK_HEAD, b": hi\n\nid: 7\nevent: tree\ndata: {\"space\":", b"\"ENG\"}\n\ndata: a\r\ndata: b\r\n\r\n"];
        let server = tokio::spawn(async move { serve(&listener, &body, false).await });
        let streams = DocsStreams::new();
        let (task, seen) = start(&streams, "s1", &url, Some("6"));
        within(task).await.unwrap();
        let head = server.await.unwrap();
        assert!(head.starts_with("GET /api/v1/docs/events HTTP/1.1\r\n"));
        assert_eq!(header(&head, "authorization"), Some("Bearer os_secret"));
        assert_eq!(header(&head, "accept"), Some("text/event-stream"));
        assert_eq!(header(&head, "last-event-id"), Some("6"));
        assert_eq!(header(&head, "user-agent"), Some(room_ws::USER_AGENT));
        let want = vec![
            Event::new("s1", "open"),
            Event::sse("s1", ev("tree", "{\"space\":\"ENG\"}", Some("7"))),
            Event::sse("s1", ev("message", "a\nb", Some("7"))),
            Event::closed("s1", (NORMAL, "the server ended the stream".into())),
        ];
        assert_eq!(*seen.lock().unwrap(), want);
        assert!(!streams.stop("s1"), "an ended stream lets its id go");
    }

    #[tokio::test]
    async fn a_refusal_closes_with_its_status_and_never_opens() {
        let cases: [(&[u8], u16); 2] = [
            (b"HTTP/1.1 401 Unauthorized\r\ncontent-length: 0\r\n\r\n", 401),
            (b"HTTP/1.1 200 OK\r\ncontent-type: text/html\r\ncontent-length: 2\r\n\r\nhi", TRANSPORT),
        ];
        for (response, code) in cases {
            let (listener, url) = listen().await;
            let server = tokio::spawn(async move { serve(&listener, &[response], false).await });
            let (task, seen) = start(&DocsStreams::new(), "s1", &url, None);
            within(task).await.unwrap();
            assert_eq!(header(&server.await.unwrap(), "last-event-id"), None);
            let got = seen.lock().unwrap().clone();
            assert_eq!(got.len(), 1, "{got:?}");
            assert_eq!((got[0].kind, got[0].code), ("closed", Some(code)));
        }
    }

    #[tokio::test]
    async fn closing_stops_the_stream_and_a_newer_open_takes_the_id_quietly() {
        let (listener, url) = listen().await;
        let server = tokio::spawn(async move {
            serve(&listener, &[OK_HEAD, b"data: a\n\n"], true).await;
            serve(&listener, &[OK_HEAD], true).await
        });
        let streams = DocsStreams::new();
        let (first, seen_first) = start(&streams, "s1", &url, None);
        wait_for(&seen_first, 2).await;
        let (second, seen_second) = start(&streams, "s1", &url, None);
        within(first).await.unwrap();
        assert_eq!(seen_first.lock().unwrap().len(), 2, "replaced: no closed event");
        wait_for(&seen_second, 1).await;
        assert!(streams.stop("s1"));
        within(second).await.unwrap();
        let closed = Event::closed("s1", (NORMAL, "closed".into()));
        assert_eq!(*seen_second.lock().unwrap(), vec![Event::new("s1", "open"), closed]);
        within(server).await.unwrap();
    }
}
