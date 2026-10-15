//! The whole tool set over real HTTP: session, settings, the page bridge, page tools (as the
//! window registers them) and drivers. A fake bridge stands in for the window.

use std::sync::{Arc, Mutex};

use omega_core::Catalog;
use omega_mcp::{
    start, BoxFuture, Caller, DriverTracker, McpConfig, MemoryHost, MemorySettings, PageBridge, PageBridgeProvider,
    PageToolsProvider, SessionProvider, SettingsProvider, ToolRegistry, REFUSAL_TEXT,
};
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

const TOKEN: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

/// Every tool an agent should find (the page tools as client/app/src/pages/*/tools.ts register them).
const EXPECTED: &[&str] = &[
    // session
    "omega_session", "omega_catalog", "omega_tab_open", "omega_tab_select", "omega_tab_close", "omega_tab_reopen",
    "omega_tab_pin", "omega_tab_move", "omega_tab_update", "omega_space_select",
    "omega_space_update", "omega_split_set", "omega_layout_set", "omega_open_page",
    "omega_bookmark_add", "omega_bookmark_remove", "omega_bookmark_move", "omega_bookmark_open", "omega_session_sweep",
    "omega_web_open", "omega_easel_new", "omega_easel_rename",
    // settings
    "omega_settings_get", "omega_settings_set", "omega_secret_set", "omega_secret_status",
    // the page in front
    "page_snapshot", "page_text", "page_click", "page_type", "page_press_key", "page_scroll", "page_select_option",
    "page_screenshot", "page_wait_for", "page_tools", "omega_commands", "omega_command_run", "omega_open_link",
    "omega_connection_test",
    // drivers
    "omega_driver_status",
];

/// The page tools the window registers.
pub const PAGE_TOOLS: &[&str] = &[
    "sheet_list", "sheet_read", "sheet_write", "sheet_add_sheet",
    "inventory_query", "inventory_update", "inventory_export",
    "orders_list", "orders_get", "orders_create", "orders_set_status",
    "inbound_list", "inbound_get", "inbound_expect", "inbound_set_status",
    "timeline_list", "timeline_add", "timeline_update", "timeline_delete",
    "commission_scan_qr", "commission_continue", "commission_status",
    "sites_list", "sites_list_provisionings", "sites_commission_unit",
    "ops_list", "ops_add", "ops_move", "ops_update",
    "goals_list", "goals_add", "goals_set",
    "cad_open", "cad_info",
    "orb_plan", "orb_apply",
    "canvas_read", "canvas_apply", "easel_list", "easel_delete",
    "canvas_list", "canvas_open", "canvas_create", "canvas_rename", "canvas_delete", "canvas_members", "canvas_invite",
    "canvas_invite_revoke", "canvas_member_remove", "canvas_share_link", "canvas_join", "canvas_invite_respond",
    "canvas_people", "canvas_mentions", "canvas_mentions_read", "canvas_upload",
    "record_search", "record_get", "record_open",
    "tuesday_my_items", "tuesday_inbox", "tuesday_search", "tuesday_item", "tuesday_links",
    "tuesday_update", "tuesday_comment", "tuesday_mark_read", "tuesday_link", "tuesday_create_item", "tuesday_unlink",
    "web_info", "web_navigate",
    "embed_info", "embed_navigate",
];

/// One page request the fake window saw: op, args, tab, caller.
type Seen = (String, Value, Option<String>, String);

#[derive(Default)]
struct FakeWindow {
    seen: Mutex<Vec<Seen>>,
}

impl PageBridge for FakeWindow {
    fn request<'a>(&'a self, _op: &'a str, _args: Value, _tab: Option<String>) -> BoxFuture<'a, Result<Value, String>> {
        unreachable!("the server always says who asks")
    }
    fn request_as<'a>(&'a self, op: &'a str, args: Value, tab: Option<String>, caller: &'a Caller) -> BoxFuture<'a, Result<Value, String>> {
        self.seen.lock().unwrap().push((op.to_string(), args.clone(), tab, caller.name.clone()));
        Box::pin(async move {
            match op {
                "snapshot" => Ok(json!("- button \"New request\" [ref=e1]")),
                "screenshot" => Ok(json!({ "png": "iVBORw0KGgo=", "width": 10, "height": 10 })),
                "tool" if args["name"] == "orders_list" => Ok(json!({ "tab": "t-1", "orders": [] })),
                "tool" => Err(format!("{} failed", args["name"])),
                _ => Ok(json!({ "ok": true })),
            }
        })
    }
}

