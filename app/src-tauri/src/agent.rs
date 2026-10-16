//! The agent pane, Jev and Omegastar's keys in the app: wires `crates/omega-agent` to [`Core`]
//! (settings, the keychain, the page bridge, the driver tracker) and exposes the Tauri commands
//! docs/agents.md names: `agent_ask`, `agent_stop`, `agent_new_chat`, `agent_chat_get`,
//! `agent_servers_reload` (plus `agent_seed` for pictures, `agent_test` for Settings ›
//! Intelligence › Test, `agent_open_mcp_json`, `intelligence_status`, `intelligence_refresh`).

use std::path::Path;
use std::sync::{Arc, Weak};

use omega_agent::agent::ToolHost;
use omega_agent::drivers::DriverSink;
use omega_agent::intelligence::Intel;
use omega_agent::settings::{AgentSettings, Secrets, SettingsSource};
use omega_agent::{Agent, AgentHost, AgentState, JevProvider, KeysStatus, OmegastarKeys, Servers, TabInfo};
use omega_data::OmegaData;
use omega_mcp::{BoxFuture, Caller, DriverTracker, Step, Tool, ToolOutput};
use serde::Deserialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::Core;

type Res<T> = Result<T, String>;

/// What the commands reach: the agent, Omegastar's keys (the Jev provider lives in the registry).
pub struct AgentCore {
    pub agent: Arc<Agent>,
    pub keys: Arc<OmegastarKeys>,
    pub intel: Arc<Intel>,
    pub servers: Arc<Servers>,
}

// ---------- adapters over Core ----------

struct CoreSettings(Weak<Core>);

impl CoreSettings {
    fn core(&self) -> Arc<Core> {
        self.0.upgrade().expect("Omega Star's core is gone")
    }
}

impl SettingsSource for CoreSettings {
    fn settings(&self) -> AgentSettings {
        let s = self.core().settings();
        let mut out = AgentSettings::from_json(&serde_json::to_value(&s).unwrap_or(Value::Null));
        // The server the sign-in's token belongs to (OMEGASTAR_URL in dev wins, as for the mirror).
        out.omegastar.url = omega_data::server_url(&omega_data::Saved { url: s.omegastar.url, ..Default::default() });
        out
    }
}

struct CoreSecrets(Arc<dyn omega_core::Secrets>);

impl Secrets for CoreSecrets {
    fn get(&self, name: &str) -> Option<String> {
        self.0.secret(name)
    }
    fn set(&self, name: &str, value: Option<&str>) -> Result<(), String> {
        self.0.set_secret(name, value)
    }
}

struct CoreHost {
    app: AppHandle,
    core: Weak<Core>,
}

impl AgentHost for CoreHost {
    fn emit(&self, event: &str, payload: Value) {
        if let Err(e) = self.app.emit(event, payload) {
            tracing::warn!("emitting {event}: {e}");
        }
    }
    fn active_tab(&self) -> Option<TabInfo> {
        let core = self.core.upgrade()?;
        let s = omega_mcp::SessionHost::session(core.as_ref());
        let space = s.space(&s.active_space)?;
        let id = space.active_tab.clone()?;
        let tab = s.tabs_by_id.get(&id)?;
        Some(TabInfo { id: tab.id.clone(), title: tab.title.clone(), kind: tab.page.kind.clone() })
    }
}

/// The tracker as the pane's tool host: every call is recorded and a stopped pane is refused.
struct TrackerTools(Arc<DriverTracker>);

impl ToolHost for TrackerTools {
    fn tools(&self) -> Vec<Tool> {
        self.0.tools()
    }
    fn call<'a>(&'a self, name: &'a str, args: Value, caller: &'a Caller) -> BoxFuture<'a, ToolOutput> {
        Box::pin(async move { self.0.call(name, args, caller).await.unwrap_or_else(|| ToolOutput::error(format!("no tool named {name}"))) })
    }
    fn tracks(&self) -> bool {
        true
    }
}

