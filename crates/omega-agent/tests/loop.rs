//! The loops against fakes: the agent loop against a fake model server that asks for a tool
//! call, the Jev loop against a fake TypeSafe server and a fake page bridge, mcp.json servers
//! over HTTP and stdio, and Copper Cloud pairing against a fake instance with a pinned
//! self-signed certificate.

use std::collections::VecDeque;
use std::net::SocketAddr;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::body::Bytes;
use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use axum::response::IntoResponse;
use axum::routing::post;
use axum::Router;
use omega_agent::agent::ToolHost;
use omega_agent::drivers::{DriverSink, Drivers};
use omega_agent::intelligence::{Intel, Lane};
use omega_agent::settings::{AgentSettings, MemorySettings, Secrets, SettingsSource};
use omega_agent::{Agent, JevProvider, MemoryHost, Servers, TabInfo};
use omega_mcp::{BoxFuture, Caller, CallerKind, PageBridge, Tool, ToolOutput, ToolProvider, ToolRegistry};
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

// ---------- fakes ----------

/// Answers one JSON body per request, in order, and keeps every request it saw.
#[derive(Clone, Default)]
struct Script {
    answers: Arc<Mutex<VecDeque<(u16, Value)>>>,
    seen: Arc<Mutex<Vec<(HeaderMap, Value)>>>,
}

async fn scripted(State(s): State<Script>, headers: HeaderMap, body: Bytes) -> impl IntoResponse {
    let v: Value = serde_json::from_slice(&body).unwrap_or(Value::Null);
    s.seen.lock().unwrap().push((headers, v));
    let (status, answer) = s.answers.lock().unwrap().pop_front().unwrap_or((500, json!({ "error": "no more answers" })));
    (StatusCode::from_u16(status).unwrap(), axum::Json(answer))
}

async fn serve(path: &'static str, script: Script) -> String {
    let app = Router::new().route(path, post(scripted)).with_state(script);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, app.into_make_service_with_connect_info::<SocketAddr>()).await.unwrap() });
    format!("http://{addr}")
}

struct FakeTools;

impl ToolProvider for FakeTools {
    fn tools(&self) -> Vec<Tool> {
        vec![Tool::new("page_text", "The visible text", json!({}), &[], false), Tool::new("orders_create", "Make a request", json!({ "title": { "type": "string" } }), &["title"], true)]
    }
    fn call<'a>(&'a self, name: &'a str, args: Value, _c: &'a Caller) -> Option<BoxFuture<'a, ToolOutput>> {
        match name {
            "page_text" => Some(Box::pin(async { ToolOutput::text("Purchase orders\n12 requests, 4 waiting for approval") })),
            "orders_create" => Some(Box::pin(async move { ToolOutput::text(format!("PR-0143 created: {}", args["title"].as_str().unwrap_or(""))) })),
            _ => None,
        }
    }
}

/// A page bridge that answers Jev's ops from a queue of observations and records the acts.
struct FakeBridge {
    observations: Mutex<Vec<Value>>,
    index: Mutex<usize>,
    calls: Mutex<Vec<(String, Value)>>,
}

impl FakeBridge {
    fn new(observations: Vec<Value>) -> Arc<FakeBridge> {
        Arc::new(FakeBridge { observations: Mutex::new(observations), index: Mutex::new(0), calls: Mutex::new(vec![]) })
    }
    fn current(&self) -> Value {
        let obs = self.observations.lock().unwrap();
        let i = (*self.index.lock().unwrap()).min(obs.len() - 1);
        obs[i].clone()
    }
}

impl PageBridge for FakeBridge {
    fn request<'a>(&'a self, op: &'a str, args: Value, _tab: Option<String>) -> BoxFuture<'a, Result<Value, String>> {
        Box::pin(async move {
            self.calls.lock().unwrap().push((op.to_string(), args.clone()));
            match op {
                "jev_observe" => Ok(self.current()),
                "jev_check" => Ok(json!({ "fresh": self.current()["marker"] == args["marker"] })),
                "jev_act" => {
                    // The page moves on after an action.
                    *self.index.lock().unwrap() += 1;
                    Ok(json!({ "ok": true }))
                }
                "jev_trail" => Ok(json!(true)),
                "text" => Ok(json!("Purchase orders — 12 requests")),
                other => Err(format!("no page op {other}")),
            }
        })
    }
}

