//! [`OmegaData`]: the account, the mirror, the query cache and the sync loop behind `os_*`.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, Weak};
use std::time::Duration;

use reqwest::Method;
use serde_json::Value;
use sha2::{Digest, Sha256};
use tokio::sync::{Mutex as AsyncMutex, oneshot, watch, Notify};

use crate::api::{self, Api, ApiError, Write};
use crate::auth::{self, Discovery, Page};
use crate::mirror::{self, Mirror, MIRROR_FILE};
use crate::query::Queries;
use crate::{now_ms, same_server, Account, DataHost, OsStatus, Saved, StatusAccount};

/// A pending app-scheme sign-in whose cancellation is driven by `os_sign_in_cancel`.
pub struct PendingAppSignIn {
    pub authorize_url: String,
    pending: Option<auth::AppFlow>,
    attempt_id: u64,
    cancelled: oneshot::Receiver<()>,
    owner: Weak<OmegaData>,
}

impl PendingAppSignIn {
    /// Resolves when the app's sign-in cancel command is called.
    pub async fn cancelled(&mut self) {
        let _ = (&mut self.cancelled).await;
    }
}

impl Drop for PendingAppSignIn {
    fn drop(&mut self) {
        if let Some(owner) = self.owner.upgrade() {
            if owner.end_attempt(self.attempt_id) {
                owner.host.sign_in_ended();
            }
        }
    }
}

/// What the status says besides the mirror's seq and counts.
#[derive(Default)]
pub(crate) struct State {
    pub signed_in: bool,
    pub account: Option<Account>,
    pub online: bool,
    pub syncing: bool,
    pub last_sync_at: Option<u64>,
    pub error: Option<String>,
}

/// Where [`OmegaData::install`] keeps a key it accepted.
#[derive(Clone, Copy)]
enum Keep {
    /// The browser sign-in's key: the `omegastarToken`.
    Token,
    /// A pasted key: the `omegastarKey`.
    Key,
    /// Already in the keychain.
    AsIs,
}

/// The client: one per app, shared by the commands, the MCP tools and the sync loop.
pub struct OmegaData {
    pub(crate) host: Arc<dyn DataHost>,
    pub(crate) api: Arc<Api>,
    pub(crate) queries: Arc<Queries>,
    /// The server in use; Settings › Connections can move it ([`OmegaData::reconcile`]).
    server: Mutex<String>,
    dir: PathBuf,
    pub(crate) state: Mutex<State>,
    pub(crate) mirror: Mutex<Mirror>,
    /// Bumped whenever the mirror is replaced (a snapshot, a sign-out), so stale deltas drop out.
    pub(crate) mirror_gen: AtomicU64,
    /// The running sync loop: its id and its stop switch.
    pub(crate) sync: Mutex<Option<(u64, watch::Sender<bool>)>>,
    pub(crate) sync_ids: AtomicU64,
    /// `os_sync_now`: cut the long-poll or the backoff short.
    pub(crate) wake: Notify,
    pub(crate) persist: Arc<Notify>,
    pub(crate) dirty: AtomicBool,
    /// Held while the mirror file is written or wiped.
    pub(crate) io: Mutex<()>,
    /// The browser sign-in in progress: its id and how to cancel it.
    attempt: Mutex<Option<(u64, oneshot::Sender<()>)>>,
    attempts: AtomicU64,
    /// A browser sign-in never came back: the saved client may be gone, so register anew.
    client_suspect: AtomicBool,
    /// A client registered for a server the settings don't point at yet.
    fresh_client: Mutex<Option<String>>,
    /// Serialize app-client registration so concurrent sign-in commands don't create duplicates.
    app_client_id_lock: AsyncMutex<()>,
}

