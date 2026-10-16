//! Bitwarden through the official `bw` CLI (Copper's Bitwarden.swift): sign in (with every
//! two-step path, see [`login`]), unlock, lock, sign out, sync, and the item list read once
//! after unlock (and every five minutes) into memory so a pick fills at once. Locking clears
//! the session key, its file and the cache.
//!
//! `bw` gets an app-owned data directory (`BITWARDENCLI_APPDATA_DIR`, 0700) so it never reads
//! or changes the person's own `bw` setup. The session key lives in this process and — only
//! while *stay unlocked* is on — in `<dir>/session` (0600). Passwords reach `bw` through its
//! environment (`--passwordenv`), items to create or edit through stdin: never an argument.

pub mod items;
pub mod login;

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use base64::Engine;
use serde::Serialize;
use serde_json::{json, Value};
use zeroize::Zeroizing;

use crate::cli::{self, Call};
use crate::model::{CardItem, CardValues, Credential, IdentityItem, IdentityValues, Secret};
use crate::totp;
use items::Login;
use login::{CodePrompt, Conversation, Event, Method, Outcome, Prompt};

pub const DEFAULT_SERVER: &str = "https://vault.bitwarden.com";
/// How long a sign-in waits for its code before `bw` is let go.
pub const PENDING_LIFETIME: Duration = Duration::from_secs(10 * 60);
/// How often the item list is read again while unlocked.
pub const REFRESH_EVERY: Duration = Duration::from_secs(5 * 60);
/// How often `bw sync` pulls the vault from the server while unlocked. `bw list` reads only the
/// CLI's local copy, which is otherwise as old as its last sync — weeks, for a sign-in copied
/// from Copper (which syncs only when asked).
pub const SYNC_EVERY: Duration = Duration::from_secs(30 * 60);
const ANSWER_WAIT: Duration = Duration::from_secs(90);

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum State {
    /// No `bw` on this computer.
    Missing,
    SignedOut,
    Locked,
    Unlocked,
}

#[derive(Serialize, Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Counts {
    pub logins: usize,
    pub cards: usize,
    pub identities: usize,
}

/// The sign-in `bw` is holding open, for the card to describe.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PendingInfo {
    pub email: String,
    pub prompt: CodePrompt,
    pub method: Option<u8>,
    /// Seconds left before it is let go.
    pub expires_in: u64,
}

/// What the Settings card shows. Never a secret.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub state: State,
    pub cli: Option<String>,
    pub cli_version: Option<String>,
    pub email: Option<String>,
    pub server: Option<String>,
    pub last_sync: Option<String>,
    pub counts: Counts,
    pub pending: Option<PendingInfo>,
    pub stay_unlocked: bool,
    pub loading: bool,
    pub error: Option<String>,
}

struct Pending {
    conv: Conversation,
    email: String,
    password: Zeroizing<String>,
    prompt: CodePrompt,
    method: Option<u8>,
    started: Instant,
    generation: u64,
}

#[derive(Default)]
struct Cache {
    logins: Vec<Login>,
    secrets: HashMap<String, Secret>,
    cards: Vec<(CardItem, CardValues)>,
    identities: Vec<(IdentityItem, IdentityValues)>,
    loaded: Option<Instant>,
}

pub struct Bitwarden {
    dir: PathBuf,
    exe_override: Option<PathBuf>,
    session: Mutex<Option<Zeroizing<String>>>,
    cache: Mutex<Cache>,
    pending: tokio::sync::Mutex<Option<Pending>>,
    /// One `bw` conversation or state change at a time.
    ops: tokio::sync::Mutex<()>,
    status: Mutex<Status>,
    stay_unlocked: AtomicBool,
    generation: AtomicU64,
    last_use: Mutex<Instant>,
    /// When this process last ran `bw sync` (None: not since unlocking).
    synced: Mutex<Option<Instant>>,
    pending_since: Mutex<Option<Instant>>,
    changed: Mutex<Option<Arc<dyn Fn() + Send + Sync>>>,
}

impl Bitwarden {
    /// `dir` is the CLI's data directory (`<app data>/passwords/bitwarden`); `exe` overrides
    /// where `bw` is (tests), else `OMEGA_STAR_BW_PATH`, Homebrew, the login shell's PATH.
    pub fn new(dir: PathBuf, exe: Option<PathBuf>, stay_unlocked: bool) -> Arc<Bitwarden> {
        let b = Arc::new(Bitwarden {
            dir,
            exe_override: exe,
            session: Mutex::new(None),
            cache: Mutex::new(Cache::default()),
            pending: tokio::sync::Mutex::new(None),
            ops: tokio::sync::Mutex::new(()),
            status: Mutex::new(Status {
                state: State::SignedOut,
                cli: None,
                cli_version: None,
                email: None,
                server: None,
                last_sync: None,
                counts: Counts::default(),
                pending: None,
                stay_unlocked,
                loading: false,
                error: None,
            }),
            stay_unlocked: AtomicBool::new(stay_unlocked),
            generation: AtomicU64::new(0),
            last_use: Mutex::new(Instant::now()),
            synced: Mutex::new(None),
            pending_since: Mutex::new(None),
            changed: Mutex::new(None),
        });
        if b.exe().is_none() {
            b.status.lock().unwrap().state = State::Missing;
        }
        b
    }