fn observation(marker: &str, vendor_value: &str) -> Value {
    json!({
        "url": "omega://procurement.orders/t-1",
        "title": "Purchase orders",
        "w": 1200.0, "h": 800.0,
        "text": "Purchase orders\nNew request\nVendor",
        "scroll": { "y": 0.0, "height": 800.0 },
        "actions": [
            { "id": "e1", "kind": "fill", "label": "Vendor", "node": 7, "role": "textbox", "value": vendor_value, "rect": { "x": 10.0, "y": 10.0, "w": 200.0, "h": 30.0 } },
            { "id": "e2", "kind": "click", "label": "Open Vendor", "node": 7, "role": "textbox", "value": vendor_value },
            { "id": "e3", "kind": "click", "label": "Save", "node": 9, "role": "button", "rect": { "x": 10.0, "y": 60.0, "w": 80.0, "h": 30.0 } },
            { "id": "wait", "kind": "wait", "label": "Wait for the page to update" }
        ],
        "marker": marker,
        "page_key": format!("pk-{marker}"),
        "guards": { "7": format!("guard-7-{vendor_value}"), "9": "guard-9" },
        "omitted_actions": 0
    })
}

fn typesafe(choice: &str, target: Option<(&str, &str)>) -> Value {
    let other = if choice == "DONE" { "CLICK" } else { "DONE" };
    let mut answers = json!({ "operation": { "choice": choice, "confidence": 0.9, "probabilities": { choice: 0.92, other: 0.08 } } });
    if let Some((q, key)) = target {
        answers[q] = json!({ "choice": key, "confidence": 0.95, "probabilities": { key: 0.97 } });
    }
    json!({ "answers": answers, "usage": { "input_tokens": 300 } })
}

fn settings_for(gateway_url: &str, jev_endpoint: Option<&str>) -> Arc<MemorySettings> {
    let mut s = AgentSettings::default();
    s.agent.gateway_url = gateway_url.to_string();
    s.agent.max_turns = 5;
    if let Some(j) = jev_endpoint {
        s.jev.endpoint = j.to_string();
        s.jev.max_actions = 10;
    }
    let mem = MemorySettings::new(s).with_secret("gatewayKey", "sk-test");
    Arc::new(if jev_endpoint.is_some() { mem.with_secret("jevKey", "ts-test") } else { mem })
}

// ---------- the agent loop ----------

