use super::*;
use serde_json::json;

/// A recorded survey camera document as Omegastar serves it, with fresh ids (no pinned identity).
pub(crate) fn fixture(index: usize) -> Document {
    let cases: Vec<Value> = serde_json::from_str(include_str!("fixtures.json")).unwrap();
    let mut doc = cases[index].clone();
    doc["id"] = json!(Uuid::now_v7().to_string());
    doc["blob_id"] = json!(Uuid::now_v7().to_string());
    doc["schema"] = json!(SURVEY_SCHEMA);
    doc["kind"] = json!("survey-video");
    serde_json::from_value(doc).unwrap()
}

/// A scene document listing two clips.
pub(crate) fn scene(clips: &[(&str, u64)]) -> (Document, Vec<String>) {
    let ids: Vec<String> = clips.iter().map(|_| Uuid::now_v7().to_string()).collect();
    let media: Vec<Value> = ids
        .iter()
        .zip(clips)
        .map(|(id, (sha, size))| json!({"blob_id": id, "sha256": sha, "size_bytes": size, "content_type": "video/mp4"}))
        .collect();
    let body = json!({"schema": SCENE_SCHEMA, "scene": {"id": "assembly"}, "media": media}).to_string();
    let doc =
        Document { id: Uuid::now_v7().to_string(), body, blob_id: None, schema: Some(SCENE_SCHEMA.into()), kind: None };
    (doc, ids)
}

pub(crate) fn blob(media: &Media) -> Blob {
    Blob {
        id: media.blob_id.clone(),
        sha256: media.sha.clone(),
        size_bytes: media.size,
        content_type: media.content_type.clone(),
        kind: "blob".into(),
        bucket: "example-media-bucket".into(),
        key: format!("sha256/{}/{}/{}", &media.sha[..2], &media.sha[2..4], media.sha),
    }
}

pub(crate) fn lidar(sha: &str, size: u64) -> Document {
    Document {
        id: Uuid::now_v7().to_string(),
        blob_id: Some(Uuid::now_v7().to_string()),
        schema: Some(SURVEY_SCHEMA.into()),
        kind: Some("survey-lidar".into()),
        body: json!({"schema": SURVEY_SCHEMA, "artifact": {
            "sensor_kind": "lidar", "content_type": "text/csv", "sha256": sha, "size_bytes": size
        }})
        .to_string(),
    }
}

const SHA_A: &str = "8fdf99dc0c221704eb5c57ae2efcb45c7f5f769d6c77bbea94fbbbdf0257c199";
const SHA_B: &str = "cc84b000bee96c141506c8991ab27d8abb195c11b3d5e1b0942fbf10b05416c5";

#[test]
fn survey_documents_play_their_own_blob_with_the_declared_hash_and_size() {
    for i in 0..2 {
        let doc = fixture(i);
        let media = validate_document(&doc, &doc.id, None).unwrap();
        assert_eq!(Some(media.blob_id.as_str()), doc.blob_id.as_deref());
        assert_eq!(media.sha, [SHA_A, SHA_B][i]);
        assert_eq!(media.content_type, "video/mp4");
        validate_blob(&blob(&media), &media).unwrap();
        assert!(validate_document(&doc, &doc.id, Some(&media.blob_id)).is_ok());
        assert!(validate_document(&doc, &doc.id, Some(&Uuid::now_v7().to_string())).is_err());
    }
}

#[test]
fn scene_documents_play_only_the_clips_they_list() {
    let (doc, ids) = scene(&[(SHA_A, 10), (SHA_B, 20)]);
    let second = validate_document(&doc, &doc.id, Some(&ids[1])).unwrap();
    assert_eq!((second.sha.as_str(), second.size, second.content_type.as_str()), (SHA_B, 20, "video/mp4"));
    assert!(validate_document(&doc, &doc.id, None).is_err());
    assert!(validate_document(&doc, &doc.id, Some(&Uuid::now_v7().to_string())).is_err());
    let (oversize, ids) = scene(&[(SHA_A, MAX_VIDEO + 1)]);
    assert!(validate_document(&oversize, &oversize.id, Some(&ids[0])).is_err());
    let (bad_hash, ids) = scene(&[("not-a-hash", 10)]);
    assert!(validate_document(&bad_hash, &bad_hash.id, Some(&ids[0])).is_err());
}

#[test]
fn swapped_identity_untyped_and_mislabelled_documents_refuse() {
    let doc = fixture(0);
    assert!(validate_document(&doc, &Uuid::now_v7().to_string(), None).is_err());
    let mut untyped = fixture(0);
    untyped.schema = None;
    let mut body: Value = serde_json::from_str(&untyped.body).unwrap();
    body.as_object_mut().unwrap().remove("schema");
    untyped.body = body.to_string();
    assert!(validate_document(&untyped, &untyped.id, None).is_err());
    let mut mislabelled = fixture(0);
    mislabelled.schema = Some(SCENE_SCHEMA.into());
    assert!(validate_document(&mislabelled, &mislabelled.id, None).is_err());
}

