//! Bingo's API, as far as the account needs it (https://bingo.docs.exowatt.com/api.md):
//!
//! - `POST /api/agent/api-key` `{name}` → 201 with a read-only key (owned by a synthetic service
//!   account, never a person: https://bingo.docs.exowatt.com/agent-api-keys/). Anonymous, so the
//!   app gets its key without a second sign-in; rate-limited to five a minute per client.
//! - `GET /api/v1/people/by-email/{email}` → `PersonDetailOut`, 404 when Bingo has nobody with
//!   that email. Any read key may read the directory, so this is how the Omegastar sign-in's
//!   email becomes a Bingo profile (picture, person id).
//! - `GET /api/v1/me` with `Authorization: Bearer <key>` → `MeOut` (id, email, name, role,
//!   person_id, picture, created_at, last_seen_at). 401: the key was revoked or its owner is
//!   inactive. Only the fallback "Sign in to Bingo" window's personal key uses it.
//! - `DELETE /api/v1/api-keys/{key_id}` → 204. An API-key caller needs the `write` scope, so the
//!   read key this app holds is usually refused (403); sign-out then revokes it from a browser
//!   session instead (see `Account::sign_out`).
//! - The profile picture (a Google URL, or one on Bingo itself, which then needs the key).
//!
//! Redirects are never followed: the platform edge answers a request it won't let through with a
//! 302 to Google SSO, and following it would turn that into a 200 page of HTML.

use std::time::Duration;

use serde::{Deserialize, Serialize};

/// Bingo's public hostname (consumers call this, never a VLAN address).
pub const BINGO_URL: &str = "https://bingo.apps.exowatt.com";

/// A profile picture bigger than this isn't kept.
pub const PICTURE_MAX_BYTES: usize = 2 * 1024 * 1024;

/// Bingo's `MeOut` (the fields the account keeps).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Me {
    pub id: String,
    pub email: String,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub role: Option<String>,
    #[serde(default)]
    pub person_id: Option<String>,
    #[serde(default)]
    pub picture: Option<String>,
}

/// Bingo's `PersonOut` / `PersonDetailOut` (the fields the account keeps).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Person {
    pub id: String,
    pub email: String,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub role: Option<String>,
    #[serde(default)]
    pub picture: Option<String>,
}

/// A key `POST /api/agent/api-key` made. `token` is shown once and goes straight to the keychain.
#[derive(Clone, Deserialize)]
pub struct NewKey {
    pub id: String,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub prefix: Option<String>,
    pub token: String,
}

impl std::fmt::Debug for NewKey {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("NewKey").field("id", &self.id).field("name", &self.name).field("prefix", &self.prefix).finish_non_exhaustive()
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum BingoError {
    /// 401: the key is missing, revoked, or its owner is inactive. Signs the account out.
    Unauthorized,
    /// Any other answer (403, 404, 5xx, a redirect to SSO, a body that isn't MeOut).
    Refused(u16, String),
    /// Bingo couldn't be reached (offline, DNS, TLS, timeout). Keeps the account as it was.
    Network(String),
}

impl std::fmt::Display for BingoError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            BingoError::Unauthorized => write!(f, "Bingo refused the key (401)"),
            BingoError::Refused(code, why) if why.is_empty() => write!(f, "Bingo answered {code}"),
            BingoError::Refused(code, why) => write!(f, "Bingo answered {code}: {why}"),
            BingoError::Network(why) => write!(f, "couldn't reach Bingo: {why}"),
        }
    }
}

pub struct BingoClient {
    base: String,
    http: reqwest::Client,
}

fn short(s: &str) -> String {
    let s = s.trim();
    let mut out: String = s.chars().take(200).collect();
    if s.chars().count() > 200 {
        out.push('…');
    }
    out
}

/// Percent-encode everything but unreserved characters (an email's `@` and `+` included).
fn path_segment(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect()
}