    pub fn on_change(&self, f: Arc<dyn Fn() + Send + Sync>) {
        *self.changed.lock().unwrap() = Some(f);
    }

    fn notify(&self) {
        let f = self.changed.lock().unwrap().clone();
        if let Some(f) = f {
            f();
        }
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }

    fn session_file(&self) -> PathBuf {
        self.dir.join("session")
    }

    pub fn exe(&self) -> Option<PathBuf> {
        match &self.exe_override {
            Some(p) => Some(p.clone()),
            None => cli::locate("bw", "OMEGA_STAR_BW_PATH"),
        }
    }

    /// The card's view, with the pending sign-in's time left.
    pub fn status(&self) -> Status {
        let mut s = self.status.lock().unwrap().clone();
        let since = *self.pending_since.lock().unwrap();
        if let (Some(p), Some(t)) = (&mut s.pending, since) {
            p.expires_in = PENDING_LIFETIME.saturating_sub(t.elapsed()).as_secs();
        }
        s
    }

    pub fn is_unlocked(&self) -> bool {
        self.session.lock().unwrap().is_some() && self.status.lock().unwrap().state == State::Unlocked
    }

    fn set_error(&self, e: Option<String>) {
        self.status.lock().unwrap().error = e;
    }

    fn ensure_dir(&self) -> Result<(), String> {
        std::fs::create_dir_all(&self.dir).map_err(|e| format!("Couldn't make {}: {e}", self.dir.display()))?;
        restrict(&self.dir, 0o700);
        Ok(())
    }

    /// One non-interactive `bw` call with this app's data dir and (when held) session.
    async fn run(&self, mut call: Call) -> Result<cli::Output, String> {
        let exe = self.exe().ok_or("The Bitwarden CLI isn't installed — brew install bitwarden-cli")?;
        self.ensure_dir()?;
        call = call.remove(&["BW_SESSION", "BW_PASSWORD", "BW_CLIENTID", "BW_CLIENTSECRET", "BITWARDENCLI_APPDATA_DIR"]);
        call = call.env("BITWARDENCLI_APPDATA_DIR", self.dir.to_string_lossy()).env("BW_NOINTERACTION", "true");
        let session = self.session.lock().unwrap().clone();
        if let Some(s) = session {
            call = call.env("BW_SESSION", s.as_str());
        }
        if call.timeout.is_none() {
            call.timeout = Some(Duration::from_secs(20));
        }
        let what = call.args.first().cloned().unwrap_or_default();
        if what != "status" && what != "--version" {
            *self.last_use.lock().unwrap() = Instant::now();
        }
        let out = cli::run(&exe, call).await.map_err(|e| format!("Bitwarden: {e}"))?;
        if !out.ok() {
            let text = cli::plain(&out.stderr);
            let lines: Vec<&str> = text.lines().map(str::trim).filter(|l| !l.is_empty()).collect();
            let is_log = |l: &&str| l.split_once(' ').is_some_and(|(lv, _)| ["ERROR", "WARN", "INFO", "DEBUG", "TRACE"].contains(&lv)) && l.contains("::");
            let line = lines.iter().find(|l| !is_log(l)).or(lines.first()).map(|l| l.to_string());
            return Err(line.unwrap_or_else(|| "Bitwarden command failed".into()));
        }
        Ok(out)
    }

    /// At launch: the CLI's version, the kept session (stay unlocked), the status, the items.
    pub async fn start(&self) {
        let Some(exe) = self.exe() else {
            self.status.lock().unwrap().state = State::Missing;
            self.notify();
            return;
        };
        {
            let mut s = self.status.lock().unwrap();
            s.cli = Some(exe.to_string_lossy().into_owned());
        }
        if let Ok(out) = self.run(Call::new(["--version"]).timeout(Duration::from_secs(15))).await {
            let v = out.text().trim().to_string();
            if !v.is_empty() && v.len() <= 40 && !v.contains('\n') {
                self.status.lock().unwrap().cli_version = Some(v);
            }
        }
        if self.stay_unlocked.load(Ordering::SeqCst) {
            if let Ok(key) = std::fs::read_to_string(self.session_file()) {
                let key = Zeroizing::new(key.trim().to_string());
                if !key.is_empty() {
                    *self.session.lock().unwrap() = Some(key);
                }
            }
        }
        self.refresh_status().await;
        self.refresh_cache_if_possible().await;
    }

