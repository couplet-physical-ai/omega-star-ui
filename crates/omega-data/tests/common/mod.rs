//! A mock Omegastar (03-design §1.1 sync contract, the OAuth endpoints, a little REST) and a
//! [`DataHost`] that records events and plays the browser.
#![allow(dead_code)]

use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axum::extract::{Form, Path as UrlPath, Query, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Redirect, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use omega_data::{DataHost, OmegaData, Saved};
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tokio::sync::{watch, Notify};

pub const PERSON: &str = "0190a000-0000-7000-8000-000000000001";
pub const EMAIL: &str = "ada@exowatt.com";

#[derive(Clone)]
enum Op {
    Upsert(Value),
    Remove(String),
}

#[derive(Default)]
pub struct Counters {
    pub register: AtomicUsize,
    pub token: AtomicUsize,
    pub snapshot: AtomicUsize,
    pub not_modified: AtomicUsize,
    pub changes: AtomicUsize,
    pub parts_get: AtomicUsize,
    pub revoked: AtomicUsize,
}

#[derive(Default)]
struct Db {
    tables: BTreeMap<String, Vec<Value>>,
    log: Vec<(i64, String, Op)>,
    /// token → key id
    keys: HashMap<String, String>,
    codes: HashMap<String, (String, String, String)>,
    clients: HashSet<String>,
    redirects: HashMap<String, Vec<String>>,
    /// Fail this many sync calls with 503 first.
    fail: usize,
    writes: Vec<(Option<String>, Option<String>, Value)>,
}

pub struct Mock {
    pub url: String,
    pub hits: Counters,
    db: Mutex<Db>,
    seq: watch::Sender<i64>,
}

impl Mock {
    pub async fn start() -> Arc<Mock> {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let mut db = Db::default();
        db.tables.insert(
            "parts".into(),
            vec![
                json!({"id": "p1", "number": "A-1"}),
                json!({"id": "p2", "number": "A-2"}),
            ],
        );
        db.tables.insert(
            "people".into(),
            vec![json!({"id": PERSON, "name": "Ada Lovelace", "email": EMAIL})],
        );
        db.keys.insert("os_personal".into(), "k-personal".into());
        let mock = Arc::new(Mock {
            url,
            hits: Counters::default(),
            db: Mutex::new(db),
            seq: watch::channel(3).0,
        });
        let app = router(mock.clone());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        mock
    }

    pub fn seq(&self) -> i64 {
        *self.seq.borrow()
    }

    /// A change on the server: logged at the next seq, long-polls wake.
    pub fn upsert(&self, ty: &str, row: Value) {
        self.change(ty, Op::Upsert(row));
    }

    pub fn remove(&self, ty: &str, id: &str) {
        self.change(ty, Op::Remove(id.into()));
    }

    fn change(&self, ty: &str, op: Op) {
        let mut db = self.db.lock().unwrap();
        let table = db.tables.entry(ty.into()).or_default();
        let id = match &op {
            Op::Upsert(r) => r["id"].as_str().unwrap().to_string(),
            Op::Remove(id) => id.clone(),
        };
        table.retain(|r| r["id"] != id.as_str());
        if let Op::Upsert(r) = &op {
            table.push(r.clone());
        }
        let seq = self.seq() + 1;
        db.log.push((seq, ty.into(), op));
        drop(db);
        self.seq.send_replace(seq);
    }

    pub fn fail_next(&self, n: usize) {
        self.db.lock().unwrap().fail = n;
    }

    pub fn revoke_all(&self) {
        self.db
            .lock()
            .unwrap()
            .keys
            .retain(|t, _| t == "os_personal");
    }

    pub fn has_key(&self, token: &str) -> bool {
        self.db.lock().unwrap().keys.contains_key(token)
    }

    pub fn writes(&self) -> Vec<(Option<String>, Option<String>, Value)> {
        self.db.lock().unwrap().writes.clone()
    }

    pub fn registered_redirects(&self, client_id: &str) -> Vec<String> {
        self.db
            .lock()
            .unwrap()
            .redirects
            .get(client_id)
            .cloned()
            .unwrap_or_default()
    }

    fn failing(&self) -> bool {
        let mut db = self.db.lock().unwrap();
        if db.fail > 0 {
            db.fail -= 1;
            return true;
        }
        false
    }

    /// The key id behind the bearer token, if it's a live key.
    fn authed(&self, h: &HeaderMap) -> Option<String> {
        let token = h
            .get(header::AUTHORIZATION)
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.strip_prefix("Bearer "));
        token.and_then(|t| self.db.lock().unwrap().keys.get(t).cloned())
    }
}

