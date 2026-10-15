//! Model access (Copper's docs/intelligence.md): two lanes, three tiers, floating names on
//! the gateway, and the keys in force once this machine's settings are merged with what
//! Omegastar provides. Never log a key.

use std::collections::BTreeMap;
use std::sync::{Arc, Mutex, OnceLock};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::settings::{AgentSettings, Secrets, DEFAULT_GATEWAY_URL, DEFAULT_JEV_ENDPOINT, DEFAULT_JEV_MODEL};

/// Where model access comes from.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Lane {
    /// The OpenAI-compatible gateway (LiteLLM) with the router key Omegastar provides. A
    /// settings.json from before Omegastar said `cloud` for the same thing.
    #[default]
    #[serde(alias = "cloud")]
    Gateway,
    /// Anthropic's Messages API with this machine's own API key.
    Anthropic,
}

impl Lane {
    pub fn name(self) -> &'static str {
        match self {
            Lane::Gateway => "gateway",
            Lane::Anthropic => "anthropic",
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

/// What Omegastar provides (`GET /api/v1/intelligence`, the shape of Copper Cloud's
/// `/v1/intelligence`), read leniently: any part may be missing, null or the wrong type.
#[derive(Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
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

/// Settings, secrets and what Omegastar provides, in one place: every call asks it for the
/// keys in force. The Omegastar lane ([`crate::omegastar`]) writes `provided` after each fetch.
pub struct Intel {
    pub settings: Arc<dyn crate::settings::SettingsSource>,
    pub secrets: Arc<dyn Secrets>,
    pub provided: Mutex<Option<CloudProvided>>,
    /// The model's own name from the last answer, for Settings and the pane's menu.
    pub answered_by: Mutex<Option<String>>,
    /// Asks the Omegastar lane to fetch again (a call found its key missing).
    wanted: Mutex<Option<Wanted>>,
}

type Wanted = Arc<dyn Fn() + Send + Sync>;

impl Intel {
    pub fn new(settings: Arc<dyn crate::settings::SettingsSource>, secrets: Arc<dyn Secrets>) -> Arc<Intel> {
        Arc::new(Intel { settings, secrets, provided: Mutex::new(None), answered_by: Mutex::new(None), wanted: Mutex::new(None) })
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

    /// Who fetches the keys again when a call finds one missing.
    pub fn on_missing(&self, f: impl Fn() + Send + Sync + 'static) {
        *self.wanted.lock().unwrap() = Some(Arc::new(f));
    }

    /// A call needed a key that isn't there (or was refused): ask Omegastar again.
    pub fn missing(&self) {
        let wanted = self.wanted.lock().unwrap().clone();
        if let Some(f) = wanted {
            f();
        }
    }
}

/// The keys and names in force for one call, and where each came from.
#[derive(Clone, Default, PartialEq)]
pub struct Effective {
    /// The lane in force: Gateway (Omegastar's router key), or Anthropic (this machine's key).
    pub lane: Lane,
    /// `omegastar` when Omegastar's router key decides the lane, else `local`.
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
    /// The Omegastar server the keys came from.
    pub provider_host: Option<String>,
}

pub const OMEGASTAR: &str = "omegastar";

/// What `{:?}` prints for a key: whether there is one, never the key.
fn redacted(key: Option<&str>) -> &'static str {
    if key.is_some_and(|k| !k.is_empty()) { "<redacted>" } else { "<none>" }
}

impl std::fmt::Debug for CloudProvided {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("CloudProvided")
            .field("jev_key", &redacted(self.jev_key.as_deref()))
            .field("jev_endpoint", &self.jev_endpoint)
            .field("jev_model", &self.jev_model)
            .field("router_key", &redacted(self.router_key.as_deref()))
            .field("router_url", &self.router_url)
            .field("max_turns", &self.max_turns)
            .field("updated_at", &self.updated_at)
            .field("host", &self.host)
            .field("fetched_at", &self.fetched_at)
            .finish()
    }
}

impl std::fmt::Debug for Effective {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Effective")
            .field("lane", &self.lane)
            .field("lane_source", &self.lane_source)
            .field("local_lane", &self.local_lane)
            .field("tier", &self.tier)
            .field("gateway_key", &redacted(Some(&self.gateway_key)))
            .field("gateway_url", &self.gateway_url)
            .field("anthropic_key", &redacted(Some(&self.anthropic_key)))
            .field("gateway_names", &self.gateway_names)
            .field("anthropic_names", &self.anthropic_names)
            .field("jev_key", &redacted(Some(&self.jev_key)))
            .field("jev_endpoint", &self.jev_endpoint)
            .field("jev_model", &self.jev_model)
            .field("jev_enabled", &self.jev_enabled)
            .field("max_turns", &self.max_turns)
            .field("turn_source", &self.turn_source)
            .field("sources", &self.sources)
            .field("provider_host", &self.provider_host)
            .finish()
    }
}

fn web(s: Option<&str>) -> Option<String> {
    let v = s.unwrap_or("").trim();
    let url = url::Url::parse(v).ok()?;
    (matches!(url.scheme(), "http" | "https") && url.host().is_some()).then(|| v.trim_end_matches('/').to_string())
}

