//! Model access (Copper's docs/intelligence.md): three lanes, three tiers, floating names on
//! the gateway, and the keys in force once this machine's are merged with Copper Cloud's.
//! Never log a key.

use std::collections::BTreeMap;
use std::sync::OnceLock;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::settings::{AgentSettings, Secrets, DEFAULT_GATEWAY_URL, DEFAULT_JEV_ENDPOINT, DEFAULT_JEV_MODEL};

/// Where model access comes from.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Lane {
    /// An OpenAI-compatible gateway (LiteLLM) with an API key.
    #[default]
    Gateway,
    /// Anthropic's Messages API with an API key.
    Anthropic,
    /// Keys from Copper Cloud: its router key goes through the gateway lane.
    Cloud,
}

impl Lane {
    pub fn name(self) -> &'static str {
        match self {
            Lane::Gateway => "gateway",
            Lane::Anthropic => "anthropic",
            Lane::Cloud => "cloud",
        }
    }
}

/// The three sizes.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Tier {
    Haiku,
    #[default]
    Sonnet,
    Opus,
}

impl Tier {
    pub fn name(self) -> &'static str {
        match self {
            Tier::Haiku => "haiku",
            Tier::Sonnet => "sonnet",
            Tier::Opus => "opus",
        }
    }
    pub fn parse(s: &str) -> Option<Tier> {
        match s {
            "haiku" => Some(Tier::Haiku),
            "sonnet" => Some(Tier::Sonnet),
            "opus" => Some(Tier::Opus),
            _ => None,
        }
    }
}

/// The tier a Claude model name belongs to, however it is spelled (`exowatt/opus-5`,
/// `claude-sonnet-4-5-20250929`, `anthropic/claude-opus-5`); `None` for a name that is not a
/// Claude tier (`luna`, `gpt-4o-mini`).
pub fn family(raw: &str) -> Option<Tier> {
    static PATTERN: OnceLock<regex::Regex> = OnceLock::new();
    let pattern = PATTERN.get_or_init(|| {
        regex::Regex::new(r"^(?:claude-)?(?:\d+(?:[.-]\d+)*-)?(haiku|sonnet|opus)(?:-\d+(?:[.-]\d+)*)?(?:-latest)?$")
            .expect("valid pattern")
    });
    let mut name = unprefixed(raw).to_lowercase();
    if let Some(rest) = name.strip_prefix("anthropic/") {
        name = rest.to_string();
    }
    let caps = pattern.captures(&name)?;
    Tier::parse(caps.get(1)?.as_str())
}

/// Without phi's `exowatt/` provider prefix.
pub fn unprefixed(raw: &str) -> String {
    let name = raw.trim();
    if name.to_lowercase().starts_with("exowatt/") {
        name["exowatt/".len()..].to_string()
    } else {
        name.to_string()
    }
}

/// What the gateway is sent for a name: the floating alias for any spelling of a tier.
pub fn gateway_name(raw: &str) -> String {
    match family(raw) {
        Some(t) => t.name().to_string(),
        None => unprefixed(raw),
    }
}

/// What Anthropic is sent for a name: a tier in any spelling becomes our current id for it.
pub fn claude_name(raw: &str, tier: Option<Tier>, current: &BTreeMap<String, String>) -> String {
    let name = raw.trim();
    let fam = family(name).or(if name.is_empty() { tier } else { None });
    if let Some(f) = fam {
        if let Some(id) = current.get(f.name()).filter(|s| !s.trim().is_empty()) {
            // Our current id for the tier (Settings › Intelligence › names, Anthropic column).
            return id.trim().to_string();
        }
    }
    unprefixed(name)
}

/// What Copper Cloud provides (`GET /v1/intelligence`), read leniently: any part may be
/// missing, null or the wrong type.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct CloudProvided {
    pub jev_key: Option<String>,
    pub jev_endpoint: Option<String>,
    pub jev_model: Option<String>,
    pub router_key: Option<String>,
    pub router_url: Option<String>,
    pub max_turns: Option<u32>,
    pub updated_at: Option<String>,
    pub host: Option<String>,
    pub fetched_at: Option<String>,
}

