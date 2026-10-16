//! Against a stand-in Bingo: connecting from the Omegastar sign-in (no window), the fallback
//! window's hand-off, refresh, a revoked key, disconnect, the MCP tools.

use std::collections::HashSet;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::extract::{Path, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, post};
use axum::{Json, Router};
use omega_mcp::{Caller, CallerKind, ToolProvider};
use serde_json::{json, Value};

use crate::{Account, AccountConfig, AccountProvider, KeyStore, Omegastar, SignInWindow, SignedIn};

const PNG: &[u8] = b"\x89PNG\r\n\x1a\nfake";

#[derive(Default)]
struct Bingo {
    /// Live keys.
    keys: Mutex<HashSet<String>>,
    picture: Mutex<Option<String>>,
    /// Agent keys handed out.
    minted: Mutex<u32>,
    /// The edge stopped letting the anonymous agent-key route through.
    agent_off: Mutex<bool>,
}

const AVERY: &str = "avery.stone@exowatt.com";

async fn agent_key(State(b): State<Arc<Bingo>>, Json(body): Json<Value>) -> Response {
    if *b.agent_off.lock().unwrap() {
        return (StatusCode::FOUND, [("location", "https://auth.apps.exowatt.com/oauth2/start")]).into_response();
    }
    let name = body["name"].as_str().unwrap_or_default().to_string();
    if name.is_empty() || body.as_object().unwrap().len() != 1 {
        return StatusCode::UNPROCESSABLE_ENTITY.into_response();
    }
    let n = {
        let mut m = b.minted.lock().unwrap();
        *m += 1;
        *m
    };
    let token = format!("agent-key-{n}");
    b.keys.lock().unwrap().insert(token.clone());
    (StatusCode::CREATED, Json(json!({
        "id": format!("4444444{n}-4444-4444-8444-444444444444"), "name": name, "prefix": format!("Pf{n}"),
        "scopes": ["read"], "owner_email": "agent-x@bingo.internal", "token": token,
    })))
    .into_response()
}

async fn by_email(State(b): State<Arc<Bingo>>, Path(email): Path<String>, h: HeaderMap) -> Response {
    if !b.keys.lock().unwrap().contains(&bearer(&h)) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    if email != AVERY {
        return (StatusCode::NOT_FOUND, Json(json!({"detail": "person_not_found"}))).into_response();
    }
    Json(json!({
        "id": "22222222-2222-4222-8222-222222222222", "email": AVERY, "name": "Avery Stone", "role": "member",
        "status": "ACTIVE", "picture": *b.picture.lock().unwrap(), "reports": [], "identities": [], "locked_fields": [],
    }))
    .into_response()
}

fn bearer(h: &HeaderMap) -> String {
    h.get("authorization").and_then(|v| v.to_str().ok()).and_then(|v| v.strip_prefix("Bearer ")).unwrap_or("").to_string()
}

async fn me(State(b): State<Arc<Bingo>>, h: HeaderMap) -> Response {
    if !b.keys.lock().unwrap().contains(&bearer(&h)) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    Json(json!({
        "id": "11111111-1111-4111-8111-111111111111", "email": "avery.stone@exowatt.com", "name": "Avery Stone",
        "role": "member", "person_id": "22222222-2222-4222-8222-222222222222", "picture": *b.picture.lock().unwrap(),
        "created_at": "2026-08-28T12:00:00Z", "last_seen_at": null,
    }))
    .into_response()
}

/// A read key may not revoke itself (it needs `write`).
async fn revoke(Path(_id): Path<String>) -> Response {
    (StatusCode::FORBIDDEN, Json(json!({"detail": "write_scope_required"}))).into_response()
}

async fn picture() -> Response {
    ([("content-type", "image/png")], PNG).into_response()
}

async fn serve() -> (String, Arc<Bingo>) {
    let b = Arc::new(Bingo::default());
    let app = Router::new()
        .route("/api/v1/me", get(me))
        .route("/api/agent/api-key", post(agent_key))
        .route("/api/v1/people/by-email/{email}", get(by_email))
        .route("/api/v1/api-keys/{id}", delete(revoke))
        .route("/pic.png", get(picture))
        .with_state(b.clone());
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", l.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(l, app).await.unwrap() });
    (url, b)
}

