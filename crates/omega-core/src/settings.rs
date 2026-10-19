//! Settings: everything a person can change outside the session (look, the agent, Jev, the MCP
//! server, Omegastar (its URL and the sign-in) and the site-EMS connection the Commission page uses).
//! Mirrors `client/app/src/omega/settings.ts` exactly (camelCase JSON, the same
//! defaults and limits), stored as `settings.json` beside `session.json`.
//!
//! * [`Settings::apply_patch`] is `settings_set`: a deep merge where unknown keys are refused,
//!   values are type-checked, enums checked, numbers clamped and URLs checked. `version` and
//!   `secrets` aren't patchable; of `omegastar` only `url` is (the sign-in is set through
//!   [`Settings::set_omegastar`], and a new URL clears it).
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

/// The secrets settings know about (stored in the keychain, never returned). `omegastarToken`
/// is the SSO sign-in's key (it also fetches the model and Jev keys); `omegastarKey` a pasted one.
pub const SECRET_NAMES: [&str; 6] = [
    "anthropicKey",
    "omegastarToken",
    "omegastarKey",
    "siteEmsPassword",
    "siteEmsApiKey",
    // The Bingo read key Settings › Account mints at sign-in (client/app/src-tauri/src/account.rs).
    "bingoKey",
];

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

/// Text size across the shell and pages.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum TextSize {
    Small,
    Default,
    Large,
}

/// The chrome around the page: the space's calm colour wash (default) or the opt-in galaxy
/// (dark, starfield, blueprint lines). An old stored "galactic" loads as the default.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Chrome {
    Galaxy,
    Space,
}

/// The UI accent (buttons, focus, selection, highlights): the design system's Raycast red, or
/// Exowatt orange.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Accent {
    Red,
    Orange,
}

/// How round corners are drawn (rows, the page sheet, controls).
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Corners {
    Square,
    Default,
    Round,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ModelTier {
    Haiku,
    Sonnet,
    Opus,
}

/// Where model access comes from: the gateway with Omegastar's router key, or this machine's
/// Anthropic key.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Lane {
    Gateway,
    Anthropic,
}

/// How the site-EMS is signed in to.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum SiteAuth {
    /// POST {url}/api/v1/auth/login with `email` + the `siteEmsPassword` secret → a bearer token.
    Password,
    /// The `siteEmsApiKey` secret (an `exwk_…` key) sent as `X-API-Key`.
    ApiKey,
}

/// Where Commission and Sites calls go (no other page): `auto` is live when both connections are
/// set up, else their demo (simulated Omegastar + site-EMS, scenario p3-qr-sim).
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum CommissionMode {
    Auto,
    Demo,
    Live,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Appearance {
    pub theme: Theme,
    pub density: Density,
    pub reduce_motion: bool,
    /// px, 200–420
    pub sidebar_width: u32,
    /// How strongly the space's colour washes the chrome, 0–100 (50: the default wash).
    pub tint: u32,
    /// Dark to bright, -100–100: the chrome toned towards black or white.
    pub tone: i32,
    /// Film grain over the chrome, 0–100.
    pub grain: u32,
    /// macOS: a translucent, blurred window (vibrancy) behind the sidebar and chrome.
    pub glass: bool,
    /// With glass: how much of the tinted ground lies over the blur, 0–100.
    pub glass_tint: u32,
    pub text_size: TextSize,
    pub corners: Corners,
    pub chrome: Chrome,
    pub accent: Accent,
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

/// A site's EMS (site-controller), e.g. `https://203.0.113.17/site-api`.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SiteEmsSettings {
    pub url: Option<String>,
    pub auth: SiteAuth,
    /// The site login (with `auth: password`).
    pub email: Option<String>,
    /// Accept a self-signed certificate from this one host (redirects are never followed).
    pub accept_self_signed: bool,
}

/// A manual position for machines without location services (lat/lon in degrees).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
pub struct GpsDefault {
    pub lat: Option<f64>,
    pub lon: Option<f64>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct CommissionSettings {
    pub mode: CommissionMode,
    /// Recorded as the scan's operator (an email).
    pub operator: Option<String>,
    pub gps: GpsDefault,
}

/// Copper's "Archive Today after": how long a today tab may go unseen before the sweep
/// (`session_sweep`) closes it into the reopen list.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
pub enum ArchiveAfter {
    #[serde(rename = "12h")]
    H12,
    #[serde(rename = "24h")]
    H24,
    #[serde(rename = "48h")]
    H48,
    #[serde(rename = "7d")]
    D7,
    #[serde(rename = "never")]
    Never,
}

impl ArchiveAfter {
    /// The window in hours (0 for never), as `session_sweep`'s `maxAgeHours`.
    pub fn hours(self) -> u32 {
        match self {
            ArchiveAfter::H12 => 12,
            ArchiveAfter::H24 => 24,
            ArchiveAfter::H48 => 48,
            ArchiveAfter::D7 => 168,
            ArchiveAfter::Never => 0,
        }
    }
}

/// Tabs: the Today archive (run at launch, every half hour and on space switch).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TabsSettings {
    /// Default 24h; pinned pages, bookmarks and what's on screen are never archived.
    pub archive_after: ArchiveAfter,
}

/// Updates through the Homebrew cask (macOS).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct UpdatesSettings {
    /// Check on launch (after ~30 s) and every `interval_hours`.
    pub auto_check: bool,
    /// 1–168
    pub interval_hours: u32,
}

