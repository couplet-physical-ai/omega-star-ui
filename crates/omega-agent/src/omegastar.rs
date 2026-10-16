//! Omegastar's model and Jev keys: `GET {server}/api/v1/intelligence` with the SSO sign-in's
//! token, kept in memory and in `cloud-intelligence.json` (0600). Never logged, never shown.

use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::sync::Notify;

use crate::intelligence::{CloudProvided, Intel};
use crate::{AgentHost, now_iso};

/// The SSO sign-in's key; a pasted `omegastarKey` never asks for model keys.
pub const TOKEN_SECRET: &str = "omegastarToken";
pub const PATH: &str = "/api/v1/intelligence";
pub const INTERVAL: Duration = Duration::from_secs(30 * 60);
/// The least time between asks a missing key causes, and the wait after a failure.
pub const RETRY: Duration = Duration::from_secs(60);
pub const REQUEST_TIMEOUT: Duration = Duration::from_secs(15);
pub const CACHE_FILE: &str = "cloud-intelligence.json";
/// Copper Cloud's device identity from before Omegastar; nothing reads it any more.
const LEGACY_DEVICE_FILE: &str = "cloud-device.json";
/// The window event carrying [`KeysStatus`].
pub const EVENT: &str = "intelligence";

/// What Settings › Intelligence shows: what is provided and when, never a key.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KeysStatus {
    pub signed_in: bool,
    pub host: Option<String>,
    pub provides: Vec<&'static str>,
    pub updated_at: Option<String>,
    pub fetched_at: Option<String>,
    /// never · cached · ok · ok (nothing provided) · signed out · `<code> (<status>)` · offline (…)
    pub outcome: String,
    pub max_turns: Option<u32>,
}

/// The cache file: the keys and the person they were given to.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Cached {
    #[serde(default)]
    person_id: String,
    #[serde(flatten)]
    provided: CloudProvided,
}

/// Who asks: the server, the token and the person signed in.
struct Who {
    base: String,
    host: String,
    token: String,
    person: String,
}

type Hook = Arc<dyn Fn() + Send + Sync>;
type Refused = Arc<dyn Fn(&str) + Send + Sync>;

#[derive(Default)]
struct KeysState {
    outcome: String,
    last_asked: Option<Instant>,
    /// Which sign-in the keys in hand belong to (a hash of the server and the token).
    seen: Option<u64>,
    /// The last ask failed in a way worth retrying soon.
    transient: bool,
}

pub struct OmegastarKeys {
    pub intel: Arc<Intel>,
    host: Arc<dyn AgentHost>,
    dir: PathBuf,
    http: reqwest::Client,
    direct_http: reqwest::Client,
    state: Mutex<KeysState>,
    retry: Mutex<Duration>,
    wake: Notify,
    changed: Mutex<Option<Hook>>,
    refused: Mutex<Option<Refused>>,
}

fn http_client(direct: bool) -> reqwest::Client {
    let mut client = reqwest::Client::builder()
        .user_agent(crate::USER_AGENT)
        .connect_timeout(REQUEST_TIMEOUT)
        .redirect(reqwest::redirect::Policy::none());
    if direct {
        client = client.no_proxy();
    }
    client
        .build()
        .expect("Omegastar HTTP client configuration is valid")
}

fn loopback(url: &url::Url) -> bool {
    match url.host() {
        Some(url::Host::Domain("localhost")) => true,
        Some(url::Host::Ipv4(ip)) => ip.is_loopback(),
        Some(url::Host::Ipv6(ip)) => ip.is_loopback(),
        _ => false,
    }
}

fn credential_origin(url: &url::Url) -> bool {
    let origin_only = url.username().is_empty()
        && url.password().is_none()
        && url.query().is_none()
        && url.fragment().is_none()
        && url.host().is_some();
    origin_only && (url.scheme() == "https" || (url.scheme() == "http" && loopback(url)))
}

fn intelligence_url(base: &str) -> Option<url::Url> {
    let url = url::Url::parse(base).ok()?;
    if !credential_origin(&url) {
        return None;
    }
    url::Url::parse(&format!("{}{PATH}", url.as_str().trim_end_matches('/'))).ok()
}

