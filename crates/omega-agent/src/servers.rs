//! Omega Star as an MCP *client* (Copper's `Fork/Agent/Servers.swift`): the servers you
//! already give Claude Code, read from the same `mcp.json` shape beside the session:
//!
//! ```json
//! {
//!   "mcpServers": {
//!     "feads": { "type": "http", "url": "https://feads.mcp.exowatt.com/mcp", "headers": { "Authorization": "Bearer ${FEADS_TOKEN}" } },
//!     "time":  { "command": "uvx", "args": ["mcp-server-time"] }
//!   }
//! }
//! ```
//!
//! Two transports: Streamable HTTP (one POST per message; the answer is JSON or a short SSE
//! stream; `Mcp-Session-Id` honoured) and stdio (a child process through the login shell, one
//! JSON-RPC message per line). `${VAR}` fills from the environment. Each server's tools appear
//! to the model as `server__tool` and are routed back by that prefix.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{json, Map, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::sync::{oneshot, Mutex as AsyncMutex};

pub const FILE: &str = "mcp.json";
pub const SEPARATOR: &str = "__";
pub const PROTOCOL: &str = "2025-06-18";

/// The example that is written when there is no file yet.
pub const EXAMPLE: &str = "{\n  \"mcpServers\": {\n  }\n}\n";

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Spec {
    Http { url: String, headers: BTreeMap<String, String> },
    Stdio { command: String, args: Vec<String>, env: BTreeMap<String, String>, cwd: Option<String> },
}

impl Spec {
    pub fn line(&self) -> String {
        match self {
            Spec::Http { url, .. } => url.clone(),
            Spec::Stdio { command, args, .. } => std::iter::once(command.clone()).chain(args.iter().cloned()).collect::<Vec<_>>().join(" "),
        }
    }
}

/// `${HOME}`, `${FEADS_TOKEN}` … from `env`; `~` at the front.
pub fn expand_with(text: &str, env: &dyn Fn(&str) -> Option<String>) -> String {
    let mut out = text.to_string();
    if let Some(rest) = out.strip_prefix("~/") {
        out = format!("{}/{}", env("HOME").unwrap_or_default(), rest);
    }
    let mut result = String::new();
    let mut rest = out.as_str();
    while let Some(open) = rest.find("${") {
        result.push_str(&rest[..open]);
        let after = &rest[open + 2..];
        let Some(close) = after.find('}') else {
            result.push_str(&rest[open..]);
            rest = "";
            break;
        };
        result.push_str(&env(&after[..close]).unwrap_or_default());
        rest = &after[close + 1..];
    }
    result.push_str(rest);
    result
}

pub fn expand(text: &str) -> String {
    expand_with(text, &|k| std::env::var(k).ok())
}

/// A server name the model can use in a tool name.
pub fn clean(name: &str) -> String {
    name.chars().map(|c| if c.is_alphanumeric() || c == '-' || c == '_' { c } else { '-' }).collect::<String>().to_lowercase()
}

/// `mcp.json` → (name, spec) in name order. `servers` is accepted as an alias of `mcpServers`;
/// `"disabled": true` entries are skipped.
pub fn parse_with(text: &str, env: &dyn Fn(&str) -> Option<String>) -> Result<Vec<(String, Spec)>, String> {
    let root: Value = serde_json::from_str(text).map_err(|e| format!("{FILE} is not JSON: {e}"))?;
    let servers = root.get("mcpServers").or_else(|| root.get("servers")).and_then(Value::as_object).ok_or(format!("{FILE} has no mcpServers"))?;
    let mut out = vec![];
    let mut names: Vec<&String> = servers.keys().collect();
    names.sort();
    for name in names {
        let Some(raw) = servers[name].as_object() else { continue };
        if raw.get("disabled").and_then(Value::as_bool) == Some(true) {
            continue;
        }
        if let Some(spec) = spec(raw, env) {
            out.push((clean(name), spec));
        }
    }
    Ok(out)
}

pub fn parse(text: &str) -> Result<Vec<(String, Spec)>, String> {
    parse_with(text, &|k| std::env::var(k).ok())
}