fn unauthorized() -> Response {
    api_error(
        StatusCode::UNAUTHORIZED,
        "unauthorized",
        "missing or revoked key",
    )
}

fn api_error(status: StatusCode, code: &str, message: &str) -> Response {
    (
        status,
        Json(json!({"error": {"code": code, "message": message, "hint": "test"}})),
    )
        .into_response()
}

fn router(mock: Arc<Mock>) -> Router {
    Router::new()
        .route("/.well-known/oauth-authorization-server", get(discovery))
        .route("/oauth/register", post(register))
        .route("/oauth/authorize", get(authorize))
        .route("/oauth/token", post(token))
        .route("/api/v1/auth/me", get(me))
        .route("/api/v1/people/{id}", get(person))
        .route("/api/v1/api-keys/{id}/revoke", post(revoke))
        .route("/api/v1/sync/snapshot", get(snapshot))
        .route("/api/v1/sync/changes", get(changes))
        .route("/api/v1/parts", get(parts).post(create_part))
        .with_state(mock)
}

async fn discovery(State(m): State<Arc<Mock>>) -> Json<Value> {
    Json(json!({
        "issuer": m.url,
        "authorization_endpoint": format!("{}/oauth/authorize", m.url),
        "token_endpoint": format!("{}/oauth/token", m.url),
        "registration_endpoint": format!("{}/oauth/register", m.url),
        "code_challenge_methods_supported": ["S256"],
    }))
}

async fn register(State(m): State<Arc<Mock>>, Json(body): Json<Value>) -> Response {
    assert!(body["client_name"]
        .as_str()
        .unwrap()
        .starts_with("Omega Star ("));
    assert!(
        body["redirect_uris"] == json!(["http://127.0.0.1/callback"])
            || body["redirect_uris"]
                == json!([
                    "http://127.0.0.1/callback",
                    "com.exowatt.omegastar://oauth/callback"
                ]),
        "unexpected redirect registrations: {}",
        body["redirect_uris"]
    );
    assert_eq!(body["token_endpoint_auth_method"], "none");
    assert_eq!(body["grant_types"], json!(["authorization_code"]));
    let n = m.hits.register.fetch_add(1, Ordering::SeqCst);
    let id = format!("client-{n}");
    let redirects = body["redirect_uris"]
        .as_array()
        .unwrap()
        .iter()
        .map(|uri| uri.as_str().unwrap().to_owned())
        .collect();
    let mut db = m.db.lock().unwrap();
    db.clients.insert(id.clone());
    db.redirects.insert(id.clone(), redirects);
    (
        StatusCode::CREATED,
        Json(json!({"client_id": id, "client_name": body["client_name"]})),
    )
        .into_response()
}

/// Plays the consent screen: straight back to the app with a code.
async fn authorize(
    State(m): State<Arc<Mock>>,
    Query(q): Query<HashMap<String, String>>,
) -> Response {
    let redirect = q["redirect_uri"].clone();
    assert!(
        redirect.starts_with("http://127.0.0.1:") && redirect.ends_with("/callback"),
        "{redirect}"
    );
    assert_eq!(
        (
            q["response_type"].as_str(),
            q["code_challenge_method"].as_str(),
            q["scope"].as_str()
        ),
        ("code", "S256", "omegastar")
    );
    if !m.db.lock().unwrap().clients.contains(&q["client_id"]) {
        return (StatusCode::BAD_REQUEST, "unknown client").into_response();
    }
    let code = format!("code-{}", m.hits.token.load(Ordering::SeqCst));
    let entry = (
        q["code_challenge"].clone(),
        redirect.clone(),
        q["client_id"].clone(),
    );
    m.db.lock().unwrap().codes.insert(code.clone(), entry);
    Redirect::to(&format!("{redirect}?code={code}&state={}", q["state"])).into_response()
}

