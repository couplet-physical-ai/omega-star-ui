//! Pluggable tools. Everything an agent can call — session ops, settings, the page bridge
//! (`page_*`), per-page tools, Jev (`jev_*`), canvases — is a [`ToolProvider`] in one
//! [`ToolRegistry`]. The HTTP server lists and calls through the registry, and so does the
//! agent pane's own loop (no HTTP in between), so both see exactly the same tools.
//!
//! See docs/agents.md for who provides what.

use std::future::Future;
use std::pin::Pin;
use std::sync::{Arc, RwLock};

use serde_json::Value;

pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

/// Who is calling: shown on the driver pill and timeline, and used to refuse a stopped driver.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Caller {
    /// Stable per driver: the MCP session id, "agent-pane", or "jev:<run id>".
    pub id: String,
    /// What to call it on screen: the client's `clientInfo.name` ("claude-code"), "Agent", "Jev".
    pub name: String,
    pub kind: CallerKind,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CallerKind {
    /// An outside client over the MCP server.
    Mcp,
    /// The agent pane inside Omega Star.
    Pane,
    /// A Jev run (started by either of the above).
    Jev,
}

/// One tool, as listed in `tools/list`.
#[derive(Debug, Clone)]
pub struct Tool {
    pub name: String,
    pub description: String,
    /// JSON Schema for the arguments. Providers add an optional `reason` string property.
    pub input_schema: Value,
    /// True when calling it can change things (the driver ring shows; Stop refuses it).
    pub acts: bool,
}

/// What a tool answers: MCP content blocks (`{type:"text",text}` / `{type:"image",data,mimeType}`).
#[derive(Debug, Clone)]
pub struct ToolOutput {
    pub content: Vec<Value>,
    pub is_error: bool,
}

impl ToolOutput {
    pub fn text(s: impl Into<String>) -> Self {
        ToolOutput { content: vec![serde_json::json!({"type": "text", "text": s.into()})], is_error: false }
    }
    pub fn json(v: &Value) -> Self {
        Self::text(serde_json::to_string(v).unwrap_or_default())
    }
    pub fn error(s: impl Into<String>) -> Self {
        ToolOutput { is_error: true, ..Self::text(s) }
    }
    pub fn image_png(base64: String) -> Self {
        ToolOutput {
            content: vec![serde_json::json!({"type": "image", "data": base64, "mimeType": "image/png"})],
            is_error: false,
        }
    }
}

pub trait ToolProvider: Send + Sync + 'static {
    /// The tools this provider offers right now (may change: page tools come and go, Jev can be off).
    fn tools(&self) -> Vec<Tool>;
    /// Call `name` if it is one of ours; `None` means "not mine".
    fn call<'a>(&'a self, name: &'a str, args: Value, caller: &'a Caller) -> Option<BoxFuture<'a, ToolOutput>>;
}

/// Asks the window to do something to a page and waits for the answer. The desktop app
/// implements it with the `page_request` event and the `page_response` command.
pub trait PageBridge: Send + Sync + 'static {
    /// `op` is one of the page ops in docs/agents.md; `tab` targets a tab (default: the active one).
    fn request<'a>(&'a self, op: &'a str, args: Value, tab: Option<String>) -> BoxFuture<'a, Result<Value, String>>;
}

/// Every provider, in order. Later registrations win on a name clash (none expected).
#[derive(Default, Clone)]
pub struct ToolRegistry {
    providers: Arc<RwLock<Vec<Arc<dyn ToolProvider>>>>,
}

impl ToolRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn add(&self, p: Arc<dyn ToolProvider>) {
        self.providers.write().unwrap().push(p);
    }

    pub fn tools(&self) -> Vec<Tool> {
        let mut out: Vec<Tool> = Vec::new();
        for p in self.providers.read().unwrap().iter() {
            for t in p.tools() {
                out.retain(|x| x.name != t.name);
                out.push(t);
            }
        }
        out
    }

    pub async fn call(&self, name: &str, args: Value, caller: &Caller) -> ToolOutput {
        let providers: Vec<_> = self.providers.read().unwrap().iter().rev().cloned().collect();
        for p in providers {
            if let Some(f) = p.call(name, args.clone(), caller) {
                return f.await;
            }
        }
        ToolOutput::error(format!("no tool named {name}"))
    }
}
