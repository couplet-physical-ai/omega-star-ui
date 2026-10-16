//! The one source-neutral façade (Copper's `Credentials`): lists and pickers merge every
//! unlocked source; a save goes to the chosen one (the keychain while that one is locked),
//! updating the account's item instead of adding a twin; imports land in the keychain store;
//! agents get only what Settings › Passwords shares. Page events (focus, submit) come in here
//! and come back out as a picker or a save offer.

use std::collections::{BTreeSet, HashMap};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

use crate::bitwarden::{self, write_private, Bitwarden};
use crate::fill::{fill_script, FillSpec, PageEvent, Rect};
use crate::import::Parsed;
use crate::model::{AgentHint, CardItem, Credential, CredentialId, IdentityItem, Source};
use crate::onepassword::{self, OnePassword};
use crate::site;
use crate::store::{LoginStore, Saved, SecretBox};

/// Who may use saved accounts on an agent's behalf (Settings › Passwords › Agents). Only a
/// person changes it: it is refused over MCP.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum AgentAccess {
    /// Agents can't sign in or fill anything.
    #[default]
    Off,
    /// Only items shared one by one, in a Bitwarden folder / 1Password vault named `Agents`,
    /// or tagged `omega-agent`.
    Shared,
    /// Everything, except items marked `omega-agent: deny`.
    All,
}

/// The settings the vault follows (`passwords.*` in settings.json).
#[derive(Clone, Debug, PartialEq)]
pub struct Policy {
    pub save_to: Source,
    pub offer_to_save: bool,
    pub fill_everything: bool,
    pub stay_unlocked: bool,
    /// Minutes idle before Bitwarden locks; 0 never.
    pub auto_lock_minutes: u32,
    pub agent_access: AgentAccess,
}

impl Default for Policy {
    fn default() -> Self {
        Policy { save_to: Source::Keychain, offer_to_save: true, fill_everything: true, stay_unlocked: true, auto_lock_minutes: 0, agent_access: AgentAccess::Off }
    }
}

/// Where things go on disk, and test overrides.
pub struct VaultConfig {
    /// `<app data>/passwords`.
    pub dir: PathBuf,
    pub secrets: Arc<dyn SecretBox>,
    pub bw_exe: Option<PathBuf>,
    pub op_exe: Option<PathBuf>,
    pub op_app: Option<Option<PathBuf>>,
    pub policy: Policy,
}

/// What `state.json` keeps: the sites never asked about and the accounts shared one by one.
#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct Kept {
    never: BTreeSet<String>,
    agent_allowed: BTreeSet<String>,
}

/// A login in Settings' list: the credential and whether agents may use it.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Listed {
    #[serde(flatten)]
    pub credential: Credential,
    pub shared: bool,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct KeychainStatus {
    /// "keychain" or "memory".
    pub backend: &'static str,
    pub count: usize,
}

/// Settings › Passwords, at a glance. Never a secret.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct VaultStatus {
    pub keychain: KeychainStatus,
    pub bitwarden: bitwarden::Status,
    pub onepassword: onepassword::Status,
    /// Where a save offer goes right now (the chosen one, or the keychain while it's locked).
    pub save_target: Source,
    pub save_to: Source,
    pub agent_access: AgentAccess,
    pub shared: usize,
    pub never: Vec<String>,
}

/// A picker for a focused field.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Picker {
    /// The webview it is for ("main", or a web tab's label).
    pub label: String,
    pub host: String,
    pub field: String,
    pub rect: Option<Rect>,
    pub logins: Vec<Credential>,
    pub cards: Vec<CardItem>,
    pub identities: Vec<IdentityItem>,
    /// Locked managers that could have more (the picker offers "Unlock …").
    pub locked: Vec<Source>,
}

/// "Save the password for … ?" after a sign-in went through.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Offer {
    pub id: String,
    pub label: String,
    pub host: String,
    pub user: String,
    pub to: Source,
    /// The account is already kept there with another password: "Update".
    pub update: bool,
}

/// What the page events came to, for the window.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum UiEvent {
    Picker(Picker),
    ClosePicker { label: String },
    Offer(Offer),
}

