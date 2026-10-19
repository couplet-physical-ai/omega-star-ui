//! The server in-process, over real HTTP on a free loopback port.

use std::sync::Arc;

use omega_core::Catalog;
use omega_mcp::{session_tracker, start, McpConfig, MemoryHost, SessionHost};
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

const TOKEN: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

struct Reply {
    status: u16,
    headers: String,
    body: String,
}

impl Reply {
    fn json(&self) -> Value {
        serde_json::from_str(&self.body).unwrap_or_else(|e| panic!("{e}: {}", self.body))
    }
}

async fn http(port: u16, method: &str, path: &str, headers: &[(&str, &str)], body: Option<&Value>) -> Reply {
    let mut s = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
    let body = body.map(|b| b.to_string()).unwrap_or_default();
    let mut req = format!("{method} {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n");
    for (k, v) in headers {
        req += &format!("{k}: {v}\r\n");
    }
    if !body.is_empty() {
        req += &format!("Content-Type: application/json\r\nContent-Length: {}\r\n", body.len());
    }
    req += "\r\n";
    req += &body;
    s.write_all(req.as_bytes()).await.unwrap();
    let mut raw = Vec::new();
    s.read_to_end(&mut raw).await.unwrap();
    let raw = String::from_utf8(raw).unwrap();
    let (head, body) = raw.split_once("\r\n\r\n").unwrap();
    let status = head.split(' ').nth(1).unwrap().parse().unwrap();
    Reply { status, headers: head.to_lowercase(), body: body.to_string() }
}

async fn rpc(port: u16, msg: Value) -> Reply {
    let auth = format!("Bearer {TOKEN}");
    http(port, "POST", "/mcp", &[("Authorization", &auth), ("Accept", "application/json, text/event-stream")], Some(&msg)).await
}

async fn server() -> (Arc<MemoryHost>, omega_mcp::McpServer) {
    let host = Arc::new(MemoryHost::new(Catalog::builtin().clone()));
    let mut cfg = McpConfig::new(TOKEN);
    cfg.port = 0;
    let srv = start(session_tracker(host.clone()), cfg).await.unwrap();
    (host, srv)
}