/// The tracker as the driver sink for Jev runs and pane questions: `begin`/`end` hold the run
/// live, Jev's phases become steps (their words in `tool`, which the card shows), Stop on the
/// card is read before each action, and how a run ended is its last row.
struct TrackerSink(Arc<DriverTracker>, std::sync::Mutex<std::collections::HashMap<u64, String>>);

fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

impl DriverSink for TrackerSink {
    fn begin(&self, caller: &Caller, goal: Option<&str>, _tab: Option<TabInfo>, byline: Option<&str>) {
        let goal = match (goal, byline) {
            (Some(g), Some(b)) => Some(format!("{g} · {b}")),
            (g, _) => g.map(str::to_string),
        };
        self.0.begin(caller, goal.as_deref());
    }
    fn thought(&self, caller: &Caller, text: &str) {
        // The tracker keeps a driver's latest `reason`; the model's words go there as a step with
        // no tool would be wrong, so they ride on the next call's reason instead.
        let _ = (caller, text);
    }
    fn began(&self, caller: &Caller, _tool: &str, args: &Value, title: &str, acts: bool) -> Result<u64, String> {
        if acts && self.0.is_stopped(&caller.id) {
            return Err(omega_mcp::REFUSAL_TEXT.to_string());
        }
        if acts {
            self.0.set_acting(caller, true);
        }
        let ticket = now_ms();
        let element = args.get("element").and_then(Value::as_str).unwrap_or("");
        let words = if element.is_empty() { title.to_string() } else { format!("{title} · {element}") };
        self.1.lock().unwrap().insert(ticket, words);
        Ok(ticket)
    }
    fn ended(&self, caller: &Caller, ticket: u64, ok: bool, error: Option<&str>, title: Option<&str>) {
        let began = self.1.lock().unwrap().remove(&ticket).unwrap_or_default();
        let words = title.map(str::to_string).unwrap_or(began);
        self.0.step(caller, Step { tool: words, reason: None, element: None, ok, error: error.map(str::to_string), ms: now_ms().saturating_sub(ticket), at: ticket });
        self.0.set_acting(caller, false);
    }
    fn outcome(&self, _caller: &Caller, _outcome: Value) {}
    fn finish(&self, caller: &Caller, status: &str, note: &str) {
        // The card keeps its last rows after the run: how it ended is the last one.
        let (word, ok) = match status {
            "done" => ("Done", true),
            "blocked" => ("Blocked", false),
            "budget" => ("Out of budget", false),
            "error" => ("Error", false),
            "stopped" => ("Stopped by you", true),
            _ => ("Ended", true),
        };
        if caller.kind == omega_mcp::CallerKind::Jev || !note.is_empty() {
            let line = if note.is_empty() { word.to_string() } else { format!("{word} — {note}") };
            let at = now_ms();
            self.0.step(caller, Step { tool: line, reason: None, element: None, ok, error: None, ms: 0, at });
        }
        self.0.end(caller);
    }
    fn stop_requested(&self, caller: &Caller) -> bool {
        self.0.is_stopped(&caller.id)
    }
    fn stop(&self, id: &str) -> bool {
        self.0.stop(id)
    }
    fn resume(&self, id: &str) {
        self.0.resume(id);
    }
    fn list(&self) -> Value {
        self.0.snapshot()
    }
}