/// What an import came to.
#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ImportSummary {
    pub format: Option<crate::import::Format>,
    pub added: usize,
    pub updated: usize,
    /// Already here with the same password (duplicates).
    pub unchanged: usize,
    /// Not usable logins (no site, no password, not a login).
    pub skipped: usize,
    pub codes: usize,
    pub needs_password: bool,
    pub sentence: String,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SaveOutcome {
    pub to: Source,
    pub saved: Saved,
}

struct Submitted {
    label: String,
    host: String,
    user: String,
    password: Zeroizing<String>,
    at: Instant,
}

struct HeldOffer {
    offer: Offer,
    password: Zeroizing<String>,
}

pub struct Vault {
    pub store: LoginStore,
    pub bitwarden: Arc<Bitwarden>,
    pub onepassword: Arc<OnePassword>,
    policy: RwLock<Policy>,
    kept: Mutex<Kept>,
    kept_file: PathBuf,
    submitted: Mutex<HashMap<String, Submitted>>,
    offers: Mutex<HashMap<String, HeldOffer>>,
    seq: AtomicU64,
    changed: Mutex<Option<Arc<dyn Fn() + Send + Sync>>>,
}

fn sentence(s: &ImportSummary) -> String {
    let n = |k: usize, one: &str, many: &str| if k == 1 { format!("1 {one}") } else { format!("{k} {many}") };
    let mut parts = Vec::new();
    if s.added > 0 {
        parts.push(format!("{} added", n(s.added, "password", "passwords")));
    }
    if s.updated > 0 {
        parts.push(format!("{} updated", s.updated));
    }
    if s.unchanged > 0 {
        parts.push(format!("{} already here", s.unchanged));
    }
    if s.skipped > 0 {
        parts.push(format!("{} skipped (no site or no password)", s.skipped));
    }
    if parts.is_empty() {
        return "That file has no passwords in it".into();
    }
    let mut line = parts.join(", ");
    if let Some(first) = line.get(..1) {
        line = first.to_uppercase() + &line[1..];
    }
    if s.codes > 0 {
        line.push_str(" — one-time codes aren't kept");
    }
    line
}

impl Vault {
    pub fn open(cfg: VaultConfig) -> Arc<Vault> {
        let _ = std::fs::create_dir_all(&cfg.dir);
        bitwarden::restrict(&cfg.dir, 0o700);
        let kept_file = cfg.dir.join("state.json");
        let kept: Kept = std::fs::read(&kept_file).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        let stay = cfg.policy.stay_unlocked;
        Arc::new(Vault {
            store: LoginStore::open(cfg.dir.join("logins.json"), cfg.secrets),
            bitwarden: Bitwarden::new(cfg.dir.join("bitwarden"), cfg.bw_exe, stay),
            onepassword: OnePassword::new(cfg.dir.join("1password"), cfg.op_exe, cfg.op_app, stay),
            policy: RwLock::new(cfg.policy),
            kept: Mutex::new(kept),
            kept_file,
            submitted: Mutex::new(HashMap::new()),
            offers: Mutex::new(HashMap::new()),
            seq: AtomicU64::new(1),
            changed: Mutex::new(None),
        })
    }

    /// Called after anything Settings shows changes (the app emits the `vault` event).
    pub fn on_change(&self, f: Arc<dyn Fn() + Send + Sync>) {
        self.bitwarden.on_change(f.clone());
        self.onepassword.on_change(f.clone());
        *self.changed.lock().unwrap() = Some(f);
    }

    fn notify(&self) {
        let f = self.changed.lock().unwrap().clone();
        if let Some(f) = f {
            f();
        }
    }

    /// At launch: both managers, from what they kept.
    pub async fn start(&self) {
        tokio::join!(self.bitwarden.start(), self.onepassword.start());
    }

    /// Every minute: refreshes, keep-alives and the idle lock.
    pub async fn tick(&self) {
        let minutes = self.policy().auto_lock_minutes;
        tokio::join!(self.bitwarden.tick(minutes), self.onepassword.tick());
    }

    pub fn policy(&self) -> Policy {
        self.policy.read().unwrap().clone()
    }

    pub fn set_policy(&self, p: Policy) {
        let old = std::mem::replace(&mut *self.policy.write().unwrap(), p.clone());
        if old.stay_unlocked != p.stay_unlocked {
            self.bitwarden.set_stay_unlocked(p.stay_unlocked);
            self.onepassword.set_stay_unlocked(p.stay_unlocked);
        }
        if old != p {
            self.notify();
        }
    }