#[tokio::test]
async fn initialize_list_and_open_a_tab() {
    let (host, srv) = server().await;
    let port = srv.port;

    let health = http(port, "GET", "/health", &[], None).await;
    assert_eq!(health.status, 200);
    assert_eq!(health.json()["name"], "omega-star");
    assert_eq!(health.json()["port"], port);

    let init = rpc(
        port,
        json!({"jsonrpc": "2.0", "id": 1, "method": "initialize",
               "params": {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "test", "version": "0"}}}),
    )
    .await;
    assert_eq!(init.status, 200);
    assert!(init.headers.contains("content-type: application/json"));
    assert!(init.headers.contains("mcp-session-id:"));
    let r = init.json();
    assert_eq!(r["result"]["protocolVersion"], "2025-06-18");
    assert_eq!(r["result"]["serverInfo"]["name"], "omega-star");
    assert!(r["result"]["capabilities"]["tools"].is_object());

    let note = rpc(port, json!({"jsonrpc": "2.0", "method": "notifications/initialized"})).await;
    assert_eq!(note.status, 202);

    let ping = rpc(port, json!({"jsonrpc": "2.0", "id": "p", "method": "ping"})).await.json();
    assert_eq!(ping["id"], "p");
    assert_eq!(ping["result"], json!({}));

    let list = rpc(port, json!({"jsonrpc": "2.0", "id": 2, "method": "tools/list"})).await.json();
    let tools = list["result"]["tools"].as_array().unwrap();
    let names: Vec<&str> = tools.iter().map(|t| t["name"].as_str().unwrap()).collect();
    for n in ["omega_session", "omega_catalog", "omega_tab_open", "omega_tab_close", "omega_split_set", "omega_layout_set"] {
        assert!(names.contains(&n), "{n} missing from {names:?}");
    }
    // The session ops but the hidden two, the five retired pin/bookmark tools, open_page,
    // web_open, easel_new, easel_rename and driver_status.
    assert_eq!(tools.len(), 23);

    let before = host.session();
    let call = rpc(
        port,
        json!({"jsonrpc": "2.0", "id": 3, "method": "tools/call",
               "params": {"name": "omega_tab_open", "arguments": {"page": {"kind": "cad.viewer"}, "space": "manufacturing", "reason": "test"}}}),
    )
    .await
    .json();
    let result = &call["result"];
    assert_ne!(result["isError"], true, "{call}");
    let summary: Value = serde_json::from_str(result["content"][0]["text"].as_str().unwrap()).unwrap();
    let created = summary["createdTabs"][0].as_str().unwrap().to_string();
    assert!(created.starts_with("t-"));
    assert_eq!(summary["activeSpace"], "manufacturing");
    assert_eq!(summary["activeTab"], created.as_str());

    let after = host.session();
    assert_ne!(after, before);
    // Every space starts on its Dashboard; the new tab opens after it.
    let mfg = after.space("manufacturing").unwrap();
    assert_eq!(mfg.tabs.len(), 2);
    assert_eq!(after.tabs_by_id[&mfg.tabs[0]].page.kind, "space.home");
    assert_eq!(mfg.tabs[1], created);
    assert_eq!(after.tabs_by_id[&created].page.kind, "cad.viewer");

    // An op that fails is a tool error, not a protocol error.
    let bad = rpc(
        port,
        json!({"jsonrpc": "2.0", "id": 4, "method": "tools/call",
               "params": {"name": "omega_tab_close", "arguments": {"id": "t-nope"}}}),
    )
    .await
    .json();
    assert_eq!(bad["result"]["isError"], true);

    let unknown = rpc(port, json!({"jsonrpc": "2.0", "id": 5, "method": "tools/call", "params": {"name": "omega_nope"}})).await.json();
    assert_eq!(unknown["error"]["code"], -32602);

    let full = rpc(
        port,
        json!({"jsonrpc": "2.0", "id": 6, "method": "tools/call", "params": {"name": "omega_session", "arguments": {"full": true}}}),
    )
    .await
    .json();
    let raw: Value = serde_json::from_str(full["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
    assert_eq!(raw["tabsById"][&created]["page"]["kind"], "cad.viewer");

    let batch = rpc(port, json!([{"jsonrpc": "2.0", "id": 7, "method": "ping"}, {"jsonrpc": "2.0", "method": "notifications/initialized"}]))
        .await
        .json();
    assert_eq!(batch.as_array().unwrap().len(), 1);

    let missing = rpc(port, json!({"jsonrpc": "2.0", "id": 8, "method": "nope"})).await.json();
    assert_eq!(missing["error"]["code"], -32601);

    srv.shutdown();
}

#[tokio::test]
async fn rejects_without_the_token() {
    let (host, srv) = server().await;
    let port = srv.port;
    let before = host.session();
    let msg = json!({"jsonrpc": "2.0", "id": 1, "method": "tools/call",
                     "params": {"name": "omega_tab_open", "arguments": {"page": {"kind": "canvas"}}}});
    assert_eq!(http(port, "POST", "/mcp", &[], Some(&msg)).await.status, 401);
    assert_eq!(http(port, "POST", "/mcp", &[("Authorization", "Bearer wrong")], Some(&msg)).await.status, 401);
    assert_eq!(http(port, "POST", "/mcp", &[("X-Omega-Token", "wrong")], Some(&msg)).await.status, 401);
    assert_eq!(http(port, "GET", "/mcp", &[], None).await.status, 401);
    let auth = format!("Bearer {TOKEN}");
    let evil = http(port, "POST", "/mcp", &[("Authorization", &auth), ("Origin", "https://evil.test")], Some(&msg)).await;
    assert_eq!(evil.status, 403);
    assert_eq!(host.session(), before, "nothing changed");
    // The alternate header works.
    let ok = http(port, "POST", "/mcp", &[("X-Omega-Token", TOKEN)], Some(&msg)).await;
    assert_eq!(ok.status, 200);
    assert_ne!(host.session(), before);
    assert_eq!(http(port, "GET", "/mcp", &[("Authorization", &auth)], None).await.status, 405);
    assert_eq!(http(port, "GET", "/nope", &[], None).await.status, 404);
    srv.shutdown();
}

#[tokio::test]
async fn falls_back_to_the_next_port() {
    let host: Arc<dyn SessionHost> = Arc::new(MemoryHost::new(Catalog::builtin().clone()));
    // Hold a port, then ask for it: the server should take a later one.
    let held = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let busy = held.local_addr().unwrap().port();
    let mut cfg = McpConfig::new(TOKEN);
    cfg.port = busy;
    cfg.port_tries = 50;
    match start(session_tracker(host), cfg).await {
        Ok(srv) => {
            assert!(srv.port > busy && srv.port < busy + 50);
            srv.shutdown();
        }
        Err(e) => panic!("no port after {busy}: {e}"),
    }
}