    /// `bw status`: signed out, locked or unlocked. The CLI may say "unlocked" while this app
    /// holds no session (another process unlocked it): that reads as locked here.
    pub async fn refresh_status(&self) {
        if self.exe().is_none() {
            self.status.lock().unwrap().state = State::Missing;
            return;
        }
        let out = match self.run(Call::new(["status"])).await {
            Ok(o) => o,
            Err(e) => {
                let mut s = self.status.lock().unwrap();
                if self.session.lock().unwrap().is_none() {
                    s.state = State::SignedOut;
                }
                s.error = Some(e);
                return;
            }
        };
        let v: Value = serde_json::from_slice(&out.stdout).unwrap_or(Value::Null);
        let state = v.get("status").and_then(Value::as_str).unwrap_or("").to_lowercase();
        let email = v.get("userEmail").and_then(Value::as_str).map(str::to_string);
        let server = v.get("serverUrl").and_then(Value::as_str).filter(|s| !s.is_empty()).map(str::to_string);
        let last_sync = v.get("lastSync").and_then(Value::as_str).map(str::to_string);
        let held = self.session.lock().unwrap().is_some();
        let next = match state.as_str() {
            "unlocked" if held => State::Unlocked,
            "unlocked" | "locked" => State::Locked,
            _ => State::SignedOut,
        };
        if next != State::Unlocked {
            self.forget_session(next == State::SignedOut || state == "locked");
        }
        let mut s = self.status.lock().unwrap();
        s.state = next;
        s.email = email;
        s.server = server.or_else(|| (next != State::SignedOut).then(|| DEFAULT_SERVER.to_string()));
        s.last_sync = last_sync;
    }

    /// Drop the session (and with `file`, its file) and the cache.
    fn forget_session(&self, file: bool) {
        *self.session.lock().unwrap() = None;
        *self.synced.lock().unwrap() = None;
        *self.cache.lock().unwrap() = Cache::default();
        self.status.lock().unwrap().counts = Counts::default();
        if file {
            let _ = std::fs::remove_file(self.session_file());
        }
    }

    fn adopt_session(&self, key: &str) {
        let key = Zeroizing::new(key.trim().to_string());
        if self.stay_unlocked.load(Ordering::SeqCst) && self.ensure_dir().is_ok() {
            write_private(&self.session_file(), key.as_bytes());
        }
        *self.session.lock().unwrap() = Some(key);
    }

    /// Stay unlocked between launches: keep (or forget) the session file.
    pub fn set_stay_unlocked(&self, on: bool) {
        self.stay_unlocked.store(on, Ordering::SeqCst);
        self.status.lock().unwrap().stay_unlocked = on;
        if on {
            let key = self.session.lock().unwrap().clone();
            if let Some(k) = key {
                if self.ensure_dir().is_ok() {
                    write_private(&self.session_file(), k.as_bytes());
                }
            }
        } else {
            let _ = std::fs::remove_file(self.session_file());
        }
    }

    /// `bw config server URL` — only while signed out (the CLI refuses otherwise).
    pub async fn configure_server(&self, url: &str) -> Result<(), String> {
        let url = valid_server(url)?;
        let _op = self.ops.lock().await;
        self.run(Call::new(["config", "server", url.as_str()])).await?;
        self.status.lock().unwrap().server = Some(url);
        Ok(())
    }

    // ---------- signing in ----------

    /// Email + master password and whatever else the account asks for. `method`: 0 authenticator
    /// app, 1 email, 3 YubiKey (None lets the CLI pick when there is one). A `code` given here
    /// answers the prompt at once.
    pub async fn login(self: &Arc<Self>, email: &str, password: &str, code: Option<&str>, method: Option<u8>) -> Result<Outcome, String> {
        let email = email.trim();
        if email.is_empty() || password.is_empty() {
            return Err("Bitwarden email and master password are required".into());
        }
        if let Some(m) = method {
            if Method::by_id(m).is_none() {
                return Err("The two-step method is 0 (authenticator app), 1 (email) or 3 (YubiKey)".into());
            }
        }
        self.cancel().await;
        // Another account (or server) signed in: sign it out first; the same one stays.
        self.refresh_status().await;
        let (state, current) = {
            let s = self.status.lock().unwrap();
            (s.state, s.email.clone())
        };
        if state != State::SignedOut && state != State::Missing {
            if current.as_deref().is_some_and(|c| c.eq_ignore_ascii_case(email)) {
                self.unlock(password).await?;
                return Ok(Outcome::SignedIn);
            }
            let _op = self.ops.lock().await;
            let _ = self.run(Call::new(["logout"])).await;
            self.forget_session(true);
        }
        let password = Zeroizing::new(password.to_string());
        let r = {
            let _op = self.ops.lock().await;
            self.converse(email, &password, code, method).await
        };
        let out = self.after_login(r).await;
        self.notify();
        out
    }