// ---- Passwords (Settings › Passwords; crates/omega-vault, docs/passwords.md) ----

/// Where a save offer goes: Omega Star's own store in the OS keychain, or a connected manager
/// (the keychain while that one is locked).
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum PasswordSaveTo {
    Keychain,
    Bitwarden,
    Onepassword,
}

/// Whether agents may use saved accounts: `off`, only `shared` ones (shared one by one, or in
/// a Bitwarden folder / 1Password vault named Agents), or `all` (but `omega-agent: deny`).
/// A person's choice: agents can't patch it (see [`agent_may_patch`]).
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum PasswordAgentAccess {
    Off,
    Shared,
    All,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PasswordsSettings {
    pub save_to: PasswordSaveTo,
    /// Offer to save a password after a sign-in goes through.
    pub offer_to_save: bool,
    /// The picker also fills cards and addresses.
    pub fill_everything: bool,
    /// Keep Bitwarden's / 1Password's session in a 0600 file so they open with the app.
    pub stay_unlocked: bool,
    /// Minutes idle before Bitwarden locks, 0–1440 (0: never).
    pub auto_lock_minutes: u32,
    pub agent_access: PasswordAgentAccess,
}

impl Default for PasswordsSettings {
    fn default() -> Self {
        PasswordsSettings {
            save_to: PasswordSaveTo::Keychain,
            offer_to_save: true,
            fill_everything: true,
            stay_unlocked: true,
            auto_lock_minutes: 0,
            agent_access: PasswordAgentAccess::Off,
        }
    }
}

/// Settings only a person changes (Settings), never an agent (`omega_settings_set`).
pub const AGENT_LOCKED: [(&str, &str); 1] = [("passwords", "agentAccess")];

/// Refuse a patch from an agent that touches a person-only setting.
pub fn agent_may_patch(patch: &Value) -> Result<(), SettingsError> {
    for (group, key) in AGENT_LOCKED {
        if patch.get(group).and_then(|g| g.get(key)).is_some() {
            return Err(SettingsError(format!(
                "{group}.{key}: only the person changes this, in Settings › Passwords (agents can't give themselves access to saved accounts)"
            )));
        }
    }
    Ok(())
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

/// Omegastar: the server (patchable, Settings › Connections), the app's OAuth client there and
/// who is signed in (set by signing in; a new `url` clears both).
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
    pub anthropic_key: bool,
    pub omegastar_token: bool,
    pub omegastar_key: bool,
    pub site_ems_password: bool,
    pub site_ems_api_key: bool,
    pub bingo_key: bool,
}

impl SecretFlags {
    pub fn set(&mut self, name: &str, on: bool) {
        match name {
            "anthropicKey" => self.anthropic_key = on,
            "omegastarToken" => self.omegastar_token = on,
            "omegastarKey" => self.omegastar_key = on,
            "siteEmsPassword" => self.site_ems_password = on,
            "siteEmsApiKey" => self.site_ems_api_key = on,
            "bingoKey" => self.bingo_key = on,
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
    pub omegastar: OmegastarSettings,
    pub site_ems: SiteEmsSettings,
    pub commission: CommissionSettings,
    pub updates: UpdatesSettings,
    pub tabs: TabsSettings,
    /// Saved logins (Settings › Passwords). Missing in an older settings.json: the defaults.
    #[serde(default)]
    pub passwords: PasswordsSettings,
    /// Which secrets are stored. Filled in from the keychain, never saved as truth.
    pub secrets: SecretFlags,
}

impl Default for Settings {
    fn default() -> Self {
        let names = |h: &str, s: &str, o: &str| TierNames { haiku: h.into(), sonnet: s.into(), opus: o.into() };
        Settings {
            version: 1,
            appearance: Appearance {
                theme: Theme::System,
                density: Density::Comfortable,
                reduce_motion: false,
                sidebar_width: 248,
                tint: 50,
                tone: 0,
                grain: 0,
                glass: true,
                glass_tint: 50,
                text_size: TextSize::Default,
                corners: Corners::Default,
                chrome: Chrome::Space,
                accent: Accent::Red,
            },
            agent: AgentSettings {
                lane: Lane::Gateway,
                model: ModelTier::Opus,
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
            omegastar: OmegastarSettings::default(),
            site_ems: SiteEmsSettings { url: None, auth: SiteAuth::Password, email: None, accept_self_signed: false },
            commission: CommissionSettings { mode: CommissionMode::Auto, operator: None, gps: GpsDefault::default() },
            updates: UpdatesSettings { auto_check: true, interval_hours: 6 },
            tabs: TabsSettings { archive_after: ArchiveAfter::H24 },
            passwords: PasswordsSettings::default(),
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
/// An http(s) URL, or null for "not set".
fn opt_url(description: &str) -> Value {
    json!({ "type": ["string", "null"], "format": "uri", "description": description })
}
/// Any string (trimmed; may be empty), or null.
fn opt_text(description: &str) -> Value {
    json!({ "type": ["string", "null"], "description": description })
}
/// A number in [min, max] (clamped), or null.
fn opt_number(min: f64, max: f64, description: &str) -> Value {
    json!({ "type": ["number", "null"], "minimum": min, "maximum": max, "description": description })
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
                "tint": int(0, 100, "How strongly the space's colour washes the chrome around the page, 0–100 (50: the default)."),
                "tone": int(-100, 100, "Dark to bright, -100–100: tone the chrome towards black (below 0) or white (above)."),
                "grain": int(0, 100, "Film grain over the chrome, 0–100."),
                "glass": boolean("macOS: a translucent, blurred window behind the sidebar and chrome (the page stays opaque). No effect elsewhere."),
                "glassTint": int(0, 100, "With glass: how much of the tinted ground lies over the blur, 0 (clearest) to 100 (nearly solid)."),
                "textSize": enum_of(&["small", "default", "large"], "Text size across the shell and pages."),
                "corners": enum_of(&["square", "default", "round"], "How round corners are drawn."),
                "chrome": enum_of(&["space", "galaxy"], "The chrome around the page: space (the space's calm colour wash, the default) or galaxy (opt-in: a dark ground with a starfield and blueprint lines)."),
                "accent": enum_of(&["red", "orange"], "The accent on buttons, focus, selection and highlights: red (Raycast red, the default) or orange (Exowatt orange)."),
            }), "How the window looks."),
            "agent": object(json!({
                "lane": enum_of(&["gateway", "anthropic"], "Where model access comes from: the LiteLLM gateway with the key Omegastar provides, or this machine's Anthropic API key. Omegastar's key wins when it provides one."),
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
            "omegastar": object(json!({
                "url": url("Omegastar's base URL (http/https), e.g. https://omegastar.exowatt.com. A new URL signs out of the old server; the key is the sign-in's omegastarToken, else the pasted omegastarKey secret."),
            }), "Omegastar, the shared hardware records the app syncs and the Commission and Sites pages read and write."),
            "siteEms": object(json!({
                "url": opt_url("The site-EMS base URL, e.g. https://203.0.113.17/site-api (null: not set)."),
                "auth": enum_of(&["password", "apiKey"], "password: sign in with email + the siteEmsPassword secret; apiKey: send the siteEmsApiKey secret (exwk_…) as X-API-Key."),
                "email": opt_text("The site login email (auth: password)."),
                "acceptSelfSigned": boolean("Accept a self-signed certificate from the site-EMS host (that host only; redirects are not followed)."),
            }), "The site EMS (site-controller) the Commission page enrolls units in."),
            "commission": object(json!({
                "mode": enum_of(&["auto", "demo", "live"], "Commission and Sites only (At a glance, Wiring and Unit always read Omegastar live). auto: live when Omegastar and the site-EMS are set up, else the built-in demo; demo: always simulated (scenario p3-qr-sim); live: always the real servers."),
                "operator": opt_text("Recorded as the scan's operator (an email)."),
                "gps": object(json!({
                    "lat": opt_number(-90.0, 90.0, "Latitude in degrees (null: none)."),
                    "lon": opt_number(-180.0, 180.0, "Longitude in degrees (null: none)."),
                }), "A default position for machines without location services."),
            }), "One-scan commissioning (Deployment › Commission)."),
            "updates": object(json!({
                "autoCheck": boolean("Check the Homebrew cask for a newer Omega Star on launch and every intervalHours (macOS)."),
                "intervalHours": int(1, 168, "Hours between automatic checks (clamped to 1–168)."),
            }), "Updates through the Homebrew cask (macOS). Use omega_update_status / omega_update_check / omega_update_install to act."),
            "tabs": object(json!({
                "archiveAfter": enum_of(&["12h", "24h", "48h", "7d", "never"], "Copper's Archive Today after: today's tabs nobody has looked at for this long are closed into the reopen list (at launch, every half hour, on space switch; omega_session_sweep runs it now). Pinned pages, bookmarks and what's on screen are never archived."),
            }), "Tabs: the Today archive."),
            "passwords": object(json!({
                "saveTo": enum_of(&["keychain", "bitwarden", "onepassword"], "Where a save offer goes: Omega Star's store in the OS keychain, Bitwarden or 1Password (the keychain while that one is locked)."),
                "offerToSave": boolean("Offer to save a password after a sign-in goes through."),
                "fillEverything": boolean("The picker also fills cards and addresses (from Bitwarden / 1Password)."),
                "stayUnlocked": boolean("Keep Bitwarden's and 1Password's session in a 0600 file so they open with the app; off: unlock once per launch."),
                "autoLockMinutes": int(0, 1440, "Minutes idle before Bitwarden locks (0: never; clamped to 0–1440)."),
                "agentAccess": enum_of(&["off", "shared", "all"], "Whether agents may use saved accounts (omega_sign_in, omega_autofill): off, only shared ones, or all. Only the person changes this, in Settings › Passwords; omega_settings_set refuses it."),
            }), "Saved logins (Settings › Passwords). Values never come back; use omega_vault_status / omega_vault_list / omega_sign_in."),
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
    // `"type": "x"`, or `"type": ["x", "null"]` for a value that may be null.
    let (ty, nullable) = match schema.get("type") {
        Some(Value::Array(ts)) => (
            ts.iter().filter_map(Value::as_str).find(|t| *t != "null").unwrap_or(""),
            ts.iter().any(|t| t.as_str() == Some("null")),
        ),
        Some(t) => (t.as_str().unwrap_or(""), false),
        None => ("", false),
    };
    if nullable && v.is_null() {
        return Some(Value::Null);
    }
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
        "number" => {
            let Some(n) = v.as_f64().filter(|n| n.is_finite()) else { return bad(out, "expected a number".into()) };
            let min = schema.get("minimum").and_then(Value::as_f64).unwrap_or(f64::MIN);
            let max = schema.get("maximum").and_then(Value::as_f64).unwrap_or(f64::MAX);
            Some(json!(n.clamp(min, max)))
        }
        "string" => {
            let Some(s) = v.as_str() else { return bad(out, "expected a string".into()) };
            let s = s.trim();
            if nullable && s.is_empty() {
                return Some(Value::Null); // "" clears a value that may be null
            }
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

/// `version`, `secrets` and the sign-in half of `omegastar` aren't settings a patch sets.
fn refuse_read_only(patch: &Value) -> Result<(), SettingsError> {
    const READ_ONLY: [(&str, &str); 2] = [
        ("version", "version isn't a setting"),
        ("secrets", "secrets are set with secret_set / omega_secret_set, one at a time"),
    ];
    if let Some((k, why)) = READ_ONLY.iter().find(|(k, _)| patch.get(k).is_some()) {
        return Err(SettingsError(format!("{k}: {why}")));
    }
    let os = patch.get("omegastar").and_then(Value::as_object);
    if let Some(k) = os.and_then(|o| o.keys().find(|k| *k == "clientId" || *k == "account")) {
        return Err(SettingsError(format!("omegastar.{k}: set by signing in to Omegastar (Settings › Account)")));
    }
    Ok(())
}

/// Two spellings of one server (case and a trailing slash don't matter).
pub fn same_server(a: &str, b: &str) -> bool {
    a.trim_end_matches('/').eq_ignore_ascii_case(b.trim_end_matches('/'))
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
        refuse_read_only(patch)?;
        let mut problems = Vec::new();
        let clean = check(&patch_schema(), patch, "", true, &mut problems);
        if !problems.is_empty() {
            return Err(SettingsError(problems.join("; ")));
        }
        let mut next = serde_json::to_value(self).map_err(|e| SettingsError(e.to_string()))?;
        merge(&mut next, &clean.unwrap_or_default());
        let mut next: Settings = serde_json::from_value(next).map_err(|e| SettingsError(e.to_string()))?;
        if !same_server(&next.omegastar.url, &self.omegastar.url) {
            // The sign-in and the OAuth client belong to the old server.
            next.omegastar = OmegastarSettings { url: next.omegastar.url, client_id: None, account: None };
        }
        Ok(next)
    }

    /// Settings from whatever JSON a file held: unknown keys and bad values dropped (a newer or
    /// older build wrote them, like the old `cloud` block), the rest validated as for a patch;
    /// `omegastar` taken if well-formed.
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
        if let Some(o) = raw.get("omegastar").and_then(|o| serde_json::from_value::<OmegastarSettings>(o.clone()).ok()) {
            s.omegastar = OmegastarSettings { url: if valid_url(&o.url) { o.url } else { OMEGASTAR_URL.into() }, ..o };
        }
        s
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
        assert_eq!(
            v["appearance"],
            json!({"theme": "system", "density": "comfortable", "reduceMotion": false, "sidebarWidth": 248,
                   "tint": 50, "tone": 0, "grain": 0, "glass": true, "glassTint": 50, "textSize": "default", "corners": "default", "chrome": "space", "accent": "red"})
        );
        assert_eq!(v["updates"], json!({"autoCheck": true, "intervalHours": 6}));
        assert_eq!(v["agent"]["modelNames"]["anthropic"]["opus"], "claude-opus-5-5");
        assert_eq!(v["agent"]["gatewayUrl"], "https://llm.dev.example.internal");
        assert_eq!(v["agent"]["maxTurns"], 60);
        assert_eq!(v["jev"], json!({"enabled": true, "endpoint": "https://api.typesafe.ai/v1/systemone", "model": "jev-latest", "maxActions": 60, "maxSeconds": 180}));
        assert_eq!(v["mcp"], json!({"enabled": true, "port": 4124, "announce": true}));
        assert!(v.get("cloud").is_none());
        assert_eq!(v["omegastar"], json!({"url": "https://omegastar.exowatt.com", "clientId": null, "account": null}));
        assert_eq!(v["secrets"].as_object().unwrap().len(), SECRET_NAMES.len());
        assert_eq!(v["siteEms"], json!({"url": null, "auth": "password", "email": null, "acceptSelfSigned": false}));
        assert_eq!(v["commission"], json!({"mode": "auto", "operator": null, "gps": {"lat": null, "lon": null}}));
        for n in ["omegastarToken", "omegastarKey", "siteEmsPassword", "siteEmsApiKey", "bingoKey"] {
            assert_eq!(v["secrets"][n], false, "{n}");
        }
    }

    #[test]
    fn connections_take_nulls_numbers_and_urls() {
        let s = Settings::default();
        let n = s
            .apply_patch(&json!({
                "siteEms": {"url": " https://203.0.113.17/site-api ", "auth": "apiKey", "acceptSelfSigned": true},
                "commission": {"mode": "demo", "operator": "farce@exowatt.com", "gps": {"lat": 30.2672, "lon": -197.5}},
            }))
            .unwrap();
        assert_eq!(n.site_ems.url.as_deref(), Some("https://203.0.113.17/site-api"));
        assert_eq!(n.site_ems.auth, SiteAuth::ApiKey);
        assert!(n.site_ems.accept_self_signed);
        assert_eq!(n.commission.mode, CommissionMode::Demo);
        assert_eq!(n.commission.gps.lat, Some(30.2672), "fractions are kept");
        assert_eq!(n.commission.gps.lon, Some(-180.0), "clamped");
        // null and "" clear; the rest stays.
        let c = n.apply_patch(&json!({"siteEms": {"url": null}, "commission": {"operator": "", "gps": {"lat": null}}})).unwrap();
        assert_eq!(c.site_ems.url, None);
        assert_eq!(c.commission.operator, None);
        assert_eq!(c.commission.gps, GpsDefault { lat: None, lon: Some(-180.0) });
        assert_eq!(c.site_ems.auth, SiteAuth::ApiKey);
        for bad in [
            json!({"siteEms": {"url": "ftp://site"}}),
            json!({"siteEms": {"auth": "token"}}),
            json!({"omegastar": {"url": null}}),
            json!({"omegastar": {"key": "os_x"}}),
            json!({"commission": {"gps": {"lat": "north"}}}),
            json!({"commission": {"mode": "sim"}}),
        ] {
            assert!(s.apply_patch(&bad).is_err(), "{bad} should be refused");
        }
        // Round trip through a file.
        let dir = tempfile::tempdir().unwrap();
        let st = SettingsStore::in_dir(dir.path());
        st.save(&n).unwrap();
        assert_eq!(st.load(), n);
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
            json!({"secrets": {"anthropicKey": true}}),
            json!({"cloud": {"url": "https://x"}}),
            json!({"agent": {"lane": "cloud"}}),
            json!({"omegastar": {"account": null}}),
            json!({"omegastar": {"clientId": "c"}}),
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
        for top in ["appearance", "agent", "jev", "mcp", "siteEms", "commission", "updates", "tabs", "passwords"] {
            walk(&schema["properties"][top], &v[top], top);
        }
        assert!(schema["properties"]["secrets"].is_null());
        let os: Vec<&String> = schema["properties"]["omegastar"]["properties"].as_object().unwrap().keys().collect();
        assert_eq!(os, ["url"], "only the URL is patchable; the sign-in is not");
    }

    // The same cases as settings.test.ts › "appearance and updates" (its tabs lines).
    #[test]
    fn tabs_archive_after() {
        let d = Settings::default();
        assert_eq!(d.tabs.archive_after, ArchiveAfter::H24);
        assert_eq!(d.tabs.archive_after.hours(), 24);
        assert_eq!(d.apply_patch(&json!({"tabs": {"archiveAfter": "7d"}})).unwrap().tabs.archive_after, ArchiveAfter::D7);
        assert_eq!(ArchiveAfter::D7.hours(), 168);
        assert_eq!(d.apply_patch(&json!({"tabs": {"archiveAfter": "never"}})).unwrap().tabs.archive_after.hours(), 0);
        assert!(d.apply_patch(&json!({"tabs": {"archiveAfter": "3d"}})).is_err());
        assert!(d.apply_patch(&json!({"tabs": {"sleep": true}})).is_err());
        assert_eq!(serde_json::to_value(&d).unwrap()["tabs"], json!({"archiveAfter": "24h"}));
    }

    // The same cases as settings.test.ts › "appearance and updates".
    #[test]
    fn appearance_and_updates_take_ranges_and_enums() {
        let s = Settings::default();
        let n = s
            .apply_patch(&json!({
                "appearance": {"tint": 140, "tone": -300, "grain": 12.6, "glass": false, "glassTint": -5, "textSize": "large", "corners": "round", "accent": "orange"},
                "updates": {"autoCheck": false, "intervalHours": 0},
            }))
            .unwrap();
        assert_eq!((n.appearance.tint, n.appearance.tone, n.appearance.grain, n.appearance.glass_tint), (100, -100, 13, 0));
        assert!(!n.appearance.glass);
        assert_eq!(n.appearance.text_size, TextSize::Large);
        assert_eq!(n.appearance.corners, Corners::Round);
        assert_eq!(n.appearance.accent, Accent::Orange);
        assert_eq!(n.updates, UpdatesSettings { auto_check: false, interval_hours: 1 });
        assert_eq!(n.apply_patch(&json!({"updates": {"intervalHours": 1000}})).unwrap().updates.interval_hours, 168);
        for bad in [
            json!({"appearance": {"textSize": "huge"}}),
            json!({"appearance": {"corners": 3}}),
            json!({"appearance": {"accent": "blue"}}),
            json!({"appearance": {"glass": "on"}}),
            json!({"updates": {"autoCheck": 1}}),
            json!({"updates": {"channel": "beta"}}),
        ] {
            assert!(s.apply_patch(&bad).is_err(), "{bad} should be refused");
        }
        // A settings.json from before these keys existed loads with their defaults.
        let old = Settings::from_json_lenient(&json!({"appearance": {"theme": "dark", "sidebarWidth": 300}}));
        assert_eq!(old.appearance.theme, Theme::Dark);
        assert!(old.appearance.glass);
        assert_eq!(old.appearance.accent, Accent::Red);
        assert_eq!(old.updates.interval_hours, 6);
    }

    #[test]
    fn stored_and_loaded_leniently() {
        let dir = tempfile::tempdir().unwrap();
        let st = SettingsStore::in_dir(dir.path());
        assert_eq!(st.load(), Settings::default());
        let mut s = Settings::default().apply_patch(&json!({"appearance": {"theme": "light"}, "mcp": {"port": 4200}})).unwrap();
        s.secrets.anthropic_key = true;
        st.save(&s).unwrap();
        let raw: Value = serde_json::from_slice(&std::fs::read(st.path()).unwrap()).unwrap();
        assert!(raw.get("secrets").is_none(), "secrets flags aren't saved");
        let back = st.load();
        assert_eq!(back.appearance.theme, Theme::Light);
        assert_eq!(back.mcp.port, 4200);
        assert!(!back.secrets.anthropic_key);
        omegastar_round_trips(&st);
        // A file from another build: unknown and bad values are dropped, the rest kept.
        std::fs::write(st.path(), r#"{"appearance": {"theme": "sepia", "density": "compact", "future": 1}, "later": {}}"#).unwrap();
        let l = st.load();
        assert_eq!(l.appearance.theme, Theme::System);
        assert_eq!(l.appearance.density, Density::Compact);
        // The galaxy chrome was the default as "galactic": that value loads as the calm default
        // now; the opt-in "galaxy" stays.
        std::fs::write(st.path(), r#"{"appearance": {"chrome": "galactic", "tint": 70}}"#).unwrap();
        let l = st.load();
        assert_eq!((l.appearance.chrome, l.appearance.tint), (Chrome::Space, 70));
        std::fs::write(st.path(), r#"{"appearance": {"chrome": "galaxy"}}"#).unwrap();
        assert_eq!(st.load().appearance.chrome, Chrome::Galaxy);
        // One from the Copper Cloud days: its cloud block and lane are dropped, the rest kept.
        let old = r#"{"agent": {"lane": "cloud", "maxTurns": 9}, "cloud": {"url": "https://c", "fingerprint": "ab"}}"#;
        std::fs::write(st.path(), old).unwrap();
        let l = st.load();
        assert_eq!((l.agent.lane, l.agent.max_turns), (Lane::Gateway, 9));
        std::fs::write(st.path(), "not json").unwrap();
        assert_eq!(st.load(), Settings::default());
    }

    // The same cases as settings.test.ts › "passwords".
    #[test]
    fn passwords_defaults_patches_and_the_agent_lock() {
        let d = Settings::default();
        assert_eq!(
            serde_json::to_value(&d).unwrap()["passwords"],
            json!({"saveTo": "keychain", "offerToSave": true, "fillEverything": true, "stayUnlocked": true, "autoLockMinutes": 0, "agentAccess": "off"})
        );
        let n = d.apply_patch(&json!({"passwords": {"saveTo": "bitwarden", "autoLockMinutes": 9000, "agentAccess": "shared"}})).unwrap();
        assert_eq!(n.passwords.save_to, PasswordSaveTo::Bitwarden);
        assert_eq!(n.passwords.auto_lock_minutes, 1440, "clamped");
        assert_eq!(n.passwords.agent_access, PasswordAgentAccess::Shared);
        assert!(d.apply_patch(&json!({"passwords": {"saveTo": "lastpass"}})).is_err());
        assert!(d.apply_patch(&json!({"passwords": {"agentAccess": "some"}})).is_err());
        assert!(d.apply_patch(&json!({"passwords": {"masterPassword": "x"}})).is_err());
        // Agents may change the rest, never agentAccess.
        assert!(agent_may_patch(&json!({"passwords": {"saveTo": "keychain"}})).is_ok());
        assert!(agent_may_patch(&json!({"passwords": {"agentAccess": "all"}})).is_err());
        assert!(agent_may_patch(&json!({"appearance": {"theme": "dark"}})).is_ok());
        // An older settings.json without passwords loads with the defaults.
        let mut raw = serde_json::to_value(&d).unwrap();
        raw.as_object_mut().unwrap().remove("passwords");
        assert_eq!(serde_json::from_value::<Settings>(raw).unwrap().passwords, PasswordsSettings::default());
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
        // A new URL (Settings › Connections) signs out of the old server; the same one keeps it.
        let same = s.apply_patch(&json!({"omegastar": {"url": "http://LOCALHOST:8080/"}})).unwrap();
        assert_eq!(same.omegastar.account, s.omegastar.account);
        let moved = s.apply_patch(&json!({"omegastar": {"url": "https://os.example.com"}})).unwrap();
        assert_eq!((moved.omegastar.client_id, moved.omegastar.account), (None, None));
        // A damaged url falls back to production; the rest is kept.
        let l = Settings::from_json_lenient(&json!({"omegastar": {"url": "nope", "clientId": "c2", "account": null}}));
        assert_eq!((l.omegastar.url.as_str(), l.omegastar.client_id.as_deref()), (OMEGASTAR_URL, Some("c2")));
        assert_eq!(Settings::from_json_lenient(&json!({"omegastar": 3})).omegastar, OmegastarSettings::default());
    }

    #[test]
    fn memory_secrets() {
        let m = MemorySecrets::default();
        assert!(!m.has_secret("anthropicKey"));
        m.set_secret("anthropicKey", Some("k")).unwrap();
        assert_eq!(m.secret("anthropicKey").as_deref(), Some("k"));
        assert!(secret_flags(&m).anthropic_key);
        m.set_secret("anthropicKey", None).unwrap();
        assert!(!secret_flags(&m).anthropic_key);
        assert!(known_secret("anthropicKey") && known_secret("omegastarToken") && !known_secret("password"));
        for gone in ["gatewayKey", "jevKey", "cloudSession", "cloudInstanceKey"] {
            assert!(!known_secret(gone), "{gone}");
        }
        m.set_secret("omegastarToken", Some("os_x")).unwrap();
        assert!(secret_flags(&m).omegastar_token);
    }
}