#[tokio::test]
async fn agent_loop_calls_a_tool_and_answers() {
    let script = Script::default();
    script.answers.lock().unwrap().push_back((200, json!({ "model": "claude-sonnet-5-5", "choices": [{ "finish_reason": "tool_calls", "message": { "role": "assistant", "content": "Reading the page first.", "tool_calls": [{ "id": "call_1", "type": "function", "function": { "name": "page_text", "arguments": "{}" } }] } }], "usage": { "prompt_tokens": 500, "completion_tokens": 20 } })));
    script.answers.lock().unwrap().push_back((200, json!({ "model": "claude-sonnet-5-5", "choices": [{ "finish_reason": "stop", "message": { "role": "assistant", "content": "**Four** requests are waiting." } }], "usage": { "prompt_tokens": 600, "completion_tokens": 10, "prompt_tokens_details": { "cached_tokens": 480 } } })));
    let url = serve("/v1/chat/completions", script.clone()).await;
    let settings = settings_for(&url, None);
    let intel = Intel::new(settings.clone(), settings.clone());
    let host = Arc::new(MemoryHost::with_tab(TabInfo { id: "t-1".into(), title: "Purchase orders".into(), kind: "procurement.orders".into() }));
    let drivers = Drivers::new(host.clone());
    let registry = ToolRegistry::new();
    registry.add(Arc::new(FakeTools));
    let dir = tempfile::tempdir().unwrap();
    let servers = Arc::new(Servers::new(dir.path()));
    let bridge = FakeBridge::new(vec![observation("m1", "")]);
    let tools: Arc<dyn ToolHost> = Arc::new(registry);
    let agent = Agent::new(intel.clone(), tools, servers, bridge.clone(), drivers.clone() as Arc<dyn DriverSink>, host.clone(), dir.path());

    assert!(agent.state().ready);
    agent.ask("Which requests are waiting for approval?", true);
    for _ in 0..200 {
        tokio::time::sleep(Duration::from_millis(25)).await;
        if !agent.busy() {
            break;
        }
    }
    let state = agent.state();
    assert!(!state.busy);
    let kinds: Vec<String> = state.items.iter().map(|i| format!("{:?}", i.kind)).collect();
    assert_eq!(kinds, ["User", "Assistant", "Tool", "Assistant"]);
    assert!(state.items[1].aside, "the words before a tool call are narration");
    assert_eq!(state.items[2].title, "Reading the page's text");
    assert!(state.items[2].ok && state.items[2].ms > 0.0);
    assert!(state.items[2].text.starts_with("→ Purchase orders"));
    assert_eq!(state.items[3].text, "**Four** requests are waiting.");
    assert_eq!(state.answered_by.as_deref(), Some("claude-sonnet-5-5"));
    assert_eq!(state.usage[1]["cached"], 480);

    // What went on the wire: the page in front of the question, the tools, auto tool choice,
    // no temperature, the cache marks, and the tool result on the second turn.
    let seen = script.seen.lock().unwrap().clone();
    assert_eq!(seen.len(), 2);
    let (headers, first) = &seen[0];
    assert_eq!(headers.get("authorization").unwrap(), "Bearer sk-test");
    assert_eq!(first["model"], "sonnet");
    assert_eq!(first["tool_choice"], "auto");
    assert!(first.get("temperature").is_none());
    assert_eq!(first["tools"].as_array().unwrap().len(), 2);
    assert!(first["tools"][1]["cache_control"].is_object());
    let q = first["messages"][1]["content"][0]["text"].as_str().unwrap();
    assert!(q.starts_with("<page>\nCurrent page: Purchase orders (procurement.orders)\nVisible text (first 3000 chars):\nPurchase orders — 12 requests\n</page>\n\nWhich requests"));
    assert_eq!(omega_agent::cache::count_marks(first), 3);
    let second = &seen[1].1;
    assert_eq!(second["messages"][3]["role"], "tool");
    assert_eq!(second["messages"][3]["tool_call_id"], "call_1");
    assert_eq!(omega_agent::cache::count_marks(second), 4);

    // chat.json holds the transcript; a new Agent reads it back.
    let saved: Value = serde_json::from_slice(&std::fs::read(dir.path().join("chat.json")).unwrap()).unwrap();
    assert_eq!(saved["items"].as_array().unwrap().len(), 4);
    assert_eq!(saved["messages"].as_array().unwrap().len(), 4);
    // The driver timeline saw the pane's question and its step.
    let ev = host.last("driver").unwrap();
    let pane = ev["drivers"].as_array().unwrap().iter().find(|d| d["id"] == "agent-pane").unwrap();
    assert_eq!(pane["state"], "ended");
    assert_eq!(pane["status"], "done");
    assert_eq!(pane["steps"][0]["tool"], "page_text");
    assert_eq!(pane["reason"], "Reading the page first.");

    // Not set up: the question gets a note, nothing goes on the wire.
    settings.set("gatewayKey", None).unwrap();
    agent.ask("again?", false);
    tokio::time::sleep(Duration::from_millis(50)).await;
    let state = agent.state();
    assert!(!state.ready);
    assert_eq!(state.items.last().unwrap().text, "Not set up yet — Add a gateway key in Settings › Intelligence, or pair with Copper Cloud.");
    assert_eq!(script.seen.lock().unwrap().len(), 2);
}

#[tokio::test]
async fn agent_loop_spends_its_turn_budget_with_copper_wording() {
    let script = Script::default();
    for _ in 0..3 {
        script.answers.lock().unwrap().push_back((200, json!({ "choices": [{ "finish_reason": "tool_calls", "message": { "role": "assistant", "tool_calls": [{ "id": "c", "type": "function", "function": { "name": "page_text", "arguments": "" } }] } }] })));
    }
    let url = serve("/v1/chat/completions", script.clone()).await;
    let settings = settings_for(&url, None);
    settings.update(|s| s.agent.max_turns = 3);
    let intel = Intel::new(settings.clone(), settings.clone());
    let host = Arc::new(MemoryHost::default());
    let registry = ToolRegistry::new();
    registry.add(Arc::new(FakeTools));
    let dir = tempfile::tempdir().unwrap();
    let tools: Arc<dyn ToolHost> = Arc::new(registry);
    let agent = Agent::new(intel, tools, Arc::new(Servers::new(dir.path())), FakeBridge::new(vec![observation("m", "")]), Arc::new(omega_agent::NoDrivers), host, dir.path());
    agent.ask("loop forever", false);
    for _ in 0..200 {
        tokio::time::sleep(Duration::from_millis(25)).await;
        if !agent.busy() {
            break;
        }
    }
    let last = agent.state().items.last().unwrap().clone();
    assert_eq!(last.text, "Stopped after 3 rounds of tool calls — ask again to continue, or raise the limit in Settings › Agents.");
    assert!(!last.ok);
    assert_eq!(script.seen.lock().unwrap().len(), 3);
    // Stop with nothing running is harmless; New chat empties the transcript and the file.
    agent.stop();
    agent.clear();
    assert!(agent.state().items.is_empty());
    let saved: Value = serde_json::from_slice(&std::fs::read(dir.path().join("chat.json")).unwrap()).unwrap();
    assert!(saved["items"].as_array().unwrap().is_empty());
}