    async fn converse(&self, email: &str, password: &Zeroizing<String>, code: Option<&str>, method: Option<u8>) -> Result<Step, String> {
        let exe = self.exe().ok_or("The Bitwarden CLI isn't installed — brew install bitwarden-cli")?;
        self.ensure_dir()?;
        let code = code.map(str::trim).filter(|c| !c.is_empty());
        let mut args: Vec<String> = vec!["login".into(), email.into(), "--passwordenv".into(), "BW_PASSWORD".into(), "--raw".into()];
        match (method, code) {
            (Some(m), _) => args.extend(["--method".into(), m.to_string()]),
            // A code with no method: the CLI needs one to send it with.
            (None, Some(_)) => args.extend(["--method".into(), "0".into()]),
            _ => {}
        }
        if let Some(c) = code {
            args.extend(["--code".into(), c.into()]);
        }
        let env = vec![
            ("BITWARDENCLI_APPDATA_DIR".to_string(), Zeroizing::new(self.dir.to_string_lossy().into_owned())),
            ("BW_PASSWORD".to_string(), password.clone()),
        ];
        let mut conv = Conversation::start(&exe, &args, &env)?;
        let first = conv.next(ANSWER_WAIT).await.ok_or("Bitwarden didn't answer in time — check the server address and try again")?;
        self.settle(first, conv, email, password, method, code.map(str::to_string)).await
    }

    /// What one event of the conversation comes to.
    async fn settle(&self, mut event: Event, mut conv: Conversation, email: &str, password: &Zeroizing<String>, method: Option<u8>, mut code: Option<String>) -> Result<Step, String> {
        loop {
            match event {
                Event::Exited { status, stdout, stderr } => {
                    if status != 0 {
                        let line = login::error_line(&stderr);
                        return Err(cli::scrub(&login::failure(line.as_deref()), &[password.as_str()]));
                    }
                    let key = stdout.lines().rev().map(str::trim).find(|l| !l.is_empty()).unwrap_or("").to_string();
                    if key.is_empty() {
                        return Err("Bitwarden didn't return a session".into());
                    }
                    return Ok(Step::Session(Zeroizing::new(key)));
                }
                Event::Prompt(Prompt::Methods(names)) => {
                    // Nothing was sent yet — the email goes out once a method is chosen.
                    conv.terminate();
                    let mut methods: Vec<Method> = names.iter().filter_map(|n| Method::from_cli(n)).collect();
                    methods.dedup();
                    if methods.is_empty() {
                        return Err(format!("Bitwarden offered no two-step method Omega Star can take a code for ({})", names.join(", ")));
                    }
                    return Ok(Step::Choose(methods));
                }
                Event::Prompt(p) => {
                    let prompt = if p == Prompt::NewDevice { CodePrompt::NewDevice } else { CodePrompt::TwoStep { method } };
                    if let Some(c) = code.take() {
                        event = conv.answer(&c, ANSWER_WAIT).await?.ok_or("Bitwarden didn't answer the code in time")?;
                        continue;
                    }
                    return Ok(Step::Hold(Box::new(Pending {
                        conv,
                        email: email.to_string(),
                        password: password.clone(),
                        prompt,
                        method,
                        started: Instant::now(),
                        generation: self.generation.fetch_add(1, Ordering::SeqCst) + 1,
                    })));
                }
            }
        }
    }

    async fn after_login(self: &Arc<Self>, r: Result<Step, String>) -> Result<Outcome, String> {
        match r {
            Err(e) => {
                self.set_error(Some(e.clone()));
                Err(e)
            }
            Ok(Step::Session(key)) => {
                self.adopt_session(&key);
                self.set_error(None);
                self.refresh_status().await;
                self.refresh_cache_if_possible().await;
                Ok(Outcome::SignedIn)
            }
            Ok(Step::Choose(methods)) => {
                self.set_error(None);
                Ok(Outcome::ChooseMethod { methods })
            }
            Ok(Step::Hold(p)) => {
                let prompt = p.prompt;
                self.hold(*p).await;
                self.set_error(None);
                Ok(Outcome::NeedsCode { prompt })
            }
        }
    }

