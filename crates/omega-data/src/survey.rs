//! Read-only native media for survey videos, survey LiDAR CSVs and scene clips. A document must
//! declare its own blob (or a scene clip), exact MIME, SHA-256 and size; downloaded bytes are verified.

use bytes::Bytes;
use serde::Deserialize;
use serde_json::Value;
use uuid::Uuid;

use crate::{ApiError, OmegaData};

pub const MAX_MEDIA: u64 = 64 * 1024 * 1024;
/// Kept for callers of the original video-only reader.
pub const MAX_VIDEO: u64 = MAX_MEDIA;
pub const SURVEY_SCHEMA: &str = "exowatt.survey-native-document/1";
pub const SCENE_SCHEMA: &str = "exowatt.scene-evidence/1";

/// What the document says its blob is.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Media {
    pub blob_id: String,
    pub sha: String,
    pub size: u64,
    pub content_type: String,
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(serde::Serialize, Clone))]
pub(crate) struct Document {
    pub id: String,
    pub body: String,
    pub blob_id: Option<String>,
    pub schema: Option<String>,
    #[serde(default)]
    pub kind: Option<String>,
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
    /// The signed-in person's bytes of one declared blob (`blob_id` names a scene clip;
    /// survey video and LiDAR documents expose only their own blob). Uses the Rust-held key.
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

/// The blob `requested` names in `doc` (a survey artifact's own blob, or one scene clip).
pub(crate) fn validate_document(doc: &Document, requested: &str, blob: Option<&str>) -> Result<Media, ApiError> {
    uuid(requested)?;
    require(doc.id == requested, "media document GET returned another identity")?;
    let body: Value = serde_json::from_str(&doc.body)?;
    let schema = doc.schema.as_deref().or_else(|| body["schema"].as_str().filter(|s| *s == SURVEY_SCHEMA));
    require(body["schema"].as_str() == schema, "media document body names another schema")?;
    match schema {
        Some(SURVEY_SCHEMA) => survey_media(doc, &body, blob),
        Some(SCENE_SCHEMA) => scene_video(&body, blob),
        _ => Err(ApiError::invalid("this document holds no playable recorded media")),
    }
}

fn survey_media(doc: &Document, body: &Value, blob: Option<&str>) -> Result<Media, ApiError> {
    let own = doc.blob_id.as_deref().ok_or_else(|| ApiError::invalid("survey document has no blob"))?;
    require(blob.map_or(true, |b| b == own), "survey documents expose only their own blob")?;
    let item = &body["artifact"];
    let mime = match (doc.kind.as_deref(), item["sensor_kind"].as_str(), item["content_type"].as_str()) {
        (None | Some("survey-lidar" | "survey-artifact"), Some("lidar"), Some("text/csv")) => "text/csv",
        (None | Some("survey-video"), None | Some("video"), Some("video/mp4")) => "video/mp4",
        _ => return Err(ApiError::invalid("unsupported survey artifact kind, sensor or MIME")),
    };
    declared(own, item, mime)
}

fn scene_video(body: &Value, blob: Option<&str>) -> Result<Media, ApiError> {
    let blob = blob.ok_or_else(|| ApiError::invalid("scene media needs the clip's blob id"))?;
    let media = body["media"].as_array().and_then(|m| m.iter().find(|item| item["blob_id"] == blob));
    let media = media.ok_or_else(|| ApiError::invalid("the scene document does not list this clip"))?;
    let mime = media["content_type"].as_str().filter(|t| t.starts_with("video/"));
    let mime = mime.ok_or_else(|| ApiError::invalid("scene clip is not a video"))?;
    declared(blob, media, mime)
}

fn declared(blob_id: &str, item: &Value, mime: &str) -> Result<Media, ApiError> {
    uuid(blob_id)?;
    let sha = item["sha256"].as_str().filter(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()));
    let size = item["size_bytes"].as_u64().filter(|s| *s > 0 && *s <= MAX_MEDIA);
    match (sha, size) {
        (Some(sha), Some(size)) => {
            Ok(Media { blob_id: blob_id.into(), sha: sha.to_ascii_lowercase(), size, content_type: mime.into() })
        }
        _ => Err(ApiError::invalid("the document declares no valid SHA-256 and size (at most 64 MiB) for its media")),
    }
}

pub(crate) fn validate_blob(blob: &Blob, media: &Media) -> Result<(), ApiError> {
    require(
        blob.id == media.blob_id && blob.kind == "blob" && blob.content_type == media.content_type,
        "media blob identity or MIME mismatch",
    )?;
    require(
        blob.sha256 == media.sha && blob.size_bytes == media.size,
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