#[derive(Deserialize)]
struct TokenForm {
    grant_type: String,
    code: String,
    code_verifier: String,
    client_id: String,
    redirect_uri: String,
}

async fn token(State(m): State<Arc<Mock>>, Form(f): Form<TokenForm>) -> Response {
    let bad = |d: &str| {
        (
            StatusCode::BAD_REQUEST,
            Json(json!({"error": "invalid_grant", "error_description": d})),
        )
            .into_response()
    };
    let Some((challenge, redirect, client)) = m.db.lock().unwrap().codes.remove(&f.code) else {
        return bad("unknown code");
    };
    let s256 = URL_SAFE_NO_PAD.encode(Sha256::digest(f.code_verifier.as_bytes()));
    if f.grant_type != "authorization_code"
        || s256 != challenge
        || redirect != f.redirect_uri
        || client != f.client_id
    {
        return bad("PKCE, redirect or client mismatch");
    }
    let n = m.hits.token.fetch_add(1, Ordering::SeqCst);
    let token = format!("os_oauth_{n}");
    m.db.lock()
        .unwrap()
        .keys
        .insert(token.clone(), format!("k-oauth-{n}"));
    Json(json!({"access_token": token, "token_type": "Bearer", "scope": "omegastar"}))
        .into_response()
}

async fn me(State(m): State<Arc<Mock>>, h: HeaderMap) -> Response {
    let Some(key) = m.authed(&h) else {
        return unauthorized();
    };
    let via = if key == "k-personal" {
        "personal_key"
    } else {
        "oauth_key"
    };
    Json(json!({"person_id": PERSON, "person_email": EMAIL, "agent_id": null, "agent_name": null, "key_id": key, "via": via, "request_id": "r"}))
        .into_response()
}

async fn person(
    State(m): State<Arc<Mock>>,
    h: HeaderMap,
    UrlPath(id): UrlPath<String>,
) -> Response {
    if m.authed(&h).is_none() {
        return unauthorized();
    }
    Json(json!({"id": id, "name": "Ada Lovelace", "email": EMAIL})).into_response()
}

async fn revoke(
    State(m): State<Arc<Mock>>,
    h: HeaderMap,
    UrlPath(id): UrlPath<String>,
) -> Response {
    if m.authed(&h).is_none() {
        return unauthorized();
    }
    m.db.lock().unwrap().keys.retain(|_, k| *k != id);
    m.hits.revoked.fetch_add(1, Ordering::SeqCst);
    Json(json!({"id": id, "revoked": true})).into_response()
}

async fn snapshot(State(m): State<Arc<Mock>>, h: HeaderMap) -> Response {
    if m.authed(&h).is_none() {
        return unauthorized();
    }
    if m.failing() {
        return api_error(StatusCode::SERVICE_UNAVAILABLE, "unavailable", "warming up");
    }
    m.hits.snapshot.fetch_add(1, Ordering::SeqCst);
    let seq = m.seq();
    let etag = format!("\"{seq}\"");
    if h.get(header::IF_NONE_MATCH).and_then(|v| v.to_str().ok()) == Some(etag.as_str()) {
        m.hits.not_modified.fetch_add(1, Ordering::SeqCst);
        return (StatusCode::NOT_MODIFIED, [(header::ETAG, etag)]).into_response();
    }
    let db = m.db.lock().unwrap();
    let modes: BTreeMap<_, _> = db.tables.keys().map(|k| (k.clone(), "full")).collect();
    let counts: BTreeMap<_, _> = db
        .tables
        .iter()
        .map(|(k, v)| (k.clone(), v.len()))
        .collect();
    let body = json!({"seq": seq, "generated_at": "2026-10-15T00:00:00Z", "entities": db.tables, "mirror": modes, "counts": counts});
    ([(header::ETAG, etag)], Json(body)).into_response()
}

#[derive(Deserialize)]
struct ChangesQ {
    after: i64,
    #[serde(default)]
    wait: u64,
    #[serde(default)]
    limit: Option<usize>,
}

