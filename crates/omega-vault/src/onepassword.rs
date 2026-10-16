//! 1Password through the official `op` CLI 2.x (Copper's OnePassword*.swift), the same shape
//! as Bitwarden: a way in, the item list read into memory after unlock (and every five
//! minutes), fills from memory, lock clears it.
//!
//! Three ways in:
//! * **The 1Password app** (preferred when it is installed): `op signin` asks the app, which
//!   shows its own Touch ID / approval sheet. No password passes through Omega Star.
//! * **Account password**: `op signin --account <id> --raw` with the password on stdin (or
//!   `op account add --signin --raw` for an account this computer hasn't seen, the Secret Key
//!   through `OP_SECRET_KEY`). The session token goes to later calls as `OP_SESSION_<user>`.
//! * **Service account**: an `ops_…` token as `OP_SERVICE_ACCOUNT_TOKEN`.
//!
//! No secret is ever an `op` argument. The session token (with *stay unlocked*) and a service
//! token are kept in 0600 files under `<app data>/passwords/1password/`; `state.json` there
//! holds the mode and account, never a token. `op` uses its own configuration, so accounts
//! already added (by the person, or by Copper) are simply there.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use zeroize::Zeroizing;

use crate::bitwarden::{restrict, write_private, Counts, REFRESH_EVERY};
use crate::cli::{self, Call};
use crate::model::{AgentHint, CardItem, CardValues, Credential, CredentialId, IdentityItem, IdentityValues, Secret, Source};
use crate::{site, totp};

pub const DEFAULT_ADDRESS: &str = "my.1password.com";
const CATEGORIES: &str = "Login,Password,Credit Card,Identity";
const BATCH: usize = 25;

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Mode {
    App,
    Password,
    Service,
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum State {
    Missing,
    SignedOut,
    Locked,
    Unlocked,
}

/// An account `op` knows (`op account list`).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub url: String,
    pub email: String,
    pub user_id: String,
    pub account_id: String,
    pub shorthand: String,
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
pub struct VaultRef {
    pub id: String,
    pub name: String,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub state: State,
    pub cli: Option<String>,
    pub app_installed: bool,
    pub mode: Option<Mode>,
    pub account: Option<Account>,
    pub accounts: Vec<Account>,
    pub vaults: Vec<VaultRef>,
    /// Where new logins go (None: this account may create nothing, e.g. a read-only token).
    pub save_vault: Option<VaultRef>,
    pub counts: Counts,
    pub stay_unlocked: bool,
    pub loading: bool,
    pub signing_in: bool,
    pub error: Option<String>,
}

/// What `state.json` keeps between launches. Never a token.
#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct Kept {
    mode: Option<Mode>,
    account: Option<Account>,
    save_vault: Option<String>,
}

#[derive(Clone, Debug)]
struct Item {
    id: String,
    vault_id: String,
    vault_name: String,
    category: String,
    title: String,
    username: String,
    urls: Vec<String>,
    tags: Vec<String>,
    has_totp: bool,
    deny: bool,
}

impl Item {
    fn is_login(&self) -> bool {
        self.category == "LOGIN" || (self.category == "PASSWORD" && !self.urls.is_empty())
    }

    fn hint(&self) -> AgentHint {
        if self.deny {
            AgentHint::Deny
        } else if self.vault_name.trim().eq_ignore_ascii_case("agents") || self.tags.iter().any(|t| t.trim().eq_ignore_ascii_case("omega-agent") || t.trim().eq_ignore_ascii_case("copper-agent")) {
            AgentHint::Allow
        } else {
            AgentHint::None
        }
    }

    fn credential(&self) -> Credential {
        Credential {
            id: CredentialId::OnePassword(self.id.clone()),
            source: Source::OnePassword,
            host: site::primary_host(&self.urls, &self.title),
            user: self.username.clone(),
            name: self.title.clone(),
            sites: self.urls.clone(),
            has_totp: self.has_totp,
            used: None,
            folder: Some(self.vault_name.clone()).filter(|v| !v.is_empty()),
            agent_hint: self.hint(),
        }
    }
}

#[derive(Default)]
struct Cache {
    items: Vec<Item>,
    secrets: HashMap<String, Secret>,
    cards: HashMap<String, CardValues>,
    identities: HashMap<String, IdentityValues>,
    loaded: Option<Instant>,
}

pub struct OnePassword {
    dir: PathBuf,
    exe_override: Option<PathBuf>,
    app_override: Option<Option<PathBuf>>,
    mode: Mutex<Option<Mode>>,
    account: Mutex<Option<Account>>,
    session: Mutex<Option<Zeroizing<String>>>,
    service: Mutex<Option<Zeroizing<String>>>,
    unlocked: AtomicBool,
    cache: Mutex<Cache>,
    status: Mutex<Status>,
    save_vault: Mutex<Option<String>>,
    ops: tokio::sync::Mutex<()>,
    last_check: Mutex<Instant>,
    changed: Mutex<Option<Arc<dyn Fn() + Send + Sync>>>,
}

fn st(v: &Value, k: &str) -> String {
    match v.get(k) {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Number(n)) => n.to_string(),
        _ => String::new(),
    }
}

/// The name `op` gives a session token's variable: `OP_SESSION_<user id>`.
pub fn session_variable(user_id: &str) -> String {
    let cleaned: String = user_id.to_uppercase().chars().filter(|c| c.is_ascii_alphanumeric() || *c == '_').collect();
    format!("OP_SESSION_{cleaned}")
}

/// The sign-in address as op wants it: a bare host.
pub fn address(raw: &str) -> String {
    let h = site::host_of(raw);
    if h.is_empty() {
        DEFAULT_ADDRESS.into()
    } else {
        h
    }
}

