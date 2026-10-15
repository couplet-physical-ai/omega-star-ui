//! Copper Cloud (copper-linux `crates/copper-cloud`): pair with a `copper-cloud://HOST:PORT/#p=cp_…&fp=HEX`
//! code, pin the instance's certificate by its SHA-256 fingerprint (the system trust store is
//! never consulted), keep the session and instance key in the keychain, and ask
//! `GET /v1/intelligence` for model keys at launch and every 30 minutes.
//!
//! What the cloud provides is kept in memory ([`Intel::provided`]) and in
//! `cloud-intelligence.json` (0600) so an offline launch still works; it is never written
//! into settings. Unlinking deletes it. Never log a key or a token.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::crypto::CryptoProvider;
use rustls::pki_types::{CertificateDer, ServerName, UnixTime};
use rustls::{CertificateError, ClientConfig, DigitallySignedStruct, SignatureScheme};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::intelligence::{CloudProvided, Intel};
use crate::settings::{CloudAccount, CloudPart};
use crate::{now_iso, AgentHost};

pub const GATE_HEADER: &str = "X-Copper-Instance";
pub const INTERVAL: Duration = Duration::from_secs(30 * 60);
pub const REQUEST_TIMEOUT: Duration = Duration::from_secs(15);
pub const CACHE_FILE: &str = "cloud-intelligence.json";
pub const DEVICE_FILE: &str = "cloud-device.json";

// MARK: - the code

/// Where an instance is: `https://host[:port]`, or `http://` for loopback only.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Endpoint {
    pub https: bool,
    pub host: String,
    pub port: Option<u16>,
}

impl Endpoint {
    pub fn base(&self) -> String {
        format!("{}://{}", if self.https { "https" } else { "http" }, self.host_text())
    }
    pub fn host_text(&self) -> String {
        let shown = if self.host.contains(':') { format!("[{}]", self.host) } else { self.host.clone() };
        match self.port {
            Some(p) => format!("{shown}:{p}"),
            None => shown,
        }
    }
    pub fn url(&self, path: &str) -> String {
        format!("{}/{}", self.base(), path.trim_start_matches('/'))
    }
    pub fn from_base(base: &str) -> Option<Endpoint> {
        endpoint(base, None).map(|(e, _)| e)
    }
}

/// A pairing code: where the instance is and the one-time credential. Never kept on disk.
#[derive(Clone, PartialEq, Eq)]
pub struct PairingCode {
    pub endpoint: Endpoint,
    /// `cp_…`, single use, ten minutes.
    pub code: String,
    /// SHA-256 of the server's leaf certificate (DER), lowercase hex. `None` only for loopback `http://`.
    pub fingerprint: Option<String>,
}

impl std::fmt::Debug for PairingCode {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("PairingCode").field("endpoint", &self.endpoint.base()).field("code", &"<redacted>").field("fingerprint", &self.fingerprint).finish()
    }
}

fn is_loopback_host(host: &str) -> bool {
    matches!(host.to_ascii_lowercase().as_str(), "127.0.0.1" | "localhost" | "::1")
}

/// `AB:CD:…` or plain hex, any case, spaces ignored → 64 lowercase hex.
pub fn normalize_fingerprint(raw: &str) -> Option<String> {
    let hex: String = raw.chars().filter(|c| *c != ':' && !c.is_whitespace()).map(|c| c.to_ascii_lowercase()).collect();
    (hex.len() == 64 && hex.bytes().all(|b| b.is_ascii_hexdigit())).then_some(hex)
}

/// A fingerprint in pairs, `ab:cd:…`, for comparing by eye.
pub fn pairs(hex: &str) -> String {
    hex.as_bytes().chunks(2).map(|c| String::from_utf8_lossy(c).into_owned()).collect::<Vec<_>>().join(":")
}