async fn changes(State(m): State<Arc<Mock>>, h: HeaderMap, Query(q): Query<ChangesQ>) -> Response {
    if m.authed(&h).is_none() {
        return unauthorized();
    }
    if m.failing() {
        return api_error(StatusCode::SERVICE_UNAVAILABLE, "unavailable", "restarting");
    }
    m.hits.changes.fetch_add(1, Ordering::SeqCst);
    let mut rx = m.seq.subscribe();
    let deadline = Instant::now() + Duration::from_secs(q.wait.min(25));
    while *rx.borrow_and_update() <= q.after {
        let left = deadline.saturating_duration_since(Instant::now());
        if left.is_zero() || tokio::time::timeout(left, rx.changed()).await.is_err() {
            break;
        }
    }
    Json(m.delta(q.after, q.limit.unwrap_or(2000))).into_response()
}

impl Mock {
    fn delta(&self, after: i64, limit: usize) -> Value {
        let db = self.db.lock().unwrap();
        let pending: Vec<_> = db.log.iter().filter(|(s, _, _)| *s > after).collect();
        let page = &pending[..pending.len().min(limit)];
        let mut upserts: BTreeMap<String, Vec<Value>> = BTreeMap::new();
        let mut removed: BTreeMap<String, Vec<String>> = BTreeMap::new();
        for (_, ty, op) in page {
            match op {
                Op::Upsert(r) => upserts.entry(ty.clone()).or_default().push(r.clone()),
                Op::Remove(id) => removed.entry(ty.clone()).or_default().push(id.clone()),
            }
        }
        let seq = page.last().map(|(s, _, _)| *s).unwrap_or(after);
        json!({"seq": seq, "more": pending.len() > page.len(), "upserts": upserts, "removed": removed, "touched": {}})
    }
}

async fn parts(
    State(m): State<Arc<Mock>>,
    h: HeaderMap,
    Query(q): Query<HashMap<String, String>>,
) -> Response {
    if m.authed(&h).is_none() {
        return unauthorized();
    }
    m.hits.parts_get.fetch_add(1, Ordering::SeqCst);
    tokio::time::sleep(Duration::from_millis(30)).await;
    let rows = m.db.lock().unwrap().tables["parts"].clone();
    Json(json!({"data": rows, "q": q.get("q"), "next_cursor": null})).into_response()
}

async fn create_part(
    State(m): State<Arc<Mock>>,
    h: HeaderMap,
    Json(body): Json<Value>,
) -> Response {
    if m.authed(&h).is_none() {
        return unauthorized();
    }
    let header = |n: &str| h.get(n).and_then(|v| v.to_str().ok()).map(str::to_string);
    m.db.lock()
        .unwrap()
        .writes
        .push((header("idempotency-key"), header("x-agent"), body.clone()));
    let row = json!({"id": format!("p{}", m.seq() + 1), "number": body["number"]});
    m.upsert("parts", row.clone());
    (StatusCode::CREATED, Json(row)).into_response()
}

// ---------- the host ----------

pub struct Host {
    pub events: Mutex<Vec<(String, Value)>>,
    pub changed: Notify,
    pub token: Mutex<Option<String>>,
    /// The pasted key's own slot, when `split` (else a pasted key is kept as the token).
    pub key: Mutex<Option<String>>,
    pub split: std::sync::atomic::AtomicBool,
    pub saved: Mutex<Saved>,
    /// What the "browser" saw after following the authorize redirect.
    pub pages: Arc<Mutex<Vec<String>>>,
    /// Ms from the browser hitting the callback to the "Signed in" page arriving.
    pub callback_ms: Arc<Mutex<Vec<f64>>>,
    /// Every URL handed to the browser.
    pub opened: Mutex<Vec<String>>,
    browser: reqwest::Client,
}

