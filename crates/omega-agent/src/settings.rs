//! The settings the crate reads, as a snapshot of the JSON `client/app/src/omega/settings.ts`
//! describes (Rust mirrors it in `omega-core/src/settings.rs`; this crate reads the JSON so it
//! never depends on that struct's exact shape). Secrets come from the keychain by name.

use std::collections::BTreeMap;
use std::sync::{Mutex, RwLock};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::intelligence::{Lane, Tier};

pub const DEFAULT_GATEWAY_URL: &str = "https://llm.dev.example.internal";
pub const DEFAULT_JEV_ENDPOINT: &str = "https://api.typesafe.ai/v1/systemone";
pub const DEFAULT_JEV_MODEL: &str = "jev-latest";

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ModelNames {
    pub gateway: BTreeMap<String, String>,
    pub anthropic: BTreeMap<String, String>,
}

impl Default for ModelNames {
    fn default() -> Self {
        let m = |a: &[(&str, &str)]| a.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect();
        ModelNames {
            gateway: m(&[("haiku", "haiku"), ("sonnet", "sonnet"), ("opus", "opus")]),
            anthropic: m(&[("haiku", "claude-haiku-5-5"), ("sonnet", "claude-sonnet-5-5"), ("opus", "claude-opus-5-5")]),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AgentPart {
    pub lane: Lane,
    pub model: Tier,
    pub model_names: ModelNames,
    pub gateway_url: String,
    pub max_turns: u32,
    pub page_context: bool,
}

impl Default for AgentPart {
    fn default() -> Self {
        AgentPart {
            lane: Lane::Gateway,
            model: Tier::Sonnet,
            model_names: ModelNames::default(),
            gateway_url: DEFAULT_GATEWAY_URL.into(),
            max_turns: 60,
            page_context: true,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct JevPart {
    pub enabled: bool,
    pub endpoint: String,
    pub model: String,
    pub max_actions: u32,
    pub max_seconds: u32,
}

impl Default for JevPart {
    fn default() -> Self {
        JevPart { enabled: true, endpoint: DEFAULT_JEV_ENDPOINT.into(), model: DEFAULT_JEV_MODEL.into(), max_actions: 60, max_seconds: 180 }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct McpPart {
    pub enabled: bool,
    pub port: u16,
    pub announce: bool,
}

impl Default for McpPart {
    fn default() -> Self {
        McpPart { enabled: true, port: 4124, announce: true }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct CloudAccount {
    pub email: String,
    pub name: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct CloudPart {
    pub url: Option<String>,
    pub fingerprint: Option<String>,
    pub account: Option<CloudAccount>,
}

/// The parts of Settings this crate reads.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct AgentSettings {
    pub agent: AgentPart,
    pub jev: JevPart,
    pub mcp: McpPart,
    pub cloud: CloudPart,
}

impl AgentSettings {
    /// Read from the whole Settings JSON; unknown keys are ignored, missing ones default.
    pub fn from_json(v: &Value) -> AgentSettings {
        serde_json::from_value(v.clone()).unwrap_or_default()
    }

    pub fn max_turns(&self) -> u32 {
        self.agent.max_turns.clamp(1, 500)
    }
}

/// Where settings come from. The app implements it over `omega-core`'s settings store; tests
/// use [`MemorySettings`].
pub trait SettingsSource: Send + Sync + 'static {
    fn settings(&self) -> AgentSettings;
    /// Pairing / unlinking writes `settings.cloud`.
    fn set_cloud(&self, cloud: CloudPart);
}

/// The keychain, by secret name. Values never come back to the window.
pub trait Secrets: Send + Sync + 'static {
    fn get(&self, name: &str) -> Option<String>;
    fn set(&self, name: &str, value: Option<&str>) -> Result<(), String>;
}

/// Settings and secrets in memory (tests, the browser fallback).
#[derive(Default)]
pub struct MemorySettings {
    settings: RwLock<AgentSettings>,
    secrets: Mutex<BTreeMap<String, String>>,
}

impl MemorySettings {
    pub fn new(settings: AgentSettings) -> Self {
        MemorySettings { settings: RwLock::new(settings), secrets: Mutex::new(BTreeMap::new()) }
    }
    pub fn with_secret(self, name: &str, value: &str) -> Self {
        self.secrets.lock().unwrap().insert(name.into(), value.into());
        self
    }
    pub fn update(&self, f: impl FnOnce(&mut AgentSettings)) {
        f(&mut self.settings.write().unwrap());
    }
}

impl SettingsSource for MemorySettings {
    fn settings(&self) -> AgentSettings {
        self.settings.read().unwrap().clone()
    }
    fn set_cloud(&self, cloud: CloudPart) {
        self.settings.write().unwrap().cloud = cloud;
    }
}

impl Secrets for MemorySettings {
    fn get(&self, name: &str) -> Option<String> {
        self.secrets.lock().unwrap().get(name).cloned()
    }
    fn set(&self, name: &str, value: Option<&str>) -> Result<(), String> {
        let mut s = self.secrets.lock().unwrap();
        match value {
            Some(v) if !v.is_empty() => s.insert(name.into(), v.into()),
            _ => s.remove(name),
        };
        Ok(())
    }
}

/// The `cloud` part as the settings JSON carries it.
pub fn cloud_json(c: &CloudPart) -> Value {
    json!({ "url": c.url, "fingerprint": c.fingerprint, "account": c.account })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_window_shape() {
        let v = json!({
            "version": 1,
            "appearance": {"theme": "dark"},
            "agent": {"lane": "anthropic", "model": "opus", "gatewayUrl": "https://gw.example", "maxTurns": 9999, "pageContext": false,
                      "modelNames": {"gateway": {"opus": "exowatt/opus-5"}}},
            "jev": {"enabled": false, "maxActions": 10},
            "mcp": {"port": 4140},
            "cloud": {"url": "https://cloud.example:8443", "fingerprint": "ab", "account": {"email": "a@b", "name": "A"}},
            "secrets": {"gatewayKey": true}
        });
        let s = AgentSettings::from_json(&v);
        assert_eq!(s.agent.lane, Lane::Anthropic);
        assert_eq!(s.agent.model, Tier::Opus);
        assert_eq!(s.max_turns(), 500);
        assert!(!s.agent.page_context);
        assert_eq!(s.agent.model_names.gateway["opus"], "exowatt/opus-5");
        assert_eq!(s.agent.model_names.anthropic["sonnet"], "claude-sonnet-5-5");
        assert!(!s.jev.enabled);
        assert_eq!(s.jev.max_actions, 10);
        assert_eq!(s.jev.endpoint, DEFAULT_JEV_ENDPOINT);
        assert_eq!(s.mcp.port, 4140);
        assert_eq!(s.cloud.account.unwrap().email, "a@b");
        assert_eq!(AgentSettings::from_json(&json!({})), AgentSettings::default());
    }
}