impl OmegaData {
    /// `data_dir` is the app's data dir (the mirror goes in `omegastar/` inside it).
    pub fn new(
        host: Arc<dyn DataHost>,
        data_dir: &Path,
        server: &str,
        version: &str,
    ) -> Arc<OmegaData> {
        let api = Arc::new(Api::new(server, version));
        Arc::new(OmegaData {
            host,
            queries: Arc::new(Queries::new(api.clone())),
            api,
            server: Mutex::new(server.trim_end_matches('/').to_string()),
            dir: data_dir.join("omegastar"),
            state: Mutex::new(State {
                online: true,
                ..State::default()
            }),
            mirror: Mutex::new(Mirror::default()),
            mirror_gen: AtomicU64::new(0),
            sync: Mutex::new(None),
            sync_ids: AtomicU64::new(0),
            wake: Notify::new(),
            persist: Arc::new(Notify::new()),
            dirty: AtomicBool::new(false),
            io: Mutex::new(()),
            attempt: Mutex::new(None),
            attempts: AtomicU64::new(0),
            client_suspect: AtomicBool::new(false),
            fresh_client: Mutex::new(None),
            app_client_id_lock: AsyncMutex::new(()),
        })
    }

    pub fn server(&self) -> String {
        self.server.lock().unwrap().clone()
    }

    /// The key to use: the sign-in's token, else the pasted key.
    fn credential(&self) -> Option<String> {
        crate::credential(self.host.token(), self.host.key())
    }

    pub fn api(&self) -> &Arc<Api> {
        &self.api
    }

    /// Load the cached mirror and start syncing if signed in. Never waits on the network;
    /// call inside a Tokio runtime.
    pub fn start(self: &Arc<Self>) {
        tokio::spawn(crate::sync::persist_loop(
            Arc::downgrade(self),
            self.persist.clone(),
        ));
        self.resume();
    }

    /// Take up the saved account and key: the cached mirror, then the sync feed. A key nobody
    /// has signed in with yet (pasted in Settings › Connections) is checked with `/auth/me` first.
    fn resume(self: &Arc<Self>) {
        let saved = self.host.saved();
        let ours = same_server(&saved.url, &self.server());
        let account = saved.account.filter(|_| ours);
        let token = if ours { self.credential() } else { None };
        if let (Some(t), None) = (&token, &account) {
            let (me, t) = (self.clone(), t.clone());
            tokio::spawn(async move { me.adopt(t).await });
            return;
        }
        {
            let mut st = self.state.lock().unwrap();
            st.account = account.clone();
            st.signed_in = token.is_some();
        }
        self.api.set_token(token.clone());
        let me = self.clone();
        tokio::spawn(async move {
            match &account {
                Some(a) => me.load_cached(&a.person_id).await,
                None => me.emit_status(),
            }
            if token.is_some() {
                me.start_sync();
            }
        });
    }

    // ---------- status and events ----------

    pub fn status(&self) -> OsStatus {
        let (seq, counts) = {
            let m = self.mirror.lock().unwrap();
            (m.seq(), m.counts())
        };
        let st = self.state.lock().unwrap();
        let account = st.account.as_ref();
        OsStatus {
            server_url: self.server(),
            signed_in: st.signed_in,
            account: account.map(|a| StatusAccount {
                email: a.email.clone(),
                name: a.name.clone(),
                person_id: a.person_id.clone(),
            }),
            via: account.and_then(|a| a.via.clone()),
            online: st.online,
            syncing: st.syncing,
            seq,
            last_sync_at: st.last_sync_at,
            counts,
            error: st.error.clone(),
        }
    }

    pub(crate) fn emit_status(&self) {
        let json = serde_json::to_string(&self.status()).unwrap_or_default();
        self.host.emit("os_status", json);
    }

    pub(crate) fn emit_reset(&self) {
        self.host.emit("os_reset", "{}".into());
    }

    /// The `os_mirror` payload: `{seq, mirror, entities: {type: [rows]}}` as JSON text.
    pub fn mirror_json(&self) -> Arc<String> {
        self.mirror.lock().unwrap().payload()
    }

    /// `os_sync_now`: poll the feed now (also ends a backoff wait).
    pub fn sync_now(&self) {
        self.wake.notify_one();
    }

    // ---------- the mirror file ----------

    fn mirror_dir(&self, person_id: &str) -> PathBuf {
        let digest = Sha256::digest(format!("{}\n{person_id}", self.server()).as_bytes());
        self.dir.join(&hex::encode(digest)[..16])
    }

    /// `<data dir>/omegastar/<sha(server, person)>/mirror.bin.zst`.
    pub fn mirror_path(&self, person_id: &str) -> PathBuf {
        self.mirror_dir(person_id).join(MIRROR_FILE)
    }

