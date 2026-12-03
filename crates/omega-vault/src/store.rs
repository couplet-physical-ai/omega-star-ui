//! Omega Star's own saved logins, the default store (Copper's Vault.swift): each password in
//! the OS keychain (service "Omega Star Passwords", account `<host>|<user>`) — macOS Keychain,
//! Windows Credential Manager, Secret Service on Linux — and a list of what is kept (site,
//! username, dates; never a password) in `<app data>/passwords/logins.json` (0600), because
//! the keychain can't be listed portably. With no keychain (a headless Linux box) the
//! passwords are kept in memory for the run, as the app's other secrets are.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

use crate::bitwarden::{restrict, write_private};
use crate::model::{AgentHint, Credential, CredentialId, Source};
use crate::site;

pub const SERVICE: &str = "Omega Star Passwords";

/// Where the passwords themselves go.
pub trait SecretBox: Send + Sync + 'static {
    fn get(&self, account: &str) -> Result<Option<Zeroizing<String>>, String>;
    fn set(&self, account: &str, value: &str) -> Result<(), String>;
    fn delete(&self, account: &str) -> Result<(), String>;
    /// "keychain" or "memory".
    fn backend(&self) -> &'static str;
}

/// Memory only (tests, `OMEGA_STAR_SECRETS=memory`, no keychain).
#[derive(Default)]
pub struct MemoryBox(Mutex<HashMap<String, Zeroizing<String>>>);

impl SecretBox for MemoryBox {
    fn get(&self, account: &str) -> Result<Option<Zeroizing<String>>, String> {
        Ok(self.0.lock().unwrap().get(account).cloned())
    }
    fn set(&self, account: &str, value: &str) -> Result<(), String> {
        self.0.lock().unwrap().insert(account.into(), Zeroizing::new(value.into()));
        Ok(())
    }
    fn delete(&self, account: &str) -> Result<(), String> {
        self.0.lock().unwrap().remove(account);
        Ok(())
    }
    fn backend(&self) -> &'static str {
        "memory"
    }
}

/// The OS keychain through the `keyring` crate, falling back to memory (with a warning) when
/// there is none.
#[cfg(not(target_os = "android"))]
pub struct KeyringBox {
    service: String,
    memory: MemoryBox,
    unavailable: Mutex<Option<String>>,
}

#[cfg(not(target_os = "android"))]
impl KeyringBox {
    pub fn open(service: &str) -> KeyringBox {
        let b = KeyringBox { service: service.into(), memory: MemoryBox::default(), unavailable: Mutex::new(None) };
        match keyring::Entry::new(service, "probe").and_then(|e| e.get_password()) {
            Ok(_) | Err(keyring::Error::NoEntry) => tracing::info!("passwords: OS keychain (service \"{service}\")"),
            Err(e) => b.fall_back(&e.to_string()),
        }
        b
    }

    fn fall_back(&self, why: &str) {
        let mut u = self.unavailable.lock().unwrap();
        if u.is_none() {
            tracing::warn!("passwords: no OS keychain ({why}); saved logins are kept in memory until Omega Star quits");
            *u = Some(why.into());
        }
    }

    fn memory_only(&self) -> bool {
        self.unavailable.lock().unwrap().is_some()
    }
}

#[cfg(not(target_os = "android"))]
impl SecretBox for KeyringBox {
    fn get(&self, account: &str) -> Result<Option<Zeroizing<String>>, String> {
        if self.memory_only() {
            return self.memory.get(account);
        }
        match keyring::Entry::new(&self.service, account).and_then(|e| e.get_password()) {
            Ok(v) => Ok(Some(Zeroizing::new(v))),
            Err(keyring::Error::NoEntry) => self.memory.get(account),
            Err(e) => Err(format!("The keychain didn't give up that password ({e})")),
        }
    }
    fn set(&self, account: &str, value: &str) -> Result<(), String> {
        if !self.memory_only() {
            match keyring::Entry::new(&self.service, account).and_then(|e| e.set_password(value)) {
                Ok(()) => return Ok(()),
                Err(keyring::Error::PlatformFailure(e)) | Err(keyring::Error::NoStorageAccess(e)) => self.fall_back(&e.to_string()),
                Err(e) => return Err(format!("The keychain refused that password ({e})")),
            }
        }
        self.memory.set(account, value)
    }
    fn delete(&self, account: &str) -> Result<(), String> {
        self.memory.delete(account)?;
        if self.memory_only() {
            return Ok(());
        }
        match keyring::Entry::new(&self.service, account).and_then(|e| e.delete_credential()) {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(format!("The keychain didn't forget that password ({e})")),
        }
    }
    fn backend(&self) -> &'static str {
        if self.memory_only() {
            "memory"
        } else {
            "keychain"
        }
    }
}

/// Android has no keyring backend; preserve the public type as an in-memory store.
#[cfg(target_os = "android")]
pub type KeyringBox = MemoryBox;

#[cfg(target_os = "android")]
impl MemoryBox {
    pub fn open(_service: &str) -> MemoryBox {
        MemoryBox::default()
    }
}

/// One kept login, as listed. Never the password.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub host: String,
    pub user: String,
    pub created: String,
    pub updated: String,
    pub used: Option<String>,
}

#[derive(Serialize, Deserialize, Default)]
struct Index {
    logins: Vec<Entry>,
}

/// What a save came to.
#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Saved {
    Added,
    Updated,
    /// Already kept with that password.
    Unchanged,
}

pub struct LoginStore {
    file: PathBuf,
    secrets: Arc<dyn SecretBox>,
    index: Mutex<Index>,
}

