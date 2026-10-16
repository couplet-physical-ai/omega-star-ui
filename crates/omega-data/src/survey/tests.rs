use super::*;
use serde_json::json;

/// A recorded survey camera document as Omegastar serves it, with fresh ids (no pinned identity).
pub(crate) fn fixture(index: usize) -> Document {
    let cases: Vec<Value> = serde_json::from_str(include_str!("fixtures.json")).unwrap();
    let mut doc = cases[index].clone();
    doc["id"] = json!(Uuid::now_v7().to_string());
    doc["blob_id"] = json!(Uuid::now_v7().to_string());
    doc["schema"] = json!(SURVEY_SCHEMA);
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
    let doc = Document { id: Uuid::now_v7().to_string(), body, blob_id: None, schema: Some(SCENE_SCHEMA.into()) };
    (doc, ids)
}

pub(crate) fn blob(video: &Video) -> Blob {
    Blob {
        id: video.blob_id.clone(),
        sha256: video.sha.clone(),
        size_bytes: video.size,
        content_type: "video/mp4".into(),
        kind: "blob".into(),
        bucket: "example-media-bucket".into(),
        key: format!("sha256/{}/{}/{}", &video.sha[..2], &video.sha[2..4], video.sha),
    }
}

const SHA_A: &str = "8fdf99dc0c221704eb5c57ae2efcb45c7f5f769d6c77bbea94fbbbdf0257c199";
const SHA_B: &str = "cc84b000bee96c141506c8991ab27d8abb195c11b3d5e1b0942fbf10b05416c5";

#[test]
fn survey_documents_play_their_own_blob_with_the_declared_hash_and_size() {
    for i in 0..2 {
        let doc = fixture(i);
        let video = validate_document(&doc, &doc.id, None).unwrap();
        assert_eq!(Some(video.blob_id.as_str()), doc.blob_id.as_deref());
        assert_eq!(video.sha, [SHA_A, SHA_B][i]);
        validate_blob(&blob(&video), &video).unwrap();
        assert!(validate_document(&doc, &doc.id, Some(&video.blob_id)).is_ok());
        assert!(validate_document(&doc, &doc.id, Some(&Uuid::now_v7().to_string())).is_err());
    }
}

#[test]
fn scene_documents_play_only_the_clips_they_list() {
    let (doc, ids) = scene(&[(SHA_A, 10), (SHA_B, 20)]);
    let second = validate_document(&doc, &doc.id, Some(&ids[1])).unwrap();
    assert_eq!((second.sha.as_str(), second.size), (SHA_B, 20));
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
    assert!(validate_document(&untyped, &untyped.id, None).is_err());
    let mut mislabelled = fixture(0);
    mislabelled.schema = Some(SCENE_SCHEMA.into());
    assert!(validate_document(&mislabelled, &mislabelled.id, None).is_err());
}

#[test]
fn blob_hash_size_type_and_storage_key_must_match_the_document() {
    let doc = fixture(1);
    let video = validate_document(&doc, &doc.id, None).unwrap();
    let mut item = blob(&video);
    item.sha256 = "0".repeat(64);
    assert!(validate_blob(&item, &video).is_err());
    item = blob(&video);
    item.size_bytes += 1;
    assert!(validate_blob(&item, &video).is_err());
    item = blob(&video);
    item.content_type = "text/html".into();
    assert!(validate_blob(&item, &video).is_err());
    item = blob(&video);
    item.key = "another/object".into();
    assert!(validate_blob(&item, &video).is_err());
}

#[test]
fn only_uuid_document_ids_reach_the_transport() {
    for bad in ["../auth/me", "https://example.com", "01a141b9-d078-1182-9820-9c1c60cb7df3", ""] {
        assert!(uuid(bad).is_err());
    }
}
