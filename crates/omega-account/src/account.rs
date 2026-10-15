//! Bingo for the Omegastar account: the person's Bingo profile (picture, page), with no sign-in
//! of its own.
//!
//! One login: Omega Star's account is the Omegastar sign-in (omega-data). The app passes every
//! Omegastar status to [`Account::follow`]; once someone is signed in there, [`Account::connect`]
//! gets this computer a read-only Bingo key from Bingo's anonymous agent-key endpoint (no window,
//! no Google: https://bingo.docs.exowatt.com/agent-api-keys/), keeps it in the keychain
//! (through [`KeyStore`], the `bingoKey` secret), and reads the Omegastar email's Bingo person
//! (`/api/v1/people/by-email/…`). The profile lives in `account.json` beside the session. When
//! Omegastar signs out, the Bingo profile goes with it; the key stays, because it isn't the
//! person's (a synthetic service account owns it and a read key can't revoke itself), and the next
//! sign-in reuses it.
//!
//! After that, [`Account::refresh`] reads the person again with the key (at launch and once a
//! day): a 401 means the key was revoked, so a new one is fetched. Being offline changes nothing.
//!
//! The fallback, for when Bingo stops handing out agent keys: a window of Bingo's own (the desktop
//! app opens it; see client/app/src-tauri/src/account.rs) where the person goes through Google SSO
//! and the page hands back a personal read key ([`Account::complete_sign_in`] checks it against
//! `/api/v1/me` before keeping it). Only an explicit "Connect Bingo" opens it, never the follow.
//!
//! The picture is fetched here (with the key only when it lives on Bingo), cached beside the
//! profile, and handed to the window as a `data:` URL, so the page never loads it itself.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, RwLock, Weak};
use std::time::Duration;

use base64::Engine;
use serde::{Deserialize, Serialize};

use crate::bingo::{BingoClient, BingoError, Me, NewKey, Person};

pub const ACCOUNT_FILE: &str = "account.json";
pub const PICTURE_FILE: &str = "account-picture.json";
/// Present when the person disconnected Bingo (Settings › Account): following Omegastar then
/// leaves Bingo alone until they connect it again.
pub const OFF_FILE: &str = "bingo-off";
/// How often the profile is read again (besides at launch).
pub const REFRESH_EVERY: Duration = Duration::from_secs(24 * 60 * 60);

/// Where the key lives: the `bingoKey` secret in the OS keychain (memory in tests).
pub trait KeyStore: Send + Sync + 'static {
    fn key(&self) -> Option<String>;
    fn set_key(&self, value: Option<&str>) -> Result<(), String>;
}

/// The windows signing in and out need (the desktop app's; none in tests or headless runs).
pub trait SignInWindow: Send + Sync + 'static {
    /// Open the "Sign in to Bingo" window, or bring it forward.
    fn open(&self) -> Result<(), String>;
    /// Close it (after the hand-off).
    fn close(&self);
    /// Revoke key `key_id` from a browser session (Bingo's SSO cookie), out of sight. Best effort:
    /// a read key can't revoke itself over the API.
    fn revoke_in_browser(&self, key_id: &str);
}

/// What is kept in account.json. Never the key.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Profile {
    /// Bingo's actor id (`MeOut.id`).
    pub user_id: String,
    pub email: String,
    pub name: String,
    pub role: Option<String>,
    pub person_id: Option<String>,
    pub picture_url: Option<String>,
    /// The key's id on Bingo, for revoking it at sign-out.
    pub key_id: Option<String>,
    /// "Omega Star · <hostname>", as it shows in Bingo › Keys.
    pub key_name: Option<String>,
    pub key_prefix: Option<String>,
    /// The key came from Bingo's agent-key endpoint (a service account's, not the person's): it
    /// stays when Omegastar signs out, and is never revoked from a browser session.
    pub agent_key: bool,
    pub signed_in_at: String,
    pub checked_at: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
struct CachedPicture {
    url: String,
    mime: String,
    /// base64
    data: String,
}