#[derive(Default)]
struct MemKeys(Mutex<Option<String>>);
impl KeyStore for MemKeys {
    fn key(&self) -> Option<String> {
        self.0.lock().unwrap().clone()
    }
    fn set_key(&self, v: Option<&str>) -> Result<(), String> {
        *self.0.lock().unwrap() = v.map(str::to_string);
        Ok(())
    }
}

/// The browser revoke, as Bingo's SSO session would do it.
struct FakeWindow {
    bingo: Arc<Bingo>,
    opened: Mutex<u32>,
    revoked: Mutex<Vec<String>>,
    works: bool,
}
impl SignInWindow for FakeWindow {
    fn open(&self) -> Result<(), String> {
        *self.opened.lock().unwrap() += 1;
        Ok(())
    }
    fn close(&self) {}
    fn revoke_in_browser(&self, key_id: &str) {
        self.revoked.lock().unwrap().push(key_id.to_string());
        if self.works {
            self.bingo.keys.lock().unwrap().clear();
        }
    }
}

struct Rig {
    account: Arc<Account>,
    bingo: Arc<Bingo>,
    keys: Arc<MemKeys>,
    window: Arc<FakeWindow>,
    _dir: tempfile::TempDir,
}

async fn rig(browser_revoke_works: bool) -> Rig {
    let (url, bingo) = serve().await;
    *bingo.picture.lock().unwrap() = Some(format!("{url}/pic.png"));
    let dir = tempfile::tempdir().unwrap();
    let keys = Arc::new(MemKeys::default());
    let account = Account::new(config(dir.path(), &url, keys.clone()));
    account.set_revoke_check_delay(Duration::from_millis(10));
    let window = Arc::new(FakeWindow { bingo: bingo.clone(), opened: Mutex::new(0), revoked: Mutex::new(vec![]), works: browser_revoke_works });
    account.set_window(window.clone());
    Rig { account, bingo, keys, window, _dir: dir }
}

fn config(dir: &std::path::Path, url: &str, keys: Arc<dyn KeyStore>) -> AccountConfig {
    AccountConfig { data_dir: dir.to_path_buf(), bingo_url: url.into(), keys, key_name: "Omega Star · test-mac".into() }
}

fn signed_in(email: &str) -> Omegastar {
    Omegastar { signed_in: true, email: Some(email.into()), has_account: true }
}

const SIGNED_OUT: Omegastar = Omegastar { signed_in: false, email: None, has_account: false };

fn handoff(token: &str) -> SignedIn {
    SignedIn {
        token: token.into(),
        key_id: Some("33333333-3333-4333-8333-333333333333".into()),
        key_name: Some("Omega Star · test-mac".into()),
        key_prefix: Some("Ab3dE9xY".into()),
    }
}

#[tokio::test]
async fn signs_in_with_a_key_bingo_accepts_and_keeps_it() {
    let r = rig(true).await;
    assert!(!r.account.status().signed_in);
    r.account.begin_sign_in().unwrap();
    assert!(r.account.status().signing_in);
    assert_eq!(*r.window.opened.lock().unwrap(), 1);

    // A key Bingo doesn't know is refused, and nothing is kept.
    let e = r.account.complete_sign_in(handoff("not-a-key")).await.unwrap_err();
    assert!(e.contains("didn't accept"), "{e}");
    assert!(r.keys.key().is_none() && !r.account.status().signed_in);

    r.bingo.keys.lock().unwrap().insert("good-key".into());
    let s = r.account.complete_sign_in(handoff("good-key")).await.unwrap();
    assert!(s.signed_in && !s.signing_in);
    assert_eq!(s.name.as_deref(), Some("Avery Stone"));
    assert_eq!(s.email.as_deref(), Some("avery.stone@exowatt.com"));
    assert!(s.profile_url.as_deref().unwrap().ends_with("/people/22222222-2222-4222-8222-222222222222"));
    assert!(s.picture.as_deref().unwrap().starts_with("data:image/png;base64,"));
    assert_eq!(r.keys.key().as_deref(), Some("good-key"));

    // account.json has the profile and never the key; a new Account reads it back.
    let saved = std::fs::read_to_string(r._dir.path().join(crate::account::ACCOUNT_FILE)).unwrap();
    assert!(saved.contains("avery.stone@exowatt.com") && !saved.contains("good-key"));
    let again = Account::new(config(r._dir.path(), r.account.bingo_url(), r.keys.clone()));
    let s2 = again.status();
    assert!(s2.signed_in && s2.picture.is_some());
}

