//! Settings: everything a person can change outside the session (look, the agent, Jev, the MCP
//! server, Copper Cloud, the Omegastar sign-in). Mirrors `app/src/omega/settings.ts` exactly (camelCase JSON, the same
//! defaults and limits), stored as `settings.json` beside `session.json`.
//!
//! * [`Settings::apply_patch`] is `settings_set`: a deep merge where unknown keys are refused,
//!   values are type-checked, enums checked, numbers clamped and URLs checked. `version`,
//!   `secrets`, `cloud` and `omegastar` aren't patchable (cloud is set by pairing, through
//!   [`Settings::set_cloud`]; omegastar by signing in, through [`Settings::set_omegastar`]).
//! * Secrets never live here: they go to the OS keychain through a [`Secrets`] store; settings
//!   only carry `secrets.<name>: bool`.
//! * [`patch_schema`] is the JSON Schema of a patch (the MCP tool `omega_settings_set` uses it);
//!   the validator walks the same schema, so the two can't drift.

use std::collections::HashMap;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

use crate::store::write_atomic;

pub const SETTINGS_FILE: &str = "settings.json";

/// The secrets settings know about (stored in the keychain, never returned).
pub const SECRET_NAMES: [&str; 6] = ["gatewayKey", "anthropicKey", "jevKey", "cloudSession", "cloudInstanceKey", "omegastarToken"];