/// What the window (the `account` event, `account_status`) sees. Never the key.
#[derive(Serialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct AccountStatus {
    pub signed_in: bool,
    pub name: Option<String>,
    pub email: Option<String>,
    pub role: Option<String>,
    pub person_id: Option<String>,
    /// The cached picture as a `data:` URL.
    pub picture: Option<String>,
    /// The person's page on Bingo.
    pub profile_url: Option<String>,
    pub key_name: Option<String>,
    pub key_prefix: Option<String>,
    pub signed_in_at: Option<String>,
    pub checked_at: Option<String>,
    /// The sign-in window is open.
    pub signing_in: bool,
    /// Connecting from the Omegastar sign-in (no window) right now.
    pub connecting: bool,
    /// A gentle line for the person (signed out because Bingo refused the key, …).
    pub note: Option<String>,
    /// The last refresh failed without signing out (offline, Bingo down).
    pub error: Option<String>,
    pub bingo_url: String,
}

/// What the sign-in page hands back.
#[derive(Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct SignedIn {
    pub token: String,
    pub key_id: Option<String>,
    pub key_name: Option<String>,
    pub key_prefix: Option<String>,
}

impl SignedIn {
    /// The page is Bingo's, but still: only plausible values get as far as the network.
    pub fn check(&self) -> Result<(), String> {
        let t = &self.token;
        if t.is_empty() || t.len() > 512 || !t.bytes().all(|b| b.is_ascii_graphic()) {
            return Err("the sign-in page didn't hand back a usable key".into());
        }
        if let Some(id) = &self.key_id {
            if id.is_empty() || id.len() > 64 || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') {
                return Err("the key id isn't a UUID".into());
            }
        }
        if self.key_name.as_ref().is_some_and(|n| n.chars().count() > 120) || self.key_prefix.as_ref().is_some_and(|p| p.len() > 32) {
            return Err("the key's name or prefix is too long".into());
        }
        Ok(())
    }
}

/// What Omegastar says about its sign-in (the app hands over every `os_status`).
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Omegastar {
    pub signed_in: bool,
    pub email: Option<String>,
    /// An account is saved (signed out but kept: a refused key, an unreadable keychain).
    pub has_account: bool,
}

#[derive(Default)]
struct State {
    profile: Option<Profile>,
    picture: Option<CachedPicture>,
    /// The Omegastar sign-in's email: whose Bingo profile this is.
    want: Option<String>,
    connecting: bool,
    signing_in: bool,
    note: Option<String>,
    error: Option<String>,
}

type Sink = Box<dyn Fn(&AccountStatus) + Send + Sync>;

pub struct AccountConfig {
    /// Where account.json and the picture live (the app data dir).
    pub data_dir: PathBuf,
    /// Bingo's origin ([`crate::BINGO_URL`]).
    pub bingo_url: String,
    pub keys: Arc<dyn KeyStore>,
    /// What the key is called in Bingo ("Omega Star · <hostname>").
    pub key_name: String,
}

pub struct Account {
    client: BingoClient,
    dir: PathBuf,
    keys: Arc<dyn KeyStore>,
    key_name: String,
    /// One connect at a time (the follow fires on every Omegastar status).
    connect_lock: tokio::sync::Mutex<()>,
    window: RwLock<Option<Arc<dyn SignInWindow>>>,
    state: Mutex<State>,
    sink: RwLock<Option<Sink>>,
    me: Weak<Account>,
    /// How long after the browser revoke to check that the key is dead.
    revoke_check: Mutex<Duration>,
}

const NOTE_REFUSED: &str =
    "Bingo no longer accepts this computer's key — it was revoked, or the account isn't active. Sign in again to carry on.";

fn now() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true)
}

fn read_json<T: for<'de> Deserialize<'de>>(path: &Path) -> Option<T> {
    let raw = std::fs::read(path).ok()?;
    match serde_json::from_slice(&raw) {
        Ok(v) => Some(v),
        Err(e) => {
            tracing::warn!("account: {} isn't readable ({e}); ignoring it", path.display());
            None
        }
    }
}