fn spec(raw: &Map<String, Value>, env: &dyn Fn(&str) -> Option<String>) -> Option<Spec> {
    let kind = raw.get("type").and_then(Value::as_str).map(str::to_lowercase);
    let strings = |v: Option<&Value>| -> BTreeMap<String, String> {
        v.and_then(Value::as_object)
            .map(|m| m.iter().filter_map(|(k, v)| v.as_str().map(|s| (k.clone(), expand_with(s, env)))).collect())
            .unwrap_or_default()
    };
    if let Some(url) = raw.get("url").and_then(Value::as_str) {
        if matches!(kind.as_deref(), None | Some("http") | Some("streamable-http") | Some("sse")) {
            let url = expand_with(url, env);
            url::Url::parse(&url).ok()?;
            return Some(Spec::Http { url, headers: strings(raw.get("headers")) });
        }
    }
    if let Some(command) = raw.get("command").and_then(Value::as_str) {
        let args = raw.get("args").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).map(|s| expand_with(s, env)).collect()).unwrap_or_default();
        return Some(Spec::Stdio { command: expand_with(command, env), args, env: strings(raw.get("env")), cwd: raw.get("cwd").and_then(Value::as_str).map(|c| expand_with(c, env)) });
    }
    None
}

// MARK: - transports

pub struct HttpTransport {
    url: String,
    headers: BTreeMap<String, String>,
    session: Mutex<Option<String>>,
    next: AtomicU64,
    client: reqwest::Client,
}

impl HttpTransport {
    pub fn new(url: String, headers: BTreeMap<String, String>) -> Self {
        HttpTransport {
            url,
            headers,
            session: Mutex::new(None),
            next: AtomicU64::new(1),
            client: reqwest::Client::builder().user_agent(crate::USER_AGENT).connect_timeout(Duration::from_secs(20)).build().expect("a reqwest client"),
        }
    }

    fn decorate(&self, mut req: reqwest::RequestBuilder) -> reqwest::RequestBuilder {
        req = req.header("Content-Type", "application/json").header("Accept", "application/json, text/event-stream");
        if let Some(s) = self.session.lock().unwrap().clone() {
            req = req.header("Mcp-Session-Id", s);
        }
        for (k, v) in &self.headers {
            req = req.header(k.as_str(), v.as_str());
        }
        req
    }

    /// Every JSON-RPC message in a JSON body or an SSE stream's `data:` lines.
    pub fn messages_in(content_type: &str, data: &[u8]) -> Vec<Value> {
        let mut out = vec![];
        let push = |out: &mut Vec<Value>, v: Value| match v {
            Value::Array(a) => out.extend(a),
            Value::Object(_) => out.push(v),
            _ => {}
        };
        if content_type.to_lowercase().contains("text/event-stream") {
            for line in String::from_utf8_lossy(data).lines() {
                if let Some(payload) = line.strip_prefix("data:") {
                    if let Ok(v) = serde_json::from_str::<Value>(payload.trim()) {
                        push(&mut out, v);
                    }
                }
            }
        } else if let Ok(v) = serde_json::from_slice::<Value>(data) {
            push(&mut out, v);
        }
        out
    }

    pub async fn request(&self, method: &str, params: Value, timeout: Duration) -> Result<Value, String> {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let body = json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params });
        let resp = self.decorate(self.client.post(&self.url).timeout(timeout)).json(&body).send().await.map_err(|e| e.to_string())?;
        if let Some(sid) = resp.headers().get("mcp-session-id").and_then(|v| v.to_str().ok()).filter(|s| !s.is_empty()) {
            *self.session.lock().unwrap() = Some(sid.to_string());
        }
        let status = resp.status().as_u16();
        let ctype = resp.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
        let data = resp.bytes().await.map_err(|e| e.to_string())?;
        if !(200..300).contains(&status) {
            return Err(format!("HTTP {status}: {}", crate::model::snippet(&data, 200)));
        }
        let reply = Self::messages_in(&ctype, &data)
            .into_iter()
            .find(|m| m.get("id").map(|i| i.as_u64() == Some(id) || i.as_str() == Some(&id.to_string())).unwrap_or(false))
            .ok_or_else(|| format!("no reply to {method}"))?;
        if let Some(e) = reply.get("error") {
            return Err(e.get("message").and_then(Value::as_str).map(str::to_string).unwrap_or_else(|| format!("error {}", e.get("code").cloned().unwrap_or(Value::Null))));
        }
        Ok(reply.get("result").cloned().unwrap_or(json!({})))
    }

    pub async fn notify(&self, method: &str, params: Value) -> Result<(), String> {
        let body = json!({ "jsonrpc": "2.0", "method": method, "params": params });
        let _ = self.decorate(self.client.post(&self.url).timeout(Duration::from_secs(20))).json(&body).send().await;
        Ok(())
    }

    pub async fn stop(&self) {
        if self.session.lock().unwrap().is_some() {
            let _ = self.decorate(self.client.delete(&self.url).timeout(Duration::from_secs(5))).send().await;
        }
        *self.session.lock().unwrap() = None;
    }
}