    fn save_kept(&self, k: &Kept) {
        write_private(&self.kept_file, &serde_json::to_vec_pretty(k).unwrap_or_default());
    }

    pub fn status(&self) -> VaultStatus {
        let p = self.policy();
        let kept = self.kept.lock().unwrap();
        let never = kept.never.iter().cloned().collect();
        drop(kept);
        VaultStatus {
            keychain: KeychainStatus { backend: self.store.backend(), count: self.store.count() },
            bitwarden: self.bitwarden.status(),
            onepassword: self.onepassword.status(),
            save_target: self.save_target(),
            save_to: p.save_to,
            agent_access: p.agent_access,
            shared: self.all().iter().filter(|c| self.is_allowed(c)).count(),
            never,
        }
    }

    /// Where a save goes right now: the chosen manager while it's open, else the keychain.
    pub fn save_target(&self) -> Source {
        match self.policy().save_to {
            Source::Bitwarden if self.bitwarden.is_unlocked() => Source::Bitwarden,
            Source::OnePassword if self.onepassword.can_save() => Source::OnePassword,
            _ => Source::Keychain,
        }
    }

    /// Every login from every open source, one per site+user, most recently used first.
    pub fn all(&self) -> Vec<Credential> {
        let mut v = self.store.all();
        v.extend(self.bitwarden.credentials());
        v.extend(self.onepassword.credentials());
        site::sorted(site::deduplicated(v))
    }

    /// Settings' list: optionally narrowed by words in the site, username or name.
    pub fn list(&self, query: &str) -> Vec<Listed> {
        let words: Vec<String> = query.split_whitespace().map(str::to_lowercase).collect();
        self.all()
            .into_iter()
            .filter(|c| {
                let hay = format!("{} {} {}", c.host, c.user, c.name).to_lowercase();
                words.iter().all(|w| hay.contains(w))
            })
            .map(|c| Listed { shared: self.is_allowed(&c), credential: c })
            .collect()
    }

    /// The accounts for a site, best first (the page's own username, this exact host, …).
    pub fn candidates(&self, host: &str, hint: &str) -> Vec<Credential> {
        let mut v = self.store.matching(host);
        v.extend(self.bitwarden.matching(host));
        v.extend(self.onepassword.matching(host));
        site::ranked(site::sorted(site::deduplicated(v)), host, hint)
    }

    pub fn cards(&self) -> Vec<CardItem> {
        let mut v = self.bitwarden.cards();
        v.extend(self.onepassword.cards());
        v
    }

    pub fn identities(&self) -> Vec<IdentityItem> {
        let mut v = self.bitwarden.identities();
        v.extend(self.onepassword.identities());
        v
    }

    pub fn find(&self, id: &CredentialId) -> Option<Credential> {
        self.all().into_iter().find(|c| &c.id == id)
    }

    // ---------- secrets (read only to fill, or to copy for a person) ----------

    pub async fn password(&self, id: &CredentialId) -> Result<Zeroizing<String>, String> {
        match id {
            CredentialId::Keychain { host, user } => self.store.secret(host, user),
            CredentialId::Bitwarden(i) => self.bitwarden.password(i).await,
            CredentialId::OnePassword(i) => self.onepassword.password(i).await,
        }
    }

    pub async fn totp(&self, id: &CredentialId) -> Result<Zeroizing<String>, String> {
        match id {
            CredentialId::Keychain { .. } => Err("Passwords kept in the keychain have no one-time code".into()),
            CredentialId::Bitwarden(i) => self.bitwarden.totp(i).await,
            CredentialId::OnePassword(i) => self.onepassword.totp(i).await,
        }
    }