    /// Read the person's mirror from disk (off the async threads) and tell the window.
    pub(crate) async fn load_cached(&self, person_id: &str) {
        let path = self.mirror_path(person_id);
        let gen = self.mirror_gen.load(Ordering::SeqCst);
        let loaded = tokio::task::spawn_blocking(move || {
            let mut m = mirror::load(&path)?;
            m.payload();
            Ok::<_, std::io::Error>(m)
        })
        .await;
        match loaded {
            Ok(Ok(m)) => {
                let mut cur = self.mirror.lock().unwrap();
                if self.mirror_gen.load(Ordering::SeqCst) == gen && cur.is_empty() {
                    *cur = m;
                }
            }
            Ok(Err(e)) if e.kind() == std::io::ErrorKind::NotFound => {}
            Ok(Err(e)) => tracing::warn!(
                "omegastar: the cached mirror is unreadable ({e}); fetching a snapshot"
            ),
            Err(e) => tracing::warn!("omegastar: loading the mirror: {e}"),
        }
        self.emit_reset();
        self.emit_status();
    }

    /// Replace the mirror (a snapshot); stale deltas in flight are dropped.
    pub(crate) fn replace_mirror(&self, m: Mirror) {
        *self.mirror.lock().unwrap() = m;
        self.mirror_gen.fetch_add(1, Ordering::SeqCst);
        self.queries.clear();
        self.mark_dirty();
    }

    pub(crate) fn mark_dirty(&self) {
        self.dirty.store(true, Ordering::SeqCst);
        self.persist.notify_one();
    }

    /// Write the mirror if it changed. The file lock is held from the check to the rename, so a
    /// caller waits out a write in progress and a wipe can't interleave with one.
    pub(crate) fn persist_now(&self) {
        let _io = self.io.lock().unwrap();
        if !self.dirty.swap(false, Ordering::SeqCst) {
            return;
        }
        let person = self
            .state
            .lock()
            .unwrap()
            .account
            .as_ref()
            .map(|a| a.person_id.clone());
        let Some(person) = person else { return };
        let m = self.mirror.lock().unwrap().clone();
        if m.is_empty() {
            return;
        }
        let path = self.mirror_path(&person);
        if let Err(e) = mirror::save(&path, &m) {
            tracing::warn!("omegastar: saving {}: {e}", path.display());
        }
    }

    /// On exit: stop syncing and write the mirror if it changed.
    pub fn shutdown(&self) {
        self.cancel_sign_in();
        self.stop_sync();
        self.flush();
    }

    /// Write the mirror now if it changed (after any write already under way).
    pub fn flush(&self) {
        self.persist_now();
    }

    /// Forget the mirror in memory and on disk.
    fn wipe_mirror(&self, person_id: Option<&str>) {
        {
            let _io = self.io.lock().unwrap();
            self.dirty.store(false, Ordering::SeqCst);
            *self.mirror.lock().unwrap() = Mirror::default();
            if let Some(p) = person_id {
                let _ = std::fs::remove_dir_all(self.mirror_dir(p));
            }
        }
        self.mirror_gen.fetch_add(1, Ordering::SeqCst);
        self.queries.clear();
    }

    /// `os_clear_cache`: drop the query cache and this account's mirror (memory and disk), then
    /// fetch a fresh snapshot if signed in. The key and the account stay.
    pub fn clear_cache(self: &Arc<Self>) -> OsStatus {
        self.stop_sync();
        let (person, signed_in) = {
            let st = self.state.lock().unwrap();
            let person = st.account.as_ref().map(|a| a.person_id.clone());
            (person, st.signed_in)
        };
        self.wipe_mirror(person.as_deref());
        self.emit_reset();
        if signed_in {
            self.start_sync();
        }
        self.emit_status();
        self.status()
    }

    // ---------- signing in and out ----------

