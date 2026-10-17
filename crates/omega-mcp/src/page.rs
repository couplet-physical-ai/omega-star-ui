//! The page in front, over a [`PageBridge`]: `page_snapshot`, `page_text`, `page_click`,
//! `page_type`, `page_press_key`, `page_scroll`, `page_select_option`, `page_screenshot`,
//! `page_wait_for` ([`PageBridgeProvider`]); and the tools each page kind registers from the
//! window (`sheet_read`, `orders_create`, …), forwarded as op "tool" ([`PageToolsProvider`]),
//! plus `page_tools` (what the pages offer).

use std::sync::{Arc, RwLock};

use serde_json::{json, Map, Value};

use crate::provider::{with_reason, BoxFuture, Caller, PageBridge, Tool, ToolOutput, ToolProvider};

fn tab_prop() -> Value {
    json!({ "type": "string", "description": "A tab id (t-…) from omega_session. Default: the tab in front. A tab that isn't shown is brought to the front first." })
}
fn target_props() -> [(&'static str, Value); 3] {
    [
        ("ref", json!({ "type": "string", "description": "An element ref from the last page_snapshot, e.g. \"e12\"." })),
        ("selector", json!({ "type": "string", "description": "A CSS selector inside the page (when there's no ref)." })),
        ("element", json!({ "type": "string", "description": "What the element is, in words (shown to the person), e.g. \"New request button\"." })),
    ]
}

fn props(extra: Value, target: bool) -> Value {
    let mut m = Map::new();
    m.insert("tab".into(), tab_prop());
    if target {
        for (k, v) in target_props() {
            m.insert(k.into(), v);
        }
    }
    if let Value::Object(e) = extra {
        m.extend(e);
    }
    Value::Object(m)
}

struct Def {
    name: &'static str,
    op: &'static str,
    description: &'static str,
    properties: Value,
    required: &'static [&'static str],
    acts: bool,
}

