//! Settings over MCP: `omega_settings_get`, `omega_settings_set` (schema generated from the
//! settings shape in omega-core), `omega_secret_set` (write-only) and `omega_secret_status`.

use std::sync::{Arc, Mutex};

use omega_core::settings::{known_secret, patch_schema, secret_flags, Secrets, SECRET_NAMES};
use omega_core::{MemorySecrets, Settings};
use serde_json::{json, Value};

use crate::provider::{with_reason, BoxFuture, Caller, Tool, ToolOutput, ToolProvider};

/// Where settings live. The desktop app implements it over settings.json + the keychain (and
/// applies changes live: theme, the MCP server's port, …).
pub trait SettingsHost: Send + Sync + 'static {
    /// The settings, with `secrets` flags filled in.
    fn settings(&self) -> Settings;
    /// Validate and merge a patch (see `Settings::apply_patch`); returns the new settings.
    fn set_settings(&self, patch: &Value) -> Result<Settings, String>;
    /// Store (Some) or forget (None) a secret; returns the new settings.
    fn set_secret(&self, name: &str, value: Option<&str>) -> Result<Settings, String>;
    /// Where secrets are kept: "keychain" or "memory".
    fn secrets_backend(&self) -> &'static str;
}

/// Settings and secrets in memory (tests).
pub struct MemorySettings {
    settings: Mutex<Settings>,
    secrets: MemorySecrets,
}

impl Default for MemorySettings {
    fn default() -> Self {
        MemorySettings { settings: Mutex::new(Settings::default()), secrets: MemorySecrets::default() }
    }
}

impl SettingsHost for MemorySettings {
    fn settings(&self) -> Settings {
        let mut s = self.settings.lock().unwrap().clone();
        s.secrets = secret_flags(&self.secrets);
        s
    }
    fn set_settings(&self, patch: &Value) -> Result<Settings, String> {
        let mut cur = self.settings.lock().unwrap();
        *cur = cur.apply_patch(patch).map_err(|e| e.0)?;
        drop(cur);
        Ok(self.settings())
    }
    fn set_secret(&self, name: &str, value: Option<&str>) -> Result<Settings, String> {
        if !known_secret(name) {
            return Err(format!("no secret {name}; secrets: {}", SECRET_NAMES.join(", ")));
        }
        self.secrets.set_secret(name, value)?;
        Ok(self.settings())
    }
    fn secrets_backend(&self) -> &'static str {
        self.secrets.backend()
    }
}

pub struct SettingsProvider {
    host: Arc<dyn SettingsHost>,
}

impl SettingsProvider {
    pub fn new(host: Arc<dyn SettingsHost>) -> Self {
        SettingsProvider { host }
    }
}

fn settings_json(s: &Settings, backend: &str) -> Value {
    let mut v = serde_json::to_value(s).unwrap_or_default();
    v["secretsStore"] = backend.into();
    v
}

impl ToolProvider for SettingsProvider {
    fn tools(&self) -> Vec<Tool> {
        let mut set_schema = patch_schema();
        if let Some(o) = set_schema.as_object_mut() {
            o.remove("description");
        }
        vec![
            Tool::new(
                "omega_settings_get",
                "Omega Star's settings: appearance (theme, density, reduceMotion, sidebarWidth, tint, tone, grain, glass, glassTint, textSize, corners, chrome, accent), agent (lane, model, model names, gateway URL, maxTurns, pageContext), jev, mcp (enabled, port, announce), omegastar (url), siteEms (url, auth, email, acceptSelfSigned), commission (mode: Commission and Sites only, operator, gps), updates (autoCheck, intervalHours), tabs (archiveAfter), passwords (saveTo, offerToSave, fillEverything, stayUnlocked, autoLockMinutes, agentAccess — agentAccess is the person's to change), and which secrets are stored (secrets.<name>: true/false; values are never returned).",
                json!({}),
                &[],
                false,
            ),
            Tool {
                name: "omega_settings_set".into(),
                description: "Change settings: pass only what changes, nested as in omega_settings_get, e.g. {\"appearance\": {\"theme\": \"dark\"}}. Unknown keys and bad values are refused; numbers are clamped to their range. Applied at once (the window restyles; an mcp.port change restarts this server). Returns the new settings.".into(),
                input_schema: with_reason(set_schema),
                acts: true,
            },
            Tool::new(
                "omega_secret_set",
                "Store a secret in the OS keychain (or forget it with value null): anthropicKey (this machine's own Anthropic key; the gateway and Jev keys come from Omegastar, not from here), omegastarKey (a pasted Omegastar os_… key, used when nobody signed in), siteEmsPassword (the site login's password), siteEmsApiKey (a site exwk_… key), bingoKey (the Bingo read key made when Bingo is connected for the profile picture; prefer omega_account_sign_in, and omega_account_sign_out to forget it). omegastarToken is refused here: it is set by signing in to Omegastar and cleared by signing out. Write-only: no tool returns secret values.",
                json!({
                    "name": { "type": "string", "enum": SECRET_NAMES },
                    "value": { "type": ["string", "null"], "description": "The secret, or null to forget it." },
                }),
                &["name", "value"],
                true,
            ),
            Tool::new(
                "omega_secret_status",
                "Which secrets are stored (name → true/false) and where (keychain or memory). Never returns values.",
                json!({}),
                &[],
                false,
            ),
        ]
    }