    /// `os_sign_in`: the browser flow; resolves when the browser comes back (or 5 minutes pass).
    pub async fn sign_in(self: &Arc<Self>) -> Result<OsStatus, ApiError> {
        let (id, cancelled) = self.begin_attempt();
        let out = tokio::select! {
            r = self.browser_flow() => r,
            _ = cancelled => Err(ApiError::new(0, "cancelled", "the sign-in was cancelled")),
            _ = tokio::time::sleep(auth::SIGN_IN_TIMEOUT) => Err(ApiError::new(0, "timeout", "the browser didn't come back within 5 minutes")),
        };
        if self.end_attempt(id) {
            self.host.sign_in_ended();
        }
        out.map(|_| self.status())
    }

    /// Begin mobile sign-in in the system authentication session. The returned flow keeps its
    /// PKCE verifier and state in Rust; pass only `authorize_url` to the native session.
    pub async fn begin_app_sign_in(self: &Arc<Self>) -> Result<PendingAppSignIn, ApiError> {
        let (attempt_id, mut cancelled) = self.begin_attempt();
        let result = tokio::select! {
            result = async {
                let discovery = auth::discover(&self.api).await?;
                let client_id = self.app_client_id(&discovery).await?;
                auth::begin_app_flow(&discovery, &client_id, auth::APP_REDIRECT_REGISTERED)
            } => result,
            _ = &mut cancelled => Err(ApiError::new(0, "cancelled", "the sign-in was cancelled")),
        };
        match result {
            Ok(pending) => Ok(PendingAppSignIn {
                authorize_url: pending.authorize_url.clone(),
                pending: Some(pending),
                attempt_id,
                cancelled,
                owner: Arc::downgrade(self),
            }),
            Err(error) => {
                if self.end_attempt(attempt_id) {
                    self.host.sign_in_ended();
                }
                Err(error)
            }
        }
    }

    /// Validate the app-scheme callback, exchange its code, and install the returned key.
    pub async fn finish_app_sign_in(
        self: &Arc<Self>,
        callback_url: &str,
        mut pending: PendingAppSignIn,
    ) -> Result<OsStatus, ApiError> {
        let flow = pending.pending.take().ok_or_else(|| {
            ApiError::new(0, "cancelled", "the mobile sign-in is no longer pending")
        })?;
        let token = auth::finish_app_flow(&self.api, callback_url, flow).await?;
        let account = self.account_for(&token).await?;
        self.install(token, account, None, Keep::Token).await?;
        Ok(self.status())
    }

    fn begin_attempt(&self) -> (u64, oneshot::Receiver<()>) {
        let id = self.attempts.fetch_add(1, Ordering::SeqCst) + 1;
        let (tx, rx) = oneshot::channel();
        if let Some((_, old)) = self.attempt.lock().unwrap().replace((id, tx)) {
            let _ = old.send(());
        }
        (id, rx)
    }

    /// Ends attempt `id`; false when a newer attempt replaced it (its window stays open).
    fn end_attempt(&self, id: u64) -> bool {
        let mut a = self.attempt.lock().unwrap();
        if a.as_ref().is_some_and(|(cur, _)| *cur == id) {
            a.take();
        }
        self.attempts.load(Ordering::SeqCst) == id
    }

    /// Cancel a browser sign-in in progress (it resolves with `cancelled`).
    pub fn cancel_sign_in(&self) {
        if let Some((_, tx)) = self.attempt.lock().unwrap().take() {
            let _ = tx.send(());
        }
    }

    async fn browser_flow(self: &Arc<Self>) -> Result<(), ApiError> {
        let disc = auth::discover(&self.api).await?;
        let client_id = self.client_id(&disc).await?;
        let state = auth::random_b64(24);
        let mut cb = auth::Callback::bind(state.clone()).await.map_err(|e| {
            ApiError::new(
                0,
                "callback",
                format!("couldn't listen on 127.0.0.1 for the sign-in: {e}"),
            )
        })?;
        let pkce = auth::Pkce::new();
        let redirect = cb.redirect_uri();
        let url = auth::authorize_url(&disc, &client_id, &redirect, &pkce, &state)?;
        self.host
            .open_url(&url)
            .map_err(|e| ApiError::new(0, "browser", format!("couldn't open the browser: {e}")))?;
        self.client_suspect.store(true, Ordering::SeqCst);
        let arrival = cb
            .arrival()
            .await
            .ok_or_else(|| ApiError::new(0, "callback", "the sign-in listener stopped"))?;
        self.client_suspect.store(false, Ordering::SeqCst);
        let result = match &arrival.code {
            Ok(code) => {
                self.complete(&disc, &client_id, code, &pkce.verifier, &redirect)
                    .await
            }
            Err(why) => Err(ApiError::new(0, "access_denied", why.clone())),
        };
        arrival.finish(match &result {
            Ok(email) => Page::Signed(email.clone()),
            Err(e) => Page::Failed(e.message.clone()),
        });
        result.map(|_| ())
    }