#[test]
fn blob_hash_size_type_and_storage_key_must_match_the_document() {
    for doc in [fixture(1), lidar(SHA_A, 10)] {
        let media = validate_document(&doc, &doc.id, None).unwrap();
        let mut item = blob(&media);
        item.sha256 = "0".repeat(64);
        assert!(validate_blob(&item, &media).is_err());
        item = blob(&media);
        item.size_bytes += 1;
        assert!(validate_blob(&item, &media).is_err());
        item = blob(&media);
        item.content_type = "application/octet-stream".into();
        assert!(validate_blob(&item, &media).is_err());
        item = blob(&media);
        item.key = "another/object".into();
        assert!(validate_blob(&item, &media).is_err());
        item = blob(&media);
        item.id = Uuid::now_v7().to_string();
        assert!(validate_blob(&item, &media).is_err());
        item = blob(&media);
        item.kind = "document".into();
        assert!(validate_blob(&item, &media).is_err());
    }
}

#[test]
fn lidar_requires_exact_kind_sensor_mime_and_own_blob() {
    let doc = lidar(SHA_A, 10);
    let media = validate_document(&doc, &doc.id, None).unwrap();
    assert_eq!(media.content_type, "text/csv");
    validate_blob(&blob(&media), &media).unwrap();
    assert!(validate_document(&doc, &doc.id, Some(&media.blob_id)).is_ok());
    assert!(validate_document(&doc, &doc.id, Some(&Uuid::now_v7().to_string())).is_err());
    let mut missing_blob = doc.clone();
    missing_blob.blob_id = None;
    assert!(validate_document(&missing_blob, &missing_blob.id, None).is_err());
    for kind in [Some("survey-video".into()), Some("scene-evidence".into())] {
        let mut wrong = doc.clone();
        wrong.kind = kind;
        assert!(validate_document(&wrong, &wrong.id, None).is_err());
    }
    for sensor in [json!("video"), json!("lidar-extra"), Value::Null] {
        let mut wrong = doc.clone();
        let mut body: Value = serde_json::from_str(&wrong.body).unwrap();
        body["artifact"]["sensor_kind"] = sensor;
        wrong.body = body.to_string();
        assert!(validate_document(&wrong, &wrong.id, None).is_err());
    }
    for mime in ["text/html", "application/octet-stream", "text/csv; charset=utf-8", "video/mp4"] {
        let mut wrong = doc.clone();
        let mut body: Value = serde_json::from_str(&wrong.body).unwrap();
        body["artifact"]["content_type"] = json!(mime);
        wrong.body = body.to_string();
        assert!(validate_document(&wrong, &wrong.id, None).is_err());
    }
}

#[test]
fn published_body_typed_survey_documents_need_no_new_envelope_fields() {
    for doc in [fixture(0), lidar(SHA_A, 10)] {
        let mut envelope = serde_json::to_value(doc).unwrap();
        envelope.as_object_mut().unwrap().remove("kind");
        envelope.as_object_mut().unwrap().remove("schema");
        let legacy: Document = serde_json::from_value(envelope).unwrap();
        let media = validate_document(&legacy, &legacy.id, legacy.blob_id.as_deref()).unwrap();
        validate_blob(&blob(&media), &media).unwrap();
    }
}

#[test]
fn indexed_survey_artifact_kind_reads_lidar_but_never_video() {
    let mut doc = lidar(SHA_A, 10);
    doc.kind = Some("survey-artifact".into());
    let media = validate_document(&doc, &doc.id, None).unwrap();
    assert_eq!(media.content_type, "text/csv");
    let mut video = fixture(0);
    video.kind = Some("survey-artifact".into());
    assert!(validate_document(&video, &video.id, None).is_err());
}

#[test]
fn lidar_hash_size_and_uuid_bounds_are_not_relaxed() {
    for (sha, size) in [("not-a-hash", 10), (SHA_A, 0), (SHA_A, MAX_MEDIA + 1)] {
        let doc = lidar(sha, size);
        assert!(validate_document(&doc, &doc.id, None).is_err());
    }
    let mut wrong = lidar(SHA_A, 10);
    wrong.blob_id = Some(Uuid::new_v4().to_string());
    assert!(validate_document(&wrong, &wrong.id, None).is_err());
    let mut wrong = lidar(SHA_A, 10);
    wrong.id = Uuid::new_v4().to_string();
    assert!(validate_document(&wrong, &wrong.id, None).is_err());
}

#[test]
fn video_and_scene_mime_identity_remain_exact() {
    let mut video = fixture(0);
    video.kind = None;
    assert!(validate_document(&video, &video.id, None).is_ok());
    let mut body: Value = serde_json::from_str(&video.body).unwrap();
    body["artifact"].as_object_mut().unwrap().remove("sensor_kind");
    let mut legacy = video.clone();
    legacy.body = body.to_string();
    assert!(validate_document(&legacy, &legacy.id, None).is_ok());
    video.kind = Some("survey-lidar".into());
    assert!(validate_document(&video, &video.id, None).is_err());
    let (scene, ids) = scene(&[(SHA_A, 10)]);
    let media = validate_document(&scene, &scene.id, Some(&ids[0])).unwrap();
    let mut mismatched = blob(&media);
    mismatched.content_type = "video/webm".into();
    assert!(validate_blob(&mismatched, &media).is_err());
    let mut body: Value = serde_json::from_str(&scene.body).unwrap();
    body["media"][0]["content_type"] = json!("text/csv");
    let mut wrong = scene;
    wrong.body = body.to_string();
    assert!(validate_document(&wrong, &wrong.id, Some(&ids[0])).is_err());
}

#[test]
fn only_uuid_document_ids_reach_the_transport() {
    for bad in ["../auth/me", "https://example.com", "01a141b9-d078-1182-9820-9c1c60cb7df3", ""] {
        assert!(uuid(bad).is_err());
    }
}
