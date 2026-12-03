//! Omega Star's client for the shared Omegastar backend: in-app SSO sign-in, a local mirror kept
//! live by the sync feed, cached on-demand reads and idempotent writes. See docs/omegastar.md.
//!
//! The crate owns no window and no keychain. The app gives it a [`DataHost`]: events to the
//! window (`os_status`, `os_delta`, `os_reset`), the `omegastarToken` secret (the in-app sign-in)
//! and the pasted `omegastarKey` (used when there is no token), the `omegastar` settings block,
//! and a way to open the system browser.
//!
//! * [`auth`]: OAuth 2.1 (discovery, registration, PKCE, loopback and app-scheme callbacks), `/auth/me`, revoke.
//! * [`api`]: the one HTTP client and the server's error envelope.
//! * [`mirror`]: type → id → row, applied from snapshots and deltas, saved as `mirror.bin.zst`.
//! * [`query`]: the `os_query` cache (stale-while-revalidate, single-flight, invalidated by deltas).
//! * [`OmegaData`]: all of the above behind the `os_*` commands; `sync` runs the feed loop.

pub mod api;
pub mod auth;
mod data;
pub mod mirror;
pub mod plugins;
pub mod query;
pub mod survey;
mod survey_http;
mod sync;

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

pub use api::{Api, ApiError};
pub use data::OmegaData;
pub use mirror::{Delta, Mirror};
pub use query::Queries;

/// Production Omegastar.
pub const DEFAULT_SERVER_URL: &str = "https://omegastar.exowatt.com";
/// Overrides the server (dev: `http://localhost:8080`).
pub const SERVER_ENV: &str = "OMEGA_STAR_SERVER_URL";
/// The keychain secret holding the in-app sign-in's `os_…` key.
pub const TOKEN_SECRET: &str = "omegastarToken";
/// The keychain secret holding a pasted `os_…` key (Settings › Connections or Account).
pub const KEY_SECRET: &str = "omegastarKey";

/// The one Omegastar identity: the sign-in's token, else the pasted key (blank ones don't count).
pub fn credential(token: Option<String>, key: Option<String>) -> Option<String> {
    let real = |s: Option<String>| s.map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    real(token).or_else(|| real(key))
}

/// Who is signed in, as kept in settings (`omegastar.account`).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub email: String,
    pub name: String,
    pub person_id: String,
    /// The key's id, to revoke it on sign-out (OAuth keys only).
    #[serde(default)]
    pub key_id: Option<String>,
    /// How the server sees the key: `oauth_key`, `personal_key`, `service_key`.
    #[serde(default)]
    pub via: Option<String>,
}

/// The `omegastar` settings block: the server, its desktop client, and account.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Saved {
    pub url: String,
    pub client_id: Option<String>,
    pub account: Option<Account>,
}

impl Default for Saved {
    fn default() -> Self {
        Saved {
            url: DEFAULT_SERVER_URL.into(),
            client_id: None,
            account: None,
        }
    }
}

/// `account` in [`OsStatus`].
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StatusAccount {
    pub email: String,
    pub name: String,
    pub person_id: String,
}

/// The `os_status` command's answer and event payload (camelCase over IPC).
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct OsStatus {
    pub server_url: String,
    pub signed_in: bool,
    /// The last account; still set after the server refused the key (cached data is theirs).
    pub account: Option<StatusAccount>,
    pub via: Option<String>,
    pub online: bool,
    pub syncing: bool,
    pub seq: i64,
    /// Epoch ms of the last answer from the sync feed.
    pub last_sync_at: Option<u64>,
    pub counts: BTreeMap<String, usize>,
    pub error: Option<String>,
}

/// What the app provides (see the crate docs).
pub trait DataHost: Send + Sync + 'static {
    /// Send `json` to the window as event `event`.
    fn emit(&self, event: &str, json: String);
    /// The stored `omegastarToken`.
    fn token(&self) -> Option<String>;
    /// Store (Some) or forget (None) the `omegastarToken`.
    fn set_token(&self, token: Option<&str>) -> Result<(), String>;
    /// The pasted `omegastarKey`, used when there is no token.
    fn key(&self) -> Option<String> {
        None
    }
    /// Store (Some) or forget (None) the pasted key; a host without a key slot keeps it as the token.
    fn set_key(&self, key: Option<&str>) -> Result<(), String> {
        self.set_token(key)
    }
    /// The `omegastar` settings block.
    fn saved(&self) -> Saved;
    /// Write the `omegastar` settings block.
    fn save(&self, saved: Saved);
    /// Open `url` (the authorize page) where the person signs in: the system browser, or the
    /// desktop app's own sign-in window.
    fn open_url(&self, url: &str) -> Result<(), String>;
    /// The sign-in ended (signed in, failed, cancelled or timed out): close what `open_url` opened.
    fn sign_in_ended(&self) {}
}

/// The server to use: `OMEGA_STAR_SERVER_URL`, else the saved one, else production.
pub fn server_url(saved: &Saved) -> String {
    let env = std::env::var(SERVER_ENV)
        .ok()
        .map(|u| u.trim().to_string())
        .filter(|u| valid_url(u));
    let url = env.unwrap_or_else(|| {
        if valid_url(&saved.url) {
            saved.url.clone()
        } else {
            DEFAULT_SERVER_URL.into()
        }
    });
    url.trim_end_matches('/').to_string()
}

/// Two spellings of one server (case and a trailing slash don't matter).
pub fn same_server(a: &str, b: &str) -> bool {
    a.trim_end_matches('/')
        .eq_ignore_ascii_case(b.trim_end_matches('/'))
}

fn valid_url(u: &str) -> bool {
    (u.starts_with("https://") || u.starts_with("http://")) && u.len() > "https://".len()
}

/// Milliseconds since the Unix epoch.
pub fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}