    /// The registered client for this server, registering once (or again if it looks gone).
    async fn client_id(&self, disc: &Discovery) -> Result<String, ApiError> {
        let saved = self.host.saved();
        let suspect = self.client_suspect.load(Ordering::SeqCst);
        if !suspect {
            let fresh = self.fresh_client.lock().unwrap().clone();
            let stored = saved
                .client_id
                .clone()
                .filter(|_| same_server(&saved.url, &self.server()));
            if let Some(id) = fresh.or(stored) {
                return Ok(id);
            }
        }
        let id = auth::register(&self.api, disc).await?;
        if same_server(&saved.url, &self.server()) {
            self.host.save(Saved {
                client_id: Some(id.clone()),
                ..saved
            });
        }
        *self.fresh_client.lock().unwrap() = Some(id.clone());
        Ok(id)
    }

    /// The system-browser client is separate from the legacy loopback client, so an existing
    /// desktop registration without the app-scheme URI is never accidentally reused on mobile.
    async fn app_client_id(&self, disc: &Discovery) -> Result<String, ApiError> {
        let _lock = self.app_client_id_lock.lock().await;
        let server = self.server();
        if let Some(id) = self.load_app_client_id(&server) {
            return Ok(id);
        }
        let id = auth::register_app(&self.api, disc).await?;
        if let Err(error) = self.save_app_client_id(&server, &id) {
            tracing::warn!("saving the app OAuth client registration: {error}");
        }
        Ok(id)
    }

    fn app_client_id_path(&self, server: &str) -> PathBuf {
        let server = server.trim_end_matches('/').to_ascii_lowercase();
        let hash = hex::encode(Sha256::digest(server.as_bytes()));
        self.dir.join(format!("app-oauth-client-{hash}.txt"))
    }

    fn load_app_client_id(&self, server: &str) -> Option<String> {
        std::fs::read_to_string(self.app_client_id_path(server))
            .ok()
            .map(|id| id.trim().to_owned())
            .filter(|id| !id.is_empty())
    }

    fn save_app_client_id(&self, server: &str, client_id: &str) -> std::io::Result<()> {
        std::fs::create_dir_all(&self.dir)?;
        let path = self.app_client_id_path(server);
        let temporary = path.with_extension(format!("{}.tmp", std::process::id()));
        std::fs::write(&temporary, client_id)?;
        if path.exists() {
            std::fs::remove_file(&path)?;
        }
        std::fs::rename(temporary, path)
    }

    async fn complete(
        self: &Arc<Self>,
        disc: &Discovery,
        client_id: &str,
        code: &str,
        verifier: &str,
        redirect: &str,
    ) -> Result<String, ApiError> {
        let token = auth::exchange(&self.api, disc, client_id, code, verifier, redirect).await?;
        let account = self.account_for(&token).await?;
        let email = account.email.clone();
        self.install(token, account, Some(client_id.to_string()), Keep::Token)
            .await?;
        Ok(email)
    }

    /// `os_sign_in_key`: use a pasted `os_…` key after `/auth/me` accepts it.
    pub async fn sign_in_key(self: &Arc<Self>, key: &str) -> Result<OsStatus, ApiError> {
        let key = key.trim();
        if key.is_empty() || key.chars().any(char::is_whitespace) {
            return Err(ApiError::invalid("paste an Omegastar API key (os_…)"));
        }
        self.cancel_sign_in();
        let account = self
            .account_for(key)
            .await
            .map_err(|e| match e.is_unauthorized() {
                true => ApiError::new(
                    401,
                    "unauthorized",
                    "Omegastar doesn't accept that key (unknown or revoked)",
                ),
                false => e,
            })?;
        self.install(key.to_string(), account, None, Keep::Key).await?;
        Ok(self.status())
    }