fn host_of(base: &str) -> String {
    url::Url::parse(base)
        .ok()
        .and_then(|u| u.host_str().map(|h| u.port().map_or(h.to_string(), |p| format!("{h}:{p}"))))
        .unwrap_or_default()
}

/// The server's error code (`{"error":{"code"}}`), or `none` when it sent none.
fn error_code(body: &[u8]) -> String {
    let v: Value = serde_json::from_slice(body).unwrap_or(Value::Null);
    let code = v.pointer("/error/code").or_else(|| v.get("error")).and_then(Value::as_str);
    code.filter(|c| !c.is_empty()).unwrap_or("none").to_string()
}

/// A transport failure in words (never the request, which carries the token in a header).
fn explain(e: &reqwest::Error) -> &'static str {
    if e.is_timeout() {
        return "Omegastar didn't answer in time";
    }
    if e.is_connect() {
        return "can't reach Omegastar";
    }
    "the request failed"
}

impl OmegastarKeys {
    pub fn new(intel: Arc<Intel>, host: Arc<dyn AgentHost>, dir: &Path) -> Arc<OmegastarKeys> {
        let me = Arc::new(OmegastarKeys {
            intel,
            host,
            dir: dir.to_path_buf(),
            http: http_client(false),
            direct_http: http_client(true),
            state: Mutex::new(KeysState { outcome: "never".into(), ..KeysState::default() }),
            retry: Mutex::new(RETRY),
            wake: Notify::new(),
            changed: Mutex::new(None),
            refused: Mutex::new(None),
        });
        me.load_cache();
        let weak = Arc::downgrade(&me);
        me.intel.on_missing(move || {
            if let Some(k) = weak.upgrade() {
                k.nudge();
            }
        });
        me
    }

    /// The cache is only good for the server and person signed in now.
    fn load_cache(&self) {
        let _ = std::fs::remove_file(self.dir.join(LEGACY_DEVICE_FILE));
        let who = self.who().filter(|w| intelligence_url(&w.base).is_some());
        self.state.lock().unwrap().seen = self.fingerprint();
        let cached = self.read_cache();
        let fits = |c: &Cached, w: &Who| c.provided.host.as_deref() == Some(w.host.as_str()) && c.person_id == w.person;
        match (cached, who) {
            (Some(c), Some(w)) if fits(&c, &w) => {
                self.intel.set_provided(Some(c.provided));
                self.state.lock().unwrap().outcome = "cached".into();
            }
            _ => self.remove_cache(),
        }
    }

    fn who(&self) -> Option<Who> {
        let token = self.intel.secrets.get(TOKEN_SECRET).map(|t| t.trim().to_string()).filter(|t| !t.is_empty())?;
        let os = self.intel.settings.settings().omegastar;
        let base = os.url.trim().trim_end_matches('/').to_string();
        let person = os.account.map(|a| a.person_id).unwrap_or_default();
        Some(Who { host: host_of(&base), base, token, person })
    }

    fn fingerprint(&self) -> Option<u64> {
        let who = self.who()?;
        let mut h = DefaultHasher::new();
        (who.base.to_ascii_lowercase(), who.token).hash(&mut h);
        Some(h.finish())
    }

    /// Called after every settings change: a sign-in, sign-out or new server asks again at once.
    pub fn follow(&self) {
        let now = self.fingerprint();
        {
            let mut st = self.state.lock().unwrap();
            if st.seen == now {
                return;
            }
            st.seen = now;
            st.last_asked = None;
        }
        let outcome = if now.is_some() { "never" } else { "signed out" };
        self.settle(outcome.into(), None, false);
        self.wake.notify_one();
    }

    /// A call found a key missing: ask again, at most once a minute.
    pub fn nudge(&self) {
        let gap = *self.retry.lock().unwrap();
        let recent = self.state.lock().unwrap().last_asked.is_some_and(|t| t.elapsed() < gap);
        if !recent && self.who().is_some() {
            self.wake.notify_one();
        }
    }