fn write_json<T: Serialize>(path: &Path, v: Option<&T>) {
    let r = match v {
        Some(v) => serde_json::to_vec_pretty(v).map_err(std::io::Error::other).and_then(|b| {
            let tmp = path.with_extension("json.tmp");
            std::fs::write(&tmp, b)?;
            std::fs::rename(&tmp, path)
        }),
        None => match std::fs::remove_file(path) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            other => other,
        },
    };
    if let Err(e) = r {
        tracing::warn!("account: writing {}: {e}", path.display());
    }
}

impl Account {
    pub fn new(cfg: AccountConfig) -> Arc<Account> {
        let profile: Option<Profile> = read_json(&cfg.data_dir.join(ACCOUNT_FILE));
        let picture: Option<CachedPicture> = read_json(&cfg.data_dir.join(PICTURE_FILE));
        let account = Arc::new_cyclic(|me| Account {
            client: BingoClient::new(&cfg.bingo_url),
            dir: cfg.data_dir,
            keys: cfg.keys,
            key_name: cfg.key_name,
            connect_lock: tokio::sync::Mutex::new(()),
            window: RwLock::new(None),
            state: Mutex::new(State { profile, picture, ..State::default() }),
            sink: RwLock::new(None),
            me: me.clone(),
            revoke_check: Mutex::new(Duration::from_secs(8)),
        });
        // A profile without its key (the keychain was cleared, or it only lived in memory).
        if account.state.lock().unwrap().profile.is_some() && account.keys.key().is_none() {
            account.forget_profile();
        }
        account
    }

    /// The desktop app's windows; without them, signing in says it needs the desktop app.
    pub fn set_window(&self, w: Arc<dyn SignInWindow>) {
        *self.window.write().unwrap() = Some(w);
    }

    /// Called with the status after every change (the desktop app emits the `account` event).
    pub fn set_sink(&self, f: impl Fn(&AccountStatus) + Send + Sync + 'static) {
        *self.sink.write().unwrap() = Some(Box::new(f));
    }

    #[doc(hidden)]
    pub fn set_revoke_check_delay(&self, d: Duration) {
        *self.revoke_check.lock().unwrap() = d;
    }

    pub fn bingo_url(&self) -> &str {
        self.client.base()
    }

    pub fn status(&self) -> AccountStatus {
        let st = self.state.lock().unwrap();
        let base = self.client.base().to_string();
        let mut s = AccountStatus {
            signing_in: st.signing_in,
            connecting: st.connecting,
            note: st.note.clone(),
            error: st.error.clone(),
            bingo_url: base.clone(),
            ..AccountStatus::default()
        };
        if let Some(p) = &st.profile {
            s.signed_in = true;
            s.name = Some(p.name.clone());
            s.email = Some(p.email.clone());
            s.role = p.role.clone();
            s.person_id = p.person_id.clone();
            s.profile_url = p.person_id.as_ref().map(|id| format!("{base}/people/{id}"));
            s.key_name = p.key_name.clone();
            s.key_prefix = p.key_prefix.clone();
            s.signed_in_at = Some(p.signed_in_at.clone());
            s.checked_at = p.checked_at.clone();
            s.picture = st
                .picture
                .as_ref()
                .filter(|c| p.picture_url.as_deref() == Some(c.url.as_str()))
                .map(|c| format!("data:{};base64,{}", c.mime, c.data));
        }
        s
    }

    fn emit(&self) {
        let s = self.status();
        if let Some(f) = self.sink.read().unwrap().as_ref() {
            f(&s);
        }
    }

    fn window(&self) -> Option<Arc<dyn SignInWindow>> {
        self.window.read().unwrap().clone()
    }

    fn save(&self) {
        let (profile, picture) = {
            let st = self.state.lock().unwrap();
            (st.profile.clone(), st.picture.clone())
        };
        write_json(&self.dir.join(ACCOUNT_FILE), profile.as_ref());
        write_json(&self.dir.join(PICTURE_FILE), picture.as_ref());
    }

    /// Drop the profile and picture here (not the key).
    fn forget_profile(&self) {
        {
            let mut st = self.state.lock().unwrap();
            st.profile = None;
            st.picture = None;
            st.error = None;
        }
        self.save();
    }

    fn is_off(&self) -> bool {
        self.dir.join(OFF_FILE).exists()
    }

