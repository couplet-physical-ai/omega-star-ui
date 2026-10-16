use super::*;
use axum::{body::Body, http::HeaderMap, response::IntoResponse, routing::get, Json, Router};
use serde_json::json;
use std::sync::{
    atomic::{AtomicUsize, Ordering},
    Arc,
};

async fn server(app: Router) -> (String, tokio::task::JoinHandle<()>) {
    let socket = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", socket.local_addr().unwrap());
    let task = tokio::spawn(async move { axum::serve(socket, app).await.unwrap() });
    (base, task)
}

#[test]
fn redirect_is_https_and_matches_the_native_bucket_and_exact_key() {
    let doc = survey::tests::fixture(0);
    let video = survey::validate_document(&doc, &doc.id, None).unwrap();
    let blob = survey::tests::blob(&video);
    let good = format!("https://{}.s3.us-east-1.amazonaws.com/{}?X-Amz-Signature=private", blob.bucket, blob.key);
    assert!(storage_url(&good, &blob).is_ok());
    for bad in [
        good.replace("https://", "http://"),
        good.replace(".amazonaws.com", ".amazonaws.com.evil.test"),
        good.replace(&blob.bucket, "foreign-bucket"),
        good.replace(&blob.key, "different/key"),
        good.replace("https://", "https://user:secret@"),
        format!("{good}#fragment"),
        "https://127.0.0.1/private".into(),
    ] {
        assert!(storage_url(&bad, &blob).is_err());
    }
}

#[test]
fn signed_out_refuses_and_storage_client_has_no_bearer_or_cookies() {
    let api = Api::new("http://127.0.0.1:9", "test");
    assert!(Reader::new(&api).is_err());
    api.set_token(Some("os_test_only_not_a_real_key".into()));
    let reader = Reader::new(&api).unwrap();
    let request = reader.storage.get("https://example.s3.amazonaws.com/object").build().unwrap();
    assert!(!request.headers().contains_key(header::AUTHORIZATION));
    assert!(!request.headers().contains_key(header::COOKIE));
    api.set_token(None);
    assert!(reader.current().is_err());
}

#[tokio::test]
async fn api_redirect_never_receives_the_person_credential() {
    let hits = Arc::new(AtomicUsize::new(0));
    let count = hits.clone();
    let (target, target_task) = server(Router::new().route(
        "/steal",
        get(move || {
            let count = count.clone();
            async move {
                count.fetch_add(1, Ordering::SeqCst);
                "refused"
            }
        }),
    ))
    .await;
    let location = format!("{target}/steal");
    let (base, task) = server(Router::new().route(
        "/api/v1/auth/me",
        get(move || {
            let location = location.clone();
            async move { (StatusCode::FOUND, [(header::LOCATION, location)]) }
        }),
    ))
    .await;
    let api = Api::new(&base, "test");
    api.set_token(Some("os_test_only_not_a_real_key".into()));
    assert!(Reader::new(&api).unwrap().person("person").await.is_err());
    assert_eq!(hits.load(Ordering::SeqCst), 0);
    task.abort();
    target_task.abort();
}

#[tokio::test]
async fn person_check_rejects_service_and_changed_person_even_with_a_valid_key() {
    for actor in [
        json!({"person_id":"owner", "agent_id":"sim", "via":"service_key"}),
        json!({"person_id":"another", "agent_id":null, "via":"personal_key"}),
    ] {
        let (base, task) = server(Router::new().route(
            "/api/v1/auth/me",
            get(move |headers: HeaderMap| {
                let actor = actor.clone();
                async move {
                    assert_eq!(headers.get(header::AUTHORIZATION).unwrap(), "Bearer os_test_only_not_a_real_key");
                    Json(actor)
                }
            }),
        ))
        .await;
        let api = Api::new(&base, "test");
        api.set_token(Some("os_test_only_not_a_real_key".into()));
        assert!(Reader::new(&api).unwrap().person("owner").await.is_err());
        task.abort();
    }
}

#[tokio::test]
async fn normal_person_bound_desktop_oauth_client_is_accepted_but_sim_is_not() {
    for kind in ["oauth_client", "sim"] {
        let (base, task) = server(Router::new().route(
            "/api/v1/auth/me",
            get(move || async move {
                Json(json!({"person_id":"person", "agent_id":"desktop-client", "agent_kind":kind,
                "owner_verified":true, "via":"oauth_key"}))
            }),
        ))
        .await;
        let api = Api::new(&base, "test");
        api.set_token(Some("os_test_only_not_a_real_key".into()));
        let result = Reader::new(&api).unwrap().person("person").await;
        assert_eq!(result.is_ok(), kind == "oauth_client");
        task.abort();
    }
}