#[tokio::test]
async fn a_revoked_key_signs_out_with_a_note_and_offline_keeps_the_account() {
    let r = rig(true).await;
    r.bingo.keys.lock().unwrap().insert("good-key".into());
    r.account.complete_sign_in(handoff("good-key")).await.unwrap();
    assert!(r.account.refresh().await.signed_in);

    r.bingo.keys.lock().unwrap().clear();
    let s = r.account.refresh().await;
    assert!(!s.signed_in);
    assert!(s.note.as_deref().unwrap().contains("no longer accepts"));
    assert!(r.keys.key().is_none());

    // Unreachable Bingo: the account stays as it was, with the error said.
    let dir = tempfile::tempdir().unwrap();
    let keys = Arc::new(MemKeys::default());
    keys.set_key(Some("k")).unwrap();
    std::fs::write(dir.path().join(crate::account::ACCOUNT_FILE), r#"{"userId":"u","email":"a@exowatt.com","name":"A","signedInAt":"2026-10-01T00:00:00Z"}"#).unwrap();
    let off = Account::new(config(dir.path(), "http://127.0.0.1:9", keys));
    let s = off.refresh().await;
    assert!(s.signed_in && s.error.is_some(), "{s:?}");
}

#[tokio::test]
async fn a_profile_without_its_key_is_signed_out() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join(crate::account::ACCOUNT_FILE), r#"{"userId":"u","email":"a@exowatt.com","name":"A","signedInAt":"x"}"#).unwrap();
    let a = Account::new(config(dir.path(), "http://127.0.0.1:9", Arc::new(MemKeys::default())));
    assert!(!a.status().signed_in);
}

#[tokio::test]
async fn sign_out_forgets_at_once_and_revokes_through_the_browser() {
    let r = rig(true).await;
    r.bingo.keys.lock().unwrap().insert("good-key".into());
    r.account.complete_sign_in(handoff("good-key")).await.unwrap();
    let s = r.account.sign_out().await;
    assert!(!s.signed_in && r.keys.key().is_none());
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert_eq!(*r.window.revoked.lock().unwrap(), vec!["33333333-3333-4333-8333-333333333333".to_string()]);
    assert!(r.bingo.keys.lock().unwrap().is_empty());
    assert_eq!(r.account.status().note.as_deref(), Some("Signed out of Bingo."));
}

#[tokio::test]
async fn sign_out_says_so_when_bingo_still_has_the_key() {
    let r = rig(false).await;
    r.bingo.keys.lock().unwrap().insert("good-key".into());
    r.account.complete_sign_in(handoff("good-key")).await.unwrap();
    r.account.sign_out().await;
    tokio::time::sleep(Duration::from_millis(300)).await;
    let note = r.account.status().note.unwrap();
    assert!(note.contains("still has “Omega Star · test-mac”") && note.contains("/keys"), "sign-out note must describe pending revocation");
}

#[test]
fn the_handoff_is_checked() {
    assert!(handoff("good-key").check().is_ok());
    assert!(handoff("").check().is_err());
    assert!(handoff("has space").check().is_err());
    assert!(SignedIn { key_id: Some("../x".into()), ..handoff("k") }.check().is_err());
    assert!(SignedIn { key_name: Some("x".repeat(121)), ..handoff("k") }.check().is_err());
}