fn split_host_port(authority: &str) -> Option<(String, Option<u16>)> {
    let port = |text: &str| -> Option<Option<u16>> {
        if text.is_empty() {
            return Some(None);
        }
        match text.parse::<u16>() {
            Ok(0) | Err(_) => None,
            Ok(p) => Some(Some(p)),
        }
    };
    if let Some(rest) = authority.strip_prefix('[') {
        let (host, after) = rest.split_once(']')?;
        let p = match after.strip_prefix(':') {
            Some(text) => port(text)?,
            None if after.is_empty() => None,
            None => return None,
        };
        return Some((host.to_string(), p));
    }
    match authority.matches(':').count() {
        0 => Some((authority.to_string(), None)),
        1 => {
            let (host, text) = authority.split_once(':')?;
            Some((host.to_string(), port(text)?))
        }
        _ => Some((authority.to_string(), None)),
    }
}

/// The address and pin: `https://host[:port]` (or loopback `http://`, never pinned) and the
/// fingerprint as lowercase hex. `None` when either is unusable.
pub fn endpoint(address: &str, fingerprint: Option<&str>) -> Option<(Endpoint, Option<String>)> {
    let mut address = address.trim().to_string();
    if address.is_empty() {
        return None;
    }
    if !address.contains("://") {
        address = format!("https://{address}");
    }
    let (scheme, rest) = address.split_once("://")?;
    let https = match scheme.to_ascii_lowercase().as_str() {
        "https" => true,
        "http" => false,
        _ => return None,
    };
    let authority = rest.split(['/', '?', '#']).next().unwrap_or_default();
    let authority = authority.rsplit_once('@').map_or(authority, |(_, a)| a);
    let (host, port) = split_host_port(authority)?;
    if host.is_empty() || url::Host::parse(&if host.contains(':') { format!("[{host}]") } else { host.clone() }).is_err() {
        return None;
    }
    if !https && !is_loopback_host(&host) {
        return None;
    }
    let mut pin = None;
    if let Some(fp) = fingerprint.filter(|f| !f.trim().is_empty()) {
        pin = Some(normalize_fingerprint(fp)?);
    }
    Some((Endpoint { https, host, port }, if https { pin } else { None }))
}