/// Answers awaited from a stdio server, by request id.
type Pending = Arc<Mutex<BTreeMap<u64, oneshot::Sender<Result<Value, String>>>>>;

/// stdio: a child process speaking one JSON-RPC message per line.
pub struct StdioTransport {
    child: AsyncMutex<Option<tokio::process::Child>>,
    stdin: AsyncMutex<Option<tokio::process::ChildStdin>>,
    pending: Pending,
    next: AtomicU64,
    stderr_tail: Arc<Mutex<String>>,
}

impl StdioTransport {
    pub async fn start(command: &str, args: &[String], env: &BTreeMap<String, String>, cwd: Option<&str>) -> Result<Self, String> {
        // Through the login shell, so `npx`, `uvx` and friends resolve the way they do in a
        // terminal; the app's own PATH is bare.
        let shell = std::env::var("SHELL").ok().filter(|s| !s.is_empty()).unwrap_or_else(|| if cfg!(windows) { "cmd".into() } else { "/bin/sh".into() });
        let quoted: Vec<String> = std::iter::once(command).chain(args.iter().map(String::as_str)).map(|a| format!("'{}'", a.replace('\'', "'\\''"))).collect();
        let mut cmd = tokio::process::Command::new(&shell);
        if cfg!(windows) {
            cmd.arg("/C").arg(std::iter::once(command.to_string()).chain(args.iter().cloned()).collect::<Vec<_>>().join(" "));
        } else {
            cmd.arg("-lc").arg(format!("exec {}", quoted.join(" ")));
        }
        for (k, v) in env {
            cmd.env(k, v);
        }
        if let Some(cwd) = cwd {
            cmd.current_dir(expand(cwd));
        }
        cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
        let mut child = cmd.spawn().map_err(|e| format!("couldn't start {command}: {e}"))?;
        let stdin = child.stdin.take();
        let stdout = child.stdout.take().ok_or("no stdout")?;
        let stderr = child.stderr.take();
        let pending: Pending = Arc::default();
        let tail: Arc<Mutex<String>> = Arc::default();
        {
            let pending = pending.clone();
            let tail = tail.clone();
            tokio::spawn(async move {
                let mut lines = BufReader::new(stdout).lines();
                while let Ok(Some(line)) = lines.next_line().await {
                    let Ok(object) = serde_json::from_str::<Value>(&line) else { continue };
                    let Some(id) = object.get("id").and_then(|i| i.as_u64().or_else(|| i.as_str().and_then(|s| s.parse().ok()))) else { continue };
                    let Some(tx) = pending.lock().unwrap().remove(&id) else { continue };
                    let _ = tx.send(match object.get("error") {
                        Some(e) => Err(e.get("message").and_then(Value::as_str).map(str::to_string).unwrap_or_else(|| format!("error {}", e.get("code").cloned().unwrap_or(Value::Null)))),
                        None => Ok(object.get("result").cloned().unwrap_or(json!({}))),
                    });
                }
                let why = {
                    let t = tail.lock().unwrap();
                    if t.is_empty() { "server exited".to_string() } else { format!("server exited: {}", t.chars().rev().take(200).collect::<String>().chars().rev().collect::<String>()) }
                };
                for (_, tx) in std::mem::take(&mut *pending.lock().unwrap()) {
                    let _ = tx.send(Err(why.clone()));
                }
            });
        }
        if let Some(stderr) = stderr {
            let tail = tail.clone();
            tokio::spawn(async move {
                let mut lines = BufReader::new(stderr).lines();
                while let Ok(Some(line)) = lines.next_line().await {
                    let mut t = tail.lock().unwrap();
                    t.push_str(&line);
                    t.push('\n');
                    if t.len() > 600 {
                        let cut = t.len() - 600;
                        let at = t.char_indices().map(|(i, _)| i).find(|i| *i >= cut).unwrap_or(0);
                        t.drain(..at);
                    }
                }
            });
        }
        Ok(StdioTransport { child: AsyncMutex::new(Some(child)), stdin: AsyncMutex::new(stdin), pending, next: AtomicU64::new(1), stderr_tail: tail })
    }

