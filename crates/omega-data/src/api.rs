//! HTTP to Omegastar: one shared client (rustls, HTTP/2, keep-alive, zstd/br/gzip bodies) and
//! the server's error envelope `{"error":{code,message,hint}}` as [`ApiError`].

use std::sync::RwLock;
use std::time::Duration;

use bytes::Bytes;
use reqwest::header::{HeaderMap, HeaderValue, ETAG};
use reqwest::{Method, RequestBuilder, StatusCode};
use serde::Deserialize;
use serde_json::Value;

pub const CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
pub const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);
/// `/sync/changes?wait=25` holds the request open; this leaves it room to answer.
pub const LONG_POLL_TIMEOUT: Duration = Duration::from_secs(35);
/// Every REST path lives under this prefix.
pub const API_PREFIX: &str = "/api/v1";

/// A failed call. `status` is 0 when no response arrived (network, timeout, signed out).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ApiError {
    pub status: u16,
    pub code: String,
    pub message: String,
    pub hint: Option<String>,
}

impl std::fmt::Display for ApiError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}: {}", self.code, self.message)?;
        match &self.hint {
            Some(h) if !h.is_empty() => write!(f, " ({h})"),
            _ => Ok(()),
        }
    }
}

impl std::error::Error for ApiError {}

impl ApiError {
    pub fn new(status: u16, code: &str, message: impl Into<String>) -> ApiError {
        ApiError {
            status,
            code: code.into(),
            message: message.into(),
            hint: None,
        }
    }

    pub fn signed_out() -> ApiError {
        ApiError::new(
            0,
            "signed_out",
            "sign in to Omegastar first (Settings › Account)",
        )
    }

    pub fn invalid(message: impl Into<String>) -> ApiError {
        ApiError::new(0, "invalid_request", message)
    }

    /// The server refused the key (revoked, unknown, person deactivated).
    pub fn is_unauthorized(&self) -> bool {
        self.status == 401
    }

    /// Worth retrying later: no answer, a server error or rate limiting.
    pub fn is_transient(&self) -> bool {
        (self.status == 0 && self.code != "signed_out") || self.status >= 500 || self.status == 429
    }

    fn network(e: &reqwest::Error) -> ApiError {
        let code = if e.is_timeout() { "timeout" } else { "network" };
        let mut message = e.to_string();
        let mut source = std::error::Error::source(e);
        while let Some(s) = source {
            message = format!("{message}: {s}");
            source = s.source();
        }
        ApiError::new(0, code, message)
    }

    /// The API envelope, the OAuth envelope (`{error, error_description}`) or the bare status.
    pub fn from_body(status: StatusCode, body: &[u8]) -> ApiError {
        #[derive(Deserialize)]
        struct Detail {
            code: Option<String>,
            message: Option<String>,
            hint: Option<String>,
        }
        #[derive(Deserialize)]
        #[serde(untagged)]
        enum Envelope {
            Api {
                error: Detail,
            },
            OAuth {
                error: String,
                error_description: Option<String>,
            },
        }
        let fallback = status
            .canonical_reason()
            .unwrap_or("error")
            .to_lowercase()
            .replace(' ', "_");
        let mut e = ApiError::new(
            status.as_u16(),
            &fallback,
            format!("the server answered {status}"),
        );
        match serde_json::from_slice::<Envelope>(body) {
            Ok(Envelope::Api { error }) => {
                e.code = error.code.unwrap_or(e.code);
                e.message = error.message.unwrap_or(e.message);
                e.hint = error.hint;
            }
            Ok(Envelope::OAuth {
                error,
                error_description,
            }) => {
                e.message = error_description.unwrap_or_else(|| error.clone());
                e.code = error;
            }
            Err(_) => {}
        }
        e
    }
}

impl From<serde_json::Error> for ApiError {
    fn from(e: serde_json::Error) -> ApiError {
        ApiError::new(
            0,
            "bad_response",
            format!("the server's answer isn't the expected JSON: {e}"),
        )
    }
}