    fn set_off(&self, off: bool) {
        let path = self.dir.join(OFF_FILE);
        let r = if off { std::fs::write(&path, b"Bingo was disconnected in Settings > Account\n") } else { std::fs::remove_file(&path) };
        if let Err(e) = r.or_else(|e| if e.kind() == std::io::ErrorKind::NotFound { Ok(()) } else { Err(e) }) {
            tracing::warn!("account: {}: {e}", path.display());
        }
    }

    /// Follow Omegastar's sign-in. True when [`Account::connect`] should run now (the caller
    /// spawns it): signed in there, and Bingo isn't connected for that email yet. Signed out there
    /// (no account left), the Bingo profile goes too.
    pub fn follow(&self, os: &Omegastar) -> bool {
        let email = os.email.as_deref().map(str::trim).filter(|e| e.contains('@')).map(str::to_lowercase);
        match (os.signed_in, email) {
            (true, Some(email)) => {
                let have = {
                    let mut st = self.state.lock().unwrap();
                    st.want = Some(email.clone());
                    if st.connecting {
                        return false;
                    }
                    st.profile.as_ref().is_some_and(|p| p.email.eq_ignore_ascii_case(&email))
                };
                !self.is_off() && !(have && self.keys.key().is_some())
            }
            (false, _) if !os.has_account => {
                let had = {
                    let mut st = self.state.lock().unwrap();
                    st.want = None;
                    st.profile.is_some()
                };
                if had {
                    tracing::info!("account: signed out of Omegastar; the Bingo profile goes too");
                    self.forget_profile();
                    self.emit();
                }
                false
            }
            _ => false,
        }
    }

    /// Connect Bingo for the Omegastar account, without a window: a key from Bingo's agent-key
    /// endpoint (unless the keychain has one), then the person with the Omegastar email. Errors
    /// land in the status (`error`); nothing is undone that worked.
    pub async fn connect(&self) -> AccountStatus {
        let _ = self.try_connect().await;
        self.status()
    }

    async fn try_connect(&self) -> Result<(), BingoError> {
        let _one = self.connect_lock.lock().await;
        let Some(email) = self.state.lock().unwrap().want.clone() else {
            return Err(BingoError::Refused(0, "sign in to Omegastar first: Bingo follows that account".into()));
        };
        let done = self.state.lock().unwrap().profile.as_ref().is_some_and(|p| p.email.eq_ignore_ascii_case(&email));
        if done && self.keys.key().is_some() {
            return Ok(());
        }
        self.state.lock().unwrap().connecting = true;
        self.emit();
        let r = self.connect_as(&email).await;
        {
            let mut st = self.state.lock().unwrap();
            st.connecting = false;
            match &r {
                Ok(()) => {
                    st.error = None;
                    st.note = None;
                }
                Err(e) => st.error = Some(e.to_string()),
            }
        }
        match &r {
            Ok(()) => tracing::info!("account: Bingo connected for {email} (no second sign-in)"),
            Err(e) => tracing::info!("account: connecting Bingo for {email}: {e}"),
        }
        self.emit();
        r
    }

    async fn connect_as(&self, email: &str) -> Result<(), BingoError> {
        let mut minted: Option<NewKey> = None;
        let mut key = match self.keys.key() {
            Some(k) => k,
            None => {
                let k = self.mint().await?;
                let t = k.token.clone();
                minted = Some(k);
                t
            }
        };
        let person = match self.client.person_by_email(&key, email).await {
            // The kept key was revoked: a new one, once.
            Err(BingoError::Unauthorized) if minted.is_none() => {
                let k = self.mint().await?;
                key = k.token.clone();
                minted = Some(k);
                self.client.person_by_email(&key, email).await?
            }
            r => r?,
        };
        {
            let mut st = self.state.lock().unwrap();
            let mut p = profile_of(email, person.as_ref(), st.profile.as_ref());
            if let Some(k) = &minted {
                p.key_id = Some(k.id.clone());
                p.key_name = k.name.clone();
                p.key_prefix = k.prefix.clone();
                p.agent_key = true;
            }
            st.profile = Some(p);
        }
        self.save();
        self.update_picture(&key).await;
        Ok(())
    }