/// What kind of trouble a line of `op` output is, in the words the card speaks.
pub fn explain(raw: &str, app_path: bool) -> String {
    let t = raw.to_lowercase();
    let integration = ["integrate with 1password cli", "connecting to desktop app", "app integration", "cannot connect to 1password app", "1password app is not running", "desktop app"];
    if integration.iter().any(|x| t.contains(x)) || (app_path && (t.contains("enter the password for") || t.contains("no accounts configured"))) {
        return "The 1Password app didn't answer — turn on 1Password › Settings › Developer › Integrate with 1Password CLI (and Touch ID unlock)".into();
    }
    if t.contains("dismissed") || t.contains("authorization denied") || t.contains("authorization timeout") {
        return "The 1Password approval was dismissed — try again".into();
    }
    if t.contains("session expired") || t.contains("invalid session") || t.contains("session token") {
        return "The 1Password session ended — unlock again".into();
    }
    if t.contains("service account token") || t.contains("invalid token") || t.contains("token is invalid") {
        return "That service account token wasn't accepted".into();
    }
    if t.contains("no account found") || t.contains("found no account") || t.contains("isn't known") || t.contains("no accounts configured") {
        return "1Password doesn't know that account on this computer — add it with its Secret Key".into();
    }
    if t.contains("not currently signed in") || t.contains("not signed in") || t.contains("no active session") || t.contains("authentication required") {
        return "1Password isn't signed in — unlock it".into();
    }
    if t.contains("incorrect") || t.contains("wrong password") || t.contains("invalid password") || t.contains("unauthorized") {
        return "That password isn't right".into();
    }
    if t.contains("network") || t.contains("connection") || t.contains("dial tcp") {
        return "Couldn't reach 1Password — check the network".into();
    }
    let line = strip(raw);
    if line.is_empty() {
        "1Password command failed".into()
    } else {
        line
    }
}

/// The line meant for people out of `op`'s stderr, with the `[ERROR] date time` stamp off.
pub fn strip(raw: &str) -> String {
    let lines: Vec<&str> = raw.lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with("Using configuration at")).collect();
    let line = lines.iter().rev().find(|l| l.contains("[ERROR]")).or(lines.last()).copied().unwrap_or("");
    let mut v = line.to_string();
    if let Some(i) = v.find("[ERROR]") {
        v = v[i + 7..].trim().to_string();
        let parts: Vec<&str> = v.splitn(3, ' ').collect();
        if parts.len() == 3 && parts[0].contains('/') && parts[1].contains(':') {
            v = parts[2].to_string();
        }
    }
    v.chars().take(240).collect()
}

/// Every JSON value in `op`'s output (an array, one object, or objects one after another).
pub fn objects(data: &[u8]) -> Vec<Value> {
    let mut out = Vec::new();
    for v in serde_json::Deserializer::from_slice(data).into_iter::<Value>() {
        match v {
            Ok(Value::Array(a)) => out.extend(a),
            Ok(v @ Value::Object(_)) => out.push(v),
            Ok(_) => {}
            Err(_) => break,
        }
    }
    out
}

fn summary(o: &Value) -> Option<Item> {
    let id = st(o, "id");
    if id.is_empty() {
        return None;
    }
    let category = st(o, "category").to_uppercase();
    let vault = o.get("vault").cloned().unwrap_or(Value::Null);
    let mut urls: Vec<(bool, String)> = o
        .get("urls")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|u| {
            let h = st(u, "href");
            (!h.is_empty()).then(|| (u.get("primary").and_then(Value::as_bool).unwrap_or(false), h))
        })
        .collect();
    urls.sort_by_key(|(p, _)| !*p);
    Some(Item {
        id,
        vault_id: st(&vault, "id"),
        vault_name: st(&vault, "name"),
        username: if category == "LOGIN" { st(o, "additional_information") } else { String::new() },
        category,
        title: st(o, "title"),
        urls: urls.into_iter().map(|(_, h)| h).collect(),
        tags: o.get("tags").and_then(Value::as_array).into_iter().flatten().filter_map(|t| t.as_str().map(str::to_string)).collect(),
        has_totp: false,
        deny: false,
    })
}

/// `op item get --reveal` JSON: the item with its username, OTP flag and deny field; its
/// secrets; its card or identity values.
fn detail(o: &Value) -> Option<(Item, Secret, Option<CardValues>, Option<IdentityValues>)> {
    let mut item = summary(o)?;
    let fields: Vec<Value> = o.get("fields").and_then(Value::as_array).cloned().unwrap_or_default();
    let mut secret = Secret::default();
    let mut by: HashMap<String, String> = HashMap::new();
    for f in &fields {
        let id = st(f, "id").to_lowercase();
        let ty = st(f, "type").to_uppercase();
        let purpose = st(f, "purpose").to_uppercase();
        let label = st(f, "label").trim().to_string();
        let value = st(f, "value");
        if !value.is_empty() {
            by.entry(id.clone()).or_insert_with(|| value.clone());
            by.entry(label.to_lowercase()).or_insert_with(|| value.clone());
        }
        if ty == "OTP" {
            item.has_totp = true;
            if secret.totp.is_none() && !value.is_empty() {
                secret.totp = Some(value);
            }
            continue;
        }
        if purpose == "USERNAME" {
            if !value.is_empty() {
                item.username = value;
            }
            continue;
        }
        if purpose == "PASSWORD" || (item.category == "PASSWORD" && id == "password") {
            if !value.is_empty() {
                secret.password = Some(value);
            }
            continue;
        }
        let l = label.to_lowercase();
        if (l == "omega-agent" || l == "copper-agent") && value.trim().eq_ignore_ascii_case("deny") {
            item.deny = true;
        }
        if ty == "CONCEALED" && !label.is_empty() {
            secret.hidden.insert(label, value);
        }
    }
    let get = |keys: &[&str]| keys.iter().find_map(|k| by.get(*k).cloned()).unwrap_or_default();
    let card = (item.category == "CREDIT_CARD").then(|| {
        let expiry = get(&["expiry"]);
        // "203104" (YYYYMM) or "04/2031"
        let (m, y) = if let Some((m, y)) = expiry.split_once('/') {
            (m.to_string(), y.to_string())
        } else if expiry.len() == 6 {
            (expiry[4..].to_string(), expiry[..4].to_string())
        } else {
            (String::new(), String::new())
        };
        CardValues { holder: get(&["cardholder"]), number: get(&["ccnum"]), brand: get(&["type"]), exp_month: m, exp_year: y, code: get(&["cvv"]) }
    });
    let identity = (item.category == "IDENTITY").then(|| {
        let mut v = IdentityValues::default();
        v.first_name = get(&["firstname"]);
        v.middle_name = get(&["initial"]);
        v.last_name = get(&["lastname"]);
        v.email = get(&["email"]);
        v.phone = get(&["defphone", "cellphone", "homephone"]);
        v.company = get(&["company"]);
        v.username = get(&["username"]);
        if let Some(a) = fields.iter().find(|f| st(f, "type").eq_ignore_ascii_case("ADDRESS") || st(f, "id") == "address") {
            let parts = a.get("address").or_else(|| a.get("value")).cloned().unwrap_or(Value::Null);
            if parts.is_object() {
                v.address1 = st(&parts, "street");
                v.city = st(&parts, "city");
                v.state = st(&parts, "state");
                v.postal_code = st(&parts, "zip");
                v.country = st(&parts, "country");
            } else {
                // "1 Infinite Loop, Cupertino, CA, 95014, us"
                let p: Vec<String> = st(a, "value").split(',').map(|x| x.trim().to_string()).collect();
                if p.len() >= 5 {
                    let n = p.len();
                    v.country = p[n - 1].clone();
                    v.postal_code = p[n - 2].clone();
                    v.state = p[n - 3].clone();
                    v.city = p[n - 4].clone();
                    v.address1 = p[..n - 4].join(", ");
                }
            }
        }
        v
    });
    Some((item, secret, card, identity))
}

