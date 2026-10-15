//! The settings the crate reads, as a snapshot of the JSON `client/app/src/omega/settings.ts`
//! describes (Rust mirrors it in `omega-core/src/settings.rs`; this crate reads the JSON so it
//! never depends on that struct's exact shape). Secrets come from the keychain by name; the
//! model and Jev keys come from Omegastar (see [`crate::omegastar`]), never from settings.

use std::collections::BTreeMap;
use std::sync::{Mutex, RwLock};

use serde::{Deserialize, Serialize};
use serde_json::Value;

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

/// Who is signed in to Omegastar (`omegastar.account`); the provisioned keys are theirs.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct OmegastarWho {
    pub email: String,
    pub person_id: String,
}

/// The `omegastar` part: the server the keys come from and who signed in there.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct OmegastarPart {
    pub url: String,
    pub account: Option<OmegastarWho>,
}

impl Default for OmegastarPart {
    fn default() -> Self {
        OmegastarPart { url: omega_core::settings::OMEGASTAR_URL.into(), account: None }
    }
}

/// The parts of Settings this crate reads.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct AgentSettings {
    pub agent: AgentPart,
    pub jev: JevPart,
    pub mcp: McpPart,
    pub omegastar: OmegastarPart,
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

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn reads_the_window_shape() {
        let v = json!({
            "version": 1,
            "appearance": {"theme": "dark"},
            "agent": {"lane": "anthropic", "model": "opus", "gatewayUrl": "https://gw.example", "maxTurns": 9999, "pageContext": false,
                      "modelNames": {"gateway": {"opus": "exowatt/opus-5"}}},
            "jev": {"enabled": false, "maxActions": 10},
            "mcp": {"port": 4140},
            "cloud": {"url": "https://cloud.example:8443", "fingerprint": "ab"},
            "omegastar": {"url": "https://os.example", "clientId": "c", "account": {"email": "a@exowatt.com", "name": "A", "personId": "p1", "via": "oauth_key"}},
            "secrets": {"anthropicKey": true}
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
        assert_eq!(s.omegastar.url, "https://os.example");
        assert_eq!(s.omegastar.account.unwrap().person_id, "p1");
        assert_eq!(AgentSettings::from_json(&json!({})), AgentSettings::default());
        // A settings.json from the Copper Cloud days: its lane is the gateway, the rest kept.
        let old = AgentSettings::from_json(&json!({"agent": {"lane": "cloud", "maxTurns": 9}, "cloud": {"url": "https://c"}}));
        assert_eq!((old.agent.lane, old.max_turns()), (Lane::Gateway, 9));
    }
}