impl BingoClient {
    /// `base` is Bingo's origin ([`BINGO_URL`]; a mock server in tests).
    pub fn new(base: &str) -> BingoClient {
        let http = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(20))
            .user_agent(concat!("OmegaStar/", env!("CARGO_PKG_VERSION")))
            .build()
            .expect("an HTTP client");
        BingoClient { base: base.trim_end_matches('/').to_string(), http }
    }

    pub fn base(&self) -> &str {
        &self.base
    }

    async fn error_of(r: reqwest::Response) -> BingoError {
        let code = r.status().as_u16();
        if code == 401 {
            return BingoError::Unauthorized;
        }
        if r.status().is_redirection() {
            return BingoError::Refused(code, "the platform edge sent it to Google sign-in instead".into());
        }
        let body = r.text().await.unwrap_or_default();
        BingoError::Refused(code, short(&body))
    }

    /// `GET /api/v1/me` as the key's owner.
    pub async fn me(&self, key: &str) -> Result<Me, BingoError> {
        let r = self
            .http
            .get(format!("{}/api/v1/me", self.base))
            .bearer_auth(key)
            .header("Accept", "application/json")
            .send()
            .await
            .map_err(|e| BingoError::Network(e.to_string()))?;
        if !r.status().is_success() {
            return Err(Self::error_of(r).await);
        }
        let code = r.status().as_u16();
        let text = r.text().await.map_err(|e| BingoError::Network(e.to_string()))?;
        serde_json::from_str::<Me>(&text).map_err(|e| BingoError::Refused(code, format!("not a Bingo profile ({e})")))
    }

    /// `POST /api/agent/api-key`: a read-only key for this app, no sign-in needed.
    pub async fn agent_key(&self, name: &str) -> Result<NewKey, BingoError> {
        let name: String = name.chars().filter(|c| !c.is_control()).take(120).collect();
        let r = self
            .http
            .post(format!("{}/api/agent/api-key", self.base))
            .header("Accept", "application/json")
            .json(&serde_json::json!({ "name": name }))
            .send()
            .await
            .map_err(|e| BingoError::Network(e.to_string()))?;
        if !r.status().is_success() {
            return Err(Self::error_of(r).await);
        }
        let code = r.status().as_u16();
        let text = r.text().await.map_err(|e| BingoError::Network(e.to_string()))?;
        let key = serde_json::from_str::<NewKey>(&text).map_err(|_| BingoError::Refused(code, "not a Bingo key".into()))?;
        if key.token.is_empty() || key.token.len() > 512 || !key.token.bytes().all(|b| b.is_ascii_graphic()) {
            return Err(BingoError::Refused(code, "Bingo's key isn't usable".into()));
        }
        Ok(key)
    }

    /// `GET /api/v1/people/by-email/{email}`: `None` when Bingo has nobody with that email.
    pub async fn person_by_email(&self, key: &str, email: &str) -> Result<Option<Person>, BingoError> {
        let r = self
            .http
            .get(format!("{}/api/v1/people/by-email/{}", self.base, path_segment(email.trim())))
            .bearer_auth(key)
            .header("Accept", "application/json")
            .send()
            .await
            .map_err(|e| BingoError::Network(e.to_string()))?;
        if r.status().as_u16() == 404 {
            return Ok(None);
        }
        if !r.status().is_success() {
            return Err(Self::error_of(r).await);
        }
        let code = r.status().as_u16();
        let text = r.text().await.map_err(|e| BingoError::Network(e.to_string()))?;
        serde_json::from_str::<Person>(&text).map(Some).map_err(|e| BingoError::Refused(code, format!("not a Bingo person ({e})")))
    }

    /// `DELETE /api/v1/api-keys/{key_id}`, as the key itself. 204 (and 404: already gone) are Ok.
    pub async fn revoke(&self, key: &str, key_id: &str) -> Result<(), BingoError> {
        let r = self
            .http
            .delete(format!("{}/api/v1/api-keys/{}", self.base, key_id))
            .bearer_auth(key)
            .send()
            .await
            .map_err(|e| BingoError::Network(e.to_string()))?;
        if r.status().is_success() || r.status().as_u16() == 404 {
            return Ok(());
        }
        Err(Self::error_of(r).await)
    }

    /// The picture at `url` → (mime type, bytes). The key goes along only to Bingo itself.
    pub async fn picture(&self, url: &str, key: &str) -> Result<(String, Vec<u8>), BingoError> {
        if !(url.starts_with("https://") || url.starts_with(&self.base)) {
            return Err(BingoError::Refused(0, "the picture isn't an https URL".into()));
        }
        let mut req = self.http.get(url);
        if url.starts_with(&format!("{}/", self.base)) {
            req = req.bearer_auth(key);
        }
        let r = req.send().await.map_err(|e| BingoError::Network(e.to_string()))?;
        if !r.status().is_success() {
            return Err(Self::error_of(r).await);
        }
        let mime = r
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .map(|v| v.split(';').next().unwrap_or("").trim().to_ascii_lowercase())
            .unwrap_or_default();
        if !mime.starts_with("image/") || mime.contains("svg") {
            return Err(BingoError::Refused(200, format!("the picture is {mime}, not an image")));
        }
        if r.content_length().is_some_and(|n| n as usize > PICTURE_MAX_BYTES) {
            return Err(BingoError::Refused(200, "the picture is too big".into()));
        }
        let bytes = r.bytes().await.map_err(|e| BingoError::Network(e.to_string()))?;
        if bytes.len() > PICTURE_MAX_BYTES {
            return Err(BingoError::Refused(200, "the picture is too big".into()));
        }
        Ok((mime, bytes.to_vec()))
    }
}