// ---------- the Jev loop ----------

#[tokio::test]
async fn jev_run_types_clicks_and_reports_done() {
    // TypeSafe: TYPE_TEXT into Vendor, then CLICK Save, then DONE.
    let ts = Script::default();
    ts.answers.lock().unwrap().push_back((200, typesafe("TYPE_TEXT", Some(("type_text_target", "1")))));
    ts.answers.lock().unwrap().push_back((200, typesafe("CLICK", Some(("click_target", "2")))));
    ts.answers.lock().unwrap().push_back((200, typesafe("DONE", None)));
    let ts_url = serve("/v1/systemone", ts.clone()).await;
    // The text model writes the value.
    let gw = Script::default();
    gw.answers.lock().unwrap().push_back((200, json!({ "model": "claude-haiku-5-5", "choices": [{ "finish_reason": "stop", "message": { "role": "assistant", "content": "{\"text\": \"Acme\"}" } }] })));
    let gw_url = serve("/v1/chat/completions", gw.clone()).await;

    let settings = settings_for(&gw_url, Some(&format!("{ts_url}/v1/systemone")));
    let intel = Intel::new(settings.clone(), settings.clone());
    let host = Arc::new(MemoryHost::with_tab(TabInfo { id: "t-1".into(), title: "Purchase orders".into(), kind: "procurement.orders".into() }));
    let drivers = Drivers::new(host.clone());
    let bridge = FakeBridge::new(vec![observation("m1", ""), observation("m2", "Acme"), observation("m3", "Acme")]);
    let jev = JevProvider::new(intel.clone(), bridge.clone(), drivers.clone() as Arc<dyn DriverSink>, host.clone());
    assert_eq!(jev.tools().len(), 4);

    let caller = Caller::new("sid-1", "Claude Code", CallerKind::Mcp);
    let out = jev.call("jev_run", json!({ "goal": "set the vendor to Acme and save" }), &caller).unwrap().await;
    assert!(!out.is_error, "{:?}", out.content);
    let report = out.first_text().unwrap().to_string();
    assert!(report.starts_with("### Jev run — done in"), "{report}");
    assert!(report.contains("(2 actions, 3 decisions)"));
    assert!(report.contains("Jev said DONE, 92% sure"));
    assert!(report.contains("1. TYPE_TEXT Vendor = \"Acme\" (97%"));
    assert!(report.contains("→ page changed"));
    assert!(report.contains("2. CLICK Save (97%"));
    assert!(report.contains("### Elements\n[1] textbox    Vendor · Acme (type/click)\n[2] button     Save"));
    assert!(report.contains("DONE is Jev's claim"));

    // The page got the two acts with the decision's freshness in hand, and the typed value.
    let calls = bridge.calls.lock().unwrap().clone();
    let acts: Vec<&Value> = calls.iter().filter(|(op, _)| op == "jev_act").map(|(_, a)| a).collect();
    assert_eq!(acts.len(), 2);
    assert_eq!(acts[0]["action"]["id"], "e1");
    assert_eq!(acts[0]["text"], "Acme");
    assert_eq!(acts[0]["marker"], "m1");
    assert_eq!(acts[0]["guard"], "guard-7-");
    assert_eq!(acts[1]["action"]["label"], "Save");
    assert_eq!(acts[1]["page_key"], "pk-m2");
    assert_eq!(acts[1]["guard"], "guard-9");
    assert!(calls.iter().any(|(op, a)| op == "jev_trail" && a["name"] == "clear"));

    // TypeSafe got Copper's exact request shape.
    let seen = ts.seen.lock().unwrap();
    let (headers, first) = &seen[0];
    assert_eq!(headers.get("authorization").unwrap(), "Bearer ts-test");
    assert_eq!(first["model"], "jev-latest");
    assert_eq!(first["state"]["page"]["title"], "Purchase orders");
    assert_eq!(first["state"]["elements"][0]["operations"], json!(["TYPE_TEXT", "CLICK"]));
    let ops = &first["questions"]["operation"]["criteria"];
    for k in ["CLICK", "TYPE_TEXT", "WAIT", "DONE", "BLOCKED"] {
        assert!(ops.get(k).is_some(), "operation {k}");
    }
    assert!(ops.get("SELECT").is_none());
    assert_eq!(first["questions"]["type_text_target"]["criteria"]["1"]["element"], "[1] Vendor");
    assert_eq!(first["questions"]["operation"]["instructions"]["goal"], "set the vendor to Acme and save");
    assert_eq!(seen[1].1["state"]["recent_actions"][0]["text"], "Acme");
    // The text helper got the field, the goal and the page.
    let text_req = &gw.seen.lock().unwrap()[0].1;
    assert_eq!(text_req["model"], "sonnet");
    let user = text_req["messages"][1]["content"].as_str().unwrap();
    assert!(user.contains("\"label\":\"Vendor\"") && user.contains("set the vendor to Acme"));
    assert_eq!(omega_agent::cache::count_marks(text_req), 1, "a one-shot ask marks only the instructions");

    // The driver timeline: a Jev run for Claude Code, done.
    let ev = host.last("driver").unwrap();
    let run = ev["drivers"].as_array().unwrap().iter().find(|d| d["name"] == "Jev").unwrap();
    assert_eq!(run["byline"], "for Claude Code");
    assert_eq!(run["status"], "done");
    assert!(run["steps"].as_array().unwrap().iter().any(|s| s["title"] == "Typing into Vendor"));
    assert_eq!(run["tab"]["title"], "Purchase orders");
}

