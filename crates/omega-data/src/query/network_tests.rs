use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;

use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use axum::routing::get;
use axum::{Json, Router};
use serde_json::{json, Value};

use super::{Api, Queries};

#[derive(Default)]
struct Fixture {
    fail: AtomicBool,
    hits: AtomicUsize,
}

async fn answer(State(state): State<Arc<Fixture>>, headers: HeaderMap) -> (StatusCode, Json<Value>) {
    assert_eq!(headers["authorization"], "Bearer os_test_mock");
    state.hits.fetch_add(1, Ordering::SeqCst);
    if state.fail.load(Ordering::SeqCst) {
        return (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(json!({"error":{"code":"unavailable","message":"native GET failed"}})),
        );
    }
    (StatusCode::OK, Json(json!({"items":[],"next_cursor":null})))
}

#[tokio::test]
async fn network_revalidation_rejects_transient_errors_even_when_a_cached_body_exists() {
    let state = Arc::new(Fixture::default());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let api = Arc::new(Api::new(&format!("http://{}", listener.local_addr().unwrap()), "test"));
    api.set_token(Some("os_test_mock".into()));
    let app = Router::new().route("/api/v1/documents", get(answer)).with_state(state.clone());
    let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let queries = Arc::new(Queries::new(api));
    let cached = queries.get("/documents", &[], Some(Duration::ZERO)).await.unwrap();
    state.fail.store(true, Ordering::SeqCst);
    assert_eq!(queries.get_network("/documents", &[]).await.unwrap_err().status, 503);
    assert_eq!(queries.get("/documents", &[], Some(Duration::ZERO)).await.unwrap(), cached);
    assert_eq!(queries.get_network("/documents", &[]).await.unwrap_err().status, 503);
    assert_eq!(state.hits.load(Ordering::SeqCst), 4);
    state.fail.store(false, Ordering::SeqCst);
    assert_eq!(queries.get_network("/documents", &[]).await.unwrap(), cached);
    server.abort();
}