impl OnePassword {
    /// `dir` is `<app data>/passwords/1password`; `exe` overrides where `op` is (tests), else
    /// `OMEGA_STAR_OP_PATH`, `~/.local/bin`, Homebrew, the login shell's PATH. `app`
    /// overrides where the 1Password app is (`Some(None)`: no app).
    pub fn new(dir: PathBuf, exe: Option<PathBuf>, app: Option<Option<PathBuf>>, stay_unlocked: bool) -> Arc<OnePassword> {
        let kept: Kept = std::fs::read(dir.join("state.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        let o = Arc::new(OnePassword {
            dir,
            exe_override: exe,
            app_override: app,
            mode: Mutex::new(kept.mode),
            account: Mutex::new(kept.account.clone()),
            session: Mutex::new(None),
            service: Mutex::new(None),
            unlocked: AtomicBool::new(false),
            cache: Mutex::new(Cache::default()),
            status: Mutex::new(Status {
                state: State::SignedOut,
                cli: None,
                app_installed: false,
                mode: kept.mode,
                account: kept.account,
                accounts: Vec::new(),
                vaults: Vec::new(),
                save_vault: None,
                counts: Counts::default(),
                stay_unlocked,
                loading: false,
                signing_in: false,
                error: None,
            }),
            save_vault: Mutex::new(kept.save_vault),
            ops: tokio::sync::Mutex::new(()),
            last_check: Mutex::new(Instant::now()),
            changed: Mutex::new(None),
        });
        let mut s = o.status.lock().unwrap();
        s.app_installed = o.app().is_some();
        s.cli = o.exe().map(|p| p.to_string_lossy().into_owned());
        if s.cli.is_none() {
            s.state = State::Missing;
        } else if s.mode.is_some() {
            s.state = State::Locked;
        }
        drop(s);
        o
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

    pub fn exe(&self) -> Option<PathBuf> {
        match &self.exe_override {
            Some(p) => Some(p.clone()),
            None => cli::locate("op", "OMEGA_STAR_OP_PATH"),
        }
    }

    /// The 1Password desktop app, whose own prompt approves the CLI.
    pub fn app(&self) -> Option<PathBuf> {
        if let Some(o) = &self.app_override {
            return o.clone();
        }
        if let Ok(raw) = std::env::var("OMEGA_STAR_OP_APP_PATH") {
            let raw = raw.trim();
            if raw == "none" {
                return None;
            }
            if !raw.is_empty() {
                return Path::new(raw).exists().then(|| PathBuf::from(raw));
            }
        }
        let home = std::env::var("HOME").unwrap_or_default();
        ["/Applications/1Password.app".to_string(), format!("{home}/Applications/1Password.app"), "/Applications/1Password 7.app".into(), "/usr/bin/1password".into(), "/opt/1Password/1password".into()]
            .into_iter()
            .map(PathBuf::from)
            .find(|p| p.exists())
    }

    pub fn status(&self) -> Status {
        self.status.lock().unwrap().clone()
    }

    pub fn is_unlocked(&self) -> bool {
        self.unlocked.load(Ordering::SeqCst)
    }

    fn remember(&self) {
        let kept = Kept { mode: *self.mode.lock().unwrap(), account: self.account.lock().unwrap().clone(), save_vault: self.save_vault.lock().unwrap().clone() };
        if std::fs::create_dir_all(&self.dir).is_ok() {
            restrict(&self.dir, 0o700);
            write_private(&self.dir.join("state.json"), &serde_json::to_vec_pretty(&kept).unwrap_or_default());
        }
        let mut s = self.status.lock().unwrap();
        s.mode = kept.mode;
        s.account = kept.account;
    }

    fn file(&self, name: &str) -> PathBuf {
        self.dir.join(name)
    }

    /// Run `op`. `auth` hands it this mode's credential: the session or service token through
    /// its environment, the account through `--account`.
    async fn run(&self, args: &[&str], stdin: Option<Zeroizing<Vec<u8>>>, extra: Vec<(&str, Zeroizing<String>)>, auth: bool, app_path: bool, timeout: Duration) -> Result<cli::Output, String> {
        let exe = self.exe().ok_or("The 1Password CLI isn't installed — brew install 1password-cli")?;
        let mut call = Call::new(args.iter().copied()).timeout(timeout).remove(&[
            "OP_SESSION*",
            "OP_SERVICE_ACCOUNT_TOKEN",
            "OP_ACCOUNT",
            "OP_SECRET_KEY",
            "OP_FORMAT",
            "OP_CONNECT_HOST",
            "OP_CONNECT_TOKEN",
            "OP_DEBUG",
            "OP_INCLUDE_ARCHIVE",
            "OP_BIOMETRIC_UNLOCK_ENABLED",
        ]);
        call = call.env("OP_FORMAT", "json").env("NO_COLOR", "1");
        if let Ok(c) = std::env::var("OMEGA_STAR_OP_CONFIG_DIR") {
            if !c.trim().is_empty() {
                call = call.env("OP_CONFIG_DIR", c.trim());
            }
        }
        for (k, v) in extra {
            call.env.push((k.to_string(), v));
        }
        if auth {
            let mode = *self.mode.lock().unwrap();
            let account = self.account.lock().unwrap().clone();
            match mode {
                Some(Mode::Password) => {
                    if let (Some(t), Some(a)) = (self.session.lock().unwrap().clone(), &account) {
                        call.env.push((session_variable(&a.user_id), t));
                    }
                    if let Some(a) = &account {
                        call.args.extend(["--account".into(), a.user_id.clone()]);
                    }
                }
                Some(Mode::App) => {
                    if let Some(a) = &account {
                        call.args.extend(["--account".into(), a.user_id.clone()]);
                    }
                }
                Some(Mode::Service) => {
                    if let Some(t) = self.service.lock().unwrap().clone() {
                        call.env.push(("OP_SERVICE_ACCOUNT_TOKEN".into(), t));
                    }
                }
                None => {}
            }
        }
        call.stdin = stdin;
        let out = cli::run(&exe, call).await.map_err(|e| match e {
            cli::CliError::Timeout => "1Password took too long to answer — try again".to_string(),
            e => format!("1Password: {e}"),
        })?;
        if !out.ok() {
            let msg = explain(&out.stderr, app_path);
            if auth && self.is_unlocked() && (msg.contains("session ended") || msg.contains("isn't signed in")) {
                self.expire();
            }
            return Err(msg);
        }
        Ok(out)
    }

    /// The accounts `op` knows, and whether the CLI and the app are here.
    pub async fn refresh_accounts(&self) {
        let cli = self.exe().map(|p| p.to_string_lossy().into_owned());
        {
            let mut s = self.status.lock().unwrap();
            s.cli = cli.clone();
            s.app_installed = self.app().is_some();
            if cli.is_none() {
                s.state = State::Missing;
                return;
            } else if s.state == State::Missing {
                s.state = State::SignedOut;
            }
        }
        if let Ok(out) = self.run(&["account", "list", "--format", "json"], None, vec![], false, false, Duration::from_secs(15)).await {
            let accounts: Vec<Account> = objects(&out.stdout)
                .iter()
                .filter_map(|o| {
                    let user_id = st(o, "user_uuid");
                    (!user_id.is_empty()).then(|| Account { url: st(o, "url"), email: st(o, "email"), user_id, account_id: st(o, "account_uuid"), shorthand: st(o, "shorthand") })
                })
                .collect();
            self.status.lock().unwrap().accounts = accounts;
        }
    }

    fn find_account(&self, filter: &str) -> Option<Account> {
        self.status.lock().unwrap().accounts.iter().find(|a| a.user_id == filter || a.shorthand == filter || a.email.eq_ignore_ascii_case(filter)).cloned()
    }

    fn default_filter(&self, chosen: Option<&str>) -> Option<String> {
        if let Some(c) = chosen.filter(|c| !c.is_empty()) {
            return Some(c.to_string());
        }
        if let Some(a) = self.account.lock().unwrap().as_ref() {
            return Some(a.user_id.clone());
        }
        let accounts = self.status.lock().unwrap().accounts.clone();
        (accounts.len() == 1).then(|| accounts[0].user_id.clone())
    }

    /// `op whoami` with this mode's credential.
    async fn confirm(&self) -> Result<(), String> {
        let out = self.run(&["whoami", "--format", "json"], None, vec![], true, false, Duration::from_secs(20)).await?;
        let o = objects(&out.stdout).into_iter().next().ok_or("1Password returned an unreadable account")?;
        let prev = self.account.lock().unwrap().clone();
        if *self.mode.lock().unwrap() == Some(Mode::Service) {
            let kind = st(&o, "user_type").to_uppercase();
            if !kind.is_empty() && !kind.contains("SERVICE") {
                return Err("That token isn't a service account's".into());
            }
        }
        *self.account.lock().unwrap() = Some(Account {
            url: Some(st(&o, "url")).filter(|x| !x.is_empty()).or_else(|| prev.as_ref().map(|a| a.url.clone())).unwrap_or_default(),
            email: st(&o, "email"),
            user_id: Some(st(&o, "user_uuid")).filter(|x| !x.is_empty()).or_else(|| prev.as_ref().map(|a| a.user_id.clone())).unwrap_or_default(),
            account_id: st(&o, "account_uuid"),
            shorthand: prev.map(|a| a.shorthand).unwrap_or_default(),
        });
        Ok(())
    }

    async fn signing<F, Fut>(&self, work: F) -> Result<(), String>
    where
        F: FnOnce() -> Fut,
        Fut: std::future::Future<Output = Result<(), String>>,
    {
        let Ok(_op) = self.ops.try_lock() else { return Err("A 1Password sign-in is already running".into()) };
        {
            let mut s = self.status.lock().unwrap();
            s.signing_in = true;
            s.error = None;
        }
        self.notify();
        let r = work().await;
        {
            let mut s = self.status.lock().unwrap();
            s.signing_in = false;
            s.error = r.as_ref().err().cloned();
        }
        if r.is_ok() {
            self.opened().await;
        }
        self.notify();
        r
    }

    /// Through the 1Password app: `op signin` asks the app; nothing secret passes through here.
    pub async fn unlock_with_app(&self, chosen: Option<&str>) -> Result<(), String> {
        self.refresh_accounts().await;
        self.signing(|| async {
            let filter = self.default_filter(chosen);
            let mut args = vec!["signin"];
            if let Some(f) = &filter {
                args.extend(["--account", f.as_str()]);
            }
            // Two minutes: a person is finding their finger.
            self.run(&args, None, vec![], false, true, Duration::from_secs(120)).await?;
            let previous = (*self.mode.lock().unwrap(), self.account.lock().unwrap().clone());
            *self.mode.lock().unwrap() = Some(Mode::App);
            *self.session.lock().unwrap() = None;
            *self.service.lock().unwrap() = None;
            if let Some(f) = &filter {
                if let Some(a) = self.find_account(f) {
                    *self.account.lock().unwrap() = Some(a);
                }
            }
            if let Err(e) = self.confirm().await {
                *self.mode.lock().unwrap() = previous.0;
                *self.account.lock().unwrap() = previous.1;
                return Err(e);
            }
            self.remember();
            Ok(())
        })
        .await
    }

    /// An account `op` already knows, with its password on stdin. With the app integration on,
    /// `op` asks the app instead and returns no token: then it is the app path after all.
    pub async fn sign_in(&self, password: &str, chosen: Option<&str>) -> Result<(), String> {
        if password.is_empty() {
            return Err("Enter the account password".into());
        }
        self.refresh_accounts().await;
        self.signing(|| async {
            let filter = self.default_filter(chosen).ok_or("Choose a 1Password account first")?;
            let out = self
                .run(&["signin", "--raw", "--account", &filter], Some(Zeroizing::new(format!("{password}\n").into_bytes())), vec![], false, false, Duration::from_secs(60))
                .await
                .map_err(|e| cli::scrub(&e, &[password]))?;
            self.adopt(token(&out.text()), &filter).await
        })
        .await
    }

    /// A new account on this computer: address, email, Secret Key (through `OP_SECRET_KEY`) and
    /// password (stdin). `op` keeps the account in its own config afterwards.
    pub async fn add_account(&self, address_raw: &str, email: &str, secret_key: &str, password: &str) -> Result<(), String> {
        let host = address(address_raw);
        let (who, key) = (email.trim().to_string(), secret_key.trim().to_string());
        if who.is_empty() || key.is_empty() || password.is_empty() {
            return Err("Email, Secret Key and password are all needed".into());
        }
        self.signing(|| async {
            let out = self
                .run(
                    &["account", "add", "--address", &host, "--email", &who, "--signin", "--raw"],
                    Some(Zeroizing::new(format!("{password}\n").into_bytes())),
                    vec![("OP_SECRET_KEY", Zeroizing::new(key.clone()))],
                    false,
                    false,
                    Duration::from_secs(90),
                )
                .await
                .map_err(|e| cli::scrub(&e, &[password, &key]))?;
            self.refresh_accounts().await;
            let accounts = self.status.lock().unwrap().accounts.clone();
            let added = accounts
                .iter()
                .find(|a| a.email.eq_ignore_ascii_case(&who) && site::host_of(&a.url) == host)
                .or_else(|| accounts.iter().find(|a| a.email.eq_ignore_ascii_case(&who)))
                .cloned()
                .ok_or("1Password added the account but didn't list it")?;
            self.adopt(token(&out.text()), &added.user_id).await
        })
        .await
    }

    /// A service account token (`ops_…`): read-only unless the account may create items in a vault.
    pub async fn connect_service(&self, raw: &str) -> Result<(), String> {
        let t = raw.trim().to_string();
        if !t.starts_with("ops_") || t.len() <= 10 {
            return Err("A service account token starts with ops_".into());
        }
        self.signing(|| async {
            let previous = (*self.mode.lock().unwrap(), self.account.lock().unwrap().clone(), self.service.lock().unwrap().clone());
            *self.mode.lock().unwrap() = Some(Mode::Service);
            *self.service.lock().unwrap() = Some(Zeroizing::new(t.clone()));
            *self.session.lock().unwrap() = None;
            *self.account.lock().unwrap() = None;
            if let Err(e) = self.confirm().await {
                *self.mode.lock().unwrap() = previous.0;
                *self.account.lock().unwrap() = previous.1;
                *self.service.lock().unwrap() = previous.2;
                return Err(e);
            }
            if std::fs::create_dir_all(&self.dir).is_ok() {
                restrict(&self.dir, 0o700);
                write_private(&self.file("service-account"), t.as_bytes());
            }
            self.remember();
            Ok(())
        })
        .await
    }

    async fn adopt(&self, token: Zeroizing<String>, filter: &str) -> Result<(), String> {
        let previous = (*self.mode.lock().unwrap(), self.account.lock().unwrap().clone(), self.session.lock().unwrap().clone());
        *self.account.lock().unwrap() = Some(self.find_account(filter).unwrap_or(Account { url: String::new(), email: String::new(), user_id: filter.into(), account_id: String::new(), shorthand: String::new() }));
        *self.service.lock().unwrap() = None;
        if token.is_empty() {
            *self.mode.lock().unwrap() = Some(Mode::App);
            *self.session.lock().unwrap() = None;
        } else {
            *self.mode.lock().unwrap() = Some(Mode::Password);
            *self.session.lock().unwrap() = Some(token);
        }
        if let Err(e) = self.confirm().await {
            *self.mode.lock().unwrap() = previous.0;
            *self.account.lock().unwrap() = previous.1;
            *self.session.lock().unwrap() = previous.2;
            return Err(e);
        }
        self.persist_session();
        self.remember();
        Ok(())
    }

    fn persist_session(&self) {
        let keep = self.status.lock().unwrap().stay_unlocked;
        match (keep, self.session.lock().unwrap().clone()) {
            (true, Some(t)) => {
                if std::fs::create_dir_all(&self.dir).is_ok() {
                    restrict(&self.dir, 0o700);
                    write_private(&self.file("session"), t.as_bytes());
                }
            }
            _ => {
                let _ = std::fs::remove_file(self.file("session"));
            }
        }
    }

    pub fn set_stay_unlocked(&self, on: bool) {
        self.status.lock().unwrap().stay_unlocked = on;
        self.persist_session();
    }

    /// Unlock the way this computer was connected (the app, the password, the token).
    pub async fn unlock(&self, password: Option<&str>) -> Result<(), String> {
        let mode = *self.mode.lock().unwrap();
        match mode {
            Some(Mode::Password) => {
                let account = self.account.lock().unwrap().as_ref().map(|a| a.user_id.clone());
                self.sign_in(password.unwrap_or(""), account.as_deref()).await
            }
            Some(Mode::Service) => {
                let t = self.service.lock().unwrap().clone().or_else(|| std::fs::read_to_string(self.file("service-account")).ok().map(Zeroizing::new));
                let t = t.ok_or("The service account token is gone — connect it again")?;
                self.connect_service(&t).await
            }
            _ => self.unlock_with_app(None).await,
        }
    }

    /// At launch: the accounts, and the way back in without asking (the kept session, a
    /// service token, or the app's own authorisation).
    pub async fn start(&self) {
        self.refresh_accounts().await;
        if self.exe().is_none() {
            self.notify();
            return;
        }
        let mode = *self.mode.lock().unwrap();
        let ok = match mode {
            Some(Mode::Password) if self.status.lock().unwrap().stay_unlocked => match std::fs::read_to_string(self.file("session")) {
                Ok(t) if !t.trim().is_empty() => {
                    *self.session.lock().unwrap() = Some(Zeroizing::new(t.trim().to_string()));
                    self.confirm().await.is_ok()
                }
                _ => false,
            },
            Some(Mode::Service) => match std::fs::read_to_string(self.file("service-account")) {
                Ok(t) if !t.trim().is_empty() => {
                    *self.service.lock().unwrap() = Some(Zeroizing::new(t.trim().to_string()));
                    self.confirm().await.is_ok()
                }
                _ => false,
            },
            // The app: ask op whether the app still approves it (it may show its sheet only
            // when needed; a refusal just leaves it locked).
            Some(Mode::App) => self.confirm().await.is_ok(),
            _ => false,
        };
        if ok {
            self.opened().await;
        } else {
            *self.session.lock().unwrap() = None;
        }
        self.notify();
    }

    async fn opened(&self) {
        self.unlocked.store(true, Ordering::SeqCst);
        *self.last_check.lock().unwrap() = Instant::now();
        self.status.lock().unwrap().state = State::Unlocked;
        if let Err(e) = self.load().await {
            self.status.lock().unwrap().error = Some(e);
        }
    }

    /// The session ended under us: lock cleanly and say so.
    fn expire(&self) {
        self.wipe();
        let mut s = self.status.lock().unwrap();
        s.state = State::Locked;
        s.error = Some("The 1Password session ended — unlock again".into());
    }

    fn wipe(&self) {
        self.unlocked.store(false, Ordering::SeqCst);
        *self.session.lock().unwrap() = None;
        *self.cache.lock().unwrap() = Cache::default();
        let mut s = self.status.lock().unwrap();
        s.counts = Counts::default();
        s.vaults.clear();
        s.save_vault = None;
    }

    /// Lock: forget the session (and its file) and every cached value.
    pub async fn lock(&self) {
        let mode = *self.mode.lock().unwrap();
        if mode == Some(Mode::Password) {
            let _ = self.run(&["signout"], None, vec![], true, false, Duration::from_secs(15)).await;
        }
        self.wipe();
        let _ = std::fs::remove_file(self.file("session"));
        self.status.lock().unwrap().state = if mode.is_some() { State::Locked } else { State::SignedOut };
        self.notify();
    }

    /// Sign out: also forget the token, the account and the mode.
    pub async fn sign_out(&self) {
        self.lock().await;
        *self.service.lock().unwrap() = None;
        *self.mode.lock().unwrap() = None;
        *self.account.lock().unwrap() = None;
        let _ = std::fs::remove_file(self.file("service-account"));
        let _ = std::fs::remove_file(self.file("state.json"));
        let mut s = self.status.lock().unwrap();
        s.mode = None;
        s.account = None;
        s.state = if s.cli.is_some() { State::SignedOut } else { State::Missing };
        drop(s);
        self.notify();
    }

    pub async fn sync(&self) -> Result<(), String> {
        if !self.is_unlocked() {
            return Err("1Password is locked".into());
        }
        let r = self.load().await;
        self.notify();
        r
    }

    /// Every minute or so: a light `op whoami` every four minutes in password mode (op ends a
    /// password session after 30 idle minutes), and the five-minute refresh.
    pub async fn tick(&self) {
        if !self.is_unlocked() {
            return;
        }
        let since = self.last_check.lock().unwrap().elapsed();
        if *self.mode.lock().unwrap() == Some(Mode::Password) && since >= Duration::from_secs(240) {
            *self.last_check.lock().unwrap() = Instant::now();
            if self.confirm().await.is_err() {
                self.expire();
                self.notify();
                return;
            }
        }
        let stale = self.cache.lock().unwrap().loaded.map_or(true, |t| t.elapsed() >= REFRESH_EVERY);
        if stale {
            let _ = self.load().await;
            self.notify();
        }
    }

    /// The vaults and items, then each item's details and secrets in batches through
    /// `op item get - --reveal` (specifiers on stdin).
    async fn load(&self) -> Result<(), String> {
        self.status.lock().unwrap().loading = true;
        self.notify();
        let r = self.load_inner().await;
        self.status.lock().unwrap().loading = false;
        r
    }

    async fn load_inner(&self) -> Result<(), String> {
        let vaults = self.run(&["vault", "list", "--format", "json"], None, vec![], true, false, Duration::from_secs(30)).await?;
        let vaults: Vec<VaultRef> = objects(&vaults.stdout).iter().filter_map(|v| Some(VaultRef { id: v.get("id")?.as_str()?.into(), name: st(v, "name") })).collect();
        let writable: Option<Vec<String>> = self
            .run(&["vault", "list", "--permission", "create_items", "--format", "json"], None, vec![], true, false, Duration::from_secs(20))
            .await
            .ok()
            .map(|o| objects(&o.stdout).iter().filter_map(|v| v.get("id")?.as_str().map(str::to_string)).collect());
        let list = self.run(&["item", "list", "--categories", CATEGORIES, "--format", "json"], None, vec![], true, false, Duration::from_secs(60)).await?;
        let summaries: Vec<Item> = objects(&list.stdout).iter().filter_map(summary).collect();
        let mut items = Vec::new();
        let mut secrets = HashMap::new();
        let mut cards = HashMap::new();
        let mut identities = HashMap::new();
        for batch in summaries.chunks(BATCH) {
            let spec: Vec<Value> = batch.iter().map(|i| json!({ "id": i.id, "vault": { "id": i.vault_id } })).collect();
            let input = Zeroizing::new(serde_json::to_vec(&spec).unwrap_or_default());
            let got = self.run(&["item", "get", "-", "--reveal", "--format", "json"], Some(input), vec![], true, false, Duration::from_secs(90)).await;
            let details: HashMap<String, Value> = match got {
                Ok(o) => objects(&o.stdout).into_iter().map(|v| (st(&v, "id"), v)).collect(),
                Err(_) => HashMap::new(),
            };
            for s in batch {
                match details.get(&s.id).and_then(detail) {
                    Some((item, secret, card, identity)) => {
                        if let Some(c) = card {
                            cards.insert(item.id.clone(), c);
                        }
                        if let Some(i) = identity {
                            identities.insert(item.id.clone(), i);
                        }
                        secrets.insert(item.id.clone(), secret);
                        items.push(item);
                    }
                    None => items.push(s.clone()),
                }
            }
        }
        let pool: Vec<VaultRef> = match &writable {
            Some(ids) => vaults.iter().filter(|v| ids.contains(&v.id)).cloned().collect(),
            None => vaults.clone(),
        };
        let chosen = self.save_vault.lock().unwrap().clone();
        let save = chosen
            .and_then(|id| pool.iter().find(|v| v.id == id).cloned())
            .or_else(|| ["Private", "Personal", "Employee"].iter().find_map(|n| pool.iter().find(|v| v.name.eq_ignore_ascii_case(n)).cloned()))
            .or_else(|| pool.first().cloned());
        if !self.is_unlocked() {
            return Ok(());
        }
        let counts = Counts { logins: items.iter().filter(|i| i.is_login()).count(), cards: cards.len(), identities: identities.len() };
        *self.cache.lock().unwrap() = Cache { items, secrets, cards, identities, loaded: Some(Instant::now()) };
        let mut s = self.status.lock().unwrap();
        s.vaults = vaults;
        s.save_vault = save;
        s.counts = counts;
        Ok(())
    }

    /// Where new logins go (a vault this account may create items in).
    pub fn set_save_vault(&self, id: &str) -> Result<(), String> {
        let v = self.status.lock().unwrap().vaults.iter().find(|v| v.id == id).cloned().ok_or("No such 1Password vault")?;
        *self.save_vault.lock().unwrap() = Some(v.id.clone());
        self.status.lock().unwrap().save_vault = Some(v);
        self.remember();
        Ok(())
    }

    pub fn can_save(&self) -> bool {
        self.is_unlocked() && self.status.lock().unwrap().save_vault.is_some()
    }

    pub fn credentials(&self) -> Vec<Credential> {
        if !self.is_unlocked() {
            return Vec::new();
        }
        self.cache.lock().unwrap().items.iter().filter(|i| i.is_login()).map(Item::credential).collect()
    }

    pub fn matching(&self, host: &str) -> Vec<Credential> {
        if !self.is_unlocked() {
            return Vec::new();
        }
        self.cache.lock().unwrap().items.iter().filter(|i| i.is_login() && i.urls.iter().any(|u| site::uri_matches(u, None, host))).map(Item::credential).collect()
    }

    pub fn cards(&self) -> Vec<CardItem> {
        let c = self.cache.lock().unwrap();
        c.items
            .iter()
            .filter(|i| i.category == "CREDIT_CARD")
            .map(|i| {
                let v = c.cards.get(&i.id);
                let digits: String = v.map(|v| v.number.chars().filter(char::is_ascii_digit).collect()).unwrap_or_default();
                CardItem {
                    id: CredentialId::OnePassword(i.id.clone()),
                    source: Source::OnePassword,
                    name: i.title.clone(),
                    brand: v.map(|v| v.brand.clone()).filter(|b| !b.is_empty()),
                    last4: (digits.len() >= 4).then(|| digits[digits.len() - 4..].to_string()),
                    expires: v.filter(|v| !v.exp_month.is_empty()).map(|v| format!("{}/{}", v.exp_month, v.exp_year)),
                    agent_hint: i.hint(),
                }
            })
            .collect()
    }

    pub fn identities(&self) -> Vec<IdentityItem> {
        let c = self.cache.lock().unwrap();
        c.items
            .iter()
            .filter(|i| i.category == "IDENTITY")
            .map(|i| {
                let v = c.identities.get(&i.id);
                let summary = v.map(|v| [v.city.as_str(), v.country.as_str()].iter().filter(|x| !x.is_empty()).cloned().collect::<Vec<_>>().join(", ")).unwrap_or_default();
                IdentityItem { id: CredentialId::OnePassword(i.id.clone()), source: Source::OnePassword, name: i.title.clone(), summary, agent_hint: i.hint() }
            })
            .collect()
    }

    pub fn card_values(&self, id: &str) -> Option<CardValues> {
        self.cache.lock().unwrap().cards.get(id).cloned()
    }

    pub fn identity_values(&self, id: &str) -> Option<IdentityValues> {
        self.cache.lock().unwrap().identities.get(id).cloned()
    }

    fn vault_of(&self, id: &str) -> String {
        self.cache.lock().unwrap().items.iter().find(|i| i.id == id).map(|i| i.vault_id.clone()).unwrap_or_default()
    }

    /// A pick that arrives before its batch: read that one item now.
    async fn ensure_detail(&self, id: &str) -> Result<(), String> {
        if self.cache.lock().unwrap().secrets.contains_key(id) {
            return Ok(());
        }
        let vault = self.vault_of(id);
        let mut args = vec!["item", "get", id, "--reveal", "--format", "json"];
        if !vault.is_empty() {
            args.extend(["--vault", vault.as_str()]);
        }
        let out = self.run(&args, None, vec![], true, false, Duration::from_secs(30)).await?;
        let o = objects(&out.stdout).into_iter().next().ok_or("1Password returned an unreadable item")?;
        let (item, secret, _, _) = detail(&o).ok_or("1Password returned an unreadable item")?;
        let mut c = self.cache.lock().unwrap();
        c.secrets.insert(item.id.clone(), secret);
        if let Some(slot) = c.items.iter_mut().find(|i| i.id == item.id) {
            *slot = item;
        }
        Ok(())
    }

    pub async fn password(&self, id: &str) -> Result<Zeroizing<String>, String> {
        if !self.is_unlocked() {
            return Err("1Password is locked".into());
        }
        self.ensure_detail(id).await?;
        self.cache.lock().unwrap().secrets.get(id).and_then(|s| s.password.clone()).map(Zeroizing::new).ok_or_else(|| "That 1Password item has no password".into())
    }

    pub async fn totp(&self, id: &str) -> Result<Zeroizing<String>, String> {
        if !self.is_unlocked() {
            return Err("1Password is locked".into());
        }
        self.ensure_detail(id).await?;
        let seed = self.cache.lock().unwrap().secrets.get(id).and_then(|s| s.totp.clone()).map(Zeroizing::new);
        if let Some(code) = seed.as_deref().and_then(|s| totp::now(s)) {
            return Ok(code);
        }
        let vault = self.vault_of(id);
        let mut args = vec!["item", "get", id, "--otp"];
        if !vault.is_empty() {
            args.extend(["--vault", vault.as_str()]);
        }
        let out = self.run(&args, None, vec![], true, false, Duration::from_secs(30)).await?;
        let code = Zeroizing::new(out.text().trim().trim_matches('"').to_string());
        if code.is_empty() {
            return Err("That 1Password item has no one-time code".into());
        }
        Ok(code)
    }

    /// A new password on an existing login (`op item edit ID`, the item JSON on stdin).
    pub async fn update_password(&self, id: &str, password: &str) -> Result<(), String> {
        if !self.is_unlocked() {
            return Err("1Password is locked".into());
        }
        let vault = self.vault_of(id);
        let mut args = vec!["item", "get", id, "--reveal", "--format", "json"];
        if !vault.is_empty() {
            args.extend(["--vault", vault.as_str()]);
        }
        let out = self.run(&args, None, vec![], true, false, Duration::from_secs(30)).await?;
        let mut o = objects(&out.stdout).into_iter().next().ok_or("1Password returned an unreadable item")?;
        let mut set = false;
        if let Some(fields) = o.get_mut("fields").and_then(Value::as_array_mut) {
            for f in fields.iter_mut() {
                if st(f, "purpose").eq_ignore_ascii_case("PASSWORD") {
                    f["value"] = Value::String(password.to_string());
                    set = true;
                }
            }
        }
        if !set {
            return Err("That 1Password item has no password field".into());
        }
        let input = Zeroizing::new(serde_json::to_vec(&o).unwrap_or_default());
        let mut args = vec!["item", "edit", id, "--format", "json"];
        if !vault.is_empty() {
            args.extend(["--vault", vault.as_str()]);
        }
        self.run(&args, Some(input), vec![], true, false, Duration::from_secs(30)).await?;
        self.cache.lock().unwrap().secrets.remove(id);
        let _ = self.ensure_detail(id).await;
        self.notify();
        Ok(())
    }

    /// A new login in the save vault (`op item create`, the item JSON on stdin).
    pub async fn create(&self, host: &str, user: &str, password: &str) -> Result<String, String> {
        let vault = self.status.lock().unwrap().save_vault.clone().ok_or("This 1Password account can't create items")?;
        let item = json!({
            "title": host,
            "category": "LOGIN",
            "fields": [
                { "id": "username", "type": "STRING", "purpose": "USERNAME", "label": "username", "value": user },
                { "id": "password", "type": "CONCEALED", "purpose": "PASSWORD", "label": "password", "value": password },
            ],
            "urls": [{ "href": format!("https://{host}"), "primary": true }],
        });
        let input = Zeroizing::new(serde_json::to_vec(&item).unwrap_or_default());
        let out = self.run(&["item", "create", "--vault", &vault.id, "--format", "json"], Some(input), vec![], true, false, Duration::from_secs(30)).await?;
        let created = objects(&out.stdout).into_iter().next().ok_or("1Password didn't say what it created")?;
        let id = st(&created, "id");
        if id.is_empty() {
            return Err("1Password didn't say what it created".into());
        }
        let _ = self.load().await;
        self.notify();
        Ok(id)
    }
}

/// The token from `op signin --raw` (or `export OP_SESSION_x="…"` without --raw).
fn token(text: &str) -> Zeroizing<String> {
    let t = text.trim();
    if let (Some(a), Some(b)) = (t.find('"'), t.rfind('"')) {
        if a < b {
            return Zeroizing::new(t[a + 1..b].to_string());
        }
    }
    Zeroizing::new(t.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn op_json_into_items() {
        let row = json!({"id": "i1", "title": "Example", "category": "LOGIN", "additional_information": "me@x.com",
            "vault": {"id": "v1", "name": "Agents"}, "urls": [{"href": "https://other.example.org"}, {"href": "https://example.com", "primary": true}], "tags": []});
        let s = summary(&row).unwrap();
        assert_eq!(s.urls[0], "https://example.com", "primary first");
        assert_eq!(s.credential().agent_hint, AgentHint::Allow);
        let mut full = row.clone();
        full["fields"] = json!([
            {"id": "username", "type": "STRING", "purpose": "USERNAME", "label": "username", "value": "me@x.com"},
            {"id": "password", "type": "CONCEALED", "purpose": "PASSWORD", "label": "password", "value": "pw-1"},
            {"id": "otp", "type": "OTP", "label": "one-time password", "value": "otpauth://totp/x?secret=JBSWY3DPEHPK3PXP"},
            {"id": "x", "type": "STRING", "label": "copper-agent", "value": "deny"},
            {"id": "y", "type": "CONCEALED", "label": "PIN", "value": "1234"}
        ]);
        let (item, secret, _, _) = detail(&full).unwrap();
        assert!(item.has_totp);
        assert_eq!(item.hint(), AgentHint::Deny);
        assert_eq!(secret.password.as_deref(), Some("pw-1"));
        assert_eq!(secret.hidden.get("PIN").map(String::as_str), Some("1234"));
        let shown = serde_json::to_string(&item.credential()).unwrap();
        assert!(!shown.contains("pw-1") && !shown.contains("JBSWY3") && !shown.contains("1234"));

        let card = json!({"id": "c1", "title": "Visa", "category": "CREDIT_CARD", "vault": {"id": "v1", "name": "Private"},
            "fields": [{"id": "ccnum", "value": "4111111111111234"}, {"id": "expiry", "value": "203104"}, {"id": "cvv", "value": "123"}, {"id": "cardholder", "value": "A B"}]});
        let (_, _, c, _) = detail(&card).unwrap();
        let c = c.unwrap();
        assert_eq!((c.exp_month.as_str(), c.exp_year.as_str(), c.code.as_str()), ("04", "2031", "123"));
        let id = json!({"id": "d1", "title": "Home", "category": "IDENTITY", "vault": {"id": "v1", "name": "Private"},
            "fields": [{"id": "firstname", "value": "A"}, {"id": "address", "type": "ADDRESS", "value": {"street": "1 Main", "city": "Austin", "state": "TX", "zip": "78701", "country": "us"}}]});
        let (_, _, _, i) = detail(&id).unwrap();
        assert_eq!(i.unwrap().city, "Austin");
    }

    #[test]
    fn op_output_and_errors() {
        assert_eq!(objects(b"{\"id\":\"a\"}\n{\"id\":\"b\"}\n").len(), 2);
        assert_eq!(objects(b"[{\"id\":\"a\"},{\"id\":\"b\"}]").len(), 2);
        assert_eq!(strip("[ERROR] 2026/10/06 11:39:59 You are not currently signed in."), "You are not currently signed in.");
        assert!(explain("[ERROR] 2026/10/06 11:39:59 You are not currently signed in.", false).contains("isn't signed in"));
        assert!(explain("connecting to desktop app: timeout", true).contains("Integrate with 1Password CLI"));
        assert_eq!(session_variable("abc-DEF1"), "OP_SESSION_ABCDEF1");
        assert_eq!(token("export OP_SESSION_X=\"tok123\"").as_str(), "tok123");
        assert_eq!(token("tok123\n").as_str(), "tok123");
        assert_eq!(address("https://team.1password.com/"), "team.1password.com");
        assert_eq!(address(""), DEFAULT_ADDRESS);
    }
}
