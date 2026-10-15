//! The agent pane's loop, the model lanes, the mcp.json client, Copper Cloud keys, and Jev.
//! See docs/agents.md.
//!
//! The crate owns no window and no keychain. The app gives it:
//!
//! * a [`SettingsSource`] — a snapshot of Settings (the same JSON `client/app/src/omega/settings.ts`
//!   describes) and a way to write the `cloud` part after pairing;
//! * a [`Secrets`] store — the keychain, by name (`gatewayKey`, `anthropicKey`, `jevKey`,
//!   `cloudSession`, `cloudInstanceKey`, `omegastarToken`);
//! * an [`AgentHost`] — emits window events and names the active tab;
//! * a [`PageBridge`](omega_mcp::PageBridge) — the page ops (`text`, `jev_observe`, `jev_act`);
//! * a [`DriverSink`] — who-is-driving. [`drivers::Drivers`] is one that emits the `driver`
//!   event in the documented shape; the MCP workstream's tracker can replace it.

pub mod agent;
pub mod cache;
pub mod cloud;
pub mod drivers;
pub mod intelligence;
pub mod jev;
pub mod model;
pub mod servers;
pub mod settings;

pub use agent::{Agent, AgentState, Item, ItemKind};
pub use cloud::{Cloud, CloudStatus, PairingCode};
pub use drivers::{DriverSink, Drivers, NoDrivers};
pub use intelligence::{CloudProvided, Effective, Lane, Tier};
pub use jev::JevProvider;
pub use servers::Servers;
pub use settings::{AgentSettings, SettingsSource, Secrets, MemorySettings};

use serde_json::Value;

/// The tab a question is about.
#[derive(Clone, Debug, PartialEq, Eq, Default)]
pub struct TabInfo {
    pub id: String,
    pub title: String,
    /// The catalog kind, e.g. `procurement.orders`.
    pub kind: String,
}

/// What the app does for the crate: window events and the session.
pub trait AgentHost: Send + Sync + 'static {
    /// Emit a window event (`agent`, `driver`, `settings`).
    fn emit(&self, event: &str, payload: Value);
    /// The active tab of the active space, if any.
    fn active_tab(&self) -> Option<TabInfo>;
}

/// A host for tests and headless use: events are kept in memory.
#[derive(Default)]
pub struct MemoryHost {
    pub events: std::sync::Mutex<Vec<(String, Value)>>,
    pub tab: std::sync::Mutex<Option<TabInfo>>,
}

impl MemoryHost {
    pub fn with_tab(tab: TabInfo) -> Self {
        MemoryHost { events: Default::default(), tab: std::sync::Mutex::new(Some(tab)) }
    }
    pub fn last(&self, event: &str) -> Option<Value> {
        self.events.lock().unwrap().iter().rev().find(|(e, _)| e == event).map(|(_, v)| v.clone())
    }
}

impl AgentHost for MemoryHost {
    fn emit(&self, event: &str, payload: Value) {
        self.events.lock().unwrap().push((event.to_string(), payload));
    }
    fn active_tab(&self) -> Option<TabInfo> {
        self.tab.lock().unwrap().clone()
    }
}

/// `2026-10-14T20:00:00.123Z`.
pub fn now_iso() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

/// The user agent every request carries.
pub const USER_AGENT: &str = concat!("omega-star/", env!("CARGO_PKG_VERSION"));