impl CloudProvided {
    /// The server's body. `None` when it is not a JSON object.
    pub fn parse(data: &[u8]) -> Option<CloudProvided> {
        let object: Value = serde_json::from_slice(data).ok()?;
        let object = object.as_object()?;
        let text = |v: Option<&Value>| -> Option<String> {
            let t = v?.as_str()?.trim();
            (!t.is_empty()).then(|| t.to_string())
        };
        let mut out = CloudProvided::default();
        if let Some(jev) = object.get("jev").and_then(Value::as_object) {
            out.jev_key = text(jev.get("key"));
            out.jev_endpoint = text(jev.get("endpoint"));
            out.jev_model = text(jev.get("model"));
        }
        if let Some(router) = object.get("router").and_then(Value::as_object) {
            out.router_key = text(router.get("key"));
            out.router_url = text(router.get("url"));
        }
        // A whole number in 1…500 only.
        out.max_turns = object
            .get("agent")
            .and_then(|a| a.get("max_turns"))
            .and_then(|v| match v {
                Value::Number(n) => n.as_i64().or_else(|| n.as_f64().filter(|f| f.fract() == 0.0).map(|f| f as i64)),
                _ => None,
            })
            .filter(|n| (1..=500).contains(n))
            .map(|n| n as u32);
        out.updated_at = text(object.get("updated_at"));
        Some(out)
    }

    /// The parts that carry a key: `router`, `jev`. Never the key itself.
    pub fn provides(&self) -> Vec<&'static str> {
        let has = |k: &Option<String>| k.as_deref().is_some_and(|k| !k.trim().is_empty());
        let mut out = vec![];
        if has(&self.router_key) {
            out.push("router");
        }
        if has(&self.jev_key) {
            out.push("jev");
        }
        out
    }

    pub fn is_empty(&self) -> bool {
        self.provides().is_empty() && self.jev_endpoint.is_none() && self.jev_model.is_none() && self.router_url.is_none() && self.max_turns.is_none()
    }

    /// Without the keys, for status output.
    pub fn redacted(&self) -> Value {
        serde_json::json!({
            "provides": self.provides(),
            "routerUrl": self.router_url,
            "jevEndpoint": self.jev_endpoint,
            "jevModel": self.jev_model,
            "maxTurns": self.max_turns,
            "updatedAt": self.updated_at,
            "host": self.host,
            "fetchedAt": self.fetched_at,
        })
    }
}

/// Settings, secrets and what the cloud provides, in one place: every call asks it for the
/// keys in force. The cloud client writes `provided` after each refresh.
pub struct Intel {
    pub settings: std::sync::Arc<dyn crate::settings::SettingsSource>,
    pub secrets: std::sync::Arc<dyn Secrets>,
    pub provided: std::sync::Mutex<Option<CloudProvided>>,
    /// The model's own name from the last answer, for Settings and the pane's menu.
    pub answered_by: std::sync::Mutex<Option<String>>,
}

impl Intel {
    pub fn new(settings: std::sync::Arc<dyn crate::settings::SettingsSource>, secrets: std::sync::Arc<dyn Secrets>) -> std::sync::Arc<Intel> {
        std::sync::Arc::new(Intel { settings, secrets, provided: std::sync::Mutex::new(None), answered_by: std::sync::Mutex::new(None) })
    }

    pub fn effective(&self) -> Effective {
        let provided = self.provided.lock().unwrap().clone();
        Effective::new(&self.settings.settings(), self.secrets.as_ref(), provided.as_ref())
    }

    pub fn provided(&self) -> Option<CloudProvided> {
        self.provided.lock().unwrap().clone()
    }

    pub fn set_provided(&self, p: Option<CloudProvided>) {
        *self.provided.lock().unwrap() = p;
    }

    pub fn note_answer(&self, model: Option<&str>) {
        if let Some(m) = model.filter(|m| !m.is_empty()) {
            *self.answered_by.lock().unwrap() = Some(m.to_string());
        }
    }
}

/// The keys and names in force for one call, and where each came from.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Effective {
    /// The lane in force: Gateway (this machine's key or the cloud's), or Anthropic.
    pub lane: Lane,
    /// `cloud` when the cloud's router key decides the lane, else `local`.
    pub lane_source: &'static str,
    /// The lane chosen on this machine.
    pub local_lane: Lane,
    pub tier: Tier,
    pub gateway_key: String,
    pub gateway_url: String,
    pub anthropic_key: String,
    pub gateway_names: BTreeMap<String, String>,
    pub anthropic_names: BTreeMap<String, String>,
    pub jev_key: String,
    pub jev_endpoint: String,
    pub jev_model: String,
    pub jev_enabled: bool,
    pub max_turns: u32,
    pub turn_source: &'static str,
    pub sources: BTreeMap<String, String>,
    pub cloud_host: Option<String>,
}