/// Production Omegastar, the default `omegastar.url`.
pub const OMEGASTAR_URL: &str = "https://omegastar.exowatt.com";

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Theme {
    System,
    Light,
    Dark,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Density {
    Comfortable,
    Compact,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ModelTier {
    Haiku,
    Sonnet,
    Opus,
}

/// Where model access comes from.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Lane {
    Gateway,
    Anthropic,
    Cloud,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Appearance {
    pub theme: Theme,
    pub density: Density,
    pub reduce_motion: bool,
    /// px, 200–420
    pub sidebar_width: u32,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct TierNames {
    pub haiku: String,
    pub sonnet: String,
    pub opus: String,
}

impl TierNames {
    pub fn get(&self, tier: ModelTier) -> &str {
        match tier {
            ModelTier::Haiku => &self.haiku,
            ModelTier::Sonnet => &self.sonnet,
            ModelTier::Opus => &self.opus,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct ModelNames {
    pub gateway: TierNames,
    pub anthropic: TierNames,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AgentSettings {
    pub lane: Lane,
    pub model: ModelTier,
    pub model_names: ModelNames,
    pub gateway_url: String,
    /// Tool-call rounds per question, 1–500.
    pub max_turns: u32,
    pub page_context: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct JevSettings {
    pub enabled: bool,
    pub endpoint: String,
    pub model: String,
    /// 1–300
    pub max_actions: u32,
    /// 10–1800
    pub max_seconds: u32,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct McpSettings {
    pub enabled: bool,
    /// 1024–65535 (falls back up to +10)
    pub port: u16,
    /// Show the driver pill and ring for outside agents.
    pub announce: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct CloudAccount {
    pub email: String,
    pub name: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
pub struct CloudSettings {
    pub url: Option<String>,
    pub fingerprint: Option<String>,
    pub account: Option<CloudAccount>,
}

/// Who is signed in to Omegastar (from `/auth/me`; `keyId` to revoke the key on sign-out).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct OmegastarAccount {
    pub email: String,
    pub name: String,
    pub person_id: String,
    #[serde(default)]
    pub key_id: Option<String>,
    /// `oauth_key` (signed in through the browser) or `personal_key` (pasted).
    #[serde(default)]
    pub via: Option<String>,
}

/// The Omegastar sign-in: the server it belongs to, the app's OAuth client there, the account.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct OmegastarSettings {
    pub url: String,
    pub client_id: Option<String>,
    pub account: Option<OmegastarAccount>,
}

impl Default for OmegastarSettings {
    fn default() -> Self {
        OmegastarSettings { url: OMEGASTAR_URL.into(), client_id: None, account: None }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct SecretFlags {
    pub gateway_key: bool,
    pub anthropic_key: bool,
    pub jev_key: bool,
    pub cloud_session: bool,
    pub cloud_instance_key: bool,
    pub omegastar_token: bool,
}

impl SecretFlags {
    pub fn set(&mut self, name: &str, on: bool) {
        match name {
            "gatewayKey" => self.gateway_key = on,
            "anthropicKey" => self.anthropic_key = on,
            "jevKey" => self.jev_key = on,
            "cloudSession" => self.cloud_session = on,
            "cloudInstanceKey" => self.cloud_instance_key = on,
            "omegastarToken" => self.omegastar_token = on,
            _ => {}
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub version: u32,
    pub appearance: Appearance,
    pub agent: AgentSettings,
    pub jev: JevSettings,
    pub mcp: McpSettings,
    pub cloud: CloudSettings,
    pub omegastar: OmegastarSettings,
    /// Which secrets are stored. Filled in from the keychain, never saved as truth.
    pub secrets: SecretFlags,
}

impl Default for Settings {
    fn default() -> Self {
        let names = |h: &str, s: &str, o: &str| TierNames { haiku: h.into(), sonnet: s.into(), opus: o.into() };
        Settings {
            version: 1,
            appearance: Appearance { theme: Theme::System, density: Density::Comfortable, reduce_motion: false, sidebar_width: 248 },
            agent: AgentSettings {
                lane: Lane::Gateway,
                model: ModelTier::Sonnet,
                model_names: ModelNames {
                    gateway: names("haiku", "sonnet", "opus"),
                    anthropic: names("claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5"),
                },
                gateway_url: "https://llm.dev.example.internal".into(),
                max_turns: 60,
                page_context: true,
            },
            jev: JevSettings {
                enabled: true,
                endpoint: "https://api.typesafe.ai/v1/systemone".into(),
                model: "jev-latest".into(),
                max_actions: 60,
                max_seconds: 180,
            },
            mcp: McpSettings { enabled: true, port: 4124, announce: true },
            cloud: CloudSettings::default(),
            omegastar: OmegastarSettings::default(),
            secrets: SecretFlags::default(),
        }
    }
}

// ---------- the schema (one source for validation and for the MCP tool) ----------

fn enum_of(values: &[&str], description: &str) -> Value {
    json!({ "type": "string", "enum": values, "description": description })
}
fn int(min: i64, max: i64, description: &str) -> Value {
    json!({ "type": "integer", "minimum": min, "maximum": max, "description": description })
}
fn boolean(description: &str) -> Value {
    json!({ "type": "boolean", "description": description })
}
fn text(description: &str) -> Value {
    json!({ "type": "string", "minLength": 1, "description": description })
}
fn url(description: &str) -> Value {
    json!({ "type": "string", "format": "uri", "description": description })
}
fn object(properties: Value, description: &str) -> Value {
    json!({ "type": "object", "properties": properties, "additionalProperties": false, "description": description })
}

/// The JSON Schema of a settings patch: every patchable key, with enums and ranges.
pub fn patch_schema() -> Value {
    let tiers = |what: &str| {
        object(
            json!({
                "haiku": text(&format!("{what} name for the haiku tier.")),
                "sonnet": text(&format!("{what} name for the sonnet tier.")),
                "opus": text(&format!("{what} name for the opus tier.")),
            }),
            &format!("{what} model names per tier."),
        )
    };
    object(
        json!({
            "appearance": object(json!({
                "theme": enum_of(&["system", "light", "dark"], "Light, dark, or follow the system."),
                "density": enum_of(&["comfortable", "compact"], "Row and control spacing."),
                "reduceMotion": boolean("Turn off animations."),
                "sidebarWidth": int(200, 420, "Sidebar width in px (clamped to 200–420)."),
            }), "How the window looks."),
            "agent": object(json!({
                "lane": enum_of(&["gateway", "anthropic", "cloud"], "Where model access comes from: the LiteLLM gateway, an Anthropic API key, or Copper Cloud."),
                "model": enum_of(&["haiku", "sonnet", "opus"], "The model tier the agent pane uses."),
                "modelNames": object(json!({
                    "gateway": tiers("Gateway"),
                    "anthropic": tiers("Anthropic"),
                }), "The model name sent per tier and lane."),
                "gatewayUrl": url("The OpenAI-compatible gateway (http/https URL)."),
                "maxTurns": int(1, 500, "Tool-call rounds per question (clamped to 1–500)."),
                "pageContext": boolean("Put the page in front into every question."),
            }), "The agent pane."),
            "jev": object(json!({
                "enabled": boolean("Let agents hand Omega Star a goal (jev_* tools)."),
                "endpoint": url("TypeSafe System One endpoint (http/https URL)."),
                "model": text("Jev model id."),
                "maxActions": int(1, 300, "Actions per run (clamped to 1–300)."),
                "maxSeconds": int(10, 1800, "Seconds per run (clamped to 10–1800)."),
            }), "Jev, the ultrafast page loop."),
            "mcp": object(json!({
                "enabled": boolean("Run the MCP server for outside agents (turning it off ends this connection)."),
                "port": int(1024, 65535, "The first port to try (the server falls back up to +10). Changing it restarts the server; OMEGA_STAR_MCP_PORT overrides it."),
                "announce": boolean("Show the driver pill and ring while an outside agent drives."),
            }), "The MCP server."),
        }),
        "A deep partial of the settings. Unknown keys are refused; numbers are clamped.",
    )
}

/// Why a patch was refused.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SettingsError(pub String);

impl std::fmt::Display for SettingsError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for SettingsError {}

/// Check one value against a schema node and return what to store (numbers clamped, strings
/// trimmed). `strict`: refuse unknown keys and bad values; else drop them (loading a file
/// written by another build).
fn check(schema: &Value, v: &Value, path: &str, strict: bool, out: &mut Vec<String>) -> Option<Value> {
    let ty = schema.get("type").and_then(Value::as_str).unwrap_or("");
    let bad = |out: &mut Vec<String>, why: String| {
        out.push(format!("{path}: {why}"));
        None
    };
    match ty {
        "object" => {
            let Some(obj) = v.as_object() else { return bad(out, "expected an object".into()) };
            let props = schema.get("properties").and_then(Value::as_object).cloned().unwrap_or_default();
            let mut res = Map::new();
            for (k, val) in obj {
                let sub = if path.is_empty() { k.clone() } else { format!("{path}.{k}") };
                match props.get(k) {
                    Some(s) => {
                        if let Some(x) = check(s, val, &sub, strict, out) {
                            res.insert(k.clone(), x);
                        }
                    }
                    None => {
                        if strict {
                            let known: Vec<&String> = props.keys().collect();
                            out.push(format!("{sub}: unknown setting (known here: {})", known.iter().map(|s| s.as_str()).collect::<Vec<_>>().join(", ")));
                        }
                    }
                }
            }
            Some(Value::Object(res))
        }
        "boolean" => match v {
            Value::Bool(_) => Some(v.clone()),
            _ => bad(out, "expected true or false".into()),
        },
        "integer" => {
            let Some(n) = v.as_f64().filter(|n| n.is_finite()) else { return bad(out, "expected a number".into()) };
            let min = schema.get("minimum").and_then(Value::as_i64).unwrap_or(i64::MIN);
            let max = schema.get("maximum").and_then(Value::as_i64).unwrap_or(i64::MAX);
            Some(json!((n.round() as i64).clamp(min, max)))
        }
        "string" => {
            let Some(s) = v.as_str() else { return bad(out, "expected a string".into()) };
            let s = s.trim();
            if let Some(allowed) = schema.get("enum").and_then(Value::as_array) {
                if !allowed.iter().any(|a| a.as_str() == Some(s)) {
                    let list: Vec<&str> = allowed.iter().filter_map(Value::as_str).collect();
                    return bad(out, format!("{s:?} isn't one of {}", list.join(", ")));
                }
            }
            if schema.get("format").and_then(Value::as_str) == Some("uri") && !valid_url(s) {
                return bad(out, format!("{s:?} isn't an http(s) URL"));
            }
            if schema.get("minLength").and_then(Value::as_u64).unwrap_or(0) > 0 && s.is_empty() {
                return bad(out, "can't be empty".into());
            }
            Some(json!(s))
        }
        _ => Some(v.clone()),
    }
}

pub fn valid_url(s: &str) -> bool {
    let Some((scheme, rest)) = s.split_once("://") else { return false };
    matches!(scheme.to_ascii_lowercase().as_str(), "http" | "https")
        && !rest.is_empty()
        && !rest.starts_with('/')
        && !s.chars().any(char::is_whitespace)
}

/// Deep-merge `patch` into `base` (objects merge, anything else replaces).
fn merge(base: &mut Value, patch: &Value) {
    match (base, patch) {
        (Value::Object(b), Value::Object(p)) => {
            for (k, v) in p {
                match b.get_mut(k) {
                    Some(slot) => merge(slot, v),
                    None => {
                        b.insert(k.clone(), v.clone());
                    }
                }
            }
        }
        (slot, v) => *slot = v.clone(),
    }
}

impl Settings {
    /// `settings_set`: validate `patch` against [`patch_schema`] (unknown keys and bad values
    /// refused, numbers clamped) and merge it in. Returns the new settings; `self` is unchanged
    /// on error.
    pub fn apply_patch(&self, patch: &Value) -> Result<Settings, SettingsError> {
        if !patch.is_object() {
            return Err(SettingsError("a settings patch is an object, e.g. {\"appearance\": {\"theme\": \"dark\"}}".into()));
        }
        for k in ["version", "secrets", "cloud", "omegastar"] {
            if patch.get(k).is_some() {
                let why = match k {
                    "secrets" => "secrets are set with secret_set / omega_secret_set, one at a time",
                    "cloud" => "cloud is set by pairing with Copper Cloud",
                    "omegastar" => "omegastar is set by signing in to Omegastar (Settings › Account)",
                    _ => "version isn't a setting",
                };
                return Err(SettingsError(format!("{k}: {why}")));
            }
        }
        let mut problems = Vec::new();
        let clean = check(&patch_schema(), patch, "", true, &mut problems);
        if !problems.is_empty() {
            return Err(SettingsError(problems.join("; ")));
        }
        let mut next = serde_json::to_value(self).map_err(|e| SettingsError(e.to_string()))?;
        merge(&mut next, &clean.unwrap_or_default());
        serde_json::from_value(next).map_err(|e| SettingsError(e.to_string()))
    }

    /// Settings from whatever JSON a file held: unknown keys and bad values dropped (a newer or
    /// older build wrote them), the rest validated as for a patch; `cloud` and `omegastar` taken
    /// if well-formed.
    pub fn from_json_lenient(raw: &Value) -> Settings {
        let mut s = Settings::default();
        let mut ignored = Vec::new();
        if let Some(clean) = check(&patch_schema(), raw, "", false, &mut ignored) {
            if let Ok(next) = s.apply_patch(&clean) {
                s = next;
            }
        }
        if !ignored.is_empty() {
            tracing::warn!("settings.json: ignored {}", ignored.join("; "));
        }
        if let Some(c) = raw.get("cloud").and_then(|c| serde_json::from_value::<CloudSettings>(c.clone()).ok()) {
            s.cloud = c;
        }
        if let Some(o) = raw.get("omegastar").and_then(|o| serde_json::from_value::<OmegastarSettings>(o.clone()).ok()) {
            s.omegastar = OmegastarSettings { url: if valid_url(&o.url) { o.url } else { OMEGASTAR_URL.into() }, ..o };
        }
        s
    }

    /// Set by pairing (not patchable from the UI or MCP).
    pub fn set_cloud(&mut self, cloud: CloudSettings) {
        self.cloud = cloud;
    }

    /// Set by signing in or out of Omegastar (not patchable from the UI or MCP).
    pub fn set_omegastar(&mut self, omegastar: OmegastarSettings) {
        self.omegastar = omegastar;
    }
}

// ---------- persistence ----------

/// `settings.json` in the app data dir, written atomically.
pub struct SettingsStore {
    path: PathBuf,
}

impl SettingsStore {
    pub fn in_dir(dir: impl AsRef<Path>) -> SettingsStore {
        SettingsStore { path: dir.as_ref().join(SETTINGS_FILE) }
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    /// The stored settings, or the defaults (missing or unreadable file).
    pub fn load(&self) -> Settings {
        match std::fs::read(&self.path) {
            Ok(bytes) => match serde_json::from_slice::<Value>(&bytes) {
                Ok(v) => Settings::from_json_lenient(&v),
                Err(e) => {
                    tracing::warn!("{} isn't JSON ({e}); using the defaults", self.path.display());
                    Settings::default()
                }
            },
            Err(_) => Settings::default(),
        }
    }

    /// Save (secrets flags are not saved as truth: they're recomputed from the keychain).
    pub fn save(&self, s: &Settings) -> io::Result<()> {
        let mut v = serde_json::to_value(s).map_err(io::Error::other)?;
        if let Some(o) = v.as_object_mut() {
            o.remove("secrets");
        }
        let mut bytes = serde_json::to_vec_pretty(&v).map_err(io::Error::other)?;
        bytes.push(b'\n');
        write_atomic(&self.path, &bytes)
    }
}

// ---------- secrets ----------

/// Where secrets live: the OS keychain in the app (service "Omega Star"), memory in tests.
/// The agent pane reads its keys through this (`secret("anthropicKey")`).
pub trait Secrets: Send + Sync + 'static {
    /// The secret's value, if stored.
    fn secret(&self, name: &str) -> Option<String>;
    /// Store (Some) or forget (None) a secret.
    fn set_secret(&self, name: &str, value: Option<&str>) -> Result<(), String>;
    /// Whether it is stored (without reading it out where that's cheaper).
    fn has_secret(&self, name: &str) -> bool {
        self.secret(name).is_some_and(|s| !s.is_empty())
    }
    /// A word for where they are kept ("keychain", "memory").
    fn backend(&self) -> &'static str;
}

/// Secrets in memory only (tests, the browser fallback, a machine with no keychain).
#[derive(Default)]
pub struct MemorySecrets {
    map: Mutex<HashMap<String, String>>,
}

impl Secrets for MemorySecrets {
    fn secret(&self, name: &str) -> Option<String> {
        self.map.lock().unwrap().get(name).cloned()
    }
    fn set_secret(&self, name: &str, value: Option<&str>) -> Result<(), String> {
        let mut m = self.map.lock().unwrap();
        match value {
            Some(v) if !v.is_empty() => {
                m.insert(name.into(), v.into());
            }
            _ => {
                m.remove(name);
            }
        }
        Ok(())
    }
    fn backend(&self) -> &'static str {
        "memory"
    }
}

/// Whether `name` is one of [`SECRET_NAMES`].
pub fn known_secret(name: &str) -> bool {
    SECRET_NAMES.contains(&name)
}

/// The secrets flags as a secrets store sees them.
pub fn secret_flags(secrets: &dyn Secrets) -> SecretFlags {
    let mut f = SecretFlags::default();
    for n in SECRET_NAMES {
        f.set(n, secrets.has_secret(n));
    }
    f
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_match_the_typescript_shape() {
        let v = serde_json::to_value(Settings::default()).unwrap();
        assert_eq!(v["version"], 1);
        assert_eq!(v["appearance"], json!({"theme": "system", "density": "comfortable", "reduceMotion": false, "sidebarWidth": 248}));
        assert_eq!(v["agent"]["modelNames"]["anthropic"]["opus"], "claude-opus-5-5");
        assert_eq!(v["agent"]["gatewayUrl"], "https://llm.dev.example.internal");
        assert_eq!(v["agent"]["maxTurns"], 60);
        assert_eq!(v["jev"], json!({"enabled": true, "endpoint": "https://api.typesafe.ai/v1/systemone", "model": "jev-latest", "maxActions": 60, "maxSeconds": 180}));
        assert_eq!(v["mcp"], json!({"enabled": true, "port": 4124, "announce": true}));
        assert_eq!(v["cloud"], json!({"url": null, "fingerprint": null, "account": null}));
        assert_eq!(v["omegastar"], json!({"url": "https://omegastar.exowatt.com", "clientId": null, "account": null}));
        assert_eq!(v["secrets"]["cloudInstanceKey"], false);
        assert_eq!(v["secrets"]["omegastarToken"], false);
    }

    #[test]
    fn patches_merge_clamp_and_refuse() {
        let s = Settings::default();
        let n = s.apply_patch(&json!({"appearance": {"theme": "dark", "sidebarWidth": 9000}})).unwrap();
        assert_eq!(n.appearance.theme, Theme::Dark);
        assert_eq!(n.appearance.sidebar_width, 420);
        assert_eq!(n.appearance.density, Density::Comfortable, "untouched keys stay");
        let n = n.apply_patch(&json!({"agent": {"maxTurns": 0, "modelNames": {"gateway": {"opus": " big "}}}})).unwrap();
        assert_eq!(n.agent.max_turns, 1);
        assert_eq!(n.agent.model_names.gateway.opus, "big");
        assert_eq!(n.agent.model_names.gateway.haiku, "haiku");
        assert_eq!(n.apply_patch(&json!({"mcp": {"port": 80.4}})).unwrap().mcp.port, 1024);

        for bad in [
            json!({"appearance": {"colour": "red"}}),
            json!({"nope": 1}),
            json!({"appearance": {"theme": "sepia"}}),
            json!({"agent": {"gatewayUrl": "ftp://x"}}),
            json!({"agent": {"maxTurns": "lots"}}),
            json!({"jev": {"enabled": "yes"}}),
            json!({"jev": {"model": "  "}}),
            json!({"secrets": {"jevKey": true}}),
            json!({"cloud": {"url": "https://x"}}),
            json!({"omegastar": {"url": "https://x"}}),
            json!({"omegastar": {"account": null}}),
            json!({"version": 2}),
            json!("dark"),
        ] {
            assert!(s.apply_patch(&bad).is_err(), "{bad} should be refused");
        }
        let e = s.apply_patch(&json!({"appearance": {"colour": "red"}})).unwrap_err();
        assert!(e.0.contains("appearance.colour"), "{e}");
    }

    #[test]
    fn schema_lists_every_patchable_leaf() {
        let schema = patch_schema();
        let v = serde_json::to_value(Settings::default()).unwrap();
        fn walk(schema: &Value, v: &Value, path: &str) {
            for (k, val) in v.as_object().unwrap() {
                let s = &schema["properties"][k];
                assert!(s.is_object(), "{path}.{k} missing from the schema");
                if val.is_object() {
                    walk(s, val, &format!("{path}.{k}"));
                }
            }
        }
        for top in ["appearance", "agent", "jev", "mcp"] {
            walk(&schema["properties"][top], &v[top], top);
        }
        assert!(schema["properties"]["secrets"].is_null());
        assert!(schema["properties"]["omegastar"].is_null());
    }

    #[test]
    fn stored_and_loaded_leniently() {
        let dir = tempfile::tempdir().unwrap();
        let st = SettingsStore::in_dir(dir.path());
        assert_eq!(st.load(), Settings::default());
        let mut s = Settings::default().apply_patch(&json!({"appearance": {"theme": "light"}, "mcp": {"port": 4200}})).unwrap();
        s.secrets.jev_key = true;
        s.set_cloud(CloudSettings { url: Some("https://cloud".into()), fingerprint: Some("ab".into()), account: None });
        st.save(&s).unwrap();
        let raw: Value = serde_json::from_slice(&std::fs::read(st.path()).unwrap()).unwrap();
        assert!(raw.get("secrets").is_none(), "secrets flags aren't saved");
        let back = st.load();
        assert_eq!(back.appearance.theme, Theme::Light);
        assert_eq!(back.mcp.port, 4200);
        assert_eq!(back.cloud.url.as_deref(), Some("https://cloud"));
        assert!(!back.secrets.jev_key);
        omegastar_round_trips(&st);
        // A file from another build: unknown and bad values are dropped, the rest kept.
        std::fs::write(st.path(), r#"{"appearance": {"theme": "sepia", "density": "compact", "future": 1}, "later": {}}"#).unwrap();
        let l = st.load();
        assert_eq!(l.appearance.theme, Theme::System);
        assert_eq!(l.appearance.density, Density::Compact);
        std::fs::write(st.path(), "not json").unwrap();
        assert_eq!(st.load(), Settings::default());
    }

    fn omegastar_round_trips(st: &SettingsStore) {
        let mut s = st.load();
        let account = OmegastarAccount {
            email: "ada@exowatt.com".into(),
            name: "Ada".into(),
            person_id: "p1".into(),
            key_id: Some("k1".into()),
            via: Some("oauth_key".into()),
        };
        s.set_omegastar(OmegastarSettings { url: "http://localhost:8080".into(), client_id: Some("c1".into()), account: Some(account) });
        st.save(&s).unwrap();
        let raw: Value = serde_json::from_slice(&std::fs::read(st.path()).unwrap()).unwrap();
        assert_eq!(raw["omegastar"]["account"]["personId"], "p1");
        assert_eq!(st.load().omegastar, s.omegastar);
        // A damaged url falls back to production; the rest is kept.
        let l = Settings::from_json_lenient(&json!({"omegastar": {"url": "nope", "clientId": "c2", "account": null}}));
        assert_eq!((l.omegastar.url.as_str(), l.omegastar.client_id.as_deref()), (OMEGASTAR_URL, Some("c2")));
        assert_eq!(Settings::from_json_lenient(&json!({"omegastar": 3})).omegastar, OmegastarSettings::default());
    }

    #[test]
    fn memory_secrets() {
        let m = MemorySecrets::default();
        assert!(!m.has_secret("jevKey"));
        m.set_secret("jevKey", Some("k")).unwrap();
        assert_eq!(m.secret("jevKey").as_deref(), Some("k"));
        assert!(secret_flags(&m).jev_key);
        m.set_secret("jevKey", None).unwrap();
        assert!(!secret_flags(&m).jev_key);
        assert!(known_secret("anthropicKey") && known_secret("omegastarToken") && !known_secret("password"));
        m.set_secret("omegastarToken", Some("os_x")).unwrap();
        assert!(secret_flags(&m).omegastar_token);
    }
}