    /// Use a key found in the keychain (a pasted `omegastarKey`) once `/auth/me` says whose it is.
    /// Offline, sync anyway without an account; a refused key leaves the app signed out.
    async fn adopt(self: &Arc<Self>, key: String) {
        match self.account_for(&key).await {
            Ok(account) => {
                if let Err(e) = self.install(key, account, None, Keep::AsIs).await {
                    tracing::warn!("omegastar: taking up the saved key: {e}");
                }
            }
            Err(e) if e.is_unauthorized() => {
                self.state.lock().unwrap().signed_in = true;
                self.refused();
            }
            Err(e) => {
                tracing::info!("omegastar: checking the saved key: {e}; syncing without an account");
                self.api.set_token(Some(key));
                self.state.lock().unwrap().signed_in = true;
                self.emit_status();
                self.start_sync();
            }
        }
    }

    /// Settings changed: a new `url` moves to that server (signed out of the old one); else a
    /// pasted key that came or went is taken up or dropped. Idempotent.
    pub async fn reconcile(self: &Arc<Self>, url: Option<&str>) {
        if let Some(u) = url.filter(|u| !same_server(u, &self.server())) {
            return self.switch_server(u).await;
        }
        let cred = self.credential();
        if cred == self.api.current_token() {
            return;
        }
        match cred {
            Some(k) => self.adopt(k).await,
            None => self.drop_identity(),
        }
    }

    /// The pasted key was removed: signed out here (nothing to revoke), the mirror wiped.
    fn drop_identity(&self) {
        self.stop_sync();
        self.api.set_token(None);
        let account = self.state.lock().unwrap().account.take();
        self.forget_account();
        self.wipe_mirror(account.as_ref().map(|a| a.person_id.as_str()));
        *self.state.lock().unwrap() = State {
            online: true,
            ..State::default()
        };
        self.emit_reset();
        self.emit_status();
    }

    /// The saved account goes; the server's OAuth client stays.
    fn forget_account(&self) {
        let saved = self.host.saved();
        let server = self.server();
        let client_id = saved.client_id.filter(|_| same_server(&saved.url, &server));
        self.host.save(Saved {
            url: server,
            client_id,
            account: None,
        });
    }

    /// Leave this server (revoking the app's OAuth key there) and take up the new one.
    async fn switch_server(self: &Arc<Self>, url: &str) {
        self.cancel_sign_in();
        self.stop_sync();
        let account = self.state.lock().unwrap().account.take();
        if let (Some(t), Some(a)) = (self.api.current_token(), &account) {
            self.revoke(&t, a).await;
        }
        if self.host.token().is_some() {
            let _ = self.host.set_token(None);
        }
        self.api.set_token(None);
        self.wipe_mirror(account.as_ref().map(|a| a.person_id.as_str()));
        let url = url.trim_end_matches('/').to_string();
        tracing::info!("omegastar: now {url}");
        self.api.set_base(&url);
        *self.server.lock().unwrap() = url;
        *self.fresh_client.lock().unwrap() = None;
        self.client_suspect.store(false, Ordering::SeqCst);
        *self.state.lock().unwrap() = State {
            online: true,
            ..State::default()
        };
        self.emit_reset();
        self.emit_status();
        self.resume();
    }

    /// Who `token` belongs to: `/auth/me`, plus the person's name.
    async fn account_for(&self, token: &str) -> Result<Account, ApiError> {
        let me = auth::me(&self.api, Some(token)).await?;
        if me.via == "anonymous" {
            return Err(ApiError::new(
                401,
                "unauthorized",
                "Omegastar didn't recognise the key",
            ));
        }
        let person_id = me
            .person_id
            .clone()
            .or(me.key_id.clone())
            .or(me.agent_id.clone())
            .unwrap_or_default();
        let email = me
            .person_email
            .clone()
            .or(me.agent_name.clone())
            .unwrap_or_else(|| "API key".into());
        let name = match &me.person_id {
            Some(pid) => auth::person_name(&self.api, token, pid).await,
            None => None,
        };
        let name = name.unwrap_or_else(|| email.split('@').next().unwrap_or(&email).to_string());
        Ok(Account {
            email,
            name,
            person_id,
            key_id: me.key_id,
            via: Some(me.via),
        })
    }