fn web(s: Option<&str>) -> Option<String> {
    let v = s.unwrap_or("").trim();
    let url = url::Url::parse(v).ok()?;
    (matches!(url.scheme(), "http" | "https") && url.host().is_some()).then(|| v.trim_end_matches('/').to_string())
}

impl Effective {
    /// This machine's settings and secrets merged with the cloud's keys, field by field as
    /// Copper's `Intelligence.merge` does: the cloud's router key wins the key, its address and
    /// the lane; a Jev key typed here wins over the cloud's.
    pub fn new(settings: &AgentSettings, secrets: &dyn Secrets, cloud: Option<&CloudProvided>) -> Effective {
        let mut sources = BTreeMap::new();
        let mut src = |k: &str, v: &str| {
            sources.insert(k.to_string(), v.to_string());
        };
        let trimmed = |s: Option<String>| s.unwrap_or_default().trim().to_string();
        let custom = |value: &str, standard: &str| {
            let v = value.trim();
            !v.is_empty() && v.trim_matches('/') != standard.trim_matches('/')
        };
        let local_gateway = trimmed(secrets.get("gatewayKey"));
        let local_anthropic = trimmed(secrets.get("anthropicKey"));
        let local_jev = trimmed(secrets.get("jevKey"));
        let cloud_router = trimmed(cloud.and_then(|c| c.router_key.clone()));
        let cloud_jev = trimmed(cloud.and_then(|c| c.jev_key.clone()));

        let mut e = Effective {
            lane: settings.agent.lane,
            lane_source: "local",
            local_lane: settings.agent.lane,
            tier: settings.agent.model,
            gateway_key: String::new(),
            gateway_url: DEFAULT_GATEWAY_URL.into(),
            anthropic_key: local_anthropic.clone(),
            gateway_names: settings.agent.model_names.gateway.clone(),
            anthropic_names: settings.agent.model_names.anthropic.clone(),
            jev_key: String::new(),
            jev_endpoint: DEFAULT_JEV_ENDPOINT.into(),
            jev_model: DEFAULT_JEV_MODEL.into(),
            jev_enabled: settings.jev.enabled,
            max_turns: settings.max_turns(),
            turn_source: "local",
            sources: BTreeMap::new(),
            cloud_host: cloud.and_then(|c| c.host.clone()),
        };
        src("anthropicKey", if local_anthropic.is_empty() { "none" } else { "local" });

        // The router: the cloud's key wins the key, the address and the lane.
        if !cloud_router.is_empty() {
            e.gateway_key = cloud_router;
            e.lane = Lane::Gateway;
            e.lane_source = "cloud";
            src("gatewayKey", "cloud");
            src("lane", "cloud");
            if let Some(url) = web(cloud.and_then(|c| c.router_url.as_deref())) {
                e.gateway_url = url;
                src("gatewayUrl", "cloud");
            } else if custom(&settings.agent.gateway_url, DEFAULT_GATEWAY_URL) {
                e.gateway_url = settings.agent.gateway_url.trim_end_matches('/').to_string();
                src("gatewayUrl", "local");
            } else {
                src("gatewayUrl", "default");
            }
        } else {
            src("lane", "local");
            if settings.agent.lane == Lane::Cloud {
                // Chosen the cloud, but it provides no key: nothing is in force on it.
                e.lane = Lane::Cloud;
                src("gatewayKey", "none");
            } else if !local_gateway.is_empty() {
                e.gateway_key = local_gateway;
                src("gatewayKey", "local");
            } else {
                src("gatewayKey", "none");
            }
            if custom(&settings.agent.gateway_url, DEFAULT_GATEWAY_URL) {
                e.gateway_url = settings.agent.gateway_url.trim_end_matches('/').to_string();
                src("gatewayUrl", "local");
            } else {
                src("gatewayUrl", "default");
            }
        }

        // Jev: a key typed here first; else the cloud's.
        let jev_source = if !local_jev.is_empty() {
            e.jev_key = local_jev;
            "local"
        } else if !cloud_jev.is_empty() {
            e.jev_key = cloud_jev;
            "cloud"
        } else {
            "none"
        };
        src("jevKey", jev_source);
        if custom(&settings.jev.endpoint, DEFAULT_JEV_ENDPOINT) {
            e.jev_endpoint = settings.jev.endpoint.trim().to_string();
            src("jevEndpoint", "local");
        } else if jev_source == "cloud" {
            if let Some(endpoint) = web(cloud.and_then(|c| c.jev_endpoint.as_deref())) {
                e.jev_endpoint = endpoint;
                src("jevEndpoint", "cloud");
            } else {
                src("jevEndpoint", "default");
            }
        } else {
            src("jevEndpoint", "default");
        }
        if custom(&settings.jev.model, DEFAULT_JEV_MODEL) {
            e.jev_model = settings.jev.model.trim().to_string();
            src("jevModel", "local");
        } else if let Some(m) = cloud.and_then(|c| c.jev_model.clone()).filter(|m| !m.trim().is_empty()) {
            e.jev_model = m.trim().to_string();
            src("jevModel", "cloud");
        } else {
            src("jevModel", "default");
        }

        // The org's turn budget wins while the cloud sets one.
        if let Some(n) = cloud.and_then(|c| c.max_turns) {
            e.max_turns = n;
            e.turn_source = "cloud";
        }
        e.sources = sources;
        e
    }

