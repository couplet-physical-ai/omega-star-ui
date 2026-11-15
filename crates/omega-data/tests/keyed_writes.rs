// A keyed write answered 429 was not processed (docs-ship, Nov 14): the app sends it again, same key and same body,
// after the wait the server asked for (header, else the body's retry_after_s), at most twice and 30 s in all.
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axum::http::{HeaderMap, StatusCode};
use axum::response::IntoResponse;
use axum::routing::post;
use axum::Router;
use omega_data::api::{Api, Write};
use reqwest::Method;
use serde_json::{json, Value};

/// Per key: how many 429s to answer before a 201, the Retry-After header (None: say it in the body only).
type Plan = HashMap<String, (usize, Option<&'static str>)>;

#[derive(Default)]
struct Server {
    plan: Mutex<Plan>,
    sent: Mutex<Vec<(String, Value, Instant)>>,
}

async fn handle(st: Arc<Server>, h: HeaderMap, body: String) -> axum::response::Response {
    let key = h.get("idempotency-key").and_then(|v| v.to_str().ok()).unwrap_or_default().to_string();
    st.sent.lock().unwrap().push((key.clone(), serde_json::from_str(&body).unwrap_or(Value::Null), Instant::now()));
    let mut plan = st.plan.lock().unwrap();
    let Some((left, header)) = plan.get_mut(&key).filter(|(n, _)| *n > 0) else {
        return (StatusCode::CREATED, axum::Json(json!({ "key": key }))).into_response();
    };
    *left -= 1;
    let body = r#"{"error":{"code":"rate_limited","message":"too many keyed writes","retry_after_s":0.3}}"#;
    match header {
        Some(after) => (StatusCode::TOO_MANY_REQUESTS, [("retry-after", after.to_string())], body).into_response(),
        None => (StatusCode::TOO_MANY_REQUESTS, body).into_response(),
    }
}

async fn serve(plan: Plan) -> (Arc<Server>, Arc<Api>) {
    let st = Arc::new(Server { plan: Mutex::new(plan), ..Default::default() });
    let s = st.clone();
    let app = Router::new().route("/api/v1/things", post(move |h: HeaderMap, b: String| handle(s.clone(), h, b)));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let api = Arc::new(Api::new(&url, "test"));
    api.set_token(Some("os_test".into()));
    (st, api)
}

async fn write(api: &Api, key: &str) -> Result<Reply, omega_data::ApiError> {
    let body = json!({ "name": "valve", "qty": 3 });
    let w = Write { method: Method::POST, path: "/things", query: &[], body: Some(&body), idempotency_key: key, agent: None };
    api.write(&w).await.map(|r| Reply { status: r.status })
}

#[derive(Debug)]
struct Reply {
    status: u16,
}

fn sends(st: &Server, key: &str) -> Vec<(Value, Instant)> {
    st.sent.lock().unwrap().iter().filter(|(k, ..)| k == key).map(|(_, b, t)| (b.clone(), *t)).collect()
}

#[tokio::test]
async fn two_429s_then_stored_is_a_success_sent_again_with_the_same_key_and_body() {
    let (st, api) = serve(Plan::from([("k1".to_string(), (2, Some("0.2")))])).await;
    assert_eq!(write(&api, "k1").await.unwrap().status, 201);
    let s = sends(&st, "k1");
    assert_eq!(s.len(), 3, "the first send and two resends, all with key k1");
    assert!(s.iter().all(|(b, _)| *b == json!({ "name": "valve", "qty": 3 })), "the identical body each time");
    assert!(s[1].1 - s[0].1 >= Duration::from_millis(200), "the header's wait, before the resend");
}

#[tokio::test]
async fn without_the_header_the_bodys_retry_after_s_is_the_wait() {
    let (st, api) = serve(Plan::from([("k2".to_string(), (1, None))])).await;
    assert_eq!(write(&api, "k2").await.unwrap().status, 201);
    let s = sends(&st, "k2");
    assert!(s.len() == 2 && s[1].1 - s[0].1 >= Duration::from_millis(300), "{s:?}");
}

#[tokio::test]
async fn a_third_429_or_a_wait_past_30_s_in_all_is_the_callers_error_and_a_retry_reuses_the_key() {
    let (st, api) = serve(Plan::from([("k3".to_string(), (3, Some("0.1"))), ("k4".to_string(), (1, Some("31")))])).await;
    let e = write(&api, "k3").await.unwrap_err();
    assert_eq!((e.status, e.code.as_str(), sends(&st, "k3").len()), (429, "rate_limited", 3), "two resends, then the error");
    assert_eq!(write(&api, "k3").await.unwrap().status, 201, "the caller's own retry, same key");
    assert_eq!(sends(&st, "k3").len(), 4);
    let t0 = Instant::now();
    assert_eq!(write(&api, "k4").await.unwrap_err().status, 429, "31 s is past the 30 s it waits silently");
    assert!(sends(&st, "k4").len() == 1 && t0.elapsed() < Duration::from_secs(2));
}