/// What came back: the status (2xx or 304), the ETag and the decompressed body.
#[derive(Debug, Clone)]
pub struct Reply {
    pub status: u16,
    pub etag: Option<String>,
    pub body: Bytes,
}

impl Reply {
    pub fn not_modified(&self) -> bool {
        self.status == 304
    }

    pub fn json<T: serde::de::DeserializeOwned>(&self) -> Result<T, ApiError> {
        Ok(serde_json::from_slice(&self.body)?)
    }
}

/// One server, one pooled client, the signed-in key.
pub struct Api {
    http: reqwest::Client,
    base: RwLock<String>,
    token: RwLock<Option<String>>,
}

/// A keyed write answered 429 goes again (same key, same body) at most this often, waiting at most this long in all.
const RESENDS: usize = 2;
const RESEND_MAX: Duration = Duration::from_secs(30);

impl Api {
    /// `base` is the server origin, e.g. `https://omegastar.exowatt.com`.
    pub fn new(base: &str, version: &str) -> Api {
        Api {
            http: client(version),
            base: RwLock::new(base.trim_end_matches('/').to_string()),
            token: RwLock::new(None),
        }
    }

    pub fn base(&self) -> String {
        self.base.read().unwrap().clone()
    }

    /// Point at another server (Settings › Connections changed the URL).
    pub fn set_base(&self, base: &str) {
        *self.base.write().unwrap() = base.trim_end_matches('/').to_string();
    }

    pub fn set_token(&self, token: Option<String>) {
        *self.token.write().unwrap() = token.filter(|t| !t.is_empty());
    }

    pub fn has_token(&self) -> bool {
        self.token.read().unwrap().is_some()
    }

    /// The key requests carry now (to tell whether the settings changed it).
    pub fn current_token(&self) -> Option<String> {
        self.token.read().unwrap().clone()
    }

    fn token(&self) -> Result<String, ApiError> {
        self.token
            .read()
            .unwrap()
            .clone()
            .ok_or_else(ApiError::signed_out)
    }

    /// `path` is absolute on the server (`/api/v1/…`, `/oauth/…`) or a full URL from discovery.
    pub fn url(&self, path: &str) -> String {
        if path.starts_with("http://") || path.starts_with("https://") {
            path.to_string()
        } else {
            format!("{}{path}", self.base.read().unwrap())
        }
    }

    /// A request without a key (discovery, registration, the token exchange).
    pub fn anonymous(&self, method: Method, path: &str) -> RequestBuilder {
        self.http
            .request(method, self.url(path))
            .timeout(REQUEST_TIMEOUT)
    }

    /// A request with the signed-in key, or `token` when given (checking a key before keeping it).
    pub fn authed(
        &self,
        method: Method,
        path: &str,
        token: Option<&str>,
    ) -> Result<RequestBuilder, ApiError> {
        let token = match token {
            Some(t) => t.to_string(),
            None => self.token()?,
        };
        Ok(self.anonymous(method, path).bearer_auth(token))
    }

    /// Send and read the body; non-2xx (other than 304) becomes an [`ApiError`].
    pub async fn send(&self, rb: RequestBuilder) -> Result<Reply, ApiError> {
        let res = rb.send().await.map_err(|e| ApiError::network(&e))?;
        let status = res.status();
        let etag = res
            .headers()
            .get(ETAG)
            .and_then(|v| v.to_str().ok())
            .map(str::to_string);
        let body = res.bytes().await.map_err(|e| ApiError::network(&e))?;
        if status.is_success() || status == StatusCode::NOT_MODIFIED {
            return Ok(Reply {
                status: status.as_u16(),
                etag,
                body,
            });
        }
        Err(ApiError::from_body(status, &body))
    }

    /// `GET /api/v1{path}?{query}` with the signed-in key.
    pub async fn get(&self, path: &str, query: &[(String, String)]) -> Result<Reply, ApiError> {
        let rb = self
            .authed(Method::GET, &format!("{API_PREFIX}{path}"), None)?
            .query(query);
        self.send(rb).await
    }