    pub fn gateway_ready(&self) -> bool {
        !self.gateway_key.is_empty() && url::Url::parse(&self.gateway_url).is_ok()
    }

    pub fn anthropic_ready(&self) -> bool {
        !self.anthropic_key.is_empty()
    }

    /// The lane in force can be asked.
    pub fn model_ready(&self) -> bool {
        match self.lane {
            Lane::Gateway => self.gateway_ready(),
            Lane::Anthropic => self.anthropic_ready(),
            Lane::Cloud => false,
        }
    }

    /// Jev can be asked at all (Settings › Jev on and a key in force).
    pub fn jev_ready(&self) -> bool {
        self.jev_enabled && !self.jev_key.trim().is_empty()
    }

    /// The name a tier is sent as on the lane in force.
    pub fn name_for(&self, tier: Tier) -> String {
        match self.lane {
            Lane::Anthropic => claude_name(self.anthropic_names.get(tier.name()).map_or("", String::as_str), Some(tier), &self.anthropic_names),
            _ => {
                let named = self.gateway_names.get(tier.name()).map_or("", |s| s.trim());
                if named.is_empty() {
                    tier.name().to_string()
                } else {
                    gateway_name(named)
                }
            }
        }
    }

    /// The model name sent: the chosen tier's, or a full name passed through.
    pub fn model(&self, named: Option<&str>) -> String {
        let candidate = named.unwrap_or("").trim();
        if !candidate.is_empty() {
            if let Some(t) = family(candidate) {
                return self.name_for(t);
            }
            return if self.lane == Lane::Anthropic { candidate.to_string() } else { unprefixed(candidate) };
        }
        self.name_for(self.tier)
    }