    async fn hold(self: &Arc<Self>, p: Pending) {
        let generation = p.generation;
        {
            let mut s = self.status.lock().unwrap();
            s.pending = Some(PendingInfo { email: p.email.clone(), prompt: p.prompt, method: p.method, expires_in: PENDING_LIFETIME.as_secs() });
        }
        *self.pending_since.lock().unwrap() = Some(p.started);
        *self.pending.lock().await = Some(p);
        // Let it go after ten minutes, if it is still this one.
        let me = Arc::downgrade(self);
        tokio::spawn(async move {
            tokio::time::sleep(PENDING_LIFETIME).await;
            if let Some(b) = me.upgrade() {
                let mut held = b.pending.lock().await;
                if held.as_ref().is_some_and(|p| p.generation == generation) {
                    *held = None;
                    drop(held);
                    let mut s = b.status.lock().unwrap();
                    s.pending = None;
                    s.error = Some("The sign-in waited ten minutes for a code — sign in again".into());
                    drop(s);
                    b.notify();
                }
            }
        });
    }

    /// The code the sign-in is waiting for. A refused code ends that `bw`; a fresh sign-in
    /// starts at once (a fresh email goes out when that is the method) and the error says so.
    pub async fn submit_code(self: &Arc<Self>, code: &str) -> Result<Outcome, String> {
        let code = code.trim();
        if code.is_empty() {
            return Err("Enter the code first".into());
        }
        let Some(p) = self.pending.lock().await.take() else {
            return Err("No Bitwarden sign-in is waiting for a code — sign in again".into());
        };
        self.status.lock().unwrap().pending = None;
        *self.pending_since.lock().unwrap() = None;
        let _op = self.ops.lock().await;
        let Pending { mut conv, email, password, method, .. } = p;
        let event = match conv.answer(code, ANSWER_WAIT).await {
            Ok(Some(e)) => e,
            Ok(None) => return self.after_login(Err("Bitwarden didn't answer the code in time — sign in again".into())).await,
            Err(e) => return self.after_login(Err(e)).await,
        };
        let r = self.settle(event, conv, &email, &password, method, None).await;
        let refused = matches!(&r, Err(e) if e == "That code wasn't accepted");
        if refused {
            // Start over so the next code has somewhere to go.
            let again = self.converse(&email, &password, None, method).await;
            drop(_op);
            let out = self.after_login(again).await;
            let e = "That code wasn't accepted — a new sign-in is waiting for the next one".to_string();
            self.set_error(Some(e.clone()));
            self.notify();
            return match out {
                Ok(Outcome::NeedsCode { .. }) => Err(e),
                other => other,
            };
        }
        drop(_op);
        let out = self.after_login(r).await;
        self.notify();
        match out {
            Ok(Outcome::SignedIn) | Err(_) => out,
            Ok(_) => {
                self.cancel().await;
                Err("Bitwarden asked for something else — sign in again".into())
            }
        }
    }

    /// Let a sign-in that waits for a code go.
    pub async fn cancel(&self) {
        if let Some(mut p) = self.pending.lock().await.take() {
            p.conv.terminate();
        }
        self.status.lock().unwrap().pending = None;
        *self.pending_since.lock().unwrap() = None;
    }

    /// Personal API key login (unattended: no two-step prompt, no new-device email), then
    /// unlock with the master password. The id and secret reach `bw` only through its env.
    pub async fn login_api_key(self: &Arc<Self>, client_id: &str, client_secret: &str, password: &str) -> Result<(), String> {
        let (id, secret) = (client_id.trim(), client_secret.trim());
        if id.is_empty() || secret.is_empty() {
            return Err("Both the API key's client_id and client_secret are needed".into());
        }
        {
            let _op = self.ops.lock().await;
            self.run(Call::new(["login", "--apikey", "--raw"]).env("BW_CLIENTID", id).env("BW_CLIENTSECRET", secret).timeout(Duration::from_secs(60)))
                .await
                .map_err(|e| cli::scrub(&e, &[secret, password]))?;
        }
        self.unlock(password).await
    }

    /// `bw unlock` with the master password (it is what decrypts the vault).
    pub async fn unlock(self: &Arc<Self>, password: &str) -> Result<(), String> {
        if password.is_empty() {
            return Err("Enter the master password".into());
        }
        let r = {
            let _op = self.ops.lock().await;
            self.run(Call::new(["unlock", "--passwordenv", "BW_PASSWORD", "--raw"]).env("BW_PASSWORD", password).timeout(Duration::from_secs(60))).await
        };
        let out = match r {
            Ok(o) => o,
            Err(e) => {
                let e = cli::scrub(&unlock_message(&e), &[password]);
                self.set_error(Some(e.clone()));
                self.notify();
                return Err(e);
            }
        };
        let text = out.text();
        let key = text.lines().rev().map(str::trim).find(|l| !l.is_empty()).unwrap_or("");
        if key.is_empty() {
            return Err("Bitwarden didn't return a session".into());
        }
        self.adopt_session(key);
        self.set_error(None);
        self.refresh_status().await;
        self.refresh_cache_if_possible().await;
        self.notify();
        Ok(())
    }

