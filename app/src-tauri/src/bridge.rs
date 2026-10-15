//! The page bridge, Rust side (docs/agents.md › The page bridge): emit `page_request`
//! `{id, op, args, tab, caller}` to the main window and wait for `page_response`
//! `{id, ok, result?, error?}`, at most 30 s (2 min for page tools, which may run a CLI).

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use omega_mcp::{BoxFuture, Caller, PageBridge};
use serde::Deserialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter};
use tokio::sync::oneshot;

pub const TIMEOUT: Duration = Duration::from_secs(30);
pub const TOOL_TIMEOUT: Duration = Duration::from_secs(120);
/// How long a request waits for the window's bridge to start (first launch).
const READY_WAIT: Duration = Duration::from_secs(15);

#[derive(Deserialize, Debug)]
pub struct PageResponse {
    pub id: String,
    pub ok: bool,
    #[serde(default)]
    pub result: Option<Value>,
    #[serde(default)]
    pub error: Option<String>,
}

type Pending = HashMap<String, oneshot::Sender<Result<Value, String>>>;

pub struct WindowBridge {
    app: AppHandle,
    pending: Mutex<Pending>,
    seq: AtomicU64,
    ready: AtomicBool,
}

impl WindowBridge {
    pub fn new(app: AppHandle) -> WindowBridge {
        WindowBridge { app, pending: Mutex::new(HashMap::new()), seq: AtomicU64::new(1), ready: AtomicBool::new(false) }
    }

    /// The window's bridge is listening (it reported its page tools).
    pub fn set_ready(&self) {
        self.ready.store(true, Ordering::SeqCst);
    }

    /// The window answered (page_response).
    pub fn respond(&self, r: PageResponse) -> bool {
        let Some(tx) = self.pending.lock().unwrap().remove(&r.id) else { return false };
        let out = if r.ok {
            Ok(r.result.unwrap_or(Value::Null))
        } else {
            Err(r.error.unwrap_or_else(|| "the page op failed".into()))
        };
        tx.send(out).is_ok()
    }

    async fn send(&self, op: &str, args: Value, tab: Option<String>, caller: Option<&Caller>) -> Result<Value, String> {
        if !self.ready.load(Ordering::SeqCst) {
            let until = tokio::time::Instant::now() + READY_WAIT;
            while !self.ready.load(Ordering::SeqCst) {
                if tokio::time::Instant::now() >= until {
                    return Err("the Omega Star window isn't ready (its page bridge didn't start); try again in a moment".into());
                }
                tokio::time::sleep(Duration::from_millis(100)).await;
            }
        }
        let id = format!("p{}", self.seq.fetch_add(1, Ordering::SeqCst));
        let (tx, rx) = oneshot::channel();
        self.pending.lock().unwrap().insert(id.clone(), tx);
        let caller = caller.map(|c| json!({ "id": c.id, "name": c.name, "kind": c.kind.as_str() }));
        let payload = json!({ "id": id, "op": op, "args": args, "tab": tab, "caller": caller });
        if let Err(e) = self.app.emit_to("main", "page_request", payload) {
            self.pending.lock().unwrap().remove(&id);
            return Err(format!("couldn't reach the window: {e}"));
        }
        let limit = if op == "tool" { TOOL_TIMEOUT } else { TIMEOUT };
        match tokio::time::timeout(limit, rx).await {
            Ok(Ok(r)) => r,
            Ok(Err(_)) => Err("the window dropped the request".into()),
            Err(_) => {
                self.pending.lock().unwrap().remove(&id);
                Err(format!("the page didn't answer {op} within {} s", limit.as_secs()))
            }
        }
    }
}

impl PageBridge for WindowBridge {
    fn request<'a>(&'a self, op: &'a str, args: Value, tab: Option<String>) -> BoxFuture<'a, Result<Value, String>> {
        Box::pin(self.send(op, args, tab, None))
    }

    fn request_as<'a>(&'a self, op: &'a str, args: Value, tab: Option<String>, caller: &'a Caller) -> BoxFuture<'a, Result<Value, String>> {
        Box::pin(self.send(op, args, tab, Some(caller)))
    }
}