    /// The least gap between asks (tests shorten it).
    pub fn set_retry(&self, gap: Duration) {
        *self.retry.lock().unwrap() = gap;
    }

    /// Runs after each ask that changed what is provided (the pane redraws its setup state).
    pub fn on_change(&self, f: impl Fn() + Send + Sync + 'static) {
        *self.changed.lock().unwrap() = Some(Arc::new(f));
    }

    /// Runs with the token Omegastar answered 401 to: the app signs out if it is still the one.
    pub fn on_refused(&self, f: impl Fn(&str) + Send + Sync + 'static) {
        *self.refused.lock().unwrap() = Some(Arc::new(f));
    }

    /// `GET /api/v1/intelligence` once. A network failure or 5xx keeps what was known.
    pub async fn refresh(&self) -> Option<CloudProvided> {
        let Some(who) = self.who() else {
            self.settle("signed out".into(), None, false);
            return None;
        };
        let Some(url) = intelligence_url(&who.base) else {
            self.settle("refused insecure Omegastar URL".into(), None, false);
            return None;
        };
        let asked_as = self.fingerprint();
        self.state.lock().unwrap().last_asked = Some(Instant::now());
        let http = if url.scheme() == "http" { &self.direct_http } else { &self.http };
        let sent = http
            .get(url)
            .bearer_auth(&who.token)
            .header("Accept", "application/json")
            .timeout(REQUEST_TIMEOUT)
            .send()
            .await;
        let (status, body) = match sent {
            Ok(r) => (r.status().as_u16(), r.bytes().await.unwrap_or_default()),
            Err(e) => return self.keep(format!("offline ({})", explain(&e))),
        };
        if self.fingerprint() != asked_as {
            // Signed out or in as someone else while this was on its way.
            return self.intel.provided();
        }
        self.answered(&who, status, &body)
    }

    fn answered(&self, who: &Who, status: u16, body: &[u8]) -> Option<CloudProvided> {
        match status {
            200 => self.provided(who, body),
            401 => {
                self.settle("signed out (401)".into(), None, false);
                let hook = self.refused.lock().unwrap().clone();
                if let Some(f) = hook {
                    f(&who.token);
                }
                None
            }
            403 | 404 | 503 => {
                self.settle(format!("{} ({status})", error_code(body)), None, false);
                None
            }
            n => self.keep(format!("error ({n})")),
        }
    }

    fn provided(&self, who: &Who, body: &[u8]) -> Option<CloudProvided> {
        let mut p = CloudProvided::parse(body).unwrap_or_default();
        p.host = Some(who.host.clone());
        p.fetched_at = Some(now_iso());
        if p.is_empty() {
            self.settle("ok (nothing provided)".into(), None, false);
            return None;
        }
        // The account lands in settings just after the token; by now it is there.
        let person = self.who().map_or(who.person.clone(), |w| w.person);
        self.write_cache(&Cached { person_id: person, provided: p.clone() });
        self.settle("ok".into(), Some(p.clone()), false);
        Some(p)
    }

    /// A failure that keeps what is in hand.
    fn keep(&self, outcome: String) -> Option<CloudProvided> {
        let kept = self.intel.provided();
        self.settle(outcome, kept.clone(), true);
        kept
    }

    fn settle(&self, outcome: String, provided: Option<CloudProvided>, transient: bool) {
        if provided.is_none() {
            self.remove_cache();
        }
        let moved = self.intel.provided() != provided;
        self.intel.set_provided(provided);
        {
            let mut st = self.state.lock().unwrap();
            st.outcome = outcome;
            st.transient = transient;
        }
        self.host.emit(EVENT, serde_json::to_value(self.status()).unwrap_or(Value::Null));
        let hook = self.changed.lock().unwrap().clone();
        if let (true, Some(f)) = (moved, hook) {
            f();
        }
    }