/// Build the agent, register Jev's tools into the app's registry, connect mcp.json servers and
/// start fetching Omegastar's keys. Call from setup, after `Core` exists.
pub fn setup(app: &AppHandle, core: &Arc<Core>, dir: &Path) -> Arc<AgentCore> {
    let settings: Arc<dyn SettingsSource> = Arc::new(CoreSettings(Arc::downgrade(core)));
    let secrets: Arc<dyn Secrets> = Arc::new(CoreSecrets(core.secrets()));
    let intel = Intel::new(settings, secrets);
    let host: Arc<dyn AgentHost> = Arc::new(CoreHost { app: app.clone(), core: Arc::downgrade(core) });
    let tracker = core.tracker();
    let drivers: Arc<dyn DriverSink> = Arc::new(TrackerSink(tracker.clone(), Default::default()));
    let bridge = core.page_bridge();

    let jev = JevProvider::new(intel.clone(), bridge.clone(), drivers.clone(), host.clone());
    tracker.registry().add(jev);

    let servers = Arc::new(Servers::new(dir));
    let tools: Arc<dyn ToolHost> = Arc::new(TrackerTools(tracker.clone()));
    let agent = Agent::new(intel.clone(), tools, servers.clone(), bridge, drivers, host.clone(), dir);
    let keys = OmegastarKeys::new(intel.clone(), host, dir);
    follow_keys(app, core, &keys, &agent);

    // Stop on the pane's card ends its question.
    let weak_agent = Arc::downgrade(&agent);
    tracker.on_stop(move |caller| {
        if caller.id == "agent-pane" {
            if let Some(a) = weak_agent.upgrade() {
                a.stop();
            }
        }
    });
    // A lane or key change redraws the pane's model pill and setup state.
    let weak_agent = Arc::downgrade(&agent);
    core.on_settings(move |_| {
        if let Some(a) = weak_agent.upgrade() {
            a.announce();
        }
    });
    let (s2, k2) = (servers.clone(), keys.clone());
    tauri::async_runtime::spawn(async move {
        k2.start();
        s2.reload().await;
    });
    // Dev only (`OMEGA_STAR_DEV_SEED=1`): `agent_seed` and `agent_pane` as MCP tools, so a script
    // can picture the pane without a model or a window to type in. Never on by default.
    if std::env::var("OMEGA_STAR_DEV_SEED").is_ok_and(|v| v == "1") {
        tracker.registry().add(Arc::new(DevSeed { agent: Arc::downgrade(&agent), app: app.clone() }));
    }
    let out = Arc::new(AgentCore { agent, keys, intel, servers });
    let a = out.agent.clone();
    tauri::async_runtime::spawn(async move {
        // Once the servers have answered, the pane's count is right.
        tokio::time::sleep(std::time::Duration::from_millis(1500)).await;
        a.announce();
    });
    out
}

/// Omegastar's keys follow the sign-in: fetched again on every new token or server, the pane
/// redrawn when they change, and a 401 signs the app out (if that token is still the one).
fn follow_keys(app: &AppHandle, core: &Arc<Core>, keys: &Arc<OmegastarKeys>, agent: &Arc<Agent>) {
    let weak = Arc::downgrade(keys);
    core.on_settings(move |_| {
        if let Some(k) = weak.upgrade() {
            k.follow();
        }
    });
    let weak_agent = Arc::downgrade(agent);
    keys.on_change(move || {
        if let Some(a) = weak_agent.upgrade() {
            a.announce();
        }
    });
    let app = app.clone();
    keys.on_refused(move |token| {
        // Managed after this setup runs, so looked up when needed.
        if let Some(data) = app.try_state::<Arc<OmegaData>>() {
            data.token_refused(token);
        }
    });
}

/// Dev-only MCP tools (see [`setup`]).
struct DevSeed {
    agent: Weak<Agent>,
    app: AppHandle,
}

