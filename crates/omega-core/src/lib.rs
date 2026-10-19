//! Omega Star's core: the session model, the ops (the same ones the UI and the MCP server
//! call), the catalog, and persistence. No UI and no async here.

pub mod catalog;
pub mod connect;
pub mod ops;
pub mod settings;
pub mod store;
pub mod types;
pub mod validate;

pub use ops::{apply, host_of, initial_session, locate, nav_tabs, new_id, now, reconcile, Op, OpError, CLOSED_LIMIT, RECORD_TAB_LIMIT};
pub use settings::{MemorySecrets, Secrets, Settings, SettingsError, SettingsStore};
pub use store::{Loaded, Saver, Store};
pub use types::*;
