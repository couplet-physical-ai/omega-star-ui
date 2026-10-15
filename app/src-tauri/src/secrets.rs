//! Secrets in the OS keychain (service "Omega Star"): Keychain on macOS, Credential Manager on
//! Windows, Secret Service on Linux. When there is no keychain (a headless Linux box without a
//! Secret Service), they're kept in memory for this run, with a warning. Values are cached in
//! memory after the first read, so settings can say which are stored without asking the
//! keychain every time.
//!
//! On macOS each item's access list trusts the app that made it, by its designated requirement.
//! A build signed ad hoc has a requirement of its own (its cdhash), so every new build made the
//! keychain ask "Omega Star wants to use your confidential information…" for each secret before
//! the window opened; CI and release builds are now signed with one certificate (see
//! client/packaging/macos/README.md), so the requirement stays the same across updates. When the
//! person does refuse (Deny), a read counts as absent for this run (it is not asked again, nothing
//! is deleted, and the next launch asks again), and a write that the item refuses replaces the
//! item with a fresh one this app owns; only when that fails too does that one secret live in
//! memory for the run.

use std::collections::HashMap;
use std::sync::Mutex;

use omega_core::settings::{Secrets, SECRET_NAMES};

pub const SERVICE: &str = "Omega Star";

pub struct KeychainSecrets {
    /// None: the keychain works; Some(why): memory only.
    unavailable: Mutex<Option<String>>,
    /// name → value (None = known absent).
    cache: Mutex<HashMap<String, Option<String>>>,
}

fn entry(name: &str) -> Result<keyring::Entry, keyring::Error> {
    keyring::Entry::new(SERVICE, name)
}

/// Delete `name`'s item and add it again with `value` (the new item's access list trusts this app).
fn replace(name: &str, value: &str) -> Result<(), keyring::Error> {
    let e = entry(name)?;
    match e.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => {}
        Err(err) => return Err(err),
    }
    e.set_password(value)
}

impl KeychainSecrets {
    /// Probe the keychain once; read the known secrets into the cache.
    pub fn open() -> KeychainSecrets {
        let s = KeychainSecrets { unavailable: Mutex::new(None), cache: Mutex::new(HashMap::new()) };
        match entry("probe").and_then(|e| e.get_password()) {
            Ok(_) | Err(keyring::Error::NoEntry) => {
                for n in SECRET_NAMES {
                    s.read_through(n);
                }
                tracing::info!("secrets: OS keychain (service \"{SERVICE}\")");
            }
            Err(e) => s.fall_back(&e.to_string()),
        }
        s
    }

    fn fall_back(&self, why: &str) {
        let mut u = self.unavailable.lock().unwrap();
        if u.is_none() {
            tracing::warn!("secrets: no OS keychain ({why}); keys are kept in memory until Omega Star quits");
            *u = Some(why.to_string());
        }
    }

    fn memory_only(&self) -> bool {
        self.unavailable.lock().unwrap().is_some()
    }

    fn read_through(&self, name: &str) -> Option<String> {
        if let Some(v) = self.cache.lock().unwrap().get(name) {
            return v.clone();
        }
        if self.memory_only() {
            return None;
        }
        let v = match entry(name).and_then(|e| e.get_password()) {
            Ok(v) => Some(v),
            Err(keyring::Error::NoEntry) => None,
            Err(e) => {
                // Refused (Deny on the keychain's prompt) or unreadable: absent for this run, kept
                // in the keychain, and not asked again until the next launch.
                tracing::warn!("secrets: reading {name}: {e}; treated as absent until Omega Star restarts");
                None
            }
        };
        self.cache.lock().unwrap().insert(name.to_string(), v.clone());
        v
    }
}

impl Secrets for KeychainSecrets {
    fn secret(&self, name: &str) -> Option<String> {
        self.read_through(name).filter(|v| !v.is_empty())
    }

    fn set_secret(&self, name: &str, value: Option<&str>) -> Result<(), String> {
        let value = value.filter(|v| !v.is_empty());
        if !self.memory_only() {
            let r = entry(name).and_then(|e| match value {
                Some(v) => e.set_password(v),
                None => match e.delete_credential() {
                    Err(keyring::Error::NoEntry) => Ok(()),
                    other => other,
                },
            });
            match r {
                Ok(()) => {}
                Err(keyring::Error::NoStorageAccess(e)) => self.fall_back(&e.to_string()),
                // This one item refused (its access list trusts another build): a fresh item
                // that this app owns, else this secret alone in memory for the run.
                Err(keyring::Error::PlatformFailure(e)) => match value.map(|v| replace(name, v)) {
                    Some(Ok(())) => tracing::info!("secrets: {name} replaced with an item this build owns ({e})"),
                    Some(Err(e2)) => tracing::warn!("secrets: the keychain refused {name} ({e}; {e2}); kept in memory until Omega Star quits"),
                    None => tracing::warn!("secrets: the keychain refused removing {name}: {e}"),
                },
                Err(e) => return Err(format!("the keychain refused {name}: {e}")),
            }
        }
        self.cache.lock().unwrap().insert(name.to_string(), value.map(str::to_string));
        Ok(())
    }

    fn has_secret(&self, name: &str) -> bool {
        self.secret(name).is_some()
    }

    fn backend(&self) -> &'static str {
        if self.memory_only() {
            "memory"
        } else {
            "keychain"
        }
    }
}