    /// A read key from Bingo's agent-key endpoint, straight into the keychain.
    async fn mint(&self) -> Result<NewKey, BingoError> {
        let k = self.client.agent_key(&self.key_name).await?;
        self.keys
            .set_key(Some(&k.token))
            .map_err(|e| BingoError::Refused(0, format!("couldn't keep the Bingo key in the keychain: {e}")))?;
        tracing::info!("account: Bingo gave this computer a read key ({}…)", k.prefix.as_deref().unwrap_or("?"));
        Ok(k)
    }

    /// "Connect Bingo" (Settings, MCP): undo a disconnect and connect from the Omegastar sign-in;
    /// only when Bingo won't hand out a key that way, open the "Sign in to Bingo" window.
    pub async fn sign_in(&self) -> Result<AccountStatus, String> {
        self.set_off(false);
        self.state.lock().unwrap().note = None;
        if self.state.lock().unwrap().want.is_none() {
            return self.begin_sign_in();
        }
        match self.try_connect().await {
            Ok(()) => Ok(self.status()),
            Err(BingoError::Network(e)) => Err(format!("couldn't reach Bingo: {e}")),
            Err(e) => {
                tracing::info!("account: {e}; opening the Bingo window instead");
                self.begin_sign_in()
            }
        }
    }

    /// Open the sign-in window (the person does the rest).
    pub fn begin_sign_in(&self) -> Result<AccountStatus, String> {
        let w = self.window().ok_or("Signing in to Bingo needs the Omega Star desktop app.")?;
        w.open()?;
        {
            let mut st = self.state.lock().unwrap();
            st.signing_in = true;
            st.note = None;
        }
        self.emit();
        Ok(self.status())
    }

    /// The sign-in window went away (closed by the person, or after the hand-off).
    pub fn sign_in_window_closed(&self) {
        let changed = std::mem::replace(&mut self.state.lock().unwrap().signing_in, false);
        if changed {
            self.emit();
        }
    }

    /// The sign-in page's hand-off: check the key with Bingo, then keep it and the profile.
    pub async fn complete_sign_in(&self, s: SignedIn) -> Result<AccountStatus, String> {
        s.check()?;
        let me = self.client.me(&s.token).await.map_err(|e| format!("Bingo didn't accept the new key: {e}"))?;
        let old_key = self.keys.key().filter(|k| *k != s.token);
        let mut profile = profile_from(&me, None);
        self.set_off(false);
        profile.key_id = s.key_id.clone();
        profile.key_name = s.key_name.clone();
        profile.key_prefix = s.key_prefix.clone();
        profile.checked_at = Some(profile.signed_in_at.clone());
        let old_profile = {
            let mut st = self.state.lock().unwrap();
            let old = st.profile.replace(profile.clone());
            st.note = None;
            st.error = None;
            old
        };
        // The profile first, then the key: whoever watches the key sees both and has nothing to do.
        if let Err(e) = self.keys.set_key(Some(&s.token)) {
            self.state.lock().unwrap().profile = old_profile;
            self.emit();
            return Err(format!("couldn't keep the Bingo key in the keychain: {e}"));
        }
        self.save();
        tracing::info!("account: signed in to Bingo as {}", profile.email);
        // Signing in again over an older personal key: that one goes (in the background).
        let old_key = old_key.filter(|_| !old_profile.as_ref().is_some_and(|p| p.agent_key));
        if let (Some(key), Some(this)) = (old_key, self.me.upgrade()) {
            let (id, name) = old_profile.map(|p| (p.key_id, p.key_name)).unwrap_or_default();
            tokio::spawn(async move { this.revoke(key, id, name, false).await });
        }
        self.update_picture(&s.token).await;
        self.state.lock().unwrap().signing_in = false;
        if let Some(w) = self.window() {
            w.close();
        }
        self.emit();
        Ok(self.status())
    }