    /// The script that fills a login (`what`: "password" or "otp") into a page on `host`.
    /// Refuses a login that isn't for that site.
    pub async fn login_script(&self, id: &CredentialId, host: &str, what: &str, submit: bool) -> Result<(Zeroizing<String>, Credential), String> {
        let c = self.find(id).ok_or("That saved login isn't here (or its manager is locked)")?;
        let for_site = site::same_site(&c.host, host) || c.sites.iter().any(|u| site::uri_matches(u, None, host)) || self.candidates(host, "").iter().any(|x| &x.id == id);
        if !for_site {
            return Err(format!("That login is for {}, not {host}", c.host));
        }
        let script = if what == "otp" {
            let code = self.totp(id).await?;
            fill_script(&FillSpec { kind: "otp", otp: Some(&code), submit, ..Default::default() })
        } else {
            let pw = self.password(id).await?;
            fill_script(&FillSpec { kind: "login", username: Some(&c.user), password: Some(&pw), submit, ..Default::default() })
        };
        if let CredentialId::Keychain { host, user } = id {
            self.store.touch(host, user);
        }
        Ok((script, c))
    }

    /// The script that fills a card or an identity.
    pub fn autofill_script(&self, id: &CredentialId, kind: &str, submit: bool) -> Result<Zeroizing<String>, String> {
        let (bw, op) = (|i: &str| self.bitwarden.card_values(i), |i: &str| self.onepassword.card_values(i));
        match kind {
            "card" => {
                let v = match id {
                    CredentialId::Bitwarden(i) => bw(i),
                    CredentialId::OnePassword(i) => op(i),
                    _ => None,
                }
                .ok_or("That card isn't here (or its manager is locked)")?;
                Ok(fill_script(&FillSpec { kind: "card", card: Some(&v), submit, ..Default::default() }))
            }
            "identity" => {
                let v = match id {
                    CredentialId::Bitwarden(i) => self.bitwarden.identity_values(i),
                    CredentialId::OnePassword(i) => self.onepassword.identity_values(i),
                    _ => None,
                }
                .ok_or("That address isn't here (or its manager is locked)")?;
                Ok(fill_script(&FillSpec { kind: "identity", identity: Some(&v), submit, ..Default::default() }))
            }
            _ => Err("kind is card or identity".into()),
        }
    }

    // ---------- saving ----------

    /// Whether this exact password is already kept for host+user somewhere open.
    async fn already(&self, host: &str, user: &str, password: &str) -> Option<CredentialId> {
        for c in self.candidates(host, user) {
            if c.user != user {
                continue;
            }
            if let Ok(p) = self.password(&c.id).await {
                if p.as_str() == password {
                    return Some(c.id);
                }
            }
        }
        None
    }

    /// Save a sign-in where saves go now; the same account in that manager gets the new
    /// password instead of a twin.
    pub async fn save(&self, host: &str, user: &str, password: &str, to: Option<Source>) -> Result<SaveOutcome, String> {
        let host = site::host_of(host);
        if host.is_empty() || password.is_empty() {
            return Err("A saved login needs a site and a password".into());
        }
        let to = match to {
            Some(Source::Bitwarden) if !self.bitwarden.is_unlocked() => return Err("Unlock Bitwarden first".into()),
            Some(Source::OnePassword) if !self.onepassword.can_save() => return Err("Unlock 1Password first (with a vault you may add to)".into()),
            Some(s) => s,
            None => self.save_target(),
        };
        let existing = |src: Source| self.candidates(&host, user).into_iter().find(|c| c.source == src && c.user == user);
        let saved = match to {
            Source::Keychain => self.store.save(&host, user, password)?,
            Source::Bitwarden => match existing(Source::Bitwarden) {
                Some(Credential { id: CredentialId::Bitwarden(id), .. }) => {
                    if self.bitwarden.password(&id).await.is_ok_and(|p| p.as_str() == password) {
                        Saved::Unchanged
                    } else {
                        self.bitwarden.update_password(&id, password).await?;
                        Saved::Updated
                    }
                }
                _ => {
                    self.bitwarden.create(&host, user, password).await?;
                    Saved::Added
                }
            },
            Source::OnePassword => match existing(Source::OnePassword) {
                Some(Credential { id: CredentialId::OnePassword(id), .. }) => {
                    if self.onepassword.password(&id).await.is_ok_and(|p| p.as_str() == password) {
                        Saved::Unchanged
                    } else {
                        self.onepassword.update_password(&id, password).await?;
                        Saved::Updated
                    }
                }
                _ => {
                    self.onepassword.create(&host, user, password).await?;
                    Saved::Added
                }
            },
        };
        self.notify();
        Ok(SaveOutcome { to, saved })
    }