    /// Ask now, then every 30 minutes; sooner after a failure, at once when woken.
    pub fn start(self: &Arc<Self>) {
        let me = self.clone();
        tokio::spawn(async move {
            loop {
                if me.who().is_some() {
                    me.refresh().await;
                }
                let _ = tokio::time::timeout(me.next_wait(), me.wake.notified()).await;
            }
        });
    }

    fn next_wait(&self) -> Duration {
        let retry = self.state.lock().unwrap().transient && self.intel.provided().is_none();
        if retry { *self.retry.lock().unwrap() } else { INTERVAL }
    }

    pub fn status(&self) -> KeysStatus {
        let provided = self.intel.provided();
        let st = self.state.lock().unwrap();
        KeysStatus {
            signed_in: st.seen.is_some(),
            host: provided.as_ref().and_then(|p| p.host.clone()),
            provides: provided.as_ref().map(|p| p.provides()).unwrap_or_default(),
            updated_at: provided.as_ref().and_then(|p| p.updated_at.clone()),
            fetched_at: provided.as_ref().and_then(|p| p.fetched_at.clone()),
            outcome: st.outcome.clone(),
            max_turns: provided.as_ref().and_then(|p| p.max_turns),
        }
    }

    fn read_cache(&self) -> Option<Cached> {
        serde_json::from_slice(&std::fs::read(self.dir.join(CACHE_FILE)).ok()?).ok()
    }

    fn write_cache(&self, c: &Cached) {
        let path = self.dir.join(CACHE_FILE);
        let tmp = self.dir.join(format!("{CACHE_FILE}.tmp"));
        let _ = std::fs::create_dir_all(&self.dir);
        let Ok(data) = serde_json::to_vec(c) else { return };
        if write_private(&tmp, &data).is_ok() {
            let _ = std::fs::rename(&tmp, &path);
        }
    }

    fn remove_cache(&self) {
        let _ = std::fs::remove_file(self.dir.join(CACHE_FILE));
    }
}

/// Written readable by this user only (0600 on Unix) before any byte lands.
fn write_private(path: &Path, data: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    let _ = std::fs::remove_file(path);
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    options.open(path)?.write_all(data)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn words_for_answers() {
        assert_eq!(error_code(br#"{"error":{"code":"exowatt_only","message":"m","hint":"h"}}"#), "exowatt_only");
        assert_eq!(error_code(br#"{"error":"sso_not_configured"}"#), "sso_not_configured");
        assert_eq!(error_code(b"<html>"), "none");
        assert_eq!(host_of("https://omegastar.exowatt.com"), "omegastar.exowatt.com");
        assert_eq!(host_of("http://127.0.0.1:8080"), "127.0.0.1:8080");
        let c = Cached {
            person_id: "p1".into(),
            provided: CloudProvided { router_key: Some("sk".into()), ..Default::default() },
        };
        let v = serde_json::to_value(&c).unwrap();
        assert_eq!((v["personId"].as_str(), v["routerKey"].as_str()), (Some("p1"), Some("sk")));
    }
}

#[cfg(test)]
mod origin_tests {
    use super::*;

    #[test]
    fn credential_origins_require_tls_except_loopback() {
        for origin in [
            "https://service.example",
            "https://service.example:18444",
            "http://localhost:8080",
            "http://127.0.0.1:8080",
            "http://[::1]:8080",
        ] {
            assert!(intelligence_url(origin).is_some(), "expected a protected origin or isolated loopback");
        }
        for origin in [
            "http://service.example",
            "http://0.0.0.0",
            "http://127.0.0.1.example",
            "http://localhost.example",
            "ftp://service.example",
            "https://user@service.example",
            "https://service.example?next=other",
            "https://service.example#fragment",
            "invalid",
        ] {
            assert!(intelligence_url(origin).is_none(), "unsafe credential origin was accepted");
        }
    }

    #[test]
    fn credential_endpoint_preserves_a_configured_prefix() {
        let url = intelligence_url("https://service.example/omegastar/").unwrap();
        assert_eq!(url.path(), "/omegastar/api/v1/intelligence");
        assert!(url.query().is_none() && url.fragment().is_none());
    }
}