#[tokio::test]
async fn jev_runs_need_a_key_but_observe_tables_the_page_without_one() {
    let settings = Arc::new(MemorySettings::new(AgentSettings::default()));
    let intel = Intel::new(settings.clone(), settings.clone());
    let host = Arc::new(MemoryHost::with_tab(TabInfo { id: "t-1".into(), title: "Purchase orders".into(), kind: "procurement.orders".into() }));
    let bridge = FakeBridge::new(vec![observation("m1", "Acme")]);
    let jev = JevProvider::new(intel.clone(), bridge, Arc::new(omega_agent::NoDrivers), host);
    let caller = Caller::new("sid", "x", CallerKind::Mcp);
    let out = jev.call("jev_run", json!({"goal": "save it"}), &caller).unwrap().await;
    assert!(out.is_error);
    assert!(out.first_text().unwrap().contains("No Jev (TypeSafe) key"));
    // Reading the page goes nowhere near TypeSafe, so it works with no key.
    let out = jev.call("jev_observe", json!({}), &caller).unwrap().await;
    assert!(!out.is_error);
    let text = out.first_text().unwrap();
    assert!(text.starts_with("### Page\nPurchase orders (tab t-1)\n\n### Elements\n[1] textbox    Vendor · Acme (type/click)\n[2] button     Save\n\n### Visible text\nPurchase orders"), "{text}");
    settings.update(|s| s.jev.enabled = false);
    assert!(jev.tools().is_empty(), "Jev off: no tools");
    assert!(jev.call("jev_observe", json!({}), &caller).unwrap().await.is_error);
    assert!(jev.call("page_text", json!({}), &caller).is_none());
}

// ---------- mcp.json servers ----------

async fn fake_mcp(State(s): State<Script>, headers: HeaderMap, body: Bytes) -> impl IntoResponse {
    let v: Value = serde_json::from_slice(&body).unwrap_or(Value::Null);
    s.seen.lock().unwrap().push((headers.clone(), v.clone()));
    let id = v["id"].clone();
    let result = match v["method"].as_str() {
        Some("initialize") => json!({ "protocolVersion": "2025-06-18", "serverInfo": { "name": "fake" }, "capabilities": {} }),
        Some("tools/list") => json!({ "tools": [{ "name": "echo", "description": "Echoes", "inputSchema": { "type": "object", "properties": { "text": { "type": "string" } } } }] }),
        Some("tools/call") => {
            assert_eq!(headers.get("mcp-session-id").map(|h| h.to_str().unwrap()), Some("sess-9"), "the session id rides every later request");
            json!({ "content": [{ "type": "text", "text": format!("echo: {}", v["params"]["arguments"]["text"].as_str().unwrap_or("")) }] })
        }
        _ => return (StatusCode::ACCEPTED, [("mcp-session-id", "sess-9")], String::new()).into_response(),
    };
    // SSE for the list, plain JSON for the rest.
    if v["method"] == "tools/list" {
        let line = format!("event: message\ndata: {}\n\n", json!({ "jsonrpc": "2.0", "id": id, "result": result }));
        return (StatusCode::OK, [("content-type", "text/event-stream"), ("mcp-session-id", "sess-9")], line).into_response();
    }
    (StatusCode::OK, [("content-type", "application/json"), ("mcp-session-id", "sess-9")], json!({ "jsonrpc": "2.0", "id": id, "result": result }).to_string()).into_response()
}