    /// A write: JSON body, `Idempotency-Key`, and `X-Agent` when an agent drives it. A 429 was not processed: it
    /// goes again with the same key after the wait the server asked for (silently, within RESENDS and RESEND_MAX).
    pub async fn write(&self, w: &Write<'_>) -> Result<Reply, ApiError> {
        let (mut tries, mut waited) = (0, Duration::ZERO);
        loop {
            match self.send_keyed(w).await {
                Err((e, Some(wait))) if tries < RESENDS && waited + wait <= RESEND_MAX => {
                    tracing::info!("{} {} answered 429 ({}): again in {wait:?}", w.method, w.path, e.code);
                    (tries, waited) = (tries + 1, waited + wait);
                    tokio::time::sleep(wait).await;
                }
                other => return other.map_err(|(e, _)| e),
            }
        }
    }

    /// One keyed write; a 429 comes back with how long the server asked to wait.
    async fn send_keyed(&self, w: &Write<'_>) -> Result<Reply, (ApiError, Option<Duration>)> {
        let rb = self.keyed(w).map_err(|e| (e, None))?;
        let res = rb.send().await.map_err(|e| (ApiError::network(&e), None))?;
        let status = res.status();
        let header = header_wait(res.headers());
        let body = res.bytes().await.map_err(|e| (ApiError::network(&e), None))?;
        if status.is_success() {
            return Ok(Reply { status: status.as_u16(), etag: None, body });
        }
        let wait = (status == StatusCode::TOO_MANY_REQUESTS).then(|| header.or_else(|| body_wait(&body)).unwrap_or(Duration::from_secs(1)));
        Err((ApiError::from_body(status, &body), wait))
    }

    fn keyed(&self, w: &Write<'_>) -> Result<RequestBuilder, ApiError> {
        let mut rb = self
            .authed(w.method.clone(), &format!("{API_PREFIX}{}", w.path), None)?
            .query(w.query);
        rb = rb.header("Idempotency-Key", w.idempotency_key);
        if let Some(agent) = w.agent.filter(|a| !a.is_empty()) {
            rb = rb.header("X-Agent", agent);
        }
        if let Some(body) = w.body {
            rb = rb
                .header("Content-Type", "application/json")
                .body(serde_json::to_vec(body)?);
        }
        Ok(rb)
    }
}

/// The Retry-After header in seconds (Omegastar never sends an HTTP date); never under 250 ms.
fn header_wait(h: &HeaderMap) -> Option<Duration> {
    let v = h.get(reqwest::header::RETRY_AFTER)?.to_str().ok()?.trim().parse::<f64>().ok();
    v.and_then(seconds)
}

/// The body's `error.retry_after_s` (or a bare `retry_after_s`), when there is no header.
fn body_wait(body: &[u8]) -> Option<Duration> {
    let v: Value = serde_json::from_slice(body).ok()?;
    v.pointer("/error/retry_after_s").or_else(|| v.get("retry_after_s")).and_then(Value::as_f64).and_then(seconds)
}

fn seconds(s: f64) -> Option<Duration> {
    (s.is_finite() && s >= 0.0).then(|| Duration::from_secs_f64(s.max(0.25)))
}

/// One write call (see [`Api::write`]).
pub struct Write<'a> {
    pub method: Method,
    pub path: &'a str,
    pub query: &'a [(String, String)],
    pub body: Option<&'a Value>,
    pub idempotency_key: &'a str,
    pub agent: Option<&'a str>,
}

fn client(version: &str) -> reqwest::Client {
    let mut headers = HeaderMap::new();
    headers.insert("Accept", HeaderValue::from_static("application/json"));
    reqwest::Client::builder()
        .user_agent(format!("omega-star/{version}"))
        .default_headers(headers)
        .connect_timeout(CONNECT_TIMEOUT)
        .tcp_nodelay(true)
        .pool_idle_timeout(Duration::from_secs(90))
        .pool_max_idle_per_host(8)
        .http2_keep_alive_interval(Duration::from_secs(20))
        .http2_keep_alive_while_idle(true)
        .http2_adaptive_window(true)
        .build()
        .expect("a reqwest client with rustls")
}

