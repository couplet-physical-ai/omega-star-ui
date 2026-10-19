//! JSON-RPC 2.0 for MCP: `initialize`, `notifications/*`, `ping`, `tools/list`, `tools/call`
//! (plus empty `resources/list` / `prompts/list` for clients that ask). Tools come from the
//! [`DriverTracker`] (the registry, plus who's driving), called as the session's [`Caller`].

use serde_json::{json, Value};

use crate::drivers::DriverTracker;
use crate::provider::Caller;

/// Protocol versions we speak; the newest is the default.
pub const PROTOCOL_VERSIONS: [&str; 3] = ["2025-06-18", "2025-03-26", "2024-11-05"];

pub const INSTRUCTIONS: &str = "Omega Star is the ExoDyne desktop workspace, open in front of a person who sees every change you make. It has spaces (one per lifecycle part: procurement & inventory, manufacturing, deployment & commissioning, continued ops, plus R&D and Simulations (id dodo) for the robots and sims; spaces come from the catalog and can't be made or deleted), each with its fixed navigation pages (its Dashboard first, then e.g. Inventory or Work orders) and the records opened from them (at most 8 per space; the least recently seen closes); each tab holds one of our pages (inventory, purchase orders, manufacturing sheets, CAD viewer, Orb, deployment timeline, O&M board, EMU twin, canvases) or an internal app.\n\
How to work:\n\
- Pass `reason` on every call: one short sentence on what you're doing and why. It's shown to the person on the driver card. Pass `element` (in words) for anything you click or type into.\n\
- Orient with omega_session (spaces, tabs, ids) and omega_catalog (page kinds and apps). Open a page with omega_open_page {kind} or {app}.\n\
- Prefer page tools (domain tools like sheet_read, sheet_write, inventory_query, orders_create, timeline_add, ops_move, goals_set, cad_open, orb_plan, canvas_read/canvas_apply; page_tools lists them) over clicking: they work on the page's data whether or not its tab is open, and the open page updates.\n\
- When there's no page tool for it, read the page with page_snapshot before acting, then use page_click / page_type / page_press_key / page_select_option with the refs it gives; page_screenshot shows what the person sees.\n\
- Settings: omega_settings_get / omega_settings_set; secrets are write-only (omega_secret_set).\n\
- Updates (macOS, through the Homebrew cask): omega_update_status / omega_update_check / omega_update_install. Installing never restarts Omega Star; the person clicks Restart to Update.\n\
- If a call answers \"Stopped by the user\", stop: don't retry; say what you were doing and wait.";

fn ok(id: &Value, result: Value) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "result": result })
}

pub fn error(id: &Value, code: i64, message: &str) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } })
}

/// What a message is answered with.
pub struct Ctx<'a> {
    pub tracker: &'a DriverTracker,
    pub version: &'a str,
    pub caller: &'a Caller,
}

/// Answer one message. `None` for notifications (and responses a client sends us).
pub async fn handle(ctx: &Ctx<'_>, msg: &Value) -> Option<Value> {
    let Some(obj) = msg.as_object() else {
        return Some(error(&Value::Null, -32600, "Invalid request"));
    };
    let id = obj.get("id").cloned();
    let Some(method) = obj.get("method").and_then(Value::as_str) else {
        // A response or garbage; responses need no answer.
        return id.map(|id| error(&id, -32600, "Invalid request"));
    };
    let Some(id) = id else {
        // A notification (notifications/initialized, cancelled, …).
        tracing::debug!(target: "omega_mcp", method, "notification");
        return None;
    };
    let params = obj.get("params").cloned().unwrap_or(Value::Null);
    Some(match method {
        "initialize" => {
            let asked = params.get("protocolVersion").and_then(Value::as_str).unwrap_or("");
            let version_used = PROTOCOL_VERSIONS.iter().find(|v| **v == asked).unwrap_or(&PROTOCOL_VERSIONS[0]);
            let client = params.pointer("/clientInfo/name").and_then(Value::as_str).unwrap_or("?");
            tracing::info!(target: "omega_mcp", client, protocol = *version_used, "initialize");
            ok(
                &id,
                json!({
                    "protocolVersion": version_used,
                    "capabilities": { "tools": { "listChanged": false } },
                    "serverInfo": { "name": "omega-star", "title": "Omega Star", "version": ctx.version },
                    "instructions": INSTRUCTIONS,
                }),
            )
        }
        "ping" => ok(&id, json!({})),
        "tools/list" => ok(&id, json!({ "tools": ctx.tracker.tools().iter().map(|t| t.to_json()).collect::<Vec<_>>() })),
        "tools/call" => {
            let Some(name) = params.get("name").and_then(Value::as_str) else {
                return Some(error(&id, -32602, "tools/call needs a name"));
            };
            let args = params.get("arguments").cloned().unwrap_or(Value::Null);
            match ctx.tracker.call(name, args, ctx.caller).await {
                Some(out) => ok(&id, out.to_result()),
                None => error(&id, -32602, &format!("unknown tool {name}")),
            }
        }
        "resources/list" => ok(&id, json!({ "resources": [] })),
        "resources/templates/list" => ok(&id, json!({ "resourceTemplates": [] })),
        "prompts/list" => ok(&id, json!({ "prompts": [] })),
        other => error(&id, -32601, &format!("method not found: {other}")),
    })
}

/// Answer a POST body: one message or a batch. `None` = nothing to send back (202).
pub async fn handle_body(ctx: &Ctx<'_>, body: &Value) -> Option<Value> {
    match body {
        Value::Array(many) => {
            if many.is_empty() {
                return Some(error(&Value::Null, -32600, "Invalid request"));
            }
            let mut out = Vec::new();
            for m in many {
                if let Some(v) = handle(ctx, m).await {
                    out.push(v);
                }
            }
            (!out.is_empty()).then_some(Value::Array(out))
        }
        one => handle(ctx, one).await,
    }
}