    /// Forget a login kept in the keychain store. Items in a manager are changed there.
    pub fn delete(&self, id: &CredentialId) -> Result<(), String> {
        match id {
            CredentialId::Keychain { host, user } => {
                self.store.forget(host, user)?;
                self.share(id, false);
                self.notify();
                Ok(())
            }
            CredentialId::Bitwarden(_) => Err("Delete it in Bitwarden; Omega Star only reads it".into()),
            CredentialId::OnePassword(_) => Err("Delete it in 1Password; Omega Star only reads it".into()),
        }
    }

    /// Take a parsed file into the keychain store.
    pub fn import(&self, parsed: Parsed) -> ImportSummary {
        let mut s = ImportSummary { format: parsed.format, skipped: parsed.skipped, codes: parsed.with_codes, needs_password: parsed.needs_password, ..Default::default() };
        if let Some(why) = parsed.refused {
            s.sentence = why;
            return s;
        }
        for l in &parsed.logins {
            match self.store.save(&l.host, &l.username, &l.password) {
                Ok(Saved::Added) => s.added += 1,
                Ok(Saved::Updated) => s.updated += 1,
                Ok(Saved::Unchanged) => s.unchanged += 1,
                Err(_) => s.skipped += 1,
            }
        }
        s.sentence = sentence(&s);
        self.notify();
        s
    }

    // ---------- sites never asked about ----------

    pub fn is_never(&self, host: &str) -> bool {
        let k = self.kept.lock().unwrap();
        k.never.contains(host) || k.never.contains(&site::registrable(host))
    }

    pub fn set_never(&self, host: &str, on: bool) {
        let h = site::host_of(host);
        let mut k = self.kept.lock().unwrap();
        if on {
            k.never.insert(h);
        } else {
            k.never.remove(&h);
            k.never.remove(&site::registrable(&h));
        }
        self.save_kept(&k);
        drop(k);
        self.notify();
    }

    // ---------- agents ----------

    pub fn is_allowed(&self, c: &Credential) -> bool {
        self.allowed(&c.id, c.agent_hint)
    }

    fn allowed(&self, id: &CredentialId, hint: AgentHint) -> bool {
        match self.policy().agent_access {
            AgentAccess::Off => false,
            _ if hint == AgentHint::Deny => false,
            AgentAccess::All => true,
            AgentAccess::Shared => hint == AgentHint::Allow || self.kept.lock().unwrap().agent_allowed.contains(&id.to_string()),
        }
    }

    pub fn card_allowed(&self, c: &CardItem) -> bool {
        self.allowed(&c.id, c.agent_hint)
    }

    pub fn identity_allowed(&self, i: &IdentityItem) -> bool {
        self.allowed(&i.id, i.agent_hint)
    }

    /// Share one account with agents (Settings only; never over MCP).
    pub fn share(&self, id: &CredentialId, on: bool) {
        let mut k = self.kept.lock().unwrap();
        let s = id.to_string();
        let changed = if on { k.agent_allowed.insert(s) } else { k.agent_allowed.remove(&s) };
        if changed {
            self.save_kept(&k);
            drop(k);
            self.notify();
        }
    }

    /// What an agent may use on a site, and how many more are kept there but not shared.
    pub fn permitted(&self, host: &str, hint: &str) -> (Vec<Credential>, usize) {
        let all = self.candidates(host, hint);
        let total = all.len();
        let ok: Vec<Credential> = all.into_iter().filter(|c| self.is_allowed(c)).collect();
        let hidden = total - ok.len();
        (ok, hidden)
    }

    // ---------- page events ----------