#[tokio::test]
async fn mcp_json_servers_over_http_and_stdio() {
    let script = Script::default();
    let app = Router::new().route("/mcp", post(fake_mcp)).with_state(script.clone());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });

    // A stdio server: node reads one JSON-RPC message per line.
    let dir = tempfile::tempdir().unwrap();
    let script_js = dir.path().join("server.mjs");
    std::fs::write(&script_js, r#"
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (line) => {
  const m = JSON.parse(line);
  if (m.id === undefined) return;
  let result = {};
  if (m.method === "initialize") result = { protocolVersion: "2025-06-18", capabilities: {}, serverInfo: { name: "clock" } };
  if (m.method === "tools/list") result = { tools: [{ name: "now", description: "The time", inputSchema: { type: "object", properties: {} } }] };
  if (m.method === "tools/call") result = { content: [{ type: "text", text: "12:00 " + (process.env.TZ_NOTE || "") }] };
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result }) + "\n");
});
"#).unwrap();
    std::fs::write(
        dir.path().join("mcp.json"),
        json!({ "mcpServers": {
            "Fake HTTP": { "type": "http", "url": format!("http://{addr}/mcp"), "headers": { "Authorization": "Bearer ${OMEGA_TEST_TOKEN}" } },
            "clock": { "command": "node", "args": [script_js.display().to_string()], "env": { "TZ_NOTE": "UTC" } },
            "off": { "disabled": true, "url": "http://127.0.0.1:1/mcp" },
            "dead": { "type": "http", "url": "http://127.0.0.1:1/mcp" }
        } })
        .to_string(),
    )
    .unwrap();
    std::env::set_var("OMEGA_TEST_TOKEN", "tok-42");
    let servers = Servers::new(dir.path());
    servers.reload().await;
    assert!(servers.trouble.lock().unwrap().is_none());
    let infos = servers.infos();
    let by = |n: &str| infos.iter().find(|i| i["name"] == n).unwrap().clone();
    assert_eq!(by("fake-http")["state"], "ready");
    assert_eq!(by("fake-http")["tools"], 1);
    assert_eq!(by("clock")["state"], "ready", "{:?}", by("clock"));
    assert!(by("dead")["state"].as_str().unwrap().starts_with("failed:"));
    assert_eq!(servers.ready_tools(), 2);
    let names: Vec<String> = servers.tools_for_model().iter().map(|t| t["function"]["name"].as_str().unwrap().to_string()).collect();
    assert_eq!(names, ["fake-http__echo", "clock__now"], "in the file's (sorted) order");
    assert_eq!(servers.tools_for_model()[0]["function"]["description"], "[fake-http] Echoes");

    let (server, tool) = servers.route("fake-http__echo").unwrap();
    let (content, is_error) = server.call(&tool, json!({ "text": "hi" })).await.unwrap();
    assert!(!is_error);
    assert_eq!(content[0]["text"], "echo: hi");
    let (server, tool) = servers.route("clock__now").unwrap();
    let (content, _) = server.call(&tool, json!({})).await.unwrap();
    assert_eq!(content[0]["text"], "12:00 UTC");
    assert!(servers.route("nope__x").is_none());

    {
        let seen = script.seen.lock().unwrap();
        assert_eq!(seen[0].1["method"], "initialize");
        assert_eq!(seen[0].0.get("authorization").unwrap(), "Bearer tok-42");
        assert_eq!(seen[0].1["params"]["clientInfo"]["name"], "omega-star");
        assert_eq!(seen[1].1["method"], "notifications/initialized");
    }
    servers.reload().await;
    assert_eq!(servers.ready_tools(), 2);
    // Broken file: trouble, no servers.
    std::fs::write(dir.path().join("mcp.json"), "{ nope").unwrap();
    servers.reload().await;
    assert!(servers.trouble.lock().unwrap().as_deref().unwrap().contains("not JSON"));
    assert!(servers.list().is_empty());
}

// ---------- Copper Cloud pairing over a pinned self-signed certificate ----------

/// Answers one request: (method, path, headers, body) → (status, body).
type Handler = Arc<dyn Fn(&str, &str, &HeaderMapLite, &str) -> (u16, String) + Send + Sync>;
/// A request the TLS server saw: method, path, headers, body.
type SeenRequest = (String, String, HeaderMapLite, String);