fn percent_decode(text: &str) -> Option<String> {
    if !text.contains('%') {
        return Some(text.to_string());
    }
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = text.get(i + 1..i + 3)?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// `copper-cloud://HOST:PORT/#p=cp_…&fp=HEX` → a pairing code. Spaces and line breaks a paste
/// picked up are ignored; colons in the fingerprint are allowed; a bad fingerprint is refused
/// rather than dropped. `http://` (or `tls=off`) is only accepted for a loopback host.
pub fn parse_pairing_code(text: &str) -> Result<PairingCode, String> {
    let raw: String = text.chars().filter(|c| !c.is_whitespace()).collect();
    let (head, fragment) = raw.split_once('#').ok_or("That isn't a pairing code — paste the whole copper-cloud://… text")?;
    let mut fields: Vec<(String, String)> = Vec::new();
    for pair in fragment.split('&').filter(|p| !p.is_empty()) {
        let Some((k, v)) = pair.split_once('=') else { continue };
        let value = percent_decode(v).unwrap_or_else(|| v.to_string());
        let key = k.to_lowercase();
        fields.retain(|(name, _)| *name != key);
        fields.push((key, value));
    }
    let field = |name: &str| fields.iter().find(|(k, _)| k == name).map(|(_, v)| v.as_str());
    let plain = matches!(field("tls").map(str::to_lowercase).as_deref(), Some("off" | "none" | "plain" | "http"));
    let mut address = head.to_string();
    if address.len() >= 15 && address[..15].eq_ignore_ascii_case("copper-cloud://") {
        address = format!("{}{}", if plain { "http://" } else { "https://" }, &address[15..]);
    }
    if field("k").or_else(|| field("key")).is_some_and(|k| !k.is_empty()) {
        return Err("That's a link code (#k=), not a pairing code — mint a pairing code in a signed-in Copper (Settings › Cloud › Pair another device)".into());
    }
    let code = field("p").or_else(|| field("pair")).filter(|c| !c.is_empty()).ok_or("That isn't a pairing code — paste the whole copper-cloud://… text")?;
    if code.chars().any(|c| c.is_whitespace() || c == '/' || c == '?') {
        return Err("That pairing code has characters it can't have".into());
    }
    let (endpoint, pin) = endpoint(&address, field("fp")).ok_or("The code's address or fingerprint isn't usable (a fingerprint is 64 hex characters; http:// only for localhost)")?;
    if endpoint.https && pin.is_none() {
        return Err("This code has no fingerprint to pin the instance's certificate by, and Omega Star never falls back to the system's trust. Ask for a code with fp=.".into());
    }
    Ok(PairingCode { endpoint, code: code.to_string(), fingerprint: pin })
}

// MARK: - trust

/// SHA-256 of a certificate's DER, lowercase hex.
pub fn fingerprint(der: &[u8]) -> String {
    let digest = ring::digest::digest(&ring::digest::SHA256, der);
    digest.as_ref().iter().map(|b| format!("{b:02x}")).collect()
}

#[derive(Debug, Default)]
struct TrustState {
    seen: Option<String>,
    mismatch_at: Option<Instant>,
}

/// The verifier: trusts exactly the pin, remembers what it was shown.
#[derive(Debug)]
pub struct PinVerifier {
    pin: Option<String>,
    state: Arc<Mutex<TrustState>>,
    provider: Arc<CryptoProvider>,
}

impl ServerCertVerifier for PinVerifier {
    fn verify_server_cert(&self, end_entity: &CertificateDer<'_>, _: &[CertificateDer<'_>], _: &ServerName<'_>, _: &[u8], _: UnixTime) -> Result<ServerCertVerified, rustls::Error> {
        let shown = fingerprint(end_entity.as_ref());
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        state.seen = Some(shown.clone());
        match &self.pin {
            Some(pin) if *pin == shown => Ok(ServerCertVerified::assertion()),
            Some(_) => {
                state.mismatch_at = Some(Instant::now());
                Err(rustls::Error::InvalidCertificate(CertificateError::ApplicationVerificationFailure))
            }
            None => Err(rustls::Error::InvalidCertificate(CertificateError::UnknownIssuer)),
        }
    }
    fn verify_tls12_signature(&self, message: &[u8], cert: &CertificateDer<'_>, dss: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls12_signature(message, cert, dss, &self.provider.signature_verification_algorithms)
    }
    fn verify_tls13_signature(&self, message: &[u8], cert: &CertificateDer<'_>, dss: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls13_signature(message, cert, dss, &self.provider.signature_verification_algorithms)
    }
    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.provider.signature_verification_algorithms.supported_schemes()
    }
}

/// One pin and an HTTP client that trusts only it.
#[derive(Clone)]
pub struct Trust {
    pin: Option<String>,
    state: Arc<Mutex<TrustState>>,
    config: Arc<ClientConfig>,
}

impl Trust {
    pub fn new(pin: Option<&str>) -> Trust {
        let pin = pin.map(str::to_ascii_lowercase);
        let state = Arc::new(Mutex::new(TrustState::default()));
        let provider = Arc::new(rustls::crypto::ring::default_provider());
        let verifier = Arc::new(PinVerifier { pin: pin.clone(), state: state.clone(), provider: provider.clone() });
        let mut config = ClientConfig::builder_with_provider(provider)
            .with_safe_default_protocol_versions()
            .expect("ring supports the default protocol versions")
            .dangerous()
            .with_custom_certificate_verifier(verifier)
            .with_no_client_auth();
        config.alpn_protocols = vec![b"http/1.1".to_vec()];
        Trust { pin, state, config: Arc::new(config) }
    }

    pub fn pin(&self) -> Option<&str> {
        self.pin.as_deref()
    }