    async fn send(&self, object: Value) -> Result<(), String> {
        let mut guard = self.stdin.lock().await;
        let stdin = guard.as_mut().ok_or("not running")?;
        let mut data = serde_json::to_vec(&object).map_err(|e| e.to_string())?;
        data.push(b'\n');
        stdin.write_all(&data).await.map_err(|e| e.to_string())?;
        stdin.flush().await.map_err(|e| e.to_string())
    }

    pub async fn request(&self, method: &str, params: Value, timeout: Duration) -> Result<Value, String> {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = oneshot::channel();
        self.pending.lock().unwrap().insert(id, tx);
        if let Err(e) = self.send(json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params })).await {
            self.pending.lock().unwrap().remove(&id);
            return Err(e);
        }
        match tokio::time::timeout(timeout, rx).await {
            Ok(Ok(r)) => r,
            Ok(Err(_)) => Err(format!("{method}: {}", self.stderr_tail.lock().unwrap().clone().trim())),
            Err(_) => {
                self.pending.lock().unwrap().remove(&id);
                Err(format!("{method} timed out after {} s", timeout.as_secs()))
            }
        }
    }

    pub async fn notify(&self, method: &str, params: Value) -> Result<(), String> {
        self.send(json!({ "jsonrpc": "2.0", "method": method, "params": params })).await
    }

    pub async fn stop(&self) {
        *self.stdin.lock().await = None;
        if let Some(mut child) = self.child.lock().await.take() {
            let _ = child.kill().await;
        }
    }
}

pub enum AnyTransport {
    Http(HttpTransport),
    Stdio(Box<StdioTransport>),
}

impl AnyTransport {
    async fn request(&self, method: &str, params: Value, timeout: Duration) -> Result<Value, String> {
        match self {
            AnyTransport::Http(t) => t.request(method, params, timeout).await,
            AnyTransport::Stdio(t) => t.request(method, params, timeout).await,
        }
    }
    async fn notify(&self, method: &str, params: Value) -> Result<(), String> {
        match self {
            AnyTransport::Http(t) => t.notify(method, params).await,
            AnyTransport::Stdio(t) => t.notify(method, params).await,
        }
    }
    async fn stop(&self) {
        match self {
            AnyTransport::Http(t) => t.stop().await,
            AnyTransport::Stdio(t) => t.stop().await,
        }
    }
}

/// One configured server, live or not.
pub struct Server {
    pub name: String,
    pub spec: Spec,
    /// off · connecting · ready · failed: …
    pub state: Mutex<String>,
    pub tools: Mutex<Vec<Value>>,
    transport: AsyncMutex<Option<AnyTransport>>,
}

impl Server {
    pub fn new(name: String, spec: Spec) -> Self {
        Server { name, spec, state: Mutex::new("off".into()), tools: Mutex::new(vec![]), transport: AsyncMutex::new(None) }
    }

    pub fn ready(&self) -> bool {
        *self.state.lock().unwrap() == "ready"
    }

    pub fn info(&self) -> Value {
        json!({ "name": self.name, "state": *self.state.lock().unwrap(), "tools": self.tools.lock().unwrap().len(), "line": self.spec.line() })
    }