    /// Lock: the session key, its file and every cached value go.
    pub async fn lock(&self) {
        let _op = self.ops.lock().await;
        let _ = self.run(Call::new(["lock"])).await;
        self.forget_session(true);
        let mut s = self.status.lock().unwrap();
        if s.state != State::Missing {
            s.state = if s.state == State::SignedOut { State::SignedOut } else { State::Locked };
        }
        drop(s);
        self.notify();
    }

    /// Sign out: lock, and forget the account and its data on this computer. Nothing in the
    /// vault changes.
    pub async fn logout(&self) {
        self.cancel().await;
        let _op = self.ops.lock().await;
        let _ = self.run(Call::new(["logout"])).await;
        self.forget_session(true);
        let mut s = self.status.lock().unwrap();
        if s.state != State::Missing {
            s.state = State::SignedOut;
        }
        s.email = None;
        s.last_sync = None;
        drop(s);
        self.notify();
    }

    /// `bw sync`, then the items again.
    pub async fn sync(&self) -> Result<(), String> {
        if self.session.lock().unwrap().is_none() {
            return Err("Bitwarden is locked".into());
        }
        *self.synced.lock().unwrap() = Some(Instant::now());
        {
            let _op = self.ops.lock().await;
            self.run(Call::new(["sync"]).timeout(Duration::from_secs(60))).await?;
        }
        self.refresh_status().await;
        self.refresh_cache().await?;
        self.notify();
        Ok(())
    }

    // ---------- the cache ----------

    pub async fn refresh_cache_if_possible(&self) {
        if self.session.lock().unwrap().is_some() && self.status.lock().unwrap().state == State::Unlocked {
            if let Err(e) = self.refresh_cache().await {
                self.set_error(Some(e));
            }
            self.notify();
        }
    }

    /// `bw list items` and `bw list folders` into memory.
    pub async fn refresh_cache(&self) -> Result<(), String> {
        self.status.lock().unwrap().loading = true;
        let r = async {
            let items = self.run(Call::new(["list", "items"]).timeout(Duration::from_secs(60))).await?;
            let folders = self.run(Call::new(["list", "folders"])).await.ok();
            let items: Value = serde_json::from_slice(&items.stdout).map_err(|_| "Bitwarden returned items Omega Star couldn't read".to_string())?;
            let folders: HashMap<String, String> = folders
                .and_then(|f| serde_json::from_slice::<Value>(&f.stdout).ok())
                .and_then(|v| v.as_array().cloned())
                .unwrap_or_default()
                .iter()
                .filter_map(|f| Some((f.get("id")?.as_str()?.to_string(), f.get("name")?.as_str()?.to_string())))
                .collect();
            Ok::<_, String>(items::parse(&items, &folders))
        }
        .await;
        let mut s = self.status.lock().unwrap();
        s.loading = false;
        let parsed = r?;
        s.counts = Counts { logins: parsed.logins.len(), cards: parsed.cards.len(), identities: parsed.identities.len() };
        drop(s);
        // Only if still unlocked: a lock while reading wins.
        if self.session.lock().unwrap().is_some() {
            *self.cache.lock().unwrap() = Cache {
                logins: parsed.logins,
                secrets: parsed.secrets,
                cards: parsed.cards,
                identities: parsed.identities,
                loaded: Some(Instant::now()),
            };
        }
        Ok(())
    }

    /// Every minute or so: the idle auto-lock (`auto_lock` minutes without use; 0 never), a
    /// `bw sync` soon after unlocking and every half hour, and the five-minute refresh.
    pub async fn tick(&self, auto_lock_minutes: u32) {
        if self.session.lock().unwrap().is_none() {
            return;
        }
        if auto_lock_minutes > 0 && self.last_use.lock().unwrap().elapsed() >= Duration::from_secs(u64::from(auto_lock_minutes) * 60) {
            self.lock().await;
            return;
        }
        let due = self.synced.lock().unwrap().map_or(true, |t| t.elapsed() >= SYNC_EVERY);
        if due && self.is_unlocked() {
            let used = *self.last_use.lock().unwrap();
            // Offline, or the server said no: the local copy stays, and the next try is in half
            // an hour (sync() set the time).
            if let Err(e) = self.sync().await {
                tracing::info!("bitwarden: background sync: {e}");
            }
            // A background sync isn't use.
            *self.last_use.lock().unwrap() = used;
            return;
        }
        let stale = self.cache.lock().unwrap().loaded.map_or(true, |t| t.elapsed() >= REFRESH_EVERY);
        if stale {
            let used = *self.last_use.lock().unwrap();
            self.refresh_cache_if_possible().await;
            // A background refresh isn't use.
            *self.last_use.lock().unwrap() = used;
        }
    }