    fn call<'a>(&'a self, name: &'a str, args: Value, _caller: &'a Caller) -> Option<BoxFuture<'a, ToolOutput>> {
        let host = self.host.clone();
        let out = match name {
            "omega_settings_get" => ToolOutput::json(&settings_json(&host.settings(), host.secrets_backend())),
            "omega_settings_set" => {
                let mut patch = args;
                if let Some(o) = patch.as_object_mut() {
                    o.remove("reason");
                }
                if patch.is_null() || patch.as_object().is_some_and(|o| o.is_empty()) {
                    ToolOutput::error("nothing to change: pass e.g. {\"appearance\": {\"theme\": \"dark\"}}")
                } else if let Err(e) = omega_core::settings::agent_may_patch(&patch) {
                    // Person-only settings (passwords.agentAccess): agents can't grant themselves access.
                    ToolOutput::error(e.0)
                } else {
                    match host.set_settings(&patch) {
                        Ok(s) => ToolOutput::json(&settings_json(&s, host.secrets_backend())),
                        Err(e) => ToolOutput::error(e),
                    }
                }
            }
            "omega_secret_set" => {
                let n = args.get("name").and_then(Value::as_str).unwrap_or("");
                let value = match args.get("value") {
                    Some(Value::String(s)) if !s.is_empty() => Some(s.as_str()),
                    Some(Value::String(_)) | Some(Value::Null) | None => None,
                    Some(_) => return Some(Box::pin(async { ToolOutput::error("value is a string, or null to forget it") })),
                };
                match host.set_secret(n, value) {
                    Ok(s) => ToolOutput::json(&json!({
                        "name": n,
                        "stored": value.is_some(),
                        "secrets": s.secrets,
                        "secretsStore": host.secrets_backend(),
                    })),
                    Err(e) => ToolOutput::error(e),
                }
            }
            "omega_secret_status" => {
                let s = host.settings();
                ToolOutput::json(&json!({ "secrets": s.secrets, "secretsStore": host.secrets_backend() }))
            }
            _ => return None,
        };
        Some(Box::pin(async move { out }))
    }
}

#[cfg(test)]
mod passwords_tests {
    use super::*;
    use crate::provider::CallerKind;

    #[tokio::test]
    async fn agents_cannot_grant_themselves_saved_accounts() {
        let host = Arc::new(MemorySettings::default());
        let p = SettingsProvider::new(host.clone());
        let caller = Caller::new("t", "test", CallerKind::Mcp);
        let out = p.call("omega_settings_set", json!({"passwords": {"agentAccess": "all"}}), &caller).unwrap().await;
        assert!(out.is_error, "refused");
        assert!(out.first_text().unwrap().contains("passwords.agentAccess"));
        assert_eq!(host.settings().passwords.agent_access, omega_core::settings::PasswordAgentAccess::Off);
        let out = p.call("omega_settings_set", json!({"passwords": {"offerToSave": false}}), &caller).unwrap().await;
        assert!(!out.is_error);
        assert!(!host.settings().passwords.offer_to_save);
    }
}