    /// Connect, shake hands, fetch the tool list.
    pub async fn connect(&self) {
        *self.state.lock().unwrap() = "connecting".into();
        self.tools.lock().unwrap().clear();
        let transport = match &self.spec {
            Spec::Http { url, headers } => AnyTransport::Http(HttpTransport::new(url.clone(), headers.clone())),
            Spec::Stdio { command, args, env, cwd } => match StdioTransport::start(command, args, env, cwd.as_deref()).await {
                Ok(t) => AnyTransport::Stdio(Box::new(t)),
                Err(e) => {
                    *self.state.lock().unwrap() = format!("failed: {e}");
                    return;
                }
            },
        };
        let shake = async {
            transport
                .request("initialize", json!({ "protocolVersion": PROTOCOL, "capabilities": {}, "clientInfo": { "name": "omega-star", "version": env!("CARGO_PKG_VERSION") } }), Duration::from_secs(20))
                .await?;
            transport.notify("notifications/initialized", json!({})).await?;
            let mut all = vec![];
            let mut cursor: Option<String> = None;
            loop {
                let mut params = json!({});
                if let Some(c) = &cursor {
                    params["cursor"] = json!(c);
                }
                let result = transport.request("tools/list", params, Duration::from_secs(20)).await?;
                all.extend(result.get("tools").and_then(Value::as_array).cloned().unwrap_or_default());
                cursor = result.get("nextCursor").and_then(Value::as_str).map(str::to_string);
                if cursor.is_none() || all.len() >= 500 {
                    break;
                }
            }
            Ok::<Vec<Value>, String>(all)
        };
        match shake.await {
            Ok(tools) => {
                *self.tools.lock().unwrap() = tools;
                *self.transport.lock().await = Some(transport);
                *self.state.lock().unwrap() = "ready".into();
            }
            Err(e) => {
                transport.stop().await;
                *self.state.lock().unwrap() = format!("failed: {e}");
            }
        }
    }

    pub async fn disconnect(&self) {
        if let Some(t) = self.transport.lock().await.take() {
            t.stop().await;
        }
        *self.state.lock().unwrap() = "off".into();
        self.tools.lock().unwrap().clear();
    }

    /// One tool call; the content list as MCP hands it back, and whether it is an error.
    pub async fn call(&self, tool: &str, arguments: Value) -> Result<(Vec<Value>, bool), String> {
        let guard = self.transport.lock().await;
        let Some(t) = guard.as_ref().filter(|_| self.ready()) else {
            return Err(format!("{} is not connected ({})", self.name, self.state.lock().unwrap()));
        };
        let result = t.request("tools/call", json!({ "name": tool, "arguments": arguments }), Duration::from_secs(120)).await?;
        Ok((result.get("content").and_then(Value::as_array).cloned().unwrap_or_default(), result.get("isError").and_then(Value::as_bool).unwrap_or(false)))
    }
}

/// All of them, from the file.
pub struct Servers {
    pub dir: PathBuf,
    pub all: Mutex<Vec<Arc<Server>>>,
    pub trouble: Mutex<Option<String>>,
}

impl Servers {
    pub fn new(dir: &Path) -> Self {
        Servers { dir: dir.to_path_buf(), all: Mutex::new(vec![]), trouble: Mutex::new(None) }
    }

    pub fn file(&self) -> PathBuf {
        self.dir.join(FILE)
    }

    /// Writes the example when there is no file yet; returns the path.
    pub fn ensure_file(&self) -> Result<PathBuf, String> {
        let file = self.file();
        if !file.exists() {
            std::fs::create_dir_all(&self.dir).map_err(|e| e.to_string())?;
            std::fs::write(&file, EXAMPLE).map_err(|e| e.to_string())?;
        }
        Ok(file)
    }

    /// Read the file, drop every server, connect the ones it names (all at once).
    pub async fn reload(&self) {
        let old: Vec<Arc<Server>> = std::mem::take(&mut *self.all.lock().unwrap());
        for s in old {
            s.disconnect().await;
        }
        *self.trouble.lock().unwrap() = None;
        let file = self.file();
        if !file.exists() {
            let _ = self.ensure_file();
            return;
        }
        let text = match std::fs::read_to_string(&file) {
            Ok(t) => t,
            Err(_) => {
                *self.trouble.lock().unwrap() = Some(format!("Couldn't read {FILE}"));
                return;
            }
        };
        let list = match parse(&text) {
            Ok(l) => l,
            Err(e) => {
                *self.trouble.lock().unwrap() = Some(e);
                return;
            }
        };
        let servers: Vec<Arc<Server>> = list.into_iter().map(|(name, spec)| Arc::new(Server::new(name, spec))).collect();
        *self.all.lock().unwrap() = servers.clone();
        let mut handles = vec![];
        for s in servers {
            handles.push(tokio::spawn(async move { s.connect().await }));
        }
        for h in handles {
            let _ = h.await;
        }
    }