impl Host {
    pub fn new(url: &str) -> Arc<Host> {
        Arc::new(Host {
            events: Mutex::new(Vec::new()),
            changed: Notify::new(),
            token: Mutex::new(None),
            key: Mutex::new(None),
            split: Default::default(),
            saved: Mutex::new(Saved {
                url: url.into(),
                client_id: None,
                account: None,
            }),
            pages: Arc::default(),
            callback_ms: Arc::default(),
            opened: Mutex::new(Vec::new()),
            browser: reqwest::Client::builder()
                .redirect(reqwest::redirect::Policy::none())
                .build()
                .unwrap(),
        })
    }

    pub fn names(&self) -> Vec<String> {
        self.events
            .lock()
            .unwrap()
            .iter()
            .map(|(n, _)| n.clone())
            .collect()
    }

    pub fn last(&self, name: &str) -> Option<Value> {
        self.events
            .lock()
            .unwrap()
            .iter()
            .rev()
            .find(|(n, _)| n == name)
            .map(|(_, v)| v.clone())
    }

    pub fn count(&self, name: &str) -> usize {
        self.events
            .lock()
            .unwrap()
            .iter()
            .filter(|(n, _)| n == name)
            .count()
    }

    /// Wait (up to 5 s) until `cond` holds over the recorded events.
    pub async fn until(&self, what: &str, cond: impl Fn(&[(String, Value)]) -> bool) {
        let deadline = Instant::now() + Duration::from_secs(5);
        loop {
            let notified = self.changed.notified();
            if cond(&self.events.lock().unwrap()) {
                return;
            }
            let left = deadline.saturating_duration_since(Instant::now());
            assert!(
                !left.is_zero(),
                "timed out waiting for {what}; events: {:?}",
                self.names()
            );
            let _ = tokio::time::timeout(left, notified).await;
        }
    }

    pub async fn until_status(&self, what: &str, cond: impl Fn(&Value) -> bool) {
        self.until(what, |ev| {
            ev.iter()
                .rev()
                .find(|(n, _)| n == "os_status")
                .is_some_and(|(_, v)| cond(v))
        })
        .await
    }
}

impl DataHost for Host {
    fn emit(&self, event: &str, json: String) {
        let v: Value = serde_json::from_str(&json).expect("events are JSON");
        self.events.lock().unwrap().push((event.into(), v));
        self.changed.notify_waiters();
    }

    fn token(&self) -> Option<String> {
        self.token.lock().unwrap().clone()
    }

    fn set_token(&self, token: Option<&str>) -> Result<(), String> {
        *self.token.lock().unwrap() = token.map(str::to_string);
        Ok(())
    }

    fn key(&self) -> Option<String> {
        self.key.lock().unwrap().clone()
    }

    fn set_key(&self, key: Option<&str>) -> Result<(), String> {
        if !self.split.load(Ordering::SeqCst) {
            return self.set_token(key);
        }
        *self.key.lock().unwrap() = key.map(str::to_string);
        Ok(())
    }

    fn saved(&self) -> Saved {
        self.saved.lock().unwrap().clone()
    }

    fn save(&self, saved: Saved) {
        *self.saved.lock().unwrap() = saved;
    }

    /// The "browser": authorize answers with a redirect, which it follows to the loopback.
    fn open_url(&self, url: &str) -> Result<(), String> {
        self.opened.lock().unwrap().push(url.to_string());
        let (client, url) = (self.browser.clone(), url.to_string());
        let (pages, timings) = (self.pages.clone(), self.callback_ms.clone());
        tokio::spawn(async move {
            let res = client.get(&url).send().await.unwrap();
            let Some(to) = res
                .headers()
                .get(header::LOCATION)
                .map(|v| v.to_str().unwrap().to_string())
            else {
                let page = res.text().await.unwrap();
                return pages.lock().unwrap().push(page);
            };
            let started = Instant::now();
            let page = client.get(&to).send().await.unwrap().text().await.unwrap();
            timings
                .lock()
                .unwrap()
                .push(started.elapsed().as_secs_f64() * 1000.0);
            pages.lock().unwrap().push(page);
        });
        Ok(())
    }
}

pub fn data(host: &Arc<Host>, dir: &Path, url: &str) -> Arc<OmegaData> {
    let h: Arc<dyn DataHost> = host.clone();
    OmegaData::new(h, dir, url, "test")
}