fn defs() -> Vec<Def> {
    vec![
        Def {
            name: "page_snapshot",
            op: "snapshot",
            description: "Read the page in a tab as an accessibility tree (Playwright-style YAML: roles, names, values, states) with refs (e12) for the controls you can click or type into. Read with this before acting; refs stay valid until the next snapshot. Prefer a page tool (page_tools) when one does what you want.",
            properties: props(json!({ "selector": { "type": "string", "description": "Only the part of the page under this CSS selector." } }), false),
            required: &[],
            acts: false,
        },
        Def {
            name: "page_text",
            op: "text",
            description: "The visible text of the page in a tab (or of the part under selector).",
            properties: props(json!({ "selector": { "type": "string", "description": "Only the text under this CSS selector." } }), false),
            required: &[],
            acts: false,
        },
        Def {
            name: "page_click",
            op: "click",
            description: "Click an element of the page (by ref from page_snapshot, or selector) with real pointer and mouse events. Pass element: what you're clicking, in words.",
            properties: props(
                json!({
                    "doubleClick": { "type": "boolean" },
                    "button": { "type": "string", "enum": ["left", "right", "middle"] },
                    "modifiers": { "type": "array", "items": { "type": "string", "enum": ["Alt", "Control", "Meta", "Shift"] } },
                }),
                true,
            ),
            required: &[],
            acts: true,
        },
        Def {
            name: "page_type",
            op: "type",
            description: "Type into a field of the page (input, textarea, contenteditable) by ref or selector; replaces what's there unless clear: false. submit: true presses Enter after.",
            properties: props(
                json!({
                    "text": { "type": "string" },
                    "submit": { "type": "boolean", "description": "Press Enter after typing." },
                    "slowly": { "type": "boolean", "description": "Key events per character (for fields that react to keys)." },
                    "clear": { "type": "boolean", "description": "Replace the current value (default true)." },
                }),
                true,
            ),
            required: &["text"],
            acts: true,
        },
        Def {
            name: "page_press_key",
            op: "press",
            description: "Press a key in the page: \"Enter\", \"Escape\", \"Tab\", \"ArrowDown\", \"a\", or a chord like \"Control+a\". Goes to the element (ref/selector) or whatever has focus in the page.",
            properties: props(json!({ "key": { "type": "string" } }), true),
            required: &["key"],
            acts: true,
        },
        Def {
            name: "page_scroll",
            op: "scroll",
            description: "Scroll the page (its main scrolling area, or the element) by dx/dy pixels or to the top/bottom; a ref alone scrolls it into view.",
            properties: props(
                json!({
                    "dx": { "type": "number" },
                    "dy": { "type": "number" },
                    "to": { "type": "string", "enum": ["top", "bottom"] },
                }),
                true,
            ),
            required: &[],
            acts: true,
        },
        Def {
            name: "page_select_option",
            op: "select",
            description: "Choose options in a select (or listbox/combobox) by value or label.",
            properties: props(json!({ "values": { "type": "array", "items": { "type": "string" } } }), true),
            required: &["values"],
            acts: true,
        },
        Def {
            name: "page_screenshot",
            op: "screenshot",
            description: "A PNG of the page in a tab (3D views included), or of the part under selector.",
            properties: props(
                json!({
                    "selector": { "type": "string" },
                    "scale": { "type": "number", "description": "Pixel ratio (default 1)." },
                }),
                false,
            ),
            required: &[],
            acts: false,
        },
        Def {
            name: "omega_commands",
            op: "commands",
            description: "The shell's commands you can run with omega_command_run: open Settings, the one field or ⌘K, and every feature command (the agent pane, the driver timeline, a new chat, …), with their shortcuts; also which side panel is open.",
            properties: json!({}),
            required: &[],
            acts: false,
        },
        Def {
            name: "omega_command_run",
            op: "command",
            description: "Run a shell command by id from omega_commands (e.g. agent.pane toggles the agent pane, shell.settings opens Settings; \"escape\" closes a dialog). For tabs, spaces, splits and layout use the omega_* session tools instead.",
            properties: json!({ "id": { "type": "string" } }),
            required: &["id"],
            acts: true,
        },
        Def {
            name: "omega_open_link",
            op: "open_link",
            description: "Open one of our links as a click on it would (a link in Slack or mail, a copied ⌘⇧C link, the omegastar:// scheme): omegastar://open/{type}/{id} or <server>/e/{type}/{id} (also <server>/app/e/{type}/{id}) shows that Omegastar record (os.entity) in the active space; omegastar://page/{kind}?… or <server>/app/p/{kind}?space={space}&… opens that page with its view; omegastar://canvas/{id} or <server>/c/{id} a canvas; omegastar://canvas/join/{token} (or <server>/c/join/{token}) a canvas share link to join. An open tab of it is shown instead of a second one. Returns {opened, tab, created}. Websites: omega_web_open.",
            properties: json!({ "url": { "type": "string", "description": "The link, e.g. omegastar://open/part/0190…" } }),
            required: &["url"],
            acts: true,
        },
        Def {
            name: "omega_connection_test",
            op: "connection_test",
            description: "Settings › Connections › Test: ask Omegastar (GET /api/v1/sites?limit=1, as the signed-in person) or the site EMS (a fresh sign-in, then its enrollment capabilities) whether it answers. Returns {target, ok, ms, emsSiteId?, contracts?} or {ok: false, status, error, hint}. Set the addresses with omega_settings_set (omegastar.url, siteEms.*) and the site secrets with omega_secret_set.",
            properties: json!({ "target": { "type": "string", "enum": ["omegastar", "siteEms"] } }),
            required: &["target"],
            acts: false,
        },
        Def {
            name: "page_wait_for",
            op: "wait_for",
            description: "Wait until text appears (text) or goes (textGone) on the page, or a selector matches, or just ms milliseconds. timeout: ms (default 10000, at most 30000).",
            properties: props(
                json!({
                    "text": { "type": "string" },
                    "textGone": { "type": "string" },
                    "selector": { "type": "string" },
                    "ms": { "type": "number" },
                    "timeout": { "type": "number" },
                }),
                false,
            ),
            required: &[],
            acts: false,
        },
    ]
}

/// Turn what the window answered into MCP content.
pub fn output_of(result: Result<Value, String>) -> ToolOutput {
    match result {
        Err(e) => ToolOutput::error(e),
        Ok(Value::String(s)) => ToolOutput::text(s),
        Ok(Value::Null) => ToolOutput::text("ok"),
        Ok(v) => {
            if let Some(png) = v.get("png").and_then(Value::as_str) {
                let mut out = ToolOutput::image_png(png.to_string());
                let mut meta = v.clone();
                if let Some(o) = meta.as_object_mut() {
                    o.remove("png");
                    if !o.is_empty() {
                        out.content.push(json!({ "type": "text", "text": meta.to_string() }));
                    }
                }
                out
            } else {
                ToolOutput::json(&v)
            }
        }
    }
}

/// Split `args` into (args without tab/reason, tab).
fn split_args(args: Value) -> (Value, Option<String>) {
    let mut m = match args {
        Value::Object(m) => m,
        _ => Map::new(),
    };
    m.remove("reason");
    let tab = m.remove("tab").and_then(|t| t.as_str().map(str::to_string)).filter(|t| !t.is_empty());
    (Value::Object(m), tab)
}

