//! Read-only desktop playback of a document's video blob (survey cameras, scene clips): the document
//! must declare the blob's SHA-256 and size, and the bytes are checked against both.

use bytes::Bytes;
use serde::Deserialize;
use serde_json::Value;
use uuid::Uuid;

use crate::{ApiError, OmegaData};

pub const MAX_VIDEO: u64 = 64 * 1024 * 1024;
pub const SURVEY_SCHEMA: &str = "exowatt.survey-native-document/1";
pub const SCENE_SCHEMA: &str = "exowatt.scene-evidence/1";

/// What the document says its blob is.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Video {
    pub blob_id: String,
    pub sha: String,
    pub size: u64,
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(serde::Serialize, Clone))]
pub(crate) struct Document {
    pub id: String,
    pub body: String,
    pub blob_id: Option<String>,
    pub schema: Option<String>,
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(serde::Serialize, Clone))]
pub(crate) struct Blob {
    pub id: String,
    pub sha256: String,
    pub size_bytes: u64,
    pub content_type: String,
    pub kind: String,
    pub bucket: String,
    pub key: String,
}

impl OmegaData {
    /// The signed-in person's bytes of one blob a document declares (`blob_id` names a scene clip;
    /// a survey document plays its own blob). Uses the configured server and the Rust-held key.
    pub async fn document_media(&self, document_id: &str, blob_id: Option<&str>) -> Result<Bytes, ApiError> {
        let status = self.status();
        require(status.signed_in, "sign in before reading recorded media")?;
        let person = status.account.ok_or_else(ApiError::signed_out)?.person_id;
        crate::survey_http::load(&self.api, document_id, blob_id, &person).await
    }
}

pub(crate) fn require(ok: bool, message: &str) -> Result<(), ApiError> {
    if ok {
        Ok(())
    } else {
        Err(ApiError::invalid(message))
    }
}

pub(crate) fn uuid(raw: &str) -> Result<Uuid, ApiError> {
    let id = Uuid::parse_str(raw).map_err(|_| ApiError::invalid("invalid media UUID"))?;
    require(id.to_string() == raw && id.get_version_num() == 7, "media IDs must be canonical UUIDv7s")?;
    Ok(id)
}

/// The blob `requested` names in `doc` (a survey camera's own blob, or one of a scene's clips).
pub(crate) fn validate_document(doc: &Document, requested: &str, blob: Option<&str>) -> Result<Video, ApiError> {
    uuid(requested)?;
    require(doc.id == requested, "media document GET returned another identity")?;
    let body: Value = serde_json::from_str(&doc.body)?;
    require(body["schema"].as_str() == doc.schema.as_deref(), "media document body names another schema")?;
    match doc.schema.as_deref() {
        Some(SURVEY_SCHEMA) => survey_video(doc, &body, blob),
        Some(SCENE_SCHEMA) => scene_video(&body, blob),
        _ => Err(ApiError::invalid("this document holds no playable recorded media")),
    }
}

fn survey_video(doc: &Document, body: &Value, blob: Option<&str>) -> Result<Video, ApiError> {
    let own = doc.blob_id.as_deref().ok_or_else(|| ApiError::invalid("survey document has no blob"))?;
    require(blob.map_or(true, |b| b == own), "survey documents play only their own blob")?;
    require(body["artifact"]["content_type"] == "video/mp4", "survey artifact is not a video")?;
    declared(own, &body["artifact"])
}

fn scene_video(body: &Value, blob: Option<&str>) -> Result<Video, ApiError> {
    let blob = blob.ok_or_else(|| ApiError::invalid("scene media needs the clip's blob id"))?;
    let media = body["media"].as_array().and_then(|m| m.iter().find(|item| item["blob_id"] == blob));
    let media = media.ok_or_else(|| ApiError::invalid("the scene document does not list this clip"))?;
    require(media["content_type"].as_str().is_some_and(|t| t.starts_with("video/")), "scene clip is not a video")?;
    declared(blob, media)
}

fn declared(blob_id: &str, item: &Value) -> Result<Video, ApiError> {
    uuid(blob_id)?;
    let sha = item["sha256"].as_str().filter(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()));
    let size = item["size_bytes"].as_u64().filter(|s| *s > 0 && *s <= MAX_VIDEO);
    match (sha, size) {
        (Some(sha), Some(size)) => Ok(Video { blob_id: blob_id.into(), sha: sha.to_ascii_lowercase(), size }),
        _ => Err(ApiError::invalid("the document declares no valid SHA-256 and size (at most 64 MiB) for its media")),
    }
}

pub(crate) fn validate_blob(blob: &Blob, video: &Video) -> Result<(), ApiError> {
    require(
        blob.id == video.blob_id && blob.kind == "blob" && blob.content_type.starts_with("video/"),
        "media blob identity or type mismatch",
    )?;
    require(
        blob.sha256 == video.sha && blob.size_bytes == video.size,
        "media blob hash or size differs from what the document declares",
    )?;
    let sha = &blob.sha256;
    require(
        blob.key == format!("sha256/{}/{}/{sha}", &sha[..2], &sha[2..4]),
        "media blob storage key differs from its content address",
    )
}

#[cfg(test)]
pub(crate) mod tests;