/// A value typed here that isn't the standard one.
fn custom(value: &str, standard: &str) -> bool {
    let v = value.trim();
    !v.is_empty() && v.trim_matches('/') != standard.trim_matches('/')
}

fn trimmed(s: Option<String>) -> String {
    s.unwrap_or_default().trim().to_string()
}

/// A provided value wins, then one typed here, then the standard one; with where it came from.
fn pick(provided: Option<String>, local: &str, standard: &str) -> (String, &'static str) {
    if let Some(v) = provided {
        return (v, OMEGASTAR);
    }
    if custom(local, standard) {
        return (local.trim().trim_end_matches('/').to_string(), "local");
    }
    (standard.to_string(), "default")
}

/// One typed here wins, then the provided one, then the standard one.
fn pick_local_first(provided: Option<String>, local: &str, standard: &str) -> (String, &'static str) {
    if custom(local, standard) {
        return (local.trim().to_string(), "local");
    }
    match provided {
        Some(v) => (v, OMEGASTAR),
        None => (standard.to_string(), "default"),
    }
}

impl Effective {
    /// This machine's settings merged with what Omegastar provides, field by field as Copper's
    /// `Intelligence.merge` does: Omegastar's router key wins the key, its address and the
    /// lane; the Jev key only ever comes from Omegastar. An address typed here (Settings JSON
    /// or MCP) still beats the default.
    pub fn new(settings: &AgentSettings, secrets: &dyn Secrets, provided: Option<&CloudProvided>) -> Effective {
        let anthropic_key = trimmed(secrets.get("anthropicKey"));
        let mut e = Effective {
            lane: settings.agent.lane,
            lane_source: "local",
            local_lane: settings.agent.lane,
            tier: settings.agent.model,
            anthropic_key,
            gateway_names: settings.agent.model_names.gateway.clone(),
            anthropic_names: settings.agent.model_names.anthropic.clone(),
            jev_enabled: settings.jev.enabled,
            max_turns: settings.max_turns(),
            turn_source: "local",
            provider_host: provided.and_then(|c| c.host.clone()),
            ..Effective::default()
        };
        let src = if e.anthropic_key.is_empty() { "none" } else { "local" };
        e.sources.insert("anthropicKey".into(), src.into());
        e.merge_router(settings, provided);
        e.merge_jev(settings, provided);
        if let Some(n) = provided.and_then(|c| c.max_turns) {
            e.max_turns = n;
            e.turn_source = OMEGASTAR;
        }
        e
    }

    fn source(&mut self, key: &str, from: &str) {
        self.sources.insert(key.into(), from.into());
    }

    /// The router: Omegastar's key wins the key, the address and the lane.
    fn merge_router(&mut self, settings: &AgentSettings, provided: Option<&CloudProvided>) {
        let key = trimmed(provided.and_then(|c| c.router_key.clone()));
        let url = if key.is_empty() { None } else { web(provided.and_then(|c| c.router_url.as_deref())) };
        let (gateway_url, url_source) = pick(url, &settings.agent.gateway_url, DEFAULT_GATEWAY_URL);
        self.gateway_url = gateway_url;
        self.source("gatewayUrl", url_source);
        if key.is_empty() {
            self.source("gatewayKey", "none");
            self.source("lane", "local");
            return;
        }
        self.gateway_key = key;
        self.lane = Lane::Gateway;
        self.lane_source = OMEGASTAR;
        self.source("gatewayKey", OMEGASTAR);
        self.source("lane", OMEGASTAR);
    }