pub struct PageBridgeProvider {
    bridge: Arc<dyn PageBridge>,
}

impl PageBridgeProvider {
    pub fn new(bridge: Arc<dyn PageBridge>) -> Self {
        PageBridgeProvider { bridge }
    }
}

impl ToolProvider for PageBridgeProvider {
    fn tools(&self) -> Vec<Tool> {
        defs().into_iter().map(|d| Tool::new(d.name, d.description, d.properties, d.required, d.acts)).collect()
    }

    fn call<'a>(&'a self, name: &'a str, args: Value, caller: &'a Caller) -> Option<BoxFuture<'a, ToolOutput>> {
        let def = defs().into_iter().find(|d| d.name == name)?;
        let (args, mut tab) = split_args(args);
        if def.name.starts_with("omega_") {
            tab = None;
        }
        Some(Box::pin(async move { output_of(self.bridge.request_as(def.op, args, tab, caller).await) }))
    }
}

/// Names page tools may not take (the app's own tools).
fn reserved(name: &str) -> bool {
    name.starts_with("omega_") || name.starts_with("page_") || name.starts_with("jev_") || name.is_empty()
}

/// The tools the window registers per page kind (`page_tools_set`), forwarded through the bridge.
pub struct PageToolsProvider {
    bridge: Arc<dyn PageBridge>,
    tools: RwLock<Vec<(Tool, Vec<String>)>>,
}

impl PageToolsProvider {
    pub fn new(bridge: Arc<dyn PageBridge>) -> Self {
        PageToolsProvider { bridge, tools: RwLock::new(Vec::new()) }
    }

    /// Replace the list from the window: `[{name, description, inputSchema, acts, kinds?}]`.
    /// Returns how many were taken.
    pub fn set_tools(&self, list: &[Value]) -> usize {
        let mut out = Vec::new();
        for t in list {
            let Some(name) = t.get("name").and_then(Value::as_str) else { continue };
            if reserved(name) || out.iter().any(|(x, _): &(Tool, Vec<String>)| x.name == name) {
                tracing::warn!(target: "omega_mcp", "page tool {name:?} refused (reserved or duplicate)");
                continue;
            }
            let kinds = t
                .get("kinds")
                .and_then(Value::as_array)
                .map(|k| k.iter().filter_map(|x| x.as_str().map(str::to_string)).collect())
                .unwrap_or_default();
            out.push((
                Tool {
                    name: name.to_string(),
                    description: t.get("description").and_then(Value::as_str).unwrap_or("").to_string(),
                    input_schema: with_reason(t.get("inputSchema").cloned().unwrap_or_else(|| json!({ "type": "object" }))),
                    acts: t.get("acts").and_then(Value::as_bool).unwrap_or(true),
                },
                kinds,
            ));
        }
        let n = out.len();
        *self.tools.write().unwrap() = out;
        n
    }

    fn summary(&self) -> Value {
        let tools = self.tools.read().unwrap();
        json!({
            "tools": tools.iter().map(|(t, kinds)| json!({ "name": t.name, "kinds": kinds, "acts": t.acts, "description": t.description })).collect::<Vec<_>>(),
            "note": "Page tools work on a page's stored data whether or not its tab is open; prefer them to clicking. Each takes an optional tab id.",
        })
    }
}

impl ToolProvider for PageToolsProvider {
    fn tools(&self) -> Vec<Tool> {
        let mut out = vec![Tool::new(
            "page_tools",
            "What each page kind lets you do directly (sheet_read, orders_create, timeline_add, …): name, page kinds, whether it changes anything. They're listed as tools too.",
            json!({}),
            &[],
            false,
        )];
        out.extend(self.tools.read().unwrap().iter().map(|(t, _)| t.clone()));
        out
    }

    fn call<'a>(&'a self, name: &'a str, args: Value, caller: &'a Caller) -> Option<BoxFuture<'a, ToolOutput>> {
        if name == "page_tools" {
            let v = self.summary();
            return Some(Box::pin(async move { ToolOutput::json(&v) }));
        }
        if !self.tools.read().unwrap().iter().any(|(t, _)| t.name == name) {
            return None;
        }
        let mut args = match args {
            Value::Object(m) => m,
            _ => Map::new(),
        };
        args.remove("reason");
        Some(Box::pin(async move {
            let req = json!({ "name": name, "args": Value::Object(args) });
            output_of(self.bridge.request_as("tool", req, None, caller).await)
        }))
    }
}
