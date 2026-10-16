//! Read-only playback of the two accepted X04R1 recorded survey videos.

use bytes::Bytes;
use serde::Deserialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::{ApiError, OmegaData};

pub const SITE: &str = "01a201a0-1c80-7357-8f71-9ba7554ee99d";
pub const RUN: &str = "SURVEY-SIM3-ISAAC-20261015T213105Z";
pub const RECEIPT: &str = "b6ceb6ba7522801c73667e576bee60468daf0738094157c2e0f42677939b15d8";
pub const MAX_VIDEO: u64 = 64 * 1024 * 1024;
const RECORDED_MS: u64 = 1_792_104_059_000;

// Pins bind the accepted immutable document bodies, including every source limitation.
const VIDEOS: &[Video] = &[
    Video {
        body_sha: "818218209c1c60cb7df308446764062190e38dab0d863a6363e5d8ce83ba2f5a",
        sha: "8fdf99dc0c221704eb5c57ae2efcb45c7f5f769d6c77bbea94fbbbdf0257c199",
        size: 58_431_522,
        path: "bundle/artifacts/robot-0/video.mp4",
    },
    Video {
        body_sha: "b3b25058a847ef802fef55307513c42d3e798d947c0f270debfa4135f3ed592d",
        sha: "cc84b000bee96c141506c8991ab27d8abb195c11b3d5e1b0942fbf10b05416c5",
        size: 36_531_097,
        path: "bundle/artifacts/robot-1/video.mp4",
    },
];

pub(crate) struct Video {
    body_sha: &'static str,
    pub sha: &'static str,
    pub size: u64,
    path: &'static str,
}

#[cfg(test)]
impl Video {
    pub(crate) fn test(sha: &'static str, size: u64) -> Self {
        Self { body_sha: "", sha, size, path: "" }
    }
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
pub(crate) struct Document {
    pub id: String,
    pub body: String,
    pub blob_id: String,
    entity_type: String,
    entity_id: String,
    title: String,
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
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
    /// The existing signed-in person, configured server and Rust-held key; no caller URL or key.
    pub async fn survey_media(&self, document_id: &str) -> Result<Bytes, ApiError> {
        let status = self.status();
        require(status.signed_in, "sign in before reading survey media")?;
        let person = status.account.ok_or_else(ApiError::signed_out)?.person_id;
        crate::survey_http::load(&self.api, document_id, &person).await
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
    let id = Uuid::parse_str(raw).map_err(|_| ApiError::invalid("invalid survey UUID"))?;
    require(id.to_string() == raw && id.get_version_num() == 7, "survey ID must be a canonical UUIDv7")?;
    Ok(id)
}

fn logical_id(hash: &[u8]) -> String {
    let mut bytes = [0u8; 16];
    bytes[..6].copy_from_slice(&RECORDED_MS.to_be_bytes()[2..]);
    bytes[6..].copy_from_slice(&hash[..10]);
    bytes[6] = 0x70 | (bytes[6] & 15);
    bytes[8] = 0x80 | (bytes[8] & 63);
    Uuid::from_bytes(bytes).to_string()
}

pub(crate) fn validate_document(doc: &Document, requested: &str) -> Result<&'static Video, ApiError> {
    uuid(requested)?;
    uuid(&doc.blob_id)?;
    require(
        doc.id == requested && doc.entity_type == "site" && doc.entity_id == SITE,
        "survey document is not bound to the requested X04R1 site",
    )?;
    let digest = Sha256::digest(doc.body.as_bytes());
    let hash = hex::encode(digest);
    let video = VIDEOS
        .iter()
        .find(|v| v.body_sha == hash)
        .ok_or_else(|| ApiError::invalid("survey body differs from the accepted immutable evidence"))?;
    require(doc.id == logical_id(&digest), "survey document logical identity mismatch")?;
    validate_body(doc, video)?;
    Ok(video)
}

fn validate_body(doc: &Document, video: &Video) -> Result<(), ApiError> {
    let body: Value = serde_json::from_str(&doc.body)?;
    require(
        body["schema"] == "exowatt.survey-native-document/1"
            && body["target"]["site_id"] == SITE
            && body["source"]["source_run_id"] == RUN
            && body["source"]["receipt_sha256"] == RECEIPT
            && body["source"]["provenance"] == "recorded_simulation"
            && body["artifact"]["path"] == video.path,
        "survey source binding mismatch",
    )?;
    require(
        doc.title == format!("X04R1 recorded simulation survey: {} ({RUN})", video.path),
        "survey document title does not match its logical artifact",
    )
}

pub(crate) fn validate_blob(blob: &Blob, doc: &Document, video: &Video) -> Result<(), ApiError> {
    require(
        blob.id == doc.blob_id && blob.kind == "blob" && blob.content_type == "video/mp4",
        "survey blob identity or type mismatch",
    )?;
    require(
        blob.sha256 == video.sha && blob.size_bytes == video.size && blob.size_bytes <= MAX_VIDEO,
        "survey blob hash or size differs from the accepted artifact",
    )?;
    let sha = &blob.sha256;
    require(
        blob.key == format!("sha256/{}/{}/{sha}", &sha[..2], &sha[2..4]),
        "survey blob storage key differs from its content address",
    )
}

#[cfg(test)]
pub(crate) mod tests;