/// A REST path from the window or an agent: relative to `/api/v1`, no host, no `..`.
/// Returns the path and any `?query` it carried as pairs.
pub fn v1_path(raw: &str) -> Result<(String, Vec<(String, String)>), ApiError> {
    let raw = raw.trim();
    let (path, query) = raw.split_once('?').unwrap_or((raw, ""));
    let path = path.strip_prefix(API_PREFIX).unwrap_or(path);
    let path = if path.starts_with('/') {
        path.to_string()
    } else {
        format!("/{path}")
    };
    let bad = path.starts_with("//")
        || path.contains("://")
        || path.split('/').any(|s| s == ".." || s == ".")
        || path
            .chars()
            .any(|c| c.is_whitespace() || c == '\\' || c == '#');
    if bad || path == "/" {
        return Err(ApiError::invalid(format!(
            "{raw:?} isn't an Omegastar API path (e.g. /parts?limit=50)"
        )));
    }
    let pairs = url::form_urlencoded::parse(query.as_bytes())
        .map(|(k, v)| (k.into_owned(), v.into_owned()))
        .collect();
    Ok((path, pairs))
}

/// Query args as JSON (`{status: "open", limit: 50, types: ["a","b"]}`) → pairs; arrays join
/// with commas, null drops out.
pub fn query_pairs(query: Option<&Value>) -> Vec<(String, String)> {
    let Some(Value::Object(map)) = query else {
        return Vec::new();
    };
    let one = |v: &Value| match v {
        Value::String(s) => Some(s.clone()),
        Value::Null => None,
        other => Some(other.to_string()),
    };
    map.iter()
        .filter_map(|(k, v)| match v {
            Value::Array(items) => Some((
                k.clone(),
                items.iter().filter_map(one).collect::<Vec<_>>().join(","),
            )),
            v => one(v).map(|s| (k.clone(), s)),
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn errors_read_both_envelopes() {
        let api =
            br#"{"error":{"code":"not_found","message":"no part x","hint":"Resolve it first."}}"#;
        let e = ApiError::from_body(StatusCode::NOT_FOUND, api);
        assert_eq!(
            (e.status, e.code.as_str(), e.message.as_str()),
            (404, "not_found", "no part x")
        );
        assert_eq!(e.to_string(), "not_found: no part x (Resolve it first.)");
        let oauth = br#"{"error":"invalid_grant","error_description":"code used"}"#;
        let e = ApiError::from_body(StatusCode::BAD_REQUEST, oauth);
        assert_eq!(
            (e.code.as_str(), e.message.as_str()),
            ("invalid_grant", "code used")
        );
        let e = ApiError::from_body(StatusCode::BAD_GATEWAY, b"<html>");
        assert_eq!(e.code, "bad_gateway");
        assert!(e.is_transient() && !ApiError::signed_out().is_transient());
        assert!(ApiError::from_body(StatusCode::UNAUTHORIZED, b"").is_unauthorized());
    }

    #[test]
    fn paths_stay_on_the_api() {
        let (p, q) = v1_path("/api/v1/parts?limit=5&q=a%20b").unwrap();
        assert_eq!(p, "/parts");
        assert_eq!(
            q,
            vec![("limit".into(), "5".into()), ("q".into(), "a b".into())]
        );
        assert_eq!(v1_path("lots/1/serials").unwrap().0, "/lots/1/serials");
        for bad in [
            "https://evil.example/x",
            "//evil.example/x",
            "/parts/../../x",
            "/",
            "/a b",
            "/a\\b",
        ] {
            assert!(v1_path(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn query_json_becomes_pairs() {
        let q = query_pairs(Some(
            &json!({"status": "open", "limit": 50, "types": ["a", "b"], "x": null, "on": true}),
        ));
        assert!(q.contains(&("status".into(), "open".into())));
        assert!(q.contains(&("limit".into(), "50".into())));
        assert!(q.contains(&("types".into(), "a,b".into())));
        assert!(q.contains(&("on".into(), "true".into())));
        assert_eq!(q.len(), 4);
    }
}