    /// Keep the key and account, switch mirrors if the person changed, start syncing. The key
    /// goes on requests before the keychain, so settings listeners see nothing left to do.
    async fn install(
        self: &Arc<Self>,
        token: String,
        account: Account,
        client_id: Option<String>,
        keep: Keep,
    ) -> Result<(), ApiError> {
        let before = self.api.current_token();
        self.api.set_token(Some(token.clone()));
        if let Err(e) = self.keep(&token, keep) {
            self.api.set_token(before);
            return Err(ApiError::new(0, "keychain", e));
        }
        let saved = self.host.saved();
        let server = self.server();
        let kept_client = saved
            .client_id
            .filter(|_| same_server(&saved.url, &server));
        let client_id = client_id.or(kept_client);
        self.host.save(Saved {
            url: server,
            client_id,
            account: Some(account.clone()),
        });
        let before = {
            let mut st = self.state.lock().unwrap();
            let before = st.account.replace(account.clone());
            *st = State {
                signed_in: true,
                account: Some(account.clone()),
                online: true,
                ..State::default()
            };
            before
        };
        let switched = !matches!(&before, Some(b) if b.person_id == account.person_id);
        if switched {
            self.wipe_mirror(before.as_ref().map(|b| b.person_id.as_str()));
            self.load_cached(&account.person_id).await;
        } else {
            self.emit_status();
        }
        self.start_sync();
        Ok(())
    }

    /// Store the key where it belongs: the sign-in's token, the pasted key (which replaces a
    /// token: the person chose it), or leave the keychain as it is.
    fn keep(&self, token: &str, keep: Keep) -> Result<(), String> {
        match keep {
            Keep::Token => self.host.set_token(Some(token)),
            Keep::Key => {
                if self.host.token().is_some() {
                    self.host.set_token(None)?;
                }
                self.host.set_key(Some(token))
            }
            Keep::AsIs => Ok(()),
        }
    }

    /// `os_sign_out`: revoke the app's OAuth key, forget the key in use and wipe the mirror. With
    /// a token gone and a pasted key left, that key is taken up (one identity, two ways in).
    pub async fn sign_out(self: &Arc<Self>) -> OsStatus {
        self.cancel_sign_in();
        self.stop_sync();
        let token = self.api.current_token();
        let account = self.state.lock().unwrap().account.take();
        if let (Some(t), Some(a)) = (&token, &account) {
            self.revoke(t, a).await;
        }
        self.api.set_token(None);
        if let Err(e) = self.forget_credential() {
            tracing::warn!("omegastar: forgetting the key: {e}");
        }
        self.forget_account();
        self.wipe_mirror(account.as_ref().map(|a| a.person_id.as_str()));
        *self.state.lock().unwrap() = State {
            online: true,
            ..State::default()
        };
        self.emit_reset();
        if let Some(k) = self.credential() {
            self.adopt(k).await;
            return self.status();
        }
        self.emit_status();
        self.status()
    }

    /// The token if there is one, else the pasted key.
    fn forget_credential(&self) -> Result<(), String> {
        match self.host.token() {
            Some(_) => self.host.set_token(None),
            None => self.host.set_key(None),
        }
    }

    /// Only the key this app minted (OAuth) is revoked; a pasted personal key is just forgotten.
    async fn revoke(&self, token: &str, a: &Account) {
        let (Some(key_id), Some("oauth_key")) = (&a.key_id, a.via.as_deref()) else {
            return;
        };
        if let Err(e) = auth::revoke(&self.api, token, key_id).await {
            tracing::warn!("omegastar: revoking the key on sign-out: {e}");
        }
    }

