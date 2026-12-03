//! omega-data against a mock Omegastar: sign-in (OAuth loopback and pasted key), snapshot and
//! 304, deltas over the long-poll, backoff, 401, persistence, the query cache and writes.

mod common;

use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};

use common::{data, Host, Mock, EMAIL, PERSON};
use omega_data::mirror::MIRROR_FILE;
use serde_json::{json, Value};

fn mirror(d: &omega_data::OmegaData) -> Value {
    serde_json::from_str(&d.mirror_json()).unwrap()
}

fn part_numbers(m: &Value) -> Vec<String> {
    let mut out: Vec<String> = m["entities"]["parts"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| r["number"].as_str().unwrap().into())
        .collect();
    out.sort();
    out
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn mobile_client_registration_is_separate_from_desktop_loopback() {
    let mock = Mock::start().await;
    let dir = tempfile::tempdir().unwrap();
    let host = Host::new(&mock.url);
    let d = data(&host, dir.path(), &mock.url);
    d.start();

    let flow = d.begin_app_sign_in().await.unwrap();
    let authorize = url::Url::parse(&flow.authorize_url).unwrap();
    let query: std::collections::HashMap<_, _> = authorize.query_pairs().into_owned().collect();
    assert_eq!(
        query["redirect_uri"],
        "com.exowatt.omegastar://oauth/callback"
    );
    assert_eq!(query["client_id"], "client-0");
    assert_eq!(
        mock.registered_redirects("client-0"),
        vec![
            "http://127.0.0.1/callback".to_owned(),
            "com.exowatt.omegastar://oauth/callback".to_owned(),
        ]
    );
    assert!(host.saved.lock().unwrap().client_id.is_none());

    let second = d.begin_app_sign_in().await.unwrap();
    let authorize = url::Url::parse(&second.authorize_url).unwrap();
    let query: std::collections::HashMap<_, _> = authorize.query_pairs().into_owned().collect();
    assert_eq!(query["client_id"], "client-0", "app client is reused from local storage");
    assert_eq!(mock.hits.register.load(Ordering::SeqCst), 1);

    d.sign_in().await.unwrap();
    assert_eq!(host.saved.lock().unwrap().client_id.as_deref(), Some("client-1"));
    assert_eq!(mock.hits.register.load(Ordering::SeqCst), 2);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn oauth_loopback_sign_in_end_to_end() {
    let mock = Mock::start().await;
    let dir = tempfile::tempdir().unwrap();
    let host = Host::new(&mock.url);
    let d = data(&host, dir.path(), &mock.url);
    d.start();

    let st = d.sign_in().await.expect("signed in through the browser");
    assert!(st.signed_in);
    let account = st.account.clone().unwrap();
    assert_eq!(
        (
            account.email.as_str(),
            account.name.as_str(),
            account.person_id.as_str()
        ),
        (EMAIL, "Ada Lovelace", PERSON)
    );
    assert_eq!(st.via.as_deref(), Some("oauth_key"));
    let token = host.token.lock().unwrap().clone().unwrap();
    assert!(token.starts_with("os_oauth_") && mock.has_key(&token));
    let saved = host.saved.lock().unwrap().clone();
    assert_eq!(saved.client_id.as_deref(), Some("client-0"));
    assert_eq!(
        saved.account.as_ref().unwrap().key_id.as_deref(),
        Some("k-oauth-0")
    );

    tokio::time::sleep(Duration::from_millis(50)).await;
    let page = host.pages.lock().unwrap().last().cloned().unwrap();
    assert!(
        page.contains("Signed in") && page.contains(EMAIL) && page.contains("close this tab"),
        "{page}"
    );
    let ms = host.callback_ms.lock().unwrap()[0];
    println!("sign-in callback → page: {ms:.2} ms");

    host.until_status("the snapshot", |s| s["seq"] == 3).await;
    assert_eq!(part_numbers(&mirror(&d)), vec!["A-1", "A-2"]);

    // Again: the registered client is reused, the key replaced.
    d.sign_in().await.unwrap();
    assert_eq!(
        mock.hits.register.load(Ordering::SeqCst),
        1,
        "one registration per install and server"
    );
    assert_eq!(mock.hits.token.load(Ordering::SeqCst), 2);

    // Sign out: the app's OAuth key is revoked, the key and the mirror are gone.
    let path = d.mirror_path(PERSON);
    d.flush();
    assert!(path.exists());
    let token = host.token.lock().unwrap().clone().unwrap();
    let st = d.sign_out().await;
    assert!(!st.signed_in && st.account.is_none() && st.seq == 0 && st.counts.is_empty());
    assert!(!mock.has_key(&token), "revoked on the server");
    assert!(host.token.lock().unwrap().is_none());
    assert!(!path.exists() && !path.parent().unwrap().exists());
    let saved = host.saved.lock().unwrap().clone();
    assert!(
        saved.account.is_none() && saved.client_id.is_some(),
        "the client stays registered"
    );
    assert_eq!(host.last("os_reset"), Some(json!({})));
}

/// The loopback port in an authorize URL's `redirect_uri`.
fn loopback_port(authorize: &str) -> u16 {
    let url = url::Url::parse(authorize).unwrap();
    let redirect = url
        .query_pairs()
        .find(|(k, _)| k == "redirect_uri")
        .unwrap()
        .1
        .into_owned();
    url::Url::parse(&redirect).unwrap().port().unwrap()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_cancelled_or_refused_sign_in_reports_why() {
    let mock = Mock::start().await;
    let dir = tempfile::tempdir().unwrap();
    let host = Host::new(&mock.url);
    let d = data(&host, dir.path(), &mock.url);
    d.start();
    // A browser that never comes back: cancel ends the wait.
    host.saved.lock().unwrap().client_id = Some("client-gone".into());
    let d2 = d.clone();
    let wait = tokio::spawn(async move { d2.sign_in().await });
    tokio::time::sleep(Duration::from_millis(300)).await;
    let port = loopback_port(&host.opened.lock().unwrap()[0]);
    assert!(std::net::TcpStream::connect(("127.0.0.1", port)).is_ok());
    d.cancel_sign_in();
    let e = wait.await.unwrap().unwrap_err();
    assert_eq!(e.code, "cancelled");
    tokio::time::sleep(Duration::from_millis(50)).await;
    assert!(
        std::net::TcpStream::connect(("127.0.0.1", port)).is_err(),
        "the loopback listener is closed"
    );
    // A stale client is registered anew next time.
    let st = d.sign_in().await.unwrap();
    assert!(st.signed_in);
    assert_eq!(mock.hits.register.load(Ordering::SeqCst), 1);

    let e = d.sign_in_key("os_nope").await.unwrap_err();
    assert_eq!(e.status, 401);
    assert!(
        d.status().signed_in,
        "a refused paste leaves the session alone"
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn snapshot_then_deltas_then_restart_uses_the_cache() {
    let mock = Mock::start().await;
    let dir = tempfile::tempdir().unwrap();
    let host = Host::new(&mock.url);
    let d = data(&host, dir.path(), &mock.url);
    d.start();
    let st = d.sign_in_key("  os_personal ").await.unwrap();
    assert_eq!(st.via.as_deref(), Some("personal_key"));
    host.until_status("the snapshot", |s| {
        s["seq"] == 3 && s["counts"]["parts"] == 2
    })
    .await;
    assert!(host.count("os_reset") >= 1);

    // A change on the server wakes the long-poll: os_delta, the mirror, the status.
    let t = Instant::now();
    mock.upsert("parts", json!({"id": "p2", "number": "A-2b"}));
    mock.remove("parts", "p1");
    mock.upsert("lots", json!({"id": "l1", "part_id": "p2"}));
    host.until_status("seq 6", |s| s["seq"] == 6).await;
    println!(
        "server change → os_delta: {:.1} ms",
        t.elapsed().as_secs_f64() * 1000.0
    );
    assert!(
        t.elapsed() < Duration::from_secs(2),
        "the long-poll answers at once"
    );
    let deltas: Vec<Value> = host
        .events
        .lock()
        .unwrap()
        .iter()
        .filter(|(n, _)| n == "os_delta")
        .map(|(_, v)| v.clone())
        .collect();
    let last = deltas.last().unwrap();
    assert!(
        last["upserts"].is_object() && last["removed"].is_object() && last["touched"].is_object()
    );
    assert!(last.get("more").is_none());
    assert_eq!(part_numbers(&mirror(&d)), vec!["A-2b"]);
    assert_eq!(mirror(&d)["entities"]["lots"][0]["id"], "l1");
    let st = d.status();
    assert_eq!((st.counts["parts"], st.counts["lots"]), (1, 1));
    assert!(st.online && st.last_sync_at.is_some() && st.error.is_none());

    // Restart: the mirror comes off disk before any network, then the server says 304.
    d.flush();
    assert!(d.mirror_path(PERSON).ends_with(MIRROR_FILE) && d.mirror_path(PERSON).exists());
    d.shutdown();
    let host2 = Host::new(&mock.url);
    *host2.saved.lock().unwrap() = host.saved.lock().unwrap().clone();
    *host2.token.lock().unwrap() = host.token.lock().unwrap().clone();
    let snapshots = mock.hits.snapshot.load(Ordering::SeqCst);
    let d2 = data(&host2, dir.path(), &mock.url);
    let t = Instant::now();
    d2.start();
    host2
        .until("os_reset from disk", |ev| {
            ev.iter().any(|(n, _)| n == "os_reset")
        })
        .await;
    println!(
        "restart → os_reset (mirror from disk): {:.1} ms",
        t.elapsed().as_secs_f64() * 1000.0
    );
    assert_eq!(part_numbers(&mirror(&d2)), vec!["A-2b"]);
    host2
        .until("a 304", |_| {
            mock.hits.not_modified.load(Ordering::SeqCst) == 1
        })
        .await;
    assert_eq!(mock.hits.snapshot.load(Ordering::SeqCst), snapshots + 1);
    assert_eq!(d2.status().seq, 6);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn errors_back_off_then_recover_and_401_signs_out() {
    let mock = Mock::start().await;
    let dir = tempfile::tempdir().unwrap();
    let host = Host::new(&mock.url);
    let d = data(&host, dir.path(), &mock.url);
    d.start();
    mock.fail_next(2);
    let t = Instant::now();
    d.sign_in_key("os_personal").await.unwrap();
    host.until_status("offline", |s| {
        s["online"] == false
            && s["error"]
                .as_str()
                .is_some_and(|e| e.contains("unavailable"))
    })
    .await;
    host.until_status("recovered", |s| s["online"] == true && s["seq"] == 3)
        .await;
    let took = t.elapsed();
    println!(
        "two 503s → recovered in {:.0} ms",
        took.as_secs_f64() * 1000.0
    );
    assert!(
        took >= Duration::from_millis(1000) && took < Duration::from_secs(4),
        "backoff 0.5 s then 1 s (±25 %): {took:?}"
    );

    // os_sync_now ends a backoff wait early.
    mock.fail_next(3);
    mock.upsert("parts", json!({"id": "p9", "number": "A-9"}));
    host.until_status("offline again", |s| s["online"] == false)
        .await;
    for _ in 0..3 {
        tokio::time::sleep(Duration::from_millis(30)).await;
        d.sync_now();
    }
    host.until_status("caught up", |s| s["seq"] == 4 && s["online"] == true)
        .await;

    // The key is revoked elsewhere: signed out, but the cached mirror and account stay.
    mock.revoke_all();
    *host.token.lock().unwrap() = Some("os_gone".into());
    d.api().set_token(Some("os_gone".into()));
    d.sync_now();
    host.until_status("signed out by 401", |s| s["signedIn"] == false)
        .await;
    let st = d.status();
    assert!(st.account.is_some() && st.seq == 4 && st.error.is_some());
    assert!(
        host.token.lock().unwrap().is_none(),
        "the refused key is forgotten"
    );
    let e = d.query("/parts", None, None).await.unwrap_err();
    assert_eq!(e.code, "signed_out");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_token_refused_elsewhere_signs_out_only_if_still_in_use() {
    let mock = Mock::start().await;
    let dir = tempfile::tempdir().unwrap();
    let host = Host::new(&mock.url);
    let d = data(&host, dir.path(), &mock.url);
    d.start();
    d.sign_in().await.unwrap();
    let token = host.token.lock().unwrap().clone().unwrap();
    d.token_refused("os_oauth_an_older_one");
    assert!(d.status().signed_in, "a stale token's 401 changes nothing");
    d.token_refused(&token);
    assert!(!d.status().signed_in);
    assert!(host.token.lock().unwrap().is_none(), "the refused token is forgotten");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn queries_are_cached_deduped_and_invalidated_by_deltas() {
    let mock = Mock::start().await;
    let dir = tempfile::tempdir().unwrap();
    let host = Host::new(&mock.url);
    let d = data(&host, dir.path(), &mock.url);
    d.start();
    d.sign_in_key("os_personal").await.unwrap();
    host.until_status("synced", |s| s["seq"] == 3).await;

    // Five at once: one request.
    let q = json!({"q": "A"});
    let calls = (0..5).map(|_| {
        let (d, q) = (d.clone(), q.clone());
        tokio::spawn(async move { d.query("/api/v1/parts", Some(&q), None).await })
    });
    for c in calls {
        let body: Value = serde_json::from_str(&c.await.unwrap().unwrap()).unwrap();
        assert_eq!(body["q"], "A");
    }
    assert_eq!(mock.hits.parts_get.load(Ordering::SeqCst), 1);
    let t = Instant::now();
    d.query("/parts?q=A", None, None).await.unwrap();
    assert!(
        t.elapsed() < Duration::from_millis(5),
        "a fresh hit is memory"
    );
    assert_eq!(
        mock.hits.parts_get.load(Ordering::SeqCst),
        1,
        "?q=A in the path is the same query"
    );

    // A parts delta invalidates it: the next read fetches.
    mock.upsert("parts", json!({"id": "p3", "number": "A-3"}));
    host.until_status("seq 4", |s| s["seq"] == 4).await;
    let body: Value =
        serde_json::from_str(&d.query("/parts", Some(&q), None).await.unwrap()).unwrap();
    assert_eq!(body["data"].as_array().unwrap().len(), 3);
    assert_eq!(mock.hits.parts_get.load(Ordering::SeqCst), 2);

    // Older than maxAge: the cached body now, a refresh behind it.
    tokio::time::sleep(Duration::from_millis(20)).await;
    d.query("/parts", Some(&q), Some(Duration::from_millis(10)))
        .await
        .unwrap();
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert_eq!(mock.hits.parts_get.load(Ordering::SeqCst), 3);
    // maxAge 0: always fetched.
    d.query("/parts", Some(&q), Some(Duration::ZERO))
        .await
        .unwrap();
    assert_eq!(mock.hits.parts_get.load(Ordering::SeqCst), 4);

    d.query_network("/parts", Some(&q)).await.unwrap();
    assert_eq!(mock.hits.parts_get.load(Ordering::SeqCst), 5);
    assert!(d.query_network("https://elsewhere.example/x", None).await.is_err());

    let e = d.query("/nope", None, None).await.unwrap_err();
    assert_eq!(e.status, 404);
    assert!(d
        .query("https://elsewhere.example/x", None, None)
        .await
        .is_err());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn writes_carry_idempotency_and_agent() {
    let mock = Mock::start().await;
    let dir = tempfile::tempdir().unwrap();
    let host = Host::new(&mock.url);
    let d = data(&host, dir.path(), &mock.url);
    d.start();
    d.sign_in_key("os_personal").await.unwrap();

    let out = d
        .write(
            "post",
            "/parts",
            Some(&json!({"number": "B-1"})),
            None,
            Some("jev"),
        )
        .await
        .unwrap();
    assert_eq!(
        serde_json::from_str::<Value>(&out).unwrap()["number"],
        "B-1"
    );
    d.write(
        "POST",
        "/api/v1/parts",
        Some(&json!({"number": "B-2"})),
        Some("my-key"),
        None,
    )
    .await
    .unwrap();
    let w = mock.writes();
    let generated = uuid::Uuid::parse_str(w[0].0.as_deref().unwrap()).unwrap();
    assert_eq!(generated.get_version_num(), 7);
    assert_eq!(w[0].1.as_deref(), Some("jev"));
    assert_eq!(
        (w[1].0.as_deref(), w[1].1.as_deref()),
        (Some("my-key"), None)
    );
    let e = d
        .write("GET", "/parts", None, None, None)
        .await
        .unwrap_err();
    assert_eq!(e.code, "invalid_request");
    host.until_status("the writes come back through sync", |s| {
        s["counts"]["parts"] == 4
    })
    .await;
}

#[tokio::test]
async fn signed_out_start_is_instant_and_quiet() {
    let host = Host::new("http://127.0.0.1:9");
    let dir = tempfile::tempdir().unwrap();
    let d = data(&host, dir.path(), "http://127.0.0.1:9");
    d.start();
    host.until_status("a first status", |s| s["signedIn"] == false)
        .await;
    let st = d.status();
    assert!(!st.signed_in && !st.syncing && st.account.is_none());
    assert_eq!(st.server_url, "http://127.0.0.1:9");
    assert_eq!(&*d.mirror_json(), r#"{"seq":0,"mirror":{},"entities":{}}"#);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn clear_cache_drops_the_mirror_and_resyncs() {
    let mock = Mock::start().await;
    let dir = tempfile::tempdir().unwrap();
    let host = Host::new(&mock.url);
    let d = data(&host, dir.path(), &mock.url);
    d.start();
    d.sign_in_key("os_personal").await.unwrap();
    host.until_status("synced", |s| s["seq"] == 3).await;
    d.query("/parts", None, None).await.unwrap();
    d.flush();
    let path = d.mirror_path(PERSON);
    assert!(path.exists());
    let (snapshots, resets) = (
        mock.hits.snapshot.load(Ordering::SeqCst),
        host.count("os_reset"),
    );

    let st = d.clear_cache();
    assert!(st.signed_in && st.account.is_some(), "the account stays");
    assert_eq!(st.seq, 0);
    assert!(!path.exists(), "the mirror file is gone");
    assert!(host.token.lock().unwrap().is_some(), "the key stays");
    host.until_status("a fresh snapshot", |s| s["seq"] == 3)
        .await;
    assert_eq!(mock.hits.snapshot.load(Ordering::SeqCst), snapshots + 1);
    assert_eq!(
        mock.hits.not_modified.load(Ordering::SeqCst),
        0,
        "no If-None-Match"
    );
    assert!(
        host.count("os_reset") >= resets + 2,
        "cleared, then the snapshot"
    );
    assert_eq!(part_numbers(&mirror(&d)), vec!["A-1", "A-2"]);
    d.query("/parts", None, None).await.unwrap();
    assert_eq!(
        mock.hits.parts_get.load(Ordering::SeqCst),
        2,
        "the query cache was dropped"
    );

    // Signed out: only the (empty) cache is cleared, nothing syncs.
    d.sign_out().await;
    let st = d.clear_cache();
    assert!(!st.signed_in && !st.syncing && st.seq == 0);
}

/// A key pasted in Settings › Connections, with the browser sign-in's token taking precedence.
fn split_host(url: &str) -> std::sync::Arc<Host> {
    let host = Host::new(url);
    host.split.store(true, Ordering::SeqCst);
    host
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_pasted_key_is_the_same_identity_as_a_sign_in() {
    let mock = Mock::start().await;
    let dir = tempfile::tempdir().unwrap();
    let host = split_host(&mock.url);
    *host.key.lock().unwrap() = Some("os_personal".into());
    let d = data(&host, dir.path(), &mock.url);
    d.start();
    host.until_status("taken up", |s| s["signedIn"] == true && s["seq"] == 3)
        .await;
    assert_eq!(d.status().via.as_deref(), Some("personal_key"));
    assert!(host.token.lock().unwrap().is_none(), "the key isn't copied into the token");
    assert_eq!(host.saved.lock().unwrap().account.as_ref().unwrap().person_id, PERSON);

    // The key is the identity, so signing out forgets it; pasting it again signs in again.
    assert!(!d.sign_out().await.signed_in);
    assert!(host.key.lock().unwrap().is_none());
    *host.key.lock().unwrap() = Some("os_personal".into());
    d.reconcile(None).await;
    assert!(d.status().signed_in);
    let resets = host.count("os_reset");
    d.reconcile(None).await;
    assert_eq!(host.count("os_reset"), resets, "nothing changed, nothing done");

    // A token wins over the key; signing out of it falls back to the key.
    *host.token.lock().unwrap() = Some("os_personal".into());
    let st = d.sign_out().await;
    assert!(st.signed_in && host.token.lock().unwrap().is_none() && host.key.lock().unwrap().is_some());

    // Removing the key signs out here.
    *host.key.lock().unwrap() = None;
    d.reconcile(None).await;
    assert!(!d.status().signed_in && d.status().account.is_none());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_new_url_moves_to_that_server() {
    let (a, b) = (Mock::start().await, Mock::start().await);
    b.upsert("parts", json!({"id": "p9", "number": "B-9"}));
    let dir = tempfile::tempdir().unwrap();
    let host = split_host(&a.url);
    let d = data(&host, dir.path(), &a.url);
    d.start();
    d.sign_in_key("os_personal").await.unwrap();
    host.until_status("a's snapshot", |s| s["seq"] == 3).await;
    host.saved.lock().unwrap().url = b.url.clone();
    host.saved.lock().unwrap().account = None;
    d.reconcile(Some(&b.url)).await;
    host.until_status("b's snapshot", |s| s["serverUrl"] == b.url.as_str() && s["counts"]["parts"] == 3)
        .await;
    assert!(part_numbers(&mirror(&d)).contains(&"B-9".to_string()));
    assert_eq!(d.server(), b.url.trim_end_matches('/'));
}