    /// Why the pane is not ready, in words, and which setup is the one to do.
    pub fn setup_hint(&self) -> &'static str {
        match self.local_lane {
            Lane::Anthropic => "Add an Anthropic key in Settings › Intelligence.",
            Lane::Cloud => "Pair with Copper Cloud in Settings › Cloud.",
            Lane::Gateway => "Add a gateway key in Settings › Intelligence, or pair with Copper Cloud.",
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::settings::{MemorySettings, SettingsSource};

    #[test]
    fn families() {
        for (name, want) in [
            ("opus", Some(Tier::Opus)),
            ("exowatt/opus-5", Some(Tier::Opus)),
            ("claude-opus-5-5", Some(Tier::Opus)),
            ("anthropic/claude-opus-5", Some(Tier::Opus)),
            ("claude-sonnet-4-5-20250929", Some(Tier::Sonnet)),
            ("claude-3-5-haiku-latest", Some(Tier::Haiku)),
            ("gpt-4o-mini", None),
            ("sonnet-1m", None),
            ("my-opus-proxy", None),
            ("", None),
        ] {
            assert_eq!(family(name), want, "{name}");
        }
        assert_eq!(gateway_name("exowatt/luna"), "luna");
        assert_eq!(gateway_name("claude-sonnet-5-5"), "sonnet");
        let names = crate::settings::ModelNames::default().anthropic;
        assert_eq!(claude_name("", Some(Tier::Haiku), &names), "claude-haiku-5-5");
        assert_eq!(claude_name("exowatt/opus", None, &names), "claude-opus-5-5");
        assert_eq!(claude_name("luna", None, &names), "luna");
    }

    #[test]
    fn cloud_parse() {
        let p = CloudProvided::parse(br#"{"jev":{"key":" ts-1 ","endpoint":"https://jev.example/v1","model":null},"router":{"key":"sk-c","url":"https://gw.example"},"agent":{"max_turns":100},"updated_at":"2026-10-05T12:00:00Z"}"#).unwrap();
        assert_eq!(p.jev_key.as_deref(), Some("ts-1"));
        assert_eq!(p.jev_model, None);
        assert_eq!(p.router_url.as_deref(), Some("https://gw.example"));
        assert_eq!(p.max_turns, Some(100));
        assert_eq!(p.provides(), vec!["router", "jev"]);
        assert_eq!(CloudProvided::parse(br#"{"agent":{"max_turns":0}}"#).unwrap().max_turns, None);
        assert_eq!(CloudProvided::parse(br#"{"agent":{"max_turns":"lots"}}"#).unwrap().max_turns, None);
        assert_eq!(CloudProvided::parse(br#"{"agent":{"max_turns":2.5}}"#).unwrap().max_turns, None);
        assert!(CloudProvided::parse(b"[]").is_none());
        assert!(CloudProvided::parse(b"{}").unwrap().is_empty());
        assert!(!p.redacted().to_string().contains("sk-c"));
    }

    #[test]
    fn merge_rules() {
        let cloud = CloudProvided { jev_key: Some("ts-cloud".into()), jev_endpoint: Some("https://jev.cloud.example/v1".into()), jev_model: Some("jev-cloud".into()), router_key: Some("sk-cloud".into()), router_url: Some("https://gw.cloud.example".into()), max_turns: Some(100), ..Default::default() };
        let s = MemorySettings::default();
        let e = Effective::new(&s.settings(), &s, Some(&cloud));
        assert_eq!(e.lane, Lane::Gateway);
        assert_eq!(e.lane_source, "cloud");
        assert_eq!(e.gateway_key, "sk-cloud");
        assert_eq!(e.gateway_url, "https://gw.cloud.example");
        assert_eq!(e.jev_key, "ts-cloud");
        assert_eq!(e.jev_endpoint, "https://jev.cloud.example/v1");
        assert_eq!(e.jev_model, "jev-cloud");
        assert_eq!(e.max_turns, 100);
        assert_eq!(e.turn_source, "cloud");
        assert!(e.model_ready() && e.jev_ready());
        assert_eq!(e.model(None), "sonnet");

        // This machine's Jev key and Anthropic lane: the cloud still decides the model lane.
        let s = MemorySettings::default().with_secret("jevKey", "ts-mine").with_secret("anthropicKey", "sk-ant");
        s.update(|x| x.agent.lane = Lane::Anthropic);
        let e = Effective::new(&s.settings(), &s, Some(&cloud));
        assert_eq!(e.jev_key, "ts-mine");
        assert_eq!(e.sources["jevEndpoint"], "default");
        assert_eq!(e.lane, Lane::Gateway);
        assert_eq!(e.local_lane, Lane::Anthropic);

        // No cloud: the lane chosen here, and its own key.
        let e = Effective::new(&s.settings(), &s, None);
        assert_eq!(e.lane, Lane::Anthropic);
        assert_eq!(e.lane_source, "local");
        assert!(e.model_ready());
        assert_eq!(e.model(None), "claude-sonnet-5-5");
        assert_eq!(e.model(Some("exowatt/opus")), "claude-opus-5-5");
        assert_eq!(e.max_turns, 60);

        // Cloud lane chosen, nothing provided: not ready, with the right hint.
        let s = MemorySettings::default();
        s.update(|x| x.agent.lane = Lane::Cloud);
        let e = Effective::new(&s.settings(), &s, None);
        assert!(!e.model_ready());
        assert_eq!(e.setup_hint(), "Pair with Copper Cloud in Settings › Cloud.");

        // Gateway lane with a local key and a custom address.
        let s = MemorySettings::default().with_secret("gatewayKey", "sk-local");
        s.update(|x| x.agent.gateway_url = "https://llm.dev.example.internal/".into());
        let e = Effective::new(&s.settings(), &s, None);
        assert!(e.gateway_ready());
        assert_eq!(e.sources["gatewayUrl"], "default");
        s.update(|x| {
            x.agent.gateway_url = "https://gw.mine/".into();
            x.agent.model_names.gateway.insert("sonnet".into(), "exowatt/claude-sonnet-5-5".into());
        });
        let e = Effective::new(&s.settings(), &s, None);
        assert_eq!(e.gateway_url, "https://gw.mine");
        assert_eq!(e.model(None), "sonnet");
    }
}