    pub fn credentials(&self) -> Vec<Credential> {
        if !self.is_unlocked() {
            return Vec::new();
        }
        self.cache.lock().unwrap().logins.iter().map(Login::credential).collect()
    }

    pub fn matching(&self, host: &str) -> Vec<Credential> {
        if !self.is_unlocked() {
            return Vec::new();
        }
        self.cache.lock().unwrap().logins.iter().filter(|l| l.matches(host)).map(Login::credential).collect()
    }

    pub fn cards(&self) -> Vec<CardItem> {
        if !self.is_unlocked() {
            return Vec::new();
        }
        self.cache.lock().unwrap().cards.iter().map(|(c, _)| c.clone()).collect()
    }

    pub fn identities(&self) -> Vec<IdentityItem> {
        if !self.is_unlocked() {
            return Vec::new();
        }
        self.cache.lock().unwrap().identities.iter().map(|(i, _)| i.clone()).collect()
    }

    pub fn card_values(&self, id: &str) -> Option<CardValues> {
        let c = self.cache.lock().unwrap();
        c.cards.iter().find(|(i, _)| matches!(&i.id, crate::model::CredentialId::Bitwarden(x) if x == id)).map(|(_, v)| v.clone())
    }

    pub fn identity_values(&self, id: &str) -> Option<IdentityValues> {
        let c = self.cache.lock().unwrap();
        c.identities.iter().find(|(i, _)| matches!(&i.id, crate::model::CredentialId::Bitwarden(x) if x == id)).map(|(_, v)| v.clone())
    }

    /// An item's password: from the cache, else `bw get password`.
    pub async fn password(&self, id: &str) -> Result<Zeroizing<String>, String> {
        if !self.is_unlocked() {
            return Err("Bitwarden is locked".into());
        }
        *self.last_use.lock().unwrap() = Instant::now();
        let cached = self.cache.lock().unwrap().secrets.get(id).and_then(|s| s.password.clone());
        if let Some(p) = cached {
            return Ok(Zeroizing::new(p));
        }
        let out = self.run(Call::new(["get", "password", id])).await?;
        let p = Zeroizing::new(out.text().trim_end_matches(['\n', '\r']).to_string());
        if p.is_empty() {
            return Err("That Bitwarden item has no password".into());
        }
        Ok(p)
    }

    /// The current one-time code: computed from the stored seed, else `bw get totp`.
    pub async fn totp(&self, id: &str) -> Result<Zeroizing<String>, String> {
        if !self.is_unlocked() {
            return Err("Bitwarden is locked".into());
        }
        *self.last_use.lock().unwrap() = Instant::now();
        let seed = self.cache.lock().unwrap().secrets.get(id).and_then(|s| s.totp.clone()).map(Zeroizing::new);
        if let Some(code) = seed.as_deref().and_then(|s| totp::now(s)) {
            return Ok(code);
        }
        let out = self.run(Call::new(["get", "totp", id])).await?;
        Ok(Zeroizing::new(out.text().trim().to_string()))
    }

    /// The same account already in Bitwarden for this site: a new password on that item.
    pub async fn update_password(&self, id: &str, password: &str) -> Result<(), String> {
        if !self.is_unlocked() {
            return Err("Bitwarden is locked".into());
        }
        let current = self.run(Call::new(["get", "item", id])).await?;
        let mut item: Value = serde_json::from_slice(&current.stdout).map_err(|_| "Bitwarden returned an item Omega Star couldn't read".to_string())?;
        if !item.get("login").is_some_and(Value::is_object) {
            return Err("That Bitwarden item isn't a login".into());
        }
        item["login"]["password"] = Value::String(password.to_string());
        let encoded = Zeroizing::new(base64::engine::general_purpose::STANDARD.encode(Zeroizing::new(item.to_string()).as_bytes()));
        item_zeroize(&mut item);
        self.run(Call::new(["edit", "item", id]).stdin(encoded.as_bytes().to_vec())).await?;
        self.refresh_cache().await?;
        self.notify();
        Ok(())
    }

    /// A new login item for `host`; returns its id.
    pub async fn create(&self, host: &str, user: &str, password: &str) -> Result<String, String> {
        if !self.is_unlocked() {
            return Err("Bitwarden is locked".into());
        }
        let mut item = json!({
            "organizationId": null, "collectionIds": null, "folderId": null, "type": 1, "name": host, "notes": null,
            "favorite": false, "fields": [], "reprompt": 0, "secureNote": null, "card": null, "identity": null,
            "login": { "uris": [{ "match": null, "uri": format!("https://{host}") }], "username": user, "password": password, "totp": null },
        });
        let encoded = Zeroizing::new(base64::engine::general_purpose::STANDARD.encode(Zeroizing::new(item.to_string()).as_bytes()));
        item_zeroize(&mut item);
        let out = self.run(Call::new(["create", "item"]).stdin(encoded.as_bytes().to_vec())).await?;
        let created: Value = serde_json::from_slice(&out.stdout).unwrap_or(Value::Null);
        let id = created.get("id").and_then(Value::as_str).unwrap_or("").to_string();
        if id.is_empty() {
            return Err("Bitwarden didn't say what it created".into());
        }
        self.refresh_cache().await?;
        self.notify();
        Ok(id)
    }