    /// The server refused the key: signed out, the account and cached mirror kept for reading.
    /// A refused token is forgotten; a refused pasted key stays where the person put it.
    pub(crate) fn refused(&self) {
        self.stop_sync();
        let token = self.host.token().is_some();
        if token {
            let _ = self.host.set_token(None);
        }
        self.api.set_token(None);
        let why = match token {
            true => "Omegastar refused the saved key (revoked or expired); sign in again",
            false => "Omegastar refused the pasted key (Settings › Connections); sign in or paste another",
        };
        {
            let mut st = self.state.lock().unwrap();
            st.signed_in = false;
            st.syncing = false;
            st.error = Some(why.into());
        }
        self.emit_status();
    }

    /// Another client (the agent's key fetch) got a 401 for `token`: sign out as a sync 401
    /// would, if that is still the sign-in's token.
    pub fn token_refused(&self, token: &str) {
        if self.host.token().as_deref() == Some(token) {
            self.refused();
        }
    }

    pub(crate) fn note_error(&self, e: &ApiError) {
        if e.is_unauthorized() && self.state.lock().unwrap().signed_in {
            self.refused();
        }
    }

    // ---------- reads and writes ----------

    /// `os_query`: `GET /api/v1{path}` through the cache (see [`crate::query`]).
    pub async fn query(
        &self,
        path: &str,
        query: Option<&Value>,
        max_age: Option<Duration>,
    ) -> Result<Arc<String>, ApiError> {
        self.query_policy(path, query, max_age, false).await
    }

    /// A network read without stale or offline cache fallback, for evidence revalidation.
    pub async fn query_network(&self, path: &str, query: Option<&Value>) -> Result<Arc<String>, ApiError> {
        self.query_policy(path, query, None, true).await
    }

    async fn query_policy(
        &self,
        path: &str,
        query: Option<&Value>,
        max_age: Option<Duration>,
        network_only: bool,
    ) -> Result<Arc<String>, ApiError> {
        let (path, mut pairs) = api::v1_path(path)?;
        pairs.extend(api::query_pairs(query));
        let r = if network_only {
            self.queries.get_network(&path, &pairs).await
        } else {
            self.queries.get(&path, &pairs, max_age).await
        };
        if let Err(e) = &r {
            self.note_error(e);
        }
        r
    }

    /// `os_write`: POST/PUT/PATCH/DELETE with an `Idempotency-Key` (UUIDv7 unless given).
    pub async fn write(
        &self,
        method: &str,
        path: &str,
        body: Option<&Value>,
        idempotency_key: Option<&str>,
        agent: Option<&str>,
    ) -> Result<String, ApiError> {
        let method = write_method(method)?;
        let (path, query) = api::v1_path(path)?;
        let key = idempotency_key
            .filter(|k| !k.trim().is_empty())
            .map(str::to_string);
        let key = key.unwrap_or_else(|| uuid::Uuid::now_v7().to_string());
        let w = Write {
            method,
            path: &path,
            query: &query,
            body: body.filter(|b| !b.is_null()),
            idempotency_key: &key,
            agent,
        };
        let reply = self
            .api
            .write(&w)
            .await
            .inspect_err(|e| self.note_error(e))?;
        if reply.body.iter().all(u8::is_ascii_whitespace) {
            return Ok("null".into());
        }
        serde_json::from_slice::<serde::de::IgnoredAny>(&reply.body)?;
        Ok(String::from_utf8_lossy(&reply.body).into_owned())
    }

    /// The signed-in person's last sync time, for tests and logs.
    pub fn last_sync_at(&self) -> Option<u64> {
        self.state.lock().unwrap().last_sync_at
    }

    pub(crate) fn synced(&self, syncing: bool) -> bool {
        let mut st = self.state.lock().unwrap();
        let changed = !st.online || st.syncing != syncing || st.error.is_some();
        st.online = true;
        st.syncing = syncing;
        st.error = None;
        st.last_sync_at = Some(now_ms());
        changed
    }
}

fn write_method(m: &str) -> Result<Method, ApiError> {
    match m.trim().to_ascii_uppercase().as_str() {
        "POST" => Ok(Method::POST),
        "PUT" => Ok(Method::PUT),
        "PATCH" => Ok(Method::PATCH),
        "DELETE" => Ok(Method::DELETE),
        other => Err(ApiError::invalid(format!(
            "{other:?} isn't a write; use POST, PUT, PATCH or DELETE (reads go through os_query)"
        ))),
    }
}