#[tokio::test]
async fn streamed_bytes_verify_hash_size_and_refuse_oversize() {
    let (base, task) = server(
        Router::new()
            .route("/bytes", get(|| async { "video bytes" }))
            .route("/large", get(|| async { Body::from("this is too large") })),
    )
    .await;
    let media = test_media("3ec858441f817e2ab9adc8be6055bbab79225c0d3b28a9a4bac9cf6951b564e5", 11);
    let response = client(false).unwrap().get(format!("{base}/bytes")).send().await.unwrap();
    // An incorrect hash is rejected even when the byte count matches.
    assert!(verified(response, &media).await.is_err());
    let response = client(false).unwrap().get(format!("{base}/large")).send().await.unwrap();
    assert!(bounded(response, 4).await.is_err());
    let response = client(false).unwrap().get(format!("{base}/bytes")).send().await.unwrap();
    let media = test_media(&hex::encode(Sha256::digest(b"video bytes")), 11);
    assert_eq!(verified(response, &media).await.unwrap(), &b"video bytes"[..]);
    task.abort();
}

#[tokio::test]
async fn chunked_response_without_content_length_still_obeys_the_limit() {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let task = tokio::spawn(async move {
        let (mut stream, _) = listener.accept().await.unwrap();
        let mut request = [0u8; 4096];
        assert!(stream.read(&mut request).await.unwrap() > 0);
        stream
            .write_all(b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n5\r\nfirst\r\n5\r\nextra\r\n0\r\n\r\n")
            .await
            .unwrap();
    });
    let response = client(false).unwrap().get(&base).send().await.unwrap();
    assert_eq!(response.content_length(), None);
    assert!(bounded(response, 8).await.is_err());
    task.await.unwrap();
}

#[tokio::test]
async fn second_storage_redirect_and_non_200_content_are_refused() {
    let (base, task) = server(Router::new().route(
        "/bytes",
        get(|| async {
            (StatusCode::FOUND, [(header::LOCATION, "https://foreign.test/signed-secret")]).into_response()
        }),
    ))
    .await;
    let response = client(false).unwrap().get(format!("{base}/bytes")).send().await.unwrap();
    assert!(status_ok(&response).is_err());
    assert!(!network().to_string().contains("signed-secret"));
    task.abort();
}

#[test]
fn configured_origin_cannot_smuggle_a_path_host_or_query() {
    assert!(base_ok("https://omegastar.exowatt.com").is_ok());
    for bad in [
        "https://omegastar.exowatt.com.evil.test",
        "http://omegastar.exowatt.com",
        "https://user:password@omegastar.exowatt.com",
        "https://omegastar.exowatt.com/path",
        "https://omegastar.exowatt.com?token=secret",
    ] {
        assert!(base_ok(bad).is_err());
    }
}

fn test_media(sha: &str, size: u64) -> Media {
    Media { blob_id: uuid::Uuid::now_v7().to_string(), sha: sha.into(), size, content_type: "video/mp4".into() }
}

#[tokio::test]
async fn full_reader_plays_a_scene_clip_over_authenticated_http() {
    let bytes = Bytes::from_static(b"recorded scene clip bytes");
    let sha = hex::encode(Sha256::digest(&bytes));
    let (document, ids) = survey::tests::scene(&[(&sha, bytes.len() as u64)]);
    let video = survey::validate_document(&document, &document.id, Some(&ids[0])).unwrap();
    let router = fixture_router(document.clone(), survey::tests::blob(&video), bytes.clone());
    let (base, task) = server(router).await;
    let api = Api::new(&base, "test");
    api.set_token(Some("os_test_only_not_a_real_key".into()));
    assert_eq!(load(&api, &document.id, Some(&ids[0]), "person").await.unwrap(), bytes);
    assert!(load(&api, &document.id, None, "person").await.is_err());
    task.abort();
}

#[tokio::test]
async fn full_reader_preserves_survey_video_playback() {
    let bytes = Bytes::from_static(b"recorded video bytes");
    let mut document = survey::tests::fixture(0);
    let mut body: serde_json::Value = serde_json::from_str(&document.body).unwrap();
    body["artifact"]["sha256"] = json!(hex::encode(Sha256::digest(&bytes)));
    body["artifact"]["size_bytes"] = json!(bytes.len());
    document.body = body.to_string();
    let media = survey::validate_document(&document, &document.id, None).unwrap();
    let (base, task) = server(fixture_router(document.clone(), survey::tests::blob(&media), bytes.clone())).await;
    let api = Api::new(&base, "test");
    api.set_token(Some("os_test_only_not_a_real_key".into()));
    assert_eq!(load(&api, &document.id, None, "person").await.unwrap(), bytes);
    task.abort();
}

#[tokio::test]
async fn full_reader_downloads_only_the_own_authenticated_lidar_csv() {
    let bytes = Bytes::from_static(b"x,y,z\n0,1,2\n");
    let sha = hex::encode(Sha256::digest(&bytes));
    let document = survey::tests::lidar(&sha, bytes.len() as u64);
    let media = survey::validate_document(&document, &document.id, None).unwrap();
    let router = fixture_router(document.clone(), survey::tests::blob(&media), bytes.clone());
    let (base, task) = server(router).await;
    let api = Api::new(&base, "test");
    api.set_token(Some("os_test_only_not_a_real_key".into()));
    assert_eq!(load(&api, &document.id, None, "person").await.unwrap(), bytes);
    assert_eq!(load(&api, &document.id, Some(&media.blob_id), "person").await.unwrap(), bytes);
    assert!(load(&api, &document.id, Some(&uuid::Uuid::now_v7().to_string()), "person").await.is_err());
    assert!(load(&api, &document.id, None, "another-person").await.is_err());
    api.set_token(None);
    assert!(load(&api, &document.id, None, "person").await.is_err());
    task.abort();
}

#[tokio::test]
async fn full_reader_accepts_published_legacy_lidar_envelope() {
    let bytes = Bytes::from_static(b"t_s,x_m,y_m,z_m,ground\n0,1,2,3,1\n");
    let sha = hex::encode(Sha256::digest(&bytes));
    let mut document = survey::tests::lidar(&sha, bytes.len() as u64);
    document.schema = None;
    document.kind = None;
    let media = survey::validate_document(&document, &document.id, None).unwrap();
    let (base, task) = server(fixture_router(document.clone(), survey::tests::blob(&media), bytes.clone())).await;
    let api = Api::new(&base, "test");
    api.set_token(Some("os_test_only_not_a_real_key".into()));
    assert_eq!(load(&api, &document.id, None, "person").await.unwrap(), bytes);
    task.abort();
}

#[tokio::test]
async fn full_reader_refuses_lidar_mime_and_download_hash_mismatch() {
    let bytes = Bytes::from_static(b"x,y,z\n0,1,2\n");
    let sha = hex::encode(Sha256::digest(&bytes));
    let document = survey::tests::lidar(&sha, bytes.len() as u64);
    let media = survey::validate_document(&document, &document.id, None).unwrap();
    let mut mismatched = survey::tests::blob(&media);
    mismatched.content_type = "text/html".into();
    let (base, task) = server(fixture_router(document.clone(), mismatched, bytes.clone())).await;
    let api = Api::new(&base, "test");
    api.set_token(Some("os_test_only_not_a_real_key".into()));
    assert!(load(&api, &document.id, None, "person").await.is_err());
    task.abort();
    let tampered = Bytes::from_static(b"x,y,z\n0,1,3\n");
    let (base, task) = server(fixture_router(document.clone(), survey::tests::blob(&media), tampered)).await;
    let api = Api::new(&base, "test");
    api.set_token(Some("os_test_only_not_a_real_key".into()));
    assert!(load(&api, &document.id, None, "person").await.is_err());
    task.abort();
}

#[tokio::test]
#[ignore = "requires the recorded camera file via OMEGA_SURVEY_FIXTURE_VIDEO"]
async fn full_reader_verifies_the_recorded_survey_video_over_authenticated_http() {
    let path = std::env::var("OMEGA_SURVEY_FIXTURE_VIDEO").expect("set the robot-0 video path");
    let bytes = Bytes::from(std::fs::read(path).unwrap());
    let document = survey::tests::fixture(0);
    let id = document.id.clone();
    let video = survey::validate_document(&document, &id, None).unwrap();
    let router = fixture_router(document, survey::tests::blob(&video), bytes.clone());
    let (base, task) = server(router).await;
    let api = Api::new(&base, "test");
    api.set_token(Some("os_test_only_not_a_real_key".into()));
    let actual = load(&api, &id, None, "person").await.unwrap();
    assert_eq!(actual, bytes);
    task.abort();
}

fn fixture_router(document: Document, blob: Blob, bytes: Bytes) -> Router {
    let doc_path = format!("/api/v1/documents/{}", document.id);
    let blob_path = format!("/api/v1/blobs/{}", blob.id);
    let content_path = format!("{blob_path}/content");
    let mut document = serde_json::to_value(document).unwrap();
    document.as_object_mut().unwrap().retain(|_, value| !value.is_null());
    let mime = header::HeaderValue::from_str(&blob.content_type).unwrap();
    let blob = serde_json::to_value(blob).unwrap();
    Router::new()
        .route(
            "/api/v1/auth/me",
            get(|| async {
                Json(json!({"person_id":"person", "agent_id":"desktop-client", "agent_kind":"oauth_client",
                "owner_verified":true, "via":"oauth_key"}))
            }),
        )
        .route(
            &doc_path,
            get(move || {
                let d = document.clone();
                async move { Json(d) }
            }),
        )
        .route(
            &blob_path,
            get(move || {
                let b = blob.clone();
                async move { Json(b) }
            }),
        )
        .route(
            &content_path,
            get(move |headers: HeaderMap| {
                let bytes = bytes.clone();
                let mime = mime.clone();
                async move {
                    assert_eq!(headers.get(header::AUTHORIZATION).unwrap(), "Bearer os_test_only_not_a_real_key");
                    ([(header::CONTENT_TYPE, mime)], bytes)
                }
            }),
        )
}
