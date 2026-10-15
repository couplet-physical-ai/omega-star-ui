//! Omega Star's saved logins, Copper's passwords ported (docs/passwords.md): Omega Star's own
//! store in the OS keychain (the default), Bitwarden through `bw`, 1Password through `op`;
//! imports from Copper, Bitwarden, 1Password and browsers; the page-side picker, fills and save
//! offers; and the agent tools, which fill in-process and never return a secret.
//!
//! * [`vault::Vault`] — the façade the app holds: lists, candidates, saves, imports, policy.
//! * [`bitwarden`], [`onepassword`] — the CLIs, their sign-ins and in-memory caches.
//! * [`store`] — the keychain store; [`import`] — files; [`copper`] — Copper on this computer.
//! * [`fill`] — the page scripts; [`tools`] — the MCP tools over a [`tools::FillHost`].

pub mod bitwarden;
pub mod cli;
pub mod copper;
pub mod fill;
pub mod import;
pub mod model;
pub mod onepassword;
pub mod site;
pub mod store;
pub mod tools;
pub mod totp;
pub mod vault;

/// The zeroize crate, for callers holding secrets (the app's commands).
pub use zeroize;

pub use model::{Credential, CredentialId, Source};
pub use tools::{FillHost, FillTarget, VaultTools};
pub use vault::{AgentAccess, Policy, Vault, VaultConfig};