#[tokio::test]
async fn mcp_tools_never_return_the_key() {
    let r = rig(true).await;
    let p = AccountProvider::new(r.account.clone());
    let tools = p.tools();
    let names: Vec<_> = tools.iter().map(|t| t.name.as_str()).collect();
    assert_eq!(names, ["omega_account_status", "omega_account_sign_in", "omega_account_sign_out"]);
    for t in &tools {
        assert_eq!(t.input_schema["type"], "object");
        assert_eq!(t.input_schema["additionalProperties"], false);
        // Only the optional `reason` every tool takes.
        assert_eq!(t.input_schema["properties"].as_object().unwrap().keys().collect::<Vec<_>>(), ["reason"]);
        assert_eq!(t.acts, t.name != "omega_account_status", "{}", t.name);
    }
    let caller = Caller::new("t", "test", CallerKind::Mcp);
    r.bingo.keys.lock().unwrap().insert("secret-key-value".into());
    r.account.complete_sign_in(handoff("secret-key-value")).await.unwrap();
    let out = p.call("omega_account_status", json!({}), &caller).unwrap().await;
    let text = out.first_text().unwrap();
    assert!(!text.contains("secret-key-value") && !text.contains("base64"), "{text}");
    let v: Value = serde_json::from_str(text).unwrap();
    assert_eq!(v["signedIn"], true);
    assert_eq!(v["email"], "avery.stone@exowatt.com");
    let again = p.call("omega_account_sign_in", json!({}), &caller).unwrap().await;
    assert!(again.first_text().unwrap().contains("Already connected"));
    let out = p.call("omega_account_sign_out", json!({}), &caller).unwrap().await;
    let v: Value = serde_json::from_str(out.first_text().unwrap()).unwrap();
    assert_eq!(v["signedIn"], false);
    // Not signed in to Omegastar here: connecting falls back to the window.
    let opened = p.call("omega_account_sign_in", json!({}), &caller).unwrap().await;
    assert!(!opened.is_error && opened.first_text().unwrap().contains("window is open"));
}

#[tokio::test]
async fn the_omegastar_sign_in_connects_bingo_without_a_window() {
    let r = rig(true).await;
    assert!(r.account.follow(&signed_in("Avery.Stone@exowatt.com")), "signed in to Omegastar, Bingo not connected yet");
    let s = r.account.connect().await;
    assert!(s.signed_in && !s.connecting && !s.signing_in && s.error.is_none(), "{s:?}");
    assert_eq!(s.email.as_deref(), Some(AVERY));
    assert_eq!(s.name.as_deref(), Some("Avery Stone"));
    assert!(s.profile_url.as_deref().unwrap().ends_with("/people/22222222-2222-4222-8222-222222222222"));
    assert!(s.picture.as_deref().unwrap().starts_with("data:image/png;base64,"));
    assert_eq!(s.key_name.as_deref(), Some("Omega Star · test-mac"));
    assert_eq!(r.keys.key().as_deref(), Some("agent-key-1"));
    assert_eq!((*r.window.opened.lock().unwrap(), *r.bingo.minted.lock().unwrap()), (0, 1), "no window, one key");
    // Every later status changes nothing.
    assert!(!r.account.follow(&signed_in(AVERY)));
    assert!(r.account.refresh().await.signed_in);
    assert_eq!(*r.bingo.minted.lock().unwrap(), 1);
    // A relaunch reads it back.
    let again = Account::new(config(r._dir.path(), r.account.bingo_url(), r.keys.clone()));
    assert!(again.status().signed_in && again.status().picture.is_some());
    assert!(!again.follow(&signed_in(AVERY)));
}