/// A tiny HTTP/1.1 server over TLS: one request per connection, answered by `handle`.
async fn serve_tls(cert: rcgen::CertifiedKey, handle: Handler) -> SocketAddr {
    let cert_der = rustls::pki_types::CertificateDer::from(cert.cert.der().to_vec());
    let key = rustls::pki_types::PrivateKeyDer::try_from(cert.key_pair.serialize_der()).unwrap();
    let config = rustls::ServerConfig::builder_with_provider(Arc::new(rustls::crypto::ring::default_provider()))
        .with_safe_default_protocol_versions()
        .unwrap()
        .with_no_client_auth()
        .with_single_cert(vec![cert_der], key)
        .unwrap();
    let acceptor = tokio_rustls::TlsAcceptor::from(Arc::new(config));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        loop {
            let Ok((tcp, _)) = listener.accept().await else { return };
            let acceptor = acceptor.clone();
            let handle = handle.clone();
            tokio::spawn(async move {
                let Ok(mut tls) = acceptor.accept(tcp).await else { return };
                let mut buf = Vec::new();
                let mut chunk = [0u8; 4096];
                let (head_end, mut body_len) = loop {
                    let Ok(n) = tls.read(&mut chunk).await else { return };
                    if n == 0 {
                        return;
                    }
                    buf.extend_from_slice(&chunk[..n]);
                    if let Some(i) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                        let head = String::from_utf8_lossy(&buf[..i]).to_string();
                        let len = head.lines().find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse::<usize>().unwrap_or(0))).unwrap_or(0);
                        break (i + 4, len);
                    }
                };
                while buf.len() < head_end + body_len {
                    let Ok(n) = tls.read(&mut chunk).await else { return };
                    if n == 0 {
                        body_len = buf.len() - head_end;
                        break;
                    }
                    buf.extend_from_slice(&chunk[..n]);
                }
                let head = String::from_utf8_lossy(&buf[..head_end]).to_string();
                let body = String::from_utf8_lossy(&buf[head_end..head_end + body_len]).to_string();
                let mut lines = head.lines();
                let request = lines.next().unwrap_or("");
                let mut parts = request.split(' ');
                let method = parts.next().unwrap_or("").to_string();
                let path = parts.next().unwrap_or("").to_string();
                let headers: HeaderMapLite = lines.filter_map(|l| l.split_once(':').map(|(k, v)| (k.trim().to_ascii_lowercase(), v.trim().to_string()))).collect();
                let (status, answer) = handle(&method, &path, &headers, &body);
                let reply = format!("HTTP/1.1 {status} OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{answer}", answer.len());
                let _ = tls.write_all(reply.as_bytes()).await;
                let _ = tls.shutdown().await;
            });
        }
    });
    addr
}

type HeaderMapLite = Vec<(String, String)>;

