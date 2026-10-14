//! JSON-RPC 2.0 for MCP: `initialize`, `notifications/*`, `ping`, `tools/list`, `tools/call`
//! (plus empty `resources/list` / `prompts/list` for clients that ask).

use serde_json::{json, Value};

use crate::tools::{self, CallError};
use crate::SessionHost;

/// Protocol versions we speak; the newest is the default.
pub const PROTOCOL_VERSIONS: [&str; 3] = ["2025-06-18", "2025-03-26", "2024-11-05"];

pub const INSTRUCTIONS: &str = "Omega Star is the ExoDyne desktop workspace: spaces (one per lifecycle part: procurement, manufacturing, deployment, operations, plus Dodo for the robots), each with pinned and today's tabs, and each tab holds one of our pages (sheets, CAD viewer, Orb, EMU twin, canvases, internal apps). The person sees every change you make. Start with omega_session (ids and titles) and omega_catalog (page kinds). Open a page with omega_tab_open {page:{kind}}; pass `reason` (one short sentence) on each call.";

fn ok(id: &Value, result: Value) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "result": result })
}

pub fn error(id: &Value, code: i64, message: &str) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } })
}

/// Answer one message. `None` for notifications (and responses a client sends us).
pub fn handle(host: &dyn SessionHost, version: &str, msg: &Value) -> Option<Value> {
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
                    "serverInfo": { "name": "omega-star", "title": "Omega Star", "version": version },
                    "instructions": INSTRUCTIONS,
                }),
            )
        }
        "ping" => ok(&id, json!({})),
        "tools/list" => ok(&id, json!({ "tools": tools::defs().iter().map(|d| d.to_json()).collect::<Vec<_>>() })),
        "tools/call" => {
            let Some(name) = params.get("name").and_then(Value::as_str) else {
                return Some(error(&id, -32602, "tools/call needs a name"));
            };
            let args = params.get("arguments").cloned().unwrap_or(Value::Null);
            match tools::call(host, name, args) {
                Ok(result) => ok(&id, result),
                Err(CallError::UnknownTool(n)) => error(&id, -32602, &format!("unknown tool {n}")),
            }
        }
        "resources/list" => ok(&id, json!({ "resources": [] })),
        "resources/templates/list" => ok(&id, json!({ "resourceTemplates": [] })),
        "prompts/list" => ok(&id, json!({ "prompts": [] })),
        other => error(&id, -32601, &format!("method not found: {other}")),
    })
}

/// Answer a POST body: one message or a batch. `None` = nothing to send back (202).
pub fn handle_body(host: &dyn SessionHost, version: &str, body: &Value) -> Option<Value> {
    match body {
        Value::Array(many) => {
            if many.is_empty() {
                return Some(error(&Value::Null, -32600, "Invalid request"));
            }
            let out: Vec<Value> = many.iter().filter_map(|m| handle(host, version, m)).collect();
            (!out.is_empty()).then_some(Value::Array(out))
        }
        one => handle(host, version, one),
    }
}