    /// Fetch the picture if it changed (or was never fetched); forget it when there is none.
    async fn update_picture(&self, key: &str) {
        let (url, cached) = {
            let st = self.state.lock().unwrap();
            let url = st.profile.as_ref().and_then(|p| p.picture_url.clone());
            (url, st.picture.as_ref().map(|c| c.url.clone()))
        };
        let Some(url) = url else {
            self.state.lock().unwrap().picture = None;
            self.save();
            return;
        };
        if cached.as_deref() == Some(url.as_str()) {
            return;
        }
        // Bingo's pictures are often Slack's originals (megabytes); the 192 px one is plenty.
        let small = smaller_picture(&url);
        let got = match &small {
            Some(u) => match self.client.picture(u, key).await {
                Ok(x) => Ok(x),
                Err(_) => self.client.picture(&url, key).await,
            },
            None => self.client.picture(&url, key).await,
        };
        match got {
            Ok((mime, bytes)) => {
                let data = base64::engine::general_purpose::STANDARD.encode(bytes);
                self.state.lock().unwrap().picture = Some(CachedPicture { url, mime, data });
                self.save();
            }
            Err(e) => tracing::info!("account: the profile picture: {e}; initials instead"),
        }
    }

    /// Read the person again (by the profile's email). 401: the key was revoked, so a new one is
    /// fetched when Omegastar is signed in; being offline keeps what we have.
    pub async fn refresh(&self) -> AccountStatus {
        let (email, want) = {
            let st = self.state.lock().unwrap();
            (st.profile.as_ref().map(|p| p.email.clone()), st.want.clone())
        };
        let Some(key) = self.keys.key() else {
            if email.is_some() {
                self.forget_profile();
                self.emit();
            }
            if want.is_some() && !self.is_off() {
                return self.connect().await;
            }
            return self.status();
        };
        let Some(email) = email else {
            if want.is_some() && !self.is_off() {
                return self.connect().await;
            }
            return self.status();
        };
        match self.client.person_by_email(&key, &email).await {
            Ok(person) => {
                {
                    let mut st = self.state.lock().unwrap();
                    let p = profile_of(&email, person.as_ref(), st.profile.as_ref());
                    st.profile = Some(p);
                    st.error = None;
                }
                self.save();
                self.update_picture(&key).await;
            }
            Err(BingoError::Unauthorized) => {
                tracing::info!("account: Bingo refused the key (401)");
                self.forget_profile();
                if let Err(e) = self.keys.set_key(None) {
                    tracing::warn!("account: forgetting the key: {e}");
                }
                if want.is_some() && !self.is_off() {
                    return self.connect().await;
                }
                self.state.lock().unwrap().note = Some(NOTE_REFUSED.into());
            }
            Err(e) => {
                tracing::info!("account: refresh: {e}");
                self.state.lock().unwrap().error = Some(e.to_string());
            }
        }
        self.emit();
        self.status()
    }

    /// Disconnect Bingo here at once (and keep it so: following Omegastar no longer connects it);
    /// revoke a personal key on Bingo in the background (best effort). An agent key is only
    /// forgotten: it isn't the person's, and a read key can't revoke itself.
    pub async fn sign_out(&self) -> AccountStatus {
        self.set_off(true);
        let key = self.keys.key();
        let profile = self.state.lock().unwrap().profile.clone();
        let personal = !profile.as_ref().is_some_and(|p| p.agent_key);
        let key = key.filter(|_| personal);
        self.forget_profile();
        self.state.lock().unwrap().note = Some("Signed out of Bingo.".into());
        if let Err(e) = self.keys.set_key(None) {
            tracing::warn!("account: forgetting the key: {e}");
        }
        self.emit();
        if let (Some(key), Some(this)) = (key, self.me.upgrade()) {
            let (id, name) = profile.map(|p| (p.key_id, p.key_name)).unwrap_or_default();
            tokio::spawn(async move { this.revoke(key, id, name, true).await });
        }
        self.status()
    }