#[tokio::test]
async fn cloud_pairs_with_a_pinned_certificate_and_fetches_keys() {
    let cert = rcgen::generate_simple_self_signed(vec!["localhost".into(), "127.0.0.1".into()]).unwrap();
    let fp = omega_agent::cloud::fingerprint(cert.cert.der());
    let seen: Arc<Mutex<Vec<SeenRequest>>> = Arc::default();
    let s2 = seen.clone();
    let addr = serve_tls(
        cert,
        Arc::new(move |method, path, headers, body| {
            s2.lock().unwrap().push((method.into(), path.into(), headers.clone(), body.into()));
            let header = |k: &str| headers.iter().find(|(h, _)| h == k).map(|(_, v)| v.as_str()).unwrap_or("");
            match (method, path) {
                ("GET", "/healthz") => (200, json!({ "ok": true }).to_string()),
                ("POST", "/v1/auth/pair") => {
                    let b: Value = serde_json::from_str(body).unwrap_or(Value::Null);
                    if b["code"] != "cp_good-code_1234567" {
                        return (410, json!({ "error": "expired", "message": "gone" }).to_string());
                    }
                    (200, json!({ "token": "sess-abc", "gate_key": "ik-xyz", "user": { "id": "U1", "email": "collin@exowatt.com", "display_name": "Collin" }, "device": { "id": b["device"]["id"] } }).to_string())
                }
                ("GET", "/v1/intelligence") => {
                    if header("x-copper-instance") != "ik-xyz" || header("authorization") != "Bearer sess-abc" {
                        return (401, json!({ "error": "unauthorized" }).to_string());
                    }
                    (200, json!({ "router": { "key": "sk-cloud", "url": "https://gw.cloud.example" }, "jev": { "key": "ts-cloud" }, "agent": { "max_turns": 100 }, "updated_at": "2026-10-05T12:00:00Z" }).to_string())
                }
                ("POST", "/v1/auth/logout") => (200, "{}".into()),
                _ => (404, json!({ "error": "not_found" }).to_string()),
            }
        }),
    )
    .await;

    let settings = Arc::new(MemorySettings::new(AgentSettings::default()));
    let intel = Intel::new(settings.clone(), settings.clone());
    let host = Arc::new(MemoryHost::default());
    let dir = tempfile::tempdir().unwrap();
    let cloud = omega_agent::Cloud::new(intel.clone(), host.clone(), dir.path());
    assert!(!cloud.is_linked());

    // The wrong fingerprint: refused before anything is sent.
    let wrong = format!("copper-cloud://127.0.0.1:{}/#p=cp_good-code_1234567&fp={}", addr.port(), "0".repeat(64));
    let err = cloud.pair(&wrong).await.unwrap_err();
    assert!(err.contains("certificate") || err.contains("fingerprint"), "{err}");
    assert!(seen.lock().unwrap().is_empty(), "nothing reached the server through a bad pin");
    assert!(!cloud.is_linked());

    // A used code: the server's own words.
    let code = |c: &str| format!("  copper-cloud://127.0.0.1:{}/\n#p={c}&fp={}  ", addr.port(), omega_agent::cloud::pairs(&fp).to_uppercase());
    let err = cloud.pair(&code("cp_used-code_1234567")).await.unwrap_err();
    assert!(err.contains("expired"), "{err}");

    // The right one: linked, signed in, keys fetched, settings and secrets written.
    let part = cloud.pair(&code("cp_good-code_1234567")).await.unwrap();
    assert_eq!(part.url.as_deref(), Some(&format!("https://127.0.0.1:{}", addr.port())[..]));
    assert_eq!(part.fingerprint.as_deref(), Some(fp.as_str()));
    assert_eq!(part.account.as_ref().unwrap().email, "collin@exowatt.com");
    assert_eq!(part.account.as_ref().unwrap().name, "Collin");
    assert_eq!(settings.settings().cloud, part);
    assert_eq!(settings.get("cloudSession").as_deref(), Some("sess-abc"));
    assert_eq!(settings.get("cloudInstanceKey").as_deref(), Some("ik-xyz"));
    assert!(cloud.is_linked());
    {
        let seen = seen.lock().unwrap();
        let pair = seen.iter().find(|(m, p, _, _)| m == "POST" && p == "/v1/auth/pair").unwrap();
        assert!(!pair.2.iter().any(|(h, _)| h == "x-copper-instance"), "the code is the credential; no gate header");
        let b: Value = serde_json::from_str(&pair.3).unwrap();
        assert!(b["device"]["id"].as_str().unwrap().len() >= 32);
        assert!(b["device"]["name"].as_str().unwrap().starts_with("Omega Star"));
    }
    let provided = intel.provided().unwrap();
    assert_eq!(provided.router_key.as_deref(), Some("sk-cloud"));
    assert_eq!(provided.jev_key.as_deref(), Some("ts-cloud"));
    assert_eq!(provided.max_turns, Some(100));
    let eff = intel.effective();
    assert_eq!(eff.lane, Lane::Gateway);
    assert_eq!(eff.lane_source, "cloud");
    assert_eq!(eff.gateway_url, "https://gw.cloud.example");
    assert_eq!(eff.max_turns, 100);
    assert!(eff.model_ready() && eff.jev_ready());
    let status = cloud.status();
    assert!(status.linked);
    assert_eq!(status.provides, vec!["router", "jev"]);
    assert_eq!(status.outcome, "ok");
    assert_eq!(status.fingerprint.as_deref(), Some(omega_agent::cloud::pairs(&fp).as_str()));
    let cache: Value = serde_json::from_slice(&std::fs::read(dir.path().join("cloud-intelligence.json")).unwrap()).unwrap();
    assert_eq!(cache["routerKey"], "sk-cloud");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(std::fs::metadata(dir.path().join("cloud-intelligence.json")).unwrap().permissions().mode() & 0o777, 0o600);
    }
    // The cloud's status never carries a key.
    assert!(!serde_json::to_string(&status).unwrap().contains("sk-cloud"));

    // A new Cloud on the same data dir reads the cache for the same link.
    let again = omega_agent::Cloud::new(intel.clone(), host.clone(), dir.path());
    assert_eq!(again.status().outcome, "cached");

    // Unlink: everything goes.
    cloud.unlink().await;
    assert!(!cloud.is_linked());
    assert!(settings.get("cloudSession").is_none());
    assert_eq!(settings.settings().cloud, Default::default());
    assert!(intel.provided().is_none());
    assert!(!dir.path().join("cloud-intelligence.json").exists());
    assert_eq!(intel.effective().lane_source, "local");
    assert!(seen.lock().unwrap().iter().any(|(m, p, _, _)| m == "POST" && p == "/v1/auth/logout"));
}

#[allow(dead_code)]
fn _unused(_: &dyn SettingsSource) {}