    pub fn seen(&self) -> Option<String> {
        self.state.lock().ok().and_then(|s| s.seen.clone())
    }

    pub fn mismatched(&self) -> bool {
        self.state.lock().ok().and_then(|s| s.mismatch_at).is_some_and(|at| at.elapsed() < Duration::from_secs(30))
    }

    /// No proxy, no cookies, a 15 s connect limit.
    pub fn http_client(&self) -> reqwest::Client {
        reqwest::Client::builder()
            .use_preconfigured_tls((*self.config).clone())
            .no_proxy()
            .user_agent(crate::USER_AGENT)
            .connect_timeout(Duration::from_secs(15))
            .build()
            .expect("a reqwest client with a rustls configuration")
    }

    /// A transport error in words; a pin mismatch wins over whatever the error says.
    pub fn explain(&self, error: &reqwest::Error) -> String {
        if self.mismatched() {
            return "The server's certificate doesn't match the code's fingerprint — refused".into();
        }
        if error.is_timeout() {
            return "The server didn't answer in time".into();
        }
        if error.is_connect() {
            let text = error.to_string().to_lowercase();
            if text.contains("refused") {
                return "Nothing is listening there".into();
            }
            if text.contains("dns") || text.contains("lookup") {
                return "No such host".into();
            }
            if text.contains("certificate") || text.contains("tls") {
                return format!("The server's certificate isn't trusted ({error})");
            }
        }
        error.to_string()
    }
}

// MARK: - the client

#[derive(Debug, Deserialize)]
struct MeUser {
    id: String,
    email: String,
    #[serde(default)]
    display_name: Option<String>,
}

#[derive(Debug, Deserialize)]
struct Signed {
    token: String,
    user: MeUser,
    #[serde(default)]
    gate_key: Option<String>,
}

/// What Settings › Cloud shows (never a key).
#[derive(Clone, Debug, Default, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudStatus {
    pub linked: bool,
    pub host: Option<String>,
    pub fingerprint: Option<String>,
    pub account: Option<CloudAccount>,
    pub provides: Vec<&'static str>,
    pub fetched_at: Option<String>,
    /// never · ok · ok (nothing provided) · none (404) · offline · error (500) · not linked
    pub outcome: String,
    pub max_turns: Option<u32>,
}

struct CloudState {
    last_asked: Option<Instant>,
    outcome: String,
}

pub struct Cloud {
    pub intel: Arc<Intel>,
    pub host: Arc<dyn AgentHost>,
    dir: PathBuf,
    state: Mutex<CloudState>,
}

impl Cloud {
    pub fn new(intel: Arc<Intel>, host: Arc<dyn AgentHost>, dir: &Path) -> Arc<Cloud> {
        let me = Arc::new(Cloud { intel, host, dir: dir.to_path_buf(), state: Mutex::new(CloudState { last_asked: None, outcome: "never".into() }) });
        // The cache is only good for the link and account that fetched it.
        if let Some(cached) = me.read_cache() {
            let link = me.intel.settings.settings().cloud;
            if link.url.is_some() && cached.host == link.url.as_ref().and_then(|u| Endpoint::from_base(u)).map(|e| e.host_text()) {
                me.intel.set_provided(Some(cached));
                me.state.lock().unwrap().outcome = "cached".into();
            } else {
                me.remove_cache();
            }
        }
        me
    }

    fn link(&self) -> Option<(Endpoint, Trust, String, String)> {
        let cloud = self.intel.settings.settings().cloud;
        let url = cloud.url?;
        let endpoint = Endpoint::from_base(&url)?;
        let key = self.intel.secrets.get("cloudInstanceKey")?;
        let token = self.intel.secrets.get("cloudSession")?;
        Some((endpoint, Trust::new(cloud.fingerprint.as_deref()), key, token))
    }

    pub fn is_linked(&self) -> bool {
        self.link().is_some()
    }