impl omega_mcp::ToolProvider for DevSeed {
    fn tools(&self) -> Vec<Tool> {
        vec![
            Tool::new("agent_seed", "Dev only: fill the agent pane with a made-up conversation (chat | running | jev | driver | cutoff | empty).", json!({ "scenario": { "type": "string" } }), &["scenario"], false),
            Tool::new("agent_pane", "Dev only: open or close the agent pane, or the settings dialog at a section.", json!({ "open": { "type": "boolean" }, "settings": { "type": "string", "description": "intelligence | agents | jev" } }), &[], false),
        ]
    }
    fn call<'a>(&'a self, name: &'a str, args: Value, _caller: &'a Caller) -> Option<BoxFuture<'a, ToolOutput>> {
        match name {
            "agent_seed" => Some(Box::pin(async move {
                let Some(agent) = self.agent.upgrade() else { return ToolOutput::error("gone") };
                match agent.seed(args.get("scenario").and_then(Value::as_str).unwrap_or("chat")) {
                    Ok(()) => ToolOutput::text("seeded"),
                    Err(e) => ToolOutput::error(e),
                }
            })),
            "agent_pane" => Some(Box::pin(async move {
                let _ = self.app.emit("agent_dev", json!({ "open": args.get("open"), "settings": args.get("settings") }));
                ToolOutput::text("ok")
            })),
            _ => None,
        }
    }
}

// ---------- commands ----------

#[derive(Deserialize)]
pub struct AskArgs {
    text: String,
    #[serde(default, rename = "withPage")]
    with_page: Option<bool>,
}

#[tauri::command]
pub async fn agent_ask(ac: State<'_, Arc<AgentCore>>, args: AskArgs) -> Res<()> {
    let with_page = args.with_page.unwrap_or_else(|| ac.intel.settings.settings().agent.page_context);
    ac.agent.ask(&args.text, with_page);
    Ok(())
}

#[tauri::command]
pub async fn agent_stop(ac: State<'_, Arc<AgentCore>>) -> Res<()> {
    ac.agent.stop();
    Ok(())
}

#[tauri::command]
pub async fn agent_new_chat(ac: State<'_, Arc<AgentCore>>) -> Res<()> {
    ac.agent.clear();
    Ok(())
}

#[tauri::command]
pub async fn agent_chat_get(ac: State<'_, Arc<AgentCore>>) -> Res<AgentState> {
    Ok(ac.agent.state())
}

#[tauri::command]
pub async fn agent_servers_reload(ac: State<'_, Arc<AgentCore>>) -> Res<Vec<Value>> {
    ac.servers.reload().await;
    ac.agent.announce();
    Ok(ac.servers.infos())
}

#[tauri::command]
pub async fn agent_test(ac: State<'_, Arc<AgentCore>>) -> Res<String> {
    ac.agent.test().await
}

/// Writes an empty mcp.json if there is none and opens it in the system editor; returns the path.
#[tauri::command]
pub async fn agent_open_mcp_json(ac: State<'_, Arc<AgentCore>>) -> Res<String> {
    let path = ac.servers.ensure_file()?;
    let shown = path.display().to_string();
    #[cfg(target_os = "macos")]
    let _ = std::process::Command::new("open").arg(&path).spawn();
    #[cfg(target_os = "linux")]
    let _ = std::process::Command::new("xdg-open").arg(&path).spawn();
    #[cfg(target_os = "windows")]
    let _ = std::process::Command::new("cmd").args(["/C", "start", "", &shown]).spawn();
    Ok(shown)
}

#[derive(Deserialize)]
pub struct SeedArgs {
    scenario: String,
}

/// Dev only: a made-up conversation (chat | running | jev | driver | cutoff | empty).
#[tauri::command]
pub async fn agent_seed(ac: State<'_, Arc<AgentCore>>, args: SeedArgs) -> Res<AgentState> {
    ac.agent.seed(&args.scenario)?;
    Ok(ac.agent.state())
}

/// What Omegastar provides and when (never a key), for Settings › Intelligence.
#[tauri::command]
pub async fn intelligence_status(ac: State<'_, Arc<AgentCore>>) -> Res<KeysStatus> {
    Ok(ac.keys.status())
}

/// Settings › Intelligence › Check now: ask Omegastar again.
#[tauri::command]
pub async fn intelligence_refresh(ac: State<'_, Arc<AgentCore>>) -> Res<KeysStatus> {
    ac.keys.refresh().await;
    ac.agent.announce();
    Ok(ac.keys.status())
}