    /// Revoke `key` on Bingo: over the API if it's allowed (it needs `write`), else from a browser
    /// session; then check, and say so if the key still works.
    async fn revoke(&self, key: String, key_id: Option<String>, key_name: Option<String>, tell: bool) {
        let Some(id) = key_id else {
            tracing::info!("account: the old key has no id (it was set by hand); revoke it in Bingo › Keys");
            return;
        };
        match self.client.revoke(&key, &id).await {
            Ok(()) | Err(BingoError::Unauthorized) => return,
            Err(e) => tracing::info!("account: revoking over the API: {e}; trying the browser session"),
        }
        let Some(w) = self.window() else { return };
        w.revoke_in_browser(&id);
        let wait = *self.revoke_check.lock().unwrap();
        tokio::time::sleep(wait).await;
        match self.client.me(&key).await {
            Err(BingoError::Unauthorized) => tracing::info!("account: the old key is revoked"),
            Ok(_) if tell => {
                let mut st = self.state.lock().unwrap();
                if st.profile.is_none() {
                    let name = key_name.map(|n| format!("“{n}”")).unwrap_or_else(|| "this computer's key".into());
                    st.note = Some(format!(
                        "Signed out here, but Bingo still has {name}. Revoke it under Keys at {}/keys.",
                        self.client.base()
                    ));
                }
                drop(st);
                self.emit();
            }
            _ => {}
        }
    }

    /// The `bingoKey` secret changed outside sign-in/out (an agent's `omega_secret_set`): pick up
    /// the profile for a new key, or sign out when it was removed.
    pub fn key_changed(&self) {
        let has_key = self.keys.key().is_some();
        let has_profile = self.state.lock().unwrap().profile.is_some();
        if has_key != has_profile {
            if let Some(this) = self.me.upgrade() {
                tokio::spawn(async move {
                    this.refresh().await;
                });
            }
        }
    }

    /// Refresh at launch, then every [`REFRESH_EVERY`], while the account lives.
    pub async fn run_schedule(me: Weak<Account>) {
        loop {
            let Some(a) = me.upgrade() else { return };
            a.refresh().await;
            drop(a);
            tokio::time::sleep(REFRESH_EVERY).await;
        }
    }
}

fn profile_from(me: &Me, old: Option<&Profile>) -> Profile {
    let name = me
        .name
        .as_deref()
        .map(str::trim)
        .filter(|n| !n.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| me.email.split('@').next().unwrap_or(&me.email).to_string());
    let mut p = old.cloned().unwrap_or_else(|| Profile { signed_in_at: now(), ..Profile::default() });
    p.user_id = me.id.clone();
    p.email = me.email.clone();
    p.name = name;
    p.role = me.role.clone();
    p.person_id = me.person_id.clone();
    p.picture_url = me.picture.clone().filter(|u| !u.trim().is_empty());
    p
}

/// The profile for `email` from its Bingo person (`None`: Bingo has nobody with that email, so no
/// picture or page). The key's details and the first sign-in time carry over from `old`.
fn profile_of(email: &str, person: Option<&Person>, old: Option<&Profile>) -> Profile {
    let same = old.is_some_and(|o| o.email.eq_ignore_ascii_case(email));
    let mut p = old.cloned().unwrap_or_default();
    if !same {
        p.signed_in_at = now();
    }
    let local = email.split('@').next().unwrap_or(email).to_string();
    p.email = person.map(|x| x.email.clone()).filter(|e| !e.trim().is_empty()).unwrap_or_else(|| email.to_string());
    p.name = person.and_then(|x| x.name.as_deref()).map(str::trim).filter(|n| !n.is_empty()).map(str::to_string).unwrap_or(local);
    p.user_id = person.map(|x| x.id.clone()).unwrap_or_default();
    p.person_id = person.map(|x| x.id.clone());
    p.role = person.and_then(|x| x.role.clone());
    p.picture_url = person.and_then(|x| x.picture.clone()).filter(|u| !u.trim().is_empty());
    p.checked_at = Some(now());
    p
}

/// A Slack avatar's 192 px size for its `_original` (Slack serves `_24` … `_1024` beside it).
pub fn smaller_picture(url: &str) -> Option<String> {
    let rest = url.strip_prefix("https://avatars.slack-edge.com/")?;
    let (stem, ext) = rest.rsplit_once('.')?;
    let stem = stem.strip_suffix("_original")?;
    if ext.contains('/') || ext.contains('?') {
        return None;
    }
    Some(format!("https://avatars.slack-edge.com/{stem}_192.{ext}"))
}
