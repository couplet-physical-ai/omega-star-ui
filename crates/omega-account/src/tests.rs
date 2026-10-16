//! Against a stand-in Bingo: sign-in hand-off, refresh, a revoked key, sign-out, the MCP tools.

use std::collections::HashSet;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::extract::{Path, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get};
use axum::{Json, Router};
use omega_mcp::{Caller, CallerKind, ToolProvider};
use serde_json::{json, Value};

use crate::{Account, AccountConfig, AccountProvider, KeyStore, SignInWindow, SignedIn};

const PNG: &[u8] = b"\x89PNG\r\n\x1a\nfake";

#[derive(Default)]
struct Bingo {
    /// Live keys.
    keys: Mutex<HashSet<String>>,
    picture: Mutex<Option<String>>,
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
    let account = Account::new(AccountConfig { data_dir: dir.path().to_path_buf(), bingo_url: url, keys: keys.clone() });
    account.set_revoke_check_delay(Duration::from_millis(10));
    let window = Arc::new(FakeWindow { bingo: bingo.clone(), opened: Mutex::new(0), revoked: Mutex::new(vec![]), works: browser_revoke_works });
    account.set_window(window.clone());
    Rig { account, bingo, keys, window, _dir: dir }
}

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
    let again = Account::new(AccountConfig { data_dir: r._dir.path().to_path_buf(), bingo_url: r.account.bingo_url().into(), keys: r.keys.clone() });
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
    let off = Account::new(AccountConfig { data_dir: dir.path().to_path_buf(), bingo_url: "http://127.0.0.1:9".into(), keys });
    let s = off.refresh().await;
    assert!(s.signed_in && s.error.is_some(), "{s:?}");
}

#[tokio::test]
async fn a_profile_without_its_key_is_signed_out() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join(crate::account::ACCOUNT_FILE), r#"{"userId":"u","email":"a@exowatt.com","name":"A","signedInAt":"x"}"#).unwrap();
    let a = Account::new(AccountConfig { data_dir: dir.path().to_path_buf(), bingo_url: "http://127.0.0.1:9".into(), keys: Arc::new(MemKeys::default()) });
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
    assert!(again.first_text().unwrap().contains("Already signed in"));
    let out = p.call("omega_account_sign_out", json!({}), &caller).unwrap().await;
    let v: Value = serde_json::from_str(out.first_text().unwrap()).unwrap();
    assert_eq!(v["signedIn"], false);
    let opened = p.call("omega_account_sign_in", json!({}), &caller).unwrap().await;
    assert!(!opened.is_error && opened.first_text().unwrap().contains("window is open"));
}