struct Reply {
    headers: String,
    body: String,
}

async fn post(port: u16, sid: Option<&str>, msg: Value) -> Reply {
    let mut s = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
    let body = msg.to_string();
    let mut req = format!(
        "POST /mcp HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\nAuthorization: Bearer {TOKEN}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n",
        body.len()
    );
    if let Some(sid) = sid {
        req += &format!("Mcp-Session-Id: {sid}\r\n");
    }
    req += "\r\n";
    req += &body;
    s.write_all(req.as_bytes()).await.unwrap();
    let mut raw = Vec::new();
    s.read_to_end(&mut raw).await.unwrap();
    let raw = String::from_utf8(raw).unwrap();
    let (head, body) = raw.split_once("\r\n\r\n").unwrap();
    Reply { headers: head.to_lowercase(), body: body.to_string() }
}

async fn call(port: u16, sid: &str, name: &str, args: Value) -> Value {
    let r = post(port, Some(sid), json!({"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": args}})).await;
    let v: Value = serde_json::from_str(&r.body).unwrap();
    v["result"].clone()
}

fn text(result: &Value) -> String {
    result["content"][0]["text"].as_str().unwrap_or("").to_string()
}

#[tokio::test]
async fn every_tool_is_listed_and_reachable() {
    let host = Arc::new(MemoryHost::new(Catalog::builtin().clone()));
    let window = Arc::new(FakeWindow::default());
    let page_tools = Arc::new(PageToolsProvider::new(window.clone()));
    let registry = ToolRegistry::new();
    registry.add(Arc::new(SessionProvider::new(host.clone())));
    registry.add(Arc::new(SettingsProvider::new(Arc::new(MemorySettings::default()))));
    registry.add(Arc::new(PageBridgeProvider::new(window.clone())));
    registry.add(page_tools.clone());
    let tracker = DriverTracker::new(registry);
    let events = Arc::new(Mutex::new(Vec::<Value>::new()));
    let ev = events.clone();
    tracker.set_sink(move |v| ev.lock().unwrap().push(v));

    // What the window reports at startup (page_tools_set), plus a name it may not take.
    let mut list: Vec<Value> = PAGE_TOOLS
        .iter()
        .map(|n| json!({"name": n, "description": "d", "inputSchema": {"type": "object", "properties": {"tab": {"type": "string"}}}, "acts": !n.ends_with("_list") && !n.ends_with("_read") && !n.ends_with("_get") && !n.ends_with("_query") && *n != "cad_info" && *n != "orb_plan" && *n != "commission_status" && *n != "sites_list_provisionings"}))
        .collect();
    list.push(json!({"name": "omega_session", "description": "an impostor"}));
    assert_eq!(page_tools.set_tools(&list), PAGE_TOOLS.len());

    let mut cfg = McpConfig::new(TOKEN);
    cfg.port = 0;
    let srv = start(tracker.clone(), cfg).await.unwrap();
    let port = srv.port;

    let init = post(port, None, json!({"jsonrpc": "2.0", "id": 0, "method": "initialize", "params": {"protocolVersion": "2025-06-18", "clientInfo": {"name": "claude-code", "version": "2"}}})).await;
    let sid = init.headers.lines().find_map(|l| l.strip_prefix("mcp-session-id: ")).unwrap().trim().to_string();
    let r: Value = serde_json::from_str(&init.body).unwrap();
    let instructions = r["result"]["instructions"].as_str().unwrap();
    for must in ["reason", "page_snapshot", "page tools"] {
        assert!(instructions.contains(must), "instructions should mention {must}");
    }

    let listed: Value = serde_json::from_str(&post(port, Some(&sid), json!({"jsonrpc": "2.0", "id": 2, "method": "tools/list"})).await.body).unwrap();
    let tools = listed["result"]["tools"].as_array().unwrap();
    let names: Vec<&str> = tools.iter().map(|t| t["name"].as_str().unwrap()).collect();
    for n in EXPECTED.iter().chain(PAGE_TOOLS) {
        assert!(names.contains(n), "{n} missing from tools/list");
    }
    assert_eq!(names.len(), EXPECTED.len() + PAGE_TOOLS.len(), "{names:?}");
    for t in tools {
        assert!(t["inputSchema"]["properties"]["reason"].is_object(), "{} has no reason", t["name"]);
    }
    let set = tools.iter().find(|t| t["name"] == "omega_settings_set").unwrap();
    assert_eq!(set["inputSchema"]["properties"]["appearance"]["properties"]["theme"]["enum"], json!(["system", "light", "dark"]));

    // Settings: set, clamp, refuse.
    let s = call(port, &sid, "omega_settings_set", json!({"appearance": {"theme": "dark", "sidebarWidth": 9999}, "reason": "dark"})).await;
    let v: Value = serde_json::from_str(&text(&s)).unwrap();
    assert_eq!(v["appearance"]["theme"], "dark");
    assert_eq!(v["appearance"]["sidebarWidth"], 420);
    assert_eq!(call(port, &sid, "omega_settings_set", json!({"appearance": {"hue": 1}})).await["isError"], true);
    let s = call(port, &sid, "omega_secret_set", json!({"name": "anthropicKey", "value": "sk-test"})).await;
    assert!(!text(&s).contains("sk-test"), "secrets never come back");
    let st: Value = serde_json::from_str(&text(&call(port, &sid, "omega_secret_status", json!({})).await)).unwrap();
    assert_eq!(st["secrets"]["anthropicKey"], true);

    // Open a page by catalog id.
    let opened: Value = serde_json::from_str(&text(&call(port, &sid, "omega_open_page", json!({"kind": "procurement.orders", "space": "procurement"})).await)).unwrap();
    let tab = opened["createdTabs"][0].as_str().or(opened["shownTab"].as_str()).unwrap().to_string();
    let again: Value = serde_json::from_str(&text(&call(port, &sid, "omega_open_page", json!({"kind": "Purchase orders", "space": "procurement"})).await)).unwrap();
    assert_eq!(again["shownTab"], tab.as_str(), "an open page is shown, not opened twice");
    assert_eq!(call(port, &sid, "omega_open_page", json!({"app": "nope"})).await["isError"], true);

    // The page bridge: ops, tab, caller.
    let snap = call(port, &sid, "page_snapshot", json!({"tab": tab, "reason": "read"})).await;
    assert!(text(&snap).contains("[ref=e1]"));
    call(port, &sid, "page_click", json!({"ref": "e1", "element": "New request button", "reason": "new PO"})).await;
    let shot = call(port, &sid, "page_screenshot", json!({})).await;
    assert_eq!(shot["content"][0]["type"], "image");
    assert_eq!(shot["content"][0]["mimeType"], "image/png");
    let seen = window.seen.lock().unwrap().clone();
    assert_eq!(seen[0].0, "snapshot");
    assert_eq!(seen[0].2.as_deref(), Some(tab.as_str()));
    assert!(seen[0].1.get("tab").is_none() && seen[0].1.get("reason").is_none());
    assert_eq!(seen[1].0, "click");
    assert_eq!(seen[1].3, "Claude Code", "the caller is the session's client");

    // Page tools are forwarded as op "tool".
    let r = call(port, &sid, "orders_list", json!({"reason": "look"})).await;
    assert!(text(&r).contains("orders"));
    let last = window.seen.lock().unwrap().last().cloned().unwrap();
    assert_eq!(last.0, "tool");
    assert_eq!(last.1, json!({"name": "orders_list", "args": {}}));
    assert_eq!(call(port, &sid, "orders_create", json!({})).await["isError"], true);
    let pt: Value = serde_json::from_str(&text(&call(port, &sid, "page_tools", json!({})).await)).unwrap();
    assert_eq!(pt["tools"].as_array().unwrap().len(), PAGE_TOOLS.len());

    // Drivers: Claude Code is driving, with steps; Stop refuses acting calls only.
    let status: Value = serde_json::from_str(&text(&call(port, &sid, "omega_driver_status", json!({})).await)).unwrap();
    let d = &status["drivers"][0];
    assert_eq!(d["name"], "Claude Code");
    assert_eq!(d["id"], sid.as_str());
    let steps = d["steps"].as_array().unwrap();
    assert!(steps.iter().any(|s| s["tool"] == "page_click" && s["element"] == "New request button" && s["reason"] == "new PO"));
    assert!(steps.iter().any(|s| s["tool"] == "orders_create" && s["ok"] == false));
    assert!(!events.lock().unwrap().is_empty(), "driver events went out");

    tracker.stop(&sid);
    let refused = call(port, &sid, "page_click", json!({"ref": "e1"})).await;
    assert_eq!(refused["isError"], true);
    assert_eq!(text(&refused), REFUSAL_TEXT);
    assert_ne!(call(port, &sid, "page_snapshot", json!({})).await["isError"], true, "reading still works");
    tracker.resume(&sid);
    assert_ne!(call(port, &sid, "page_click", json!({"ref": "e1"})).await["isError"], true);

    srv.shutdown();
}