#[tokio::test]
async fn signing_out_of_omegastar_takes_the_bingo_profile_and_the_next_sign_in_reuses_the_key() {
    let r = rig(true).await;
    r.account.follow(&signed_in(AVERY));
    r.account.connect().await;
    // A refused token or an unreadable keychain keeps the account: Bingo stays.
    assert!(!r.account.follow(&Omegastar { signed_in: false, email: Some(AVERY.into()), has_account: true }));
    assert!(r.account.status().signed_in);
    // Signed out (the account gone): Bingo's profile goes; the agent key is the computer's.
    assert!(!r.account.follow(&SIGNED_OUT));
    let s = r.account.status();
    assert!(!s.signed_in && s.picture.is_none() && s.email.is_none());
    assert_eq!(r.keys.key().as_deref(), Some("agent-key-1"));
    assert!(r.window.revoked.lock().unwrap().is_empty());
    assert!(r.account.follow(&signed_in(AVERY)));
    assert!(r.account.connect().await.signed_in);
    assert_eq!(*r.bingo.minted.lock().unwrap(), 1, "the kept key, no new one");
}

#[tokio::test]
async fn a_revoked_agent_key_is_replaced_and_nobody_in_bingo_means_no_picture() {
    let r = rig(true).await;
    r.account.follow(&signed_in(AVERY));
    r.account.connect().await;
    r.bingo.keys.lock().unwrap().clear();
    let s = r.account.refresh().await;
    assert!(s.signed_in && s.note.is_none(), "{s:?}");
    assert_eq!(r.keys.key().as_deref(), Some("agent-key-2"));

    // Someone Bingo doesn't know: connected (the key works), no picture, no page.
    let r = rig(true).await;
    r.account.follow(&signed_in("new.hire@exowatt.com"));
    let s = r.account.connect().await;
    assert!(s.signed_in && s.picture.is_none() && s.profile_url.is_none(), "{s:?}");
    assert_eq!(s.email.as_deref(), Some("new.hire@exowatt.com"));
}

#[tokio::test]
async fn a_disconnect_stays_until_connect_and_never_revokes_an_agent_key_in_the_browser() {
    let r = rig(true).await;
    r.account.follow(&signed_in(AVERY));
    r.account.connect().await;
    let s = r.account.sign_out().await;
    assert!(!s.signed_in && r.keys.key().is_none());
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert!(r.window.revoked.lock().unwrap().is_empty(), "an agent key isn't the person's to revoke");
    assert!(!r.account.follow(&signed_in(AVERY)), "disconnected on purpose");
    assert!(!r.account.refresh().await.signed_in);
    // Connect: from the Omegastar sign-in again, no window.
    let s = r.account.sign_in().await.unwrap();
    assert!(s.signed_in && !s.signing_in);
    assert_eq!(*r.window.opened.lock().unwrap(), 0);
    assert!(!r.account.follow(&signed_in(AVERY)));
}

#[tokio::test]
async fn without_agent_keys_connect_falls_back_to_the_window_but_the_follow_never_opens_it() {
    let r = rig(true).await;
    *r.bingo.agent_off.lock().unwrap() = true;
    assert!(r.account.follow(&signed_in(AVERY)));
    let s = r.account.connect().await;
    assert!(!s.signed_in && s.error.as_deref().unwrap().contains("Google sign-in"), "{s:?}");
    assert_eq!(*r.window.opened.lock().unwrap(), 0);
    let s = r.account.sign_in().await.unwrap();
    assert!(s.signing_in);
    assert_eq!(*r.window.opened.lock().unwrap(), 1);
}

#[test]
fn slack_originals_are_fetched_at_192_px() {
    use crate::account::smaller_picture;
    assert_eq!(
        smaller_picture("https://avatars.slack-edge.com/2025-10-09/9665844337957_f281516068ee349732d0_original.png").as_deref(),
        Some("https://avatars.slack-edge.com/2025-10-09/9665844337957_f281516068ee349732d0_192.png")
    );
    assert_eq!(smaller_picture("https://avatars.slack-edge.com/2025-10-09/x_512.png"), None);
    assert_eq!(smaller_picture("https://lh3.googleusercontent.com/a/abc=s96-c"), None);
    assert_eq!(smaller_picture("https://evil.example/avatars.slack-edge.com/x_original.png"), None);
}
