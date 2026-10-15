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

/// The `reason` property every tool takes.
pub fn reason_property() -> Value {
    serde_json::json!({
        "type": "string",
        "description": "One short sentence: what you are doing and why. Shown to the person on the driver card; never acted on.",
    })
}

/// `schema` with an optional `reason` string added to its properties (if it isn't there).
pub fn with_reason(mut schema: Value) -> Value {
    if !schema.is_object() {
        schema = serde_json::json!({ "type": "object" });
    }
    let o = schema.as_object_mut().expect("an object");
    o.entry("type").or_insert_with(|| "object".into());
    let props = o.entry("properties").or_insert_with(|| serde_json::json!({}));
    if let Some(p) = props.as_object_mut() {
        p.entry("reason").or_insert_with(reason_property);
    }
    schema
}

impl Tool {
    /// A tool with an object schema of `properties` (plus `reason`), `required`, and no other keys.
    pub fn new(name: impl Into<String>, description: impl Into<String>, properties: Value, required: &[&str], acts: bool) -> Tool {
        let schema = serde_json::json!({
            "type": "object",
            "properties": properties,
            "required": required,
            "additionalProperties": false,
        });
        Tool { name: name.into(), description: description.into(), input_schema: with_reason(schema), acts }
    }

    /// As listed in `tools/list` (with MCP annotations: read-only tools say so).
    pub fn to_json(&self) -> Value {
        serde_json::json!({
            "name": self.name,
            "description": self.description,
            "inputSchema": self.input_schema,
            "annotations": { "readOnlyHint": !self.acts },
        })
    }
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

    /// The `tools/call` result: `{content, isError?}`.
    pub fn to_result(&self) -> Value {
        let mut v = serde_json::json!({ "content": self.content });
        if self.is_error {
            v["isError"] = true.into();
        }
        v
    }

    /// The text of the first text block (for logs and driver steps).
    pub fn first_text(&self) -> Option<&str> {
        self.content.iter().find_map(|c| c.get("text").and_then(Value::as_str))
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

    /// The same, saying who asks (the window passes it to page tools, e.g. for a canvas's
    /// author). Defaults to [`PageBridge::request`].
    fn request_as<'a>(
        &'a self,
        op: &'a str,
        args: Value,
        tab: Option<String>,
        caller: &'a Caller,
    ) -> BoxFuture<'a, Result<Value, String>> {
        let _ = caller;
        self.request(op, args, tab)
    }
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
        match self.try_call(name, args, caller).await {
            Some(out) => out,
            None => ToolOutput::error(format!("no tool named {name}")),
        }
    }

    /// Like [`ToolRegistry::call`], but `None` when no provider has the tool.
    pub async fn try_call(&self, name: &str, args: Value, caller: &Caller) -> Option<ToolOutput> {
        let providers: Vec<_> = self.providers.read().unwrap().iter().rev().cloned().collect();
        for p in providers {
            if let Some(f) = p.call(name, args.clone(), caller) {
                return Some(f.await);
            }
        }
        None
    }

    /// The listed tool called `name`, if any.
    pub fn tool(&self, name: &str) -> Option<Tool> {
        let providers: Vec<_> = self.providers.read().unwrap().iter().rev().cloned().collect();
        providers.iter().find_map(|p| p.tools().into_iter().find(|t| t.name == name))
    }
}

impl Caller {
    pub fn new(id: impl Into<String>, name: impl Into<String>, kind: CallerKind) -> Caller {
        Caller { id: id.into(), name: name.into(), kind }
    }
}

impl CallerKind {
    pub fn as_str(self) -> &'static str {
        match self {
            CallerKind::Mcp => "mcp",
            CallerKind::Pane => "pane",
            CallerKind::Jev => "jev",
        }
    }
}