    /// One event from a page's watcher. `label` is the webview; `trusted_host` is its URL's
    /// host when Rust knows it (a web tab) — the page's own claim is used only for the main
    /// window, whose pages are Omega Star's.
    pub async fn page_event(&self, label: &str, trusted_host: Option<&str>, event: PageEvent) -> Option<UiEvent> {
        let host_of = |claimed: &str| trusted_host.map(str::to_string).unwrap_or_else(|| site::host_of(claimed));
        match event {
            PageEvent::Focus { field, site: claimed, hint, rect } => {
                let host = host_of(&claimed);
                if host.is_empty() {
                    return None;
                }
                let p = self.policy();
                let (logins, cards, identities) = match field.as_str() {
                    "username" | "password" => (self.candidates(&host, &hint), vec![], vec![]),
                    "otp" => (self.candidates(&host, &hint).into_iter().filter(|c| c.has_totp).collect(), vec![], vec![]),
                    "card" if p.fill_everything => (vec![], self.cards(), vec![]),
                    "identity" if p.fill_everything => (vec![], vec![], self.identities()),
                    _ => return None,
                };
                let mut locked = Vec::new();
                if matches!(self.bitwarden.status().state, bitwarden::State::Locked) {
                    locked.push(Source::Bitwarden);
                }
                if matches!(self.onepassword.status().state, onepassword::State::Locked) {
                    locked.push(Source::OnePassword);
                }
                if logins.is_empty() && cards.is_empty() && identities.is_empty() && locked.is_empty() {
                    return None;
                }
                Some(UiEvent::Picker(Picker { label: label.into(), host, field, rect, logins, cards, identities, locked }))
            }
            PageEvent::Blur => Some(UiEvent::ClosePicker { label: label.into() }),
            PageEvent::Submit { site: claimed, username, password } => {
                let host = host_of(&claimed);
                if host.is_empty() || password.is_empty() || !self.policy().offer_to_save || self.is_never(&host) {
                    return None;
                }
                self.submitted.lock().unwrap().insert(label.into(), Submitted { label: label.into(), host, user: username, password, at: Instant::now() });
                None
            }
            PageEvent::FormGone { .. } | PageEvent::Load { .. } => {
                let held = {
                    let mut m = self.submitted.lock().unwrap();
                    match m.get(label) {
                        Some(s) if s.at.elapsed() < Duration::from_secs(60) => m.remove(label),
                        Some(_) => {
                            m.remove(label);
                            None
                        }
                        None => None,
                    }
                }?;
                // A new page on another site isn't this sign-in's success.
                if let PageEvent::Load { site: claimed } = &event {
                    let h = host_of(claimed);
                    if !h.is_empty() && !site::same_site(&h, &held.host) {
                        return None;
                    }
                }
                self.offer_for(held).await.map(UiEvent::Offer)
            }
        }
    }

    async fn offer_for(&self, s: Submitted) -> Option<Offer> {
        if self.already(&s.host, &s.user, &s.password).await.is_some() {
            return None;
        }
        let to = self.save_target();
        let update = self.candidates(&s.host, &s.user).iter().any(|c| c.source == to && c.user == s.user);
        let id = format!("offer-{}", self.seq.fetch_add(1, Ordering::SeqCst));
        let offer = Offer { id: id.clone(), label: s.label, host: s.host, user: s.user, to, update };
        let mut offers = self.offers.lock().unwrap();
        // Only the newest few are kept.
        if offers.len() > 8 {
            offers.clear();
        }
        offers.insert(id, HeldOffer { offer: offer.clone(), password: s.password });
        Some(offer)
    }