    fn device(&self) -> Value {
        let path = self.dir.join(DEVICE_FILE);
        let id = std::fs::read_to_string(&path).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()).and_then(|v| v.get("id").and_then(Value::as_str).map(str::to_string)).unwrap_or_else(|| {
            let id = uuid::Uuid::new_v4().to_string();
            let _ = std::fs::create_dir_all(&self.dir);
            let _ = std::fs::write(&path, json!({ "id": id }).to_string());
            id
        });
        let name = std::env::var("HOSTNAME").ok().or_else(|| std::env::var("COMPUTERNAME").ok()).filter(|h| !h.is_empty()).map(|h| format!("Omega Star on {h}")).unwrap_or_else(|| "Omega Star".into());
        json!({ "id": id.to_ascii_lowercase(), "name": name })
    }

    /// Link and sign in with a pairing code, in one step: `/healthz` through the code's pin,
    /// then `POST /v1/auth/pair` without the gate header (the code is the credential). The
    /// session, the instance key, the address, the pin and the account are kept together.
    pub async fn pair(&self, text: &str) -> Result<CloudPart, String> {
        let code = parse_pairing_code(text)?;
        let trust = Trust::new(code.fingerprint.as_deref());
        let http = trust.http_client();
        let health = http.get(code.endpoint.url("healthz")).timeout(REQUEST_TIMEOUT).send().await.map_err(|e| trust.explain(&e))?;
        if health.status().as_u16() != 200 {
            return Err("The server answered, but not as a Copper Cloud instance".into());
        }
        let resp = http
            .post(code.endpoint.url("v1/auth/pair"))
            .header("Accept", "application/json")
            .json(&json!({ "code": code.code, "device": self.device() }))
            .timeout(REQUEST_TIMEOUT)
            .send()
            .await
            .map_err(|e| trust.explain(&e))?;
        let status = resp.status().as_u16();
        let body = resp.bytes().await.unwrap_or_default();
        if !(200..300).contains(&status) {
            let server: Value = serde_json::from_slice(&body).unwrap_or(Value::Null);
            let code_text = server.get("error").and_then(Value::as_str).unwrap_or("");
            let message = server.get("message").and_then(Value::as_str).unwrap_or("");
            return Err(match (status, code_text) {
                (410, _) | (_, "expired") => "This pairing code has expired or was already used — mint a new one".into(),
                (404, _) | (401, "instance_key") => "This instance doesn't take pairing codes yet — update copper-cloud".into(),
                (403, _) => "The instance refused to pair this device — ask its admin".into(),
                _ if !message.is_empty() => format!("Pairing failed ({status}): {message}"),
                _ => format!("Pairing failed ({status})"),
            });
        }
        let answer: Signed = serde_json::from_slice(&body).map_err(|e| format!("The server's pairing answer couldn't be read: {e}"))?;
        let key = answer.gate_key.unwrap_or_default().trim().to_string();
        if key.is_empty() || key.chars().any(char::is_whitespace) {
            return Err("The server paired this device but sent no instance credential".into());
        }
        self.intel.secrets.set("cloudSession", Some(&answer.token))?;
        self.intel.secrets.set("cloudInstanceKey", Some(&key))?;
        let part = CloudPart {
            url: Some(code.endpoint.base()),
            fingerprint: code.fingerprint.clone(),
            account: Some(CloudAccount { email: answer.user.email.clone(), name: answer.user.display_name.clone().unwrap_or_else(|| answer.user.email.clone()) }),
        };
        let _ = answer.user.id;
        self.intel.settings.set_cloud(part.clone());
        self.remove_cache();
        self.intel.set_provided(None);
        tracing::info!(host = %code.endpoint.host_text(), "paired with Copper Cloud");
        self.refresh().await;
        Ok(part)
    }

    /// Sign out, forget the instance. The server is told if it can be reached; nothing waits for it.
    pub async fn unlink(&self) -> CloudPart {
        if let Some((endpoint, trust, key, token)) = self.link() {
            let http = trust.http_client();
            let _ = tokio::time::timeout(Duration::from_secs(5), http.post(endpoint.url("v1/auth/logout")).header(GATE_HEADER, &key).bearer_auth(&token).send()).await;
        }
        let _ = self.intel.secrets.set("cloudSession", None);
        let _ = self.intel.secrets.set("cloudInstanceKey", None);
        let part = CloudPart::default();
        self.intel.settings.set_cloud(part.clone());
        self.intel.set_provided(None);
        self.remove_cache();
        self.state.lock().unwrap().outcome = "never".into();
        part
    }

    /// `GET /v1/intelligence` once. A 404 (a cloud from before this route), 401 or 403 means
    /// the cloud provides nothing; a network failure keeps what was known.
    pub async fn refresh(&self) -> Option<CloudProvided> {
        let Some((endpoint, trust, key, token)) = self.link() else {
            self.state.lock().unwrap().outcome = "not linked".into();
            return None;
        };
        self.state.lock().unwrap().last_asked = Some(Instant::now());
        let http = trust.http_client();
        let resp = http.get(endpoint.url("v1/intelligence")).header(GATE_HEADER, &key).header("Accept", "application/json").bearer_auth(&token).timeout(REQUEST_TIMEOUT).send().await;
        let out = match resp {
            Ok(r) => {
                let status = r.status().as_u16();
                let body = r.bytes().await.unwrap_or_default();
                match status {
                    200 => {
                        let mut p = CloudProvided::parse(&body).unwrap_or_default();
                        p.host = Some(endpoint.host_text());
                        p.fetched_at = Some(now_iso());
                        if p.is_empty() {
                            self.state.lock().unwrap().outcome = "ok (nothing provided)".into();
                            self.remove_cache();
                            None
                        } else {
                            self.state.lock().unwrap().outcome = "ok".into();
                            self.write_cache(&p);
                            Some(p)
                        }
                    }
                    404 | 401 | 403 => {
                        self.state.lock().unwrap().outcome = format!("none ({status})");
                        self.remove_cache();
                        None
                    }
                    n => {
                        self.state.lock().unwrap().outcome = format!("error ({n})");
                        return self.intel.provided();
                    }
                }
            }
            Err(e) => {
                self.state.lock().unwrap().outcome = format!("offline ({})", trust.explain(&e));
                return self.intel.provided();
            }
        };
        self.intel.set_provided(out.clone());
        self.host.emit("cloud", serde_json::to_value(self.status()).unwrap_or(Value::Null));
        out
    }

    /// Ask now and every 30 minutes. Call once, inside a tokio runtime.
    pub fn start(self: &Arc<Self>) {
        let me = self.clone();
        tokio::spawn(async move {
            me.refresh().await;
            let mut tick = tokio::time::interval(INTERVAL);
            tick.tick().await;
            loop {
                tick.tick().await;
                me.refresh().await;
            }
        });
    }

    /// Settings opened: ask again unless asked within a minute.
    pub async fn settings_opened(&self) {
        if self.state.lock().unwrap().last_asked.is_some_and(|t| t.elapsed() < Duration::from_secs(60)) {
            return;
        }
        self.refresh().await;
    }

    pub fn status(&self) -> CloudStatus {
        let cloud = self.intel.settings.settings().cloud;
        let provided = self.intel.provided();
        CloudStatus {
            linked: self.is_linked(),
            host: cloud.url.as_deref().and_then(Endpoint::from_base).map(|e| e.host_text()),
            fingerprint: cloud.fingerprint.as_deref().map(pairs),
            account: cloud.account,
            provides: provided.as_ref().map(|p| p.provides()).unwrap_or_default(),
            fetched_at: provided.as_ref().and_then(|p| p.fetched_at.clone()),
            outcome: self.state.lock().unwrap().outcome.clone(),
            max_turns: provided.as_ref().and_then(|p| p.max_turns),
        }
    }

    fn read_cache(&self) -> Option<CloudProvided> {
        serde_json::from_slice(&std::fs::read(self.dir.join(CACHE_FILE)).ok()?).ok()
    }

    fn write_cache(&self, p: &CloudProvided) {
        let path = self.dir.join(CACHE_FILE);
        let tmp = self.dir.join(format!("{CACHE_FILE}.tmp"));
        let _ = std::fs::create_dir_all(&self.dir);
        if let Ok(data) = serde_json::to_vec(p) {
            if std::fs::write(&tmp, data).is_ok() {
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    let _ = std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o600));
                }
                let _ = std::fs::rename(&tmp, &path);
            }
        }
    }

    fn remove_cache(&self) {
        let _ = std::fs::remove_file(self.dir.join(CACHE_FILE));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const FP: &str = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

    #[test]
    fn parses_pairing_codes() {
        let c = parse_pairing_code(&format!(" copper-cloud://cloud.example.com:8443/#p=cp_abc-DEF_123&fp={} \n", FP.to_uppercase())).unwrap();
        assert_eq!(c.endpoint.base(), "https://cloud.example.com:8443");
        assert_eq!(c.code, "cp_abc-DEF_123");
        assert_eq!(c.fingerprint.as_deref(), Some(FP));
        let paired = pairs(FP);
        let c = parse_pairing_code(&format!("copper-cloud://[::1]/#p=cp_x&fp={paired}")).unwrap();
        assert_eq!(c.endpoint.host_text(), "[::1]");
        assert_eq!(c.fingerprint.as_deref(), Some(FP));
        // Loopback over http is accepted and never pinned; elsewhere it is refused.
        let c = parse_pairing_code("http://127.0.0.1:9999/#p=cp_x").unwrap();
        assert!(!c.endpoint.https && c.fingerprint.is_none());
        assert!(parse_pairing_code("http://cloud.example.com/#p=cp_x").is_err());
        // No fingerprint, a link code, a bad fingerprint, no code at all.
        assert!(parse_pairing_code("copper-cloud://cloud.example.com/#p=cp_x").unwrap_err().contains("fingerprint"));
        assert!(parse_pairing_code(&format!("copper-cloud://cloud.example.com/#k=key&fp={FP}")).unwrap_err().contains("link code"));
        assert!(parse_pairing_code("copper-cloud://cloud.example.com/#p=cp_x&fp=12").is_err());
        assert!(parse_pairing_code("hello").is_err());
        assert!(parse_pairing_code(&format!("copper-cloud://cloud.example.com:0/#p=cp_x&fp={FP}")).is_err());
        assert!(!format!("{:?}", c).contains("cp_x"));
    }

    #[test]
    fn fingerprint_is_lowercase_sha256_and_the_verifier_pins() {
        assert_eq!(fingerprint(b"abc"), FP);
        let der = CertificateDer::from(b"not really a certificate".to_vec());
        let fp = fingerprint(der.as_ref());
        let name = ServerName::try_from("example.com").unwrap();
        let now = UnixTime::now();
        let good = Trust::new(Some(&fp.to_uppercase()));
        let v = PinVerifier { pin: good.pin.clone(), state: good.state.clone(), provider: Arc::new(rustls::crypto::ring::default_provider()) };
        assert!(v.verify_server_cert(&der, &[], &name, &[], now).is_ok());
        assert_eq!(good.seen().as_deref(), Some(fp.as_str()));
        let bad = Trust::new(Some(&"0".repeat(64)));
        let v = PinVerifier { pin: bad.pin.clone(), state: bad.state.clone(), provider: Arc::new(rustls::crypto::ring::default_provider()) };
        assert!(v.verify_server_cert(&der, &[], &name, &[], now).is_err());
        assert!(bad.mismatched());
        let none = Trust::new(None);
        let v = PinVerifier { pin: None, state: none.state.clone(), provider: Arc::new(rustls::crypto::ring::default_provider()) };
        assert!(v.verify_server_cert(&der, &[], &name, &[], now).is_err());
    }
}