    pub fn list(&self) -> Vec<Arc<Server>> {
        self.all.lock().unwrap().clone()
    }

    pub fn infos(&self) -> Vec<Value> {
        self.list().iter().map(|s| s.info()).collect()
    }

    pub fn ready_tools(&self) -> usize {
        self.list().iter().filter(|s| s.ready()).map(|s| s.tools.lock().unwrap().len()).sum()
    }

    /// Every ready server's tools in the chat shape, named for the model.
    pub fn tools_for_model(&self) -> Vec<Value> {
        let mut out = vec![];
        for s in self.list().iter().filter(|s| s.ready()) {
            for t in s.tools.lock().unwrap().iter() {
                let Some(name) = t.get("name").and_then(Value::as_str) else { continue };
                let description = t.get("description").and_then(Value::as_str).map(|d| format!("[{}] {d}", s.name)).unwrap_or_default();
                out.push(json!({ "type": "function", "function": { "name": format!("{}{SEPARATOR}{name}", s.name), "description": description, "parameters": t.get("inputSchema").cloned().unwrap_or(json!({ "type": "object", "properties": {} })) } }));
            }
        }
        out
    }

    /// `server__tool` → the server and its tool's own name.
    pub fn route(&self, full: &str) -> Option<(Arc<Server>, String)> {
        let (name, tool) = full.split_once(SEPARATOR)?;
        let server = self.list().into_iter().find(|s| s.name == name)?;
        Some((server, tool.to_string()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_both_transports_and_expands_env() {
        let env = |k: &str| match k {
            "HOME" => Some("/home/me".to_string()),
            "FEADS_TOKEN" => Some("tok-1".to_string()),
            _ => None,
        };
        let text = r#"{ "mcpServers": {
            "Feads Prod": { "type": "http", "url": "https://feads.mcp.exowatt.com/mcp", "headers": { "Authorization": "Bearer ${FEADS_TOKEN}" } },
            "files": { "command": "npx", "args": ["-y", "server-fs", "~/docs", "${MISSING}x"], "env": { "A": "${HOME}/a" }, "cwd": "~/work" },
            "old": { "disabled": true, "url": "https://x" },
            "bad": { "type": "http", "url": "not a url" },
            "weird": { "nothing": true }
        } }"#;
        let list = parse_with(text, &env).unwrap();
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].0, "feads-prod");
        assert_eq!(list[0].1, Spec::Http { url: "https://feads.mcp.exowatt.com/mcp".into(), headers: [("Authorization".to_string(), "Bearer tok-1".to_string())].into_iter().collect() });
        assert_eq!(list[1].0, "files");
        match &list[1].1 {
            Spec::Stdio { command, args, env, cwd } => {
                assert_eq!(command, "npx");
                assert_eq!(args, &["-y", "server-fs", "/home/me/docs", "x"]);
                assert_eq!(env["A"], "/home/me/a");
                assert_eq!(cwd.as_deref(), Some("/home/me/work"));
            }
            _ => panic!("stdio"),
        }
        assert!(parse_with("nope", &env).unwrap_err().contains("not JSON"));
        assert!(parse_with("{}", &env).unwrap_err().contains("no mcpServers"));
        assert_eq!(parse_with(r#"{"servers":{}}"#, &env).unwrap().len(), 0);
        assert_eq!(expand_with("${A}${B", &|k| (k == "A").then(|| "1".into())), "1${B");
    }

    #[test]
    fn sse_and_json_bodies() {
        let m = HttpTransport::messages_in("text/event-stream", b"event: message\ndata: {\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{}}\n\ndata: [{\"id\":2}]\n");
        assert_eq!(m.len(), 2);
        let m = HttpTransport::messages_in("application/json", b"{\"id\":\"1\"}");
        assert_eq!(m[0]["id"], "1");
        assert!(HttpTransport::messages_in("application/json", b"nope").is_empty());
    }
}