    /// The person answered a save offer: "save" (optionally to another source), "never" for
    /// this site, or "dismiss".
    pub async fn answer_offer(&self, id: &str, action: &str, to: Option<Source>) -> Result<Option<SaveOutcome>, String> {
        let held = self.offers.lock().unwrap().remove(id).ok_or("That offer has gone")?;
        match action {
            "save" => self.save(&held.offer.host, &held.offer.user, &held.password, to.or(Some(held.offer.to))).await.map(Some),
            "never" => {
                self.set_never(&held.offer.host, true);
                Ok(None)
            }
            _ => Ok(None),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::import::ImportedLogin;
    use crate::store::MemoryBox;

    fn vault() -> (tempfile::TempDir, Arc<Vault>) {
        let dir = tempfile::tempdir().unwrap();
        let none = dir.path().join("no-such-cli");
        let v = Vault::open(VaultConfig {
            dir: dir.path().join("passwords"),
            secrets: Arc::new(MemoryBox::default()),
            bw_exe: Some(none.clone()),
            op_exe: Some(none),
            op_app: Some(None),
            policy: Policy::default(),
        });
        (dir, v)
    }

    fn login(host: &str, user: &str, pw: &str) -> ImportedLogin {
        ImportedLogin { url: format!("https://{host}/"), host: host.into(), name: host.into(), username: user.into(), password: Zeroizing::new(pw.into()), totp: None }
    }

    #[tokio::test]
    async fn imports_count_added_updated_and_duplicates() {
        let (_d, v) = vault();
        v.store.save("example.com", "a", "pw-1").unwrap();
        let s = v.import(Parsed {
            logins: vec![login("example.com", "a", "pw-1"), login("example.com", "b", "pw-2"), login("example.org", "a", "pw-3"), login("example.com", "b", "pw-9")],
            skipped: 2,
            with_codes: 1,
            ..Default::default()
        });
        assert_eq!((s.added, s.updated, s.unchanged, s.skipped), (2, 1, 1, 2));
        assert_eq!(s.sentence, "2 passwords added, 1 updated, 1 already here, 2 skipped (no site or no password) — one-time codes aren't kept");
        let refused = v.import(Parsed { refused: Some("That file is empty".into()), ..Default::default() });
        assert_eq!(refused.sentence, "That file is empty");
    }

    #[tokio::test]
    async fn agent_policy_and_site_checks() {
        let (_d, v) = vault();
        v.store.save("example.com", "a", "pw-1").unwrap();
        let id = CredentialId::Keychain { host: "example.com".into(), user: "a".into() };
        let c = v.find(&id).unwrap();
        assert!(!v.is_allowed(&c), "off by default");
        v.set_policy(Policy { agent_access: AgentAccess::Shared, ..Policy::default() });
        assert!(!v.is_allowed(&c));
        v.share(&id, true);
        assert!(v.is_allowed(&c));
        assert_eq!(v.permitted("accounts.example.com", "").0.len(), 1);
        v.set_policy(Policy { agent_access: AgentAccess::Off, ..Policy::default() });
        assert!(!v.is_allowed(&c), "the master switch wins");
        // A login is never filled into another site.
        assert!(v.login_script(&id, "evil.example.org", "password", true).await.is_err());
        let (script, cred) = v.login_script(&id, "www.example.com", "password", false).await.unwrap();
        assert_eq!(cred.user, "a");
        assert!(script.contains("pw-1"));
    }

    #[tokio::test]
    async fn submit_then_success_offers_a_save_once() {
        let (_d, v) = vault();
        let submit = |pw: &str| PageEvent::Submit { site: "x".into(), username: "me".into(), password: Zeroizing::new(pw.into()) };
        assert!(v.page_event("web-1", Some("example.com"), submit("pw-1")).await.is_none());
        let offer = match v.page_event("web-1", Some("example.com"), PageEvent::FormGone { site: String::new() }).await {
            Some(UiEvent::Offer(o)) => o,
            other => panic!("{other:?}"),
        };
        assert_eq!((offer.host.as_str(), offer.user.as_str(), offer.to, offer.update), ("example.com", "me", Source::Keychain, false));
        assert!(!serde_json::to_string(&offer).unwrap().contains("pw-1"));
        let saved = v.answer_offer(&offer.id, "save", None).await.unwrap().unwrap();
        assert_eq!(saved.saved, Saved::Added);
        // The same password again: nothing to offer. A new one: "Update".
        v.page_event("web-1", Some("example.com"), submit("pw-1")).await;
        assert!(v.page_event("web-1", Some("example.com"), PageEvent::FormGone { site: String::new() }).await.is_none());
        v.page_event("web-1", Some("example.com"), submit("pw-2")).await;
        match v.page_event("web-1", Some("example.com"), PageEvent::Load { site: "example.com".into() }).await {
            Some(UiEvent::Offer(o)) => assert!(o.update),
            other => panic!("{other:?}"),
        }
        // Never for this site.
        v.set_never("example.com", true);
        v.page_event("web-1", Some("example.com"), submit("pw-3")).await;
        assert!(v.page_event("web-1", Some("example.com"), PageEvent::FormGone { site: String::new() }).await.is_none());
        // A focused password field gets a picker with the site's logins (no secrets).
        match v.page_event("main", None, PageEvent::Focus { field: "password".into(), site: "example.com".into(), hint: String::new(), rect: None }).await {
            Some(UiEvent::Picker(p)) => {
                assert_eq!(p.logins.len(), 1);
                assert!(!serde_json::to_string(&p).unwrap().contains("pw-"));
            }
            other => panic!("{other:?}"),
        }
    }
}