    /// Copper's Bitwarden sign-in, reused: its CLI data (the account, signed in but locked) is
    /// copied into this app's own directory — two CLIs never share one folder — and, with
    /// `session`, its kept session key too, so the vault opens without the master password.
    /// Both copies keep working: `bw` keeps the unlocked key per folder, and Bitwarden's
    /// refresh tokens are reusable (not rotated), so one copy refreshing doesn't sign the other
    /// out. Checked on a real Mac (Copper's account, 2026-10-15). Not while unlocked here.
    pub async fn adopt_from(&self, other_dir: &Path, session: bool) -> Result<(), String> {
        let _op = self.ops.lock().await;
        if self.status.lock().unwrap().state == State::Unlocked || self.session.lock().unwrap().is_some() {
            return Err("Sign out of Bitwarden here first".into());
        }
        // Copper's own `bw` rewrites this file whenever it runs: a copy caught mid-write is read
        // again rather than kept.
        let read = || std::fs::read(other_dir.join("data.json")).map(Zeroizing::new).map_err(|_| "Copper has no Bitwarden sign-in to reuse".to_string());
        let whole = |d: &[u8]| serde_json::from_slice::<serde::de::IgnoredAny>(d).is_ok();
        let mut data = read()?;
        if !whole(&data) {
            tokio::time::sleep(Duration::from_millis(250)).await;
            data = read()?;
            if !whole(&data) {
                return Err("Copper's Bitwarden data couldn't be read — try again".into());
            }
        }
        self.ensure_dir()?;
        write_private(&self.dir.join("data.json"), &data);
        if session {
            if let Ok(key) = std::fs::read_to_string(other_dir.join("session")) {
                let key = Zeroizing::new(key);
                if !key.trim().is_empty() {
                    self.adopt_session(key.trim());
                }
            }
        }
        drop(_op);
        self.refresh_status().await;
        self.refresh_cache_if_possible().await;
        self.notify();
        Ok(())
    }
}

enum Step {
    Session(Zeroizing<String>),
    Choose(Vec<Method>),
    Hold(Box<Pending>),
}

fn item_zeroize(v: &mut Value) {
    if let Some(Value::String(s)) = v.get_mut("login").and_then(|l| l.get_mut("password")) {
        zeroize::Zeroize::zeroize(s);
    }
}

/// What `bw unlock` says about a wrong master password, in words.
pub fn unlock_message(raw: &str) -> String {
    let l = raw.to_lowercase();
    if l.contains("decryption operation failed") || l.contains("invalid master password") || l.contains("cryptography error") {
        return "Wrong master password — try again".into();
    }
    raw.to_string()
}

/// Only `https://` servers, plus `http://` to this computer (a local Vaultwarden).
pub fn valid_server(url: &str) -> Result<String, String> {
    let u = url.trim().trim_end_matches('/');
    let parsed = url::Url::parse(u).map_err(|_| format!("{u:?} isn't a server address"))?;
    let local = matches!(parsed.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
    match parsed.scheme() {
        "https" => Ok(u.to_string()),
        "http" if local => Ok(u.to_string()),
        _ => Err("The server address starts with https://".into()),
    }
}

pub(crate) fn restrict(path: &Path, mode: u32) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(mode));
    }
    #[cfg(not(unix))]
    {
        let _ = (path, mode);
    }
}

/// Write a file readable by this user only (0600), created that way (never briefly wider).
pub(crate) fn write_private(path: &Path, bytes: &[u8]) {
    #[cfg(unix)]
    {
        use std::io::Write;
        use std::os::unix::fs::OpenOptionsExt;
        let _ = std::fs::remove_file(path);
        if let Ok(mut f) = std::fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(path) {
            let _ = f.write_all(bytes);
        }
    }
    #[cfg(not(unix))]
    {
        let _ = std::fs::write(path, bytes);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn servers_and_messages() {
        assert_eq!(valid_server(" https://vault.bitwarden.eu/ ").unwrap(), "https://vault.bitwarden.eu");
        assert!(valid_server("http://localhost:8080").is_ok());
        assert!(valid_server("http://vault.example.com").is_err());
        assert!(valid_server("vault").is_err());
        assert_eq!(unlock_message("Cryptography error, The decryption operation failed"), "Wrong master password — try again");
        assert_eq!(unlock_message("Something else"), "Something else");
    }
}