    /// Jev: Omegastar's key; its endpoint and model unless this machine names others.
    fn merge_jev(&mut self, settings: &AgentSettings, provided: Option<&CloudProvided>) {
        self.jev_key = trimmed(provided.and_then(|c| c.jev_key.clone()));
        let from_omegastar = !self.jev_key.is_empty();
        self.source("jevKey", if from_omegastar { OMEGASTAR } else { "none" });
        let endpoint = provided.filter(|_| from_omegastar).and_then(|c| web(c.jev_endpoint.as_deref()));
        let (endpoint, endpoint_source) = pick_local_first(endpoint, &settings.jev.endpoint, DEFAULT_JEV_ENDPOINT);
        self.jev_endpoint = endpoint;
        self.source("jevEndpoint", endpoint_source);
        let model = provided.and_then(|c| c.jev_model.clone()).map(|m| m.trim().to_string()).filter(|m| !m.is_empty());
        let (model, model_source) = pick_local_first(model, &settings.jev.model, DEFAULT_JEV_MODEL);
        self.jev_model = model;
        self.source("jevModel", model_source);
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
            Lane::Gateway => "Omegastar hasn't provided a model key yet (Settings › Intelligence).",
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
        let given = CloudProvided { jev_key: Some("ts-os".into()), jev_endpoint: Some("https://jev.os.example/v1".into()), jev_model: Some("jev-os".into()), router_key: Some("sk-os".into()), router_url: Some("https://gw.os.example".into()), max_turns: Some(100), host: Some("os.example".into()), ..Default::default() };
        let s = MemorySettings::default();
        let e = Effective::new(&s.settings(), &s, Some(&given));
        assert_eq!(e.lane, Lane::Gateway);
        assert_eq!(e.lane_source, "omegastar");
        assert_eq!(e.gateway_key, "sk-os");
        assert_eq!(e.gateway_url, "https://gw.os.example");
        assert_eq!(e.jev_key, "ts-os");
        assert_eq!(e.jev_endpoint, "https://jev.os.example/v1");
        assert_eq!(e.jev_model, "jev-os");
        assert_eq!(e.max_turns, 100);
        assert_eq!(e.turn_source, "omegastar");
        assert_eq!(e.provider_host.as_deref(), Some("os.example"));
        assert!(e.model_ready() && e.jev_ready());
        assert_eq!(e.model(None), "sonnet");

        // Keys left in the keychain by older builds count for nothing; the Anthropic lane chosen
        // here still loses the lane to Omegastar's router key.
        let s = MemorySettings::default().with_secret("jevKey", "ts-mine").with_secret("gatewayKey", "sk-mine").with_secret("anthropicKey", "sk-ant");
        s.update(|x| {
            x.agent.lane = Lane::Anthropic;
            x.jev.endpoint = "https://jev.mine/v1".into();
        });
        let e = Effective::new(&s.settings(), &s, Some(&given));
        assert_eq!((e.jev_key.as_str(), e.jev_endpoint.as_str()), ("ts-os", "https://jev.mine/v1"));
        assert_eq!(e.sources["jevEndpoint"], "local");
        assert_eq!(e.lane, Lane::Gateway);
        assert_eq!(e.local_lane, Lane::Anthropic);

        // Nothing provided: the lane chosen here, and its own key; no gateway or Jev key at all.
        let e = Effective::new(&s.settings(), &s, None);
        assert_eq!(e.lane, Lane::Anthropic);
        assert_eq!(e.lane_source, "local");
        assert!(e.model_ready() && !e.jev_ready());
        assert_eq!((e.gateway_key.as_str(), e.jev_key.as_str()), ("", ""));
        assert_eq!(e.model(None), "claude-sonnet-5-5");
        assert_eq!(e.model(Some("exowatt/opus")), "claude-opus-5-5");
        assert_eq!(e.max_turns, 60);

        // The gateway lane, nothing provided yet: not ready, and the hint says why.
        let s = MemorySettings::default().with_secret("gatewayKey", "sk-local");
        let e = Effective::new(&s.settings(), &s, None);
        assert!(!e.model_ready());
        assert_eq!(e.sources["gatewayKey"], "none");
        assert_eq!(e.setup_hint(), "Omegastar hasn't provided a model key yet (Settings › Intelligence).");

        // The default address when Omegastar names none; one typed here beats the default only.
        let bare = CloudProvided { router_key: Some("sk-os".into()), ..Default::default() };
        s.update(|x| x.agent.gateway_url = "https://llm.dev.example.internal/".into());
        let e = Effective::new(&s.settings(), &s, Some(&bare));
        assert!(e.gateway_ready());
        assert_eq!((e.gateway_url.as_str(), e.sources["gatewayUrl"].as_str()), ("https://llm.dev.example.internal", "default"));
        assert_eq!((e.jev_endpoint.as_str(), e.jev_model.as_str()), (DEFAULT_JEV_ENDPOINT, DEFAULT_JEV_MODEL));
        s.update(|x| {
            x.agent.gateway_url = "https://gw.mine/".into();
            x.agent.model_names.gateway.insert("sonnet".into(), "exowatt/claude-sonnet-5-5".into());
        });
        let e = Effective::new(&s.settings(), &s, Some(&bare));
        assert_eq!(e.gateway_url, "https://gw.mine");
        assert_eq!(e.model(None), "sonnet");
        assert_eq!(Effective::new(&s.settings(), &s, Some(&given)).gateway_url, "https://gw.os.example");
    }

    #[test]
    fn debug_never_prints_a_key() {
        let p = CloudProvided::parse(br#"{"jev":{"key":"ts-SECRET"},"router":{"key":"sk-SECRET","url":"https://gw"}}"#).unwrap();
        let s = MemorySettings::default().with_secret("anthropicKey", "sk-ant-SECRET");
        let e = Effective::new(&s.settings(), &s, Some(&p));
        for shown in [format!("{p:?}"), format!("{e:?}")] {
            assert!(!shown.contains("SECRET"), "{shown}");
            assert!(shown.contains("<redacted>"), "{shown}");
        }
    }

    #[test]
    fn missing_keys_ask_again() {
        let s = std::sync::Arc::new(MemorySettings::default());
        let intel = Intel::new(s.clone(), s);
        intel.missing();
        let asked = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let a = asked.clone();
        intel.on_missing(move || {
            a.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        });
        intel.missing();
        intel.missing();
        assert_eq!(asked.load(std::sync::atomic::Ordering::SeqCst), 2);
    }
}
