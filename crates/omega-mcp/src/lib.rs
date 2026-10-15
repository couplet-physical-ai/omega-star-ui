//! Omega Star's MCP server: every setting and every use of the app as MCP tools, over
//! streamable HTTP (JSON-RPC 2.0 POSTed to `/mcp`, answered as `application/json`) on
//! `127.0.0.1:4124`, behind a bearer token.
//!
//! The server owns no state. `tools/list` and `tools/call` go through a [`DriverTracker`]
//! wrapping a [`ToolRegistry`] of providers: the session ([`SessionProvider`], over a
//! [`SessionHost`] the desktop app implements over the same session the UI uses), settings
//! ([`SettingsProvider`]), the page in front ([`PageBridgeProvider`]) and the pages' own tools
//! ([`PageToolsProvider`]). The agent pane calls the same tracker, so both see the same tools.

use std::sync::{Arc, Mutex};

use omega_core::{apply, initial_session, Catalog, Op, OpError, Session};

pub mod drivers;
pub mod http;
pub mod page;
pub mod provider;
pub mod rpc;
pub mod session;
pub mod settings;
pub mod token;
pub mod tools;

pub use drivers::{DriverTracker, Step, REFUSAL_TEXT};
pub use http::{start, McpConfig, McpServer, DEFAULT_PORT, PORT_TRIES};
pub use page::{PageBridgeProvider, PageToolsProvider};
pub use provider::{
    with_reason, BoxFuture, Caller, CallerKind, PageBridge, Tool, ToolOutput, ToolProvider, ToolRegistry,
};
pub use session::SessionProvider;
pub use settings::{MemorySettings, SettingsHost, SettingsProvider};
pub use token::{load_or_create_token, TOKEN_FILE};

/// Where the session lives. The desktop app implements this over its shared state.
pub trait SessionHost: Send + Sync + 'static {
    fn catalog(&self) -> &Catalog;
    /// The current session.
    fn session(&self) -> Session;
    /// Apply one op to the current session; on success it becomes the current session.
    fn apply(&self, op: Op) -> Result<Session, OpError>;
}

pub type SharedHost = Arc<dyn SessionHost>;

/// A tracker over just the session tools (tests, headless use).
pub fn session_tracker(host: SharedHost) -> Arc<DriverTracker> {
    let registry = ToolRegistry::new();
    registry.add(Arc::new(SessionProvider::new(host)));
    DriverTracker::new(registry)
}

/// A host that keeps the session in memory (tests, headless use).
pub struct MemoryHost {
    catalog: Catalog,
    session: Mutex<Session>,
}

impl MemoryHost {
    pub fn new(catalog: Catalog) -> Self {
        let session = initial_session(&catalog);
        MemoryHost { catalog, session: Mutex::new(session) }
    }

    pub fn with_session(catalog: Catalog, session: Session) -> Self {
        MemoryHost { catalog, session: Mutex::new(session) }
    }
}

impl SessionHost for MemoryHost {
    fn catalog(&self) -> &Catalog {
        &self.catalog
    }

    fn session(&self) -> Session {
        self.session.lock().unwrap().clone()
    }

    fn apply(&self, op: Op) -> Result<Session, OpError> {
        let mut s = self.session.lock().unwrap();
        let next = apply(&self.catalog, &s, op)?;
        *s = next.clone();
        Ok(next)
    }
}
