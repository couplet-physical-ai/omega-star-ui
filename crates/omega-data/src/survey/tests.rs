use super::*;
use serde_json::json;

pub(crate) fn fixture(index: usize) -> Document {
    let cases: Vec<Value> = serde_json::from_str(include_str!("fixtures.json")).unwrap();
    let mut doc = cases[index].clone();
    let hash = Sha256::digest(doc["body"].as_str().unwrap().as_bytes());
    doc["id"] = json!(logical_id(&hash));
    doc["blob_id"] = json!(Uuid::now_v7().to_string());
    serde_json::from_value(doc).unwrap()
}

pub(crate) fn blob(doc: &Document, video: &Video) -> Blob {
    Blob {
        id: doc.blob_id.clone(),
        sha256: video.sha.into(),
        size_bytes: video.size,
        content_type: "video/mp4".into(),
        kind: "blob".into(),
        bucket: "example-survey-bucket".into(),
        key: format!("sha256/{}/{}/{}", &video.sha[..2], &video.sha[2..4], video.sha),
    }
}

#[test]
fn both_accepted_artifacts_validate_without_baking_returned_native_ids() {
    for i in 0..2 {
        let doc = fixture(i);
        let video = validate_document(&doc, &doc.id).unwrap();
        validate_blob(&blob(&doc, video), &doc, video).unwrap();
    }
}

#[test]
fn foreign_site_swapped_identity_and_modified_source_refuse() {
    let mut doc = fixture(0);
    doc.entity_id = Uuid::now_v7().to_string();
    assert!(validate_document(&doc, &doc.id).is_err());
    let mut doc = fixture(0);
    doc.id = Uuid::now_v7().to_string();
    assert!(validate_document(&doc, &doc.id).is_err());
    let mut doc = fixture(0);
    doc.body = doc.body.replace("recorded_simulation", "real");
    assert!(validate_document(&doc, &doc.id).is_err());
}

#[test]
fn native_blob_hash_size_type_and_storage_key_must_match() {
    let doc = fixture(1);
    let video = validate_document(&doc, &doc.id).unwrap();
    let mut item = blob(&doc, video);
    item.sha256 = "0".repeat(64);
    assert!(validate_blob(&item, &doc, video).is_err());
    item = blob(&doc, video);
    item.size_bytes = MAX_VIDEO + 1;
    assert!(validate_blob(&item, &doc, video).is_err());
    item = blob(&doc, video);
    item.content_type = "text/html".into();
    assert!(validate_blob(&item, &doc, video).is_err());
    item = blob(&doc, video);
    item.key = "another/object".into();
    assert!(validate_blob(&item, &doc, video).is_err());
}

#[test]
fn only_uuid_document_ids_reach_the_transport() {
    for bad in ["../auth/me", "https://example.com", "01a141b9-d078-1182-9820-9c1c60cb7df3", ""] {
        assert!(uuid(bad).is_err());
    }
}