fn account(host: &str, user: &str) -> String {
    format!("{host}|{user}")
}

fn now() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true)
}

impl LoginStore {
    /// `file` is `<app data>/passwords/logins.json`.
    pub fn open(file: PathBuf, secrets: Arc<dyn SecretBox>) -> LoginStore {
        let index = std::fs::read(&file).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        LoginStore { file, secrets, index: Mutex::new(index) }
    }

    pub fn backend(&self) -> &'static str {
        self.secrets.backend()
    }

    fn save_index(&self, idx: &Index) {
        if let Some(dir) = self.file.parent() {
            if std::fs::create_dir_all(dir).is_ok() {
                restrict(dir, 0o700);
            }
        }
        write_private(&self.file, &serde_json::to_vec_pretty(idx).unwrap_or_default());
    }

    fn credential(e: &Entry) -> Credential {
        Credential {
            id: CredentialId::Keychain { host: e.host.clone(), user: e.user.clone() },
            source: Source::Keychain,
            host: e.host.clone(),
            user: e.user.clone(),
            name: e.host.clone(),
            sites: vec![format!("https://{}", e.host)],
            has_totp: false,
            used: e.used.clone(),
            folder: None,
            agent_hint: AgentHint::None,
        }
    }

    /// Everything kept, by site then user.
    pub fn all(&self) -> Vec<Credential> {
        let mut v: Vec<Credential> = self.index.lock().unwrap().logins.iter().map(Self::credential).collect();
        v.sort_by(|a, b| a.host.cmp(&b.host).then(a.user.cmp(&b.user)));
        v
    }

    pub fn count(&self) -> usize {
        self.index.lock().unwrap().logins.len()
    }

    /// The logins for a site: this host, then anything sharing its registrable domain.
    pub fn matching(&self, host: &str) -> Vec<Credential> {
        self.index.lock().unwrap().logins.iter().filter(|e| site::same_site(&e.host, host)).map(Self::credential).collect()
    }

    pub fn contains(&self, host: &str, user: &str) -> bool {
        self.index.lock().unwrap().logins.iter().any(|e| e.host == host && e.user == user)
    }

    /// One password, read now for this one account.
    pub fn secret(&self, host: &str, user: &str) -> Result<Zeroizing<String>, String> {
        if !self.contains(host, user) {
            return Err("No saved password for that account".into());
        }
        self.secrets.get(&account(host, user))?.ok_or_else(|| "The keychain no longer has that password".into())
    }

    /// Keep a password: update the account's if it's kept, else add it.
    pub fn save(&self, host: &str, user: &str, password: &str) -> Result<Saved, String> {
        let host = site::normalized(host);
        if host.is_empty() || password.is_empty() {
            return Err("A saved login needs a site and a password".into());
        }
        let existing = self.contains(&host, user);
        if existing {
            if let Ok(Some(cur)) = self.secrets.get(&account(&host, user)) {
                if cur.as_str() == password {
                    return Ok(Saved::Unchanged);
                }
            }
        }
        self.secrets.set(&account(&host, user), password)?;
        let mut idx = self.index.lock().unwrap();
        let t = now();
        match idx.logins.iter_mut().find(|e| e.host == host && e.user == user) {
            Some(e) => e.updated = t,
            None => idx.logins.push(Entry { host, user: user.into(), created: t.clone(), updated: t, used: None }),
        }
        self.save_index(&idx);
        Ok(if existing { Saved::Updated } else { Saved::Added })
    }

    /// It just signed in: lists put it first from now on.
    pub fn touch(&self, host: &str, user: &str) {
        let mut idx = self.index.lock().unwrap();
        if let Some(e) = idx.logins.iter_mut().find(|e| e.host == host && e.user == user) {
            e.used = Some(now());
            self.save_index(&idx);
        }
    }

    pub fn forget(&self, host: &str, user: &str) -> Result<(), String> {
        self.secrets.delete(&account(host, user))?;
        let mut idx = self.index.lock().unwrap();
        idx.logins.retain(|e| !(e.host == host && e.user == user));
        self.save_index(&idx);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saves_updates_lists_and_forgets_without_writing_a_password_to_disk() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("passwords/logins.json");
        let s = LoginStore::open(file.clone(), Arc::new(MemoryBox::default()));
        assert_eq!(s.save("Example.com", "me@x.com", "pw-1").unwrap(), Saved::Added);
        assert_eq!(s.save("example.com", "me@x.com", "pw-1").unwrap(), Saved::Unchanged);
        assert_eq!(s.save("example.com", "me@x.com", "pw-2").unwrap(), Saved::Updated);
        assert_eq!(s.save("accounts.example.com", "b", "pw-3").unwrap(), Saved::Added);
        assert!(s.save("", "x", "y").is_err());
        assert_eq!(s.secret("example.com", "me@x.com").unwrap().as_str(), "pw-2");
        assert_eq!(s.matching("www.example.com").len(), 2);
        assert_eq!(s.matching("example.org").len(), 0);
        s.touch("example.com", "me@x.com");
        let on_disk = std::fs::read_to_string(&file).unwrap();
        assert!(on_disk.contains("me@x.com") && !on_disk.contains("pw-"));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(&file).unwrap().permissions().mode() & 0o777, 0o600);
        }
        // Reopened: the list comes back (the memory box's passwords don't, by design).
        let again = LoginStore::open(file, Arc::new(MemoryBox::default()));
        assert_eq!(again.count(), 2);
        s.forget("example.com", "me@x.com").unwrap();
        assert_eq!(s.count(), 1);
        assert!(s.secret("example.com", "me@x.com").is_err());
    }
}
