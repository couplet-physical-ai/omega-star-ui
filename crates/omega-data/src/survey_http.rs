//! Bounded native reads; storage redirects get a separate client without credentials.

use std::time::Duration;

use bytes::Bytes;
use reqwest::{header, Client, Response, StatusCode, Url};
use serde::de::DeserializeOwned;
use serde::Deserialize;
use sha2::{Digest, Sha256};

use crate::survey::{self, require, Blob, Document, Media};
use crate::{Api, ApiError};

const MAX_JSON: u64 = 1024 * 1024;

struct Reader<'a> {
    api: &'a Api,
    base: String,
    token: String,
    native: Client,
    storage: Client,
}

#[derive(Deserialize)]
struct PersonActor {
    person_id: Option<String>,
    agent_id: Option<String>,
    agent_kind: Option<String>,
    #[serde(default)]
    owner_verified: bool,
    via: String,
}

fn person_actor(actor: &PersonActor) -> bool {
    match actor.via.as_str() {
        "oauth_key" => {
            actor.owner_verified && actor.agent_id.is_some() && actor.agent_kind.as_deref() == Some("oauth_client")
        }
        "personal_key" | "session" => actor.agent_id.is_none(),
        _ => false,
    }
}

pub(crate) async fn load(api: &Api, id: &str, blob: Option<&str>, person: &str) -> Result<Bytes, ApiError> {
    survey::uuid(id)?;
    let reader = Reader::new(api)?;
    reader.person(person).await?;
    let (blob, media) = reader.artifact(id, blob).await?;
    let response = reader.content(&blob).await?;
    let bytes = verified(response, &media).await?;
    reader.current()?;
    Ok(bytes)
}

fn client(storage: bool) -> Result<Client, ApiError> {
    Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .no_gzip()
        .no_brotli()
        .no_zstd()
        .no_deflate()
        .connect_timeout(Duration::from_secs(5))
        .timeout(Duration::from_secs(120))
        .https_only(storage)
        .build()
        .map_err(|_| ApiError::invalid("media HTTP client unavailable"))
}

fn base_ok(base: &str) -> Result<(), ApiError> {
    let url = Url::parse(base).map_err(|_| ApiError::invalid("invalid configured OmegaStar server"))?;
    require(
        configured_host(&url) && clean_origin(&url),
        "recorded media requires the configured OmegaStar origin or a loopback test server",
    )
}

fn configured_host(url: &Url) -> bool {
    let local = matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
    let main = url.host_str() == Some("omegastar.exowatt.com")
        && url.scheme() == "https"
        && matches!(url.port(), None | Some(443 | 18444));
    main || (local && matches!(url.scheme(), "http" | "https"))
}

fn clean_origin(url: &Url) -> bool {
    url.username().is_empty()
        && url.password().is_none()
        && url.query().is_none()
        && url.fragment().is_none()
        && matches!(url.path(), "" | "/")
}

impl<'a> Reader<'a> {
    async fn artifact(&self, id: &str, blob: Option<&str>) -> Result<(Blob, Media), ApiError> {
        let doc: Document = self.json(&format!("documents/{id}")).await?;
        let media = survey::validate_document(&doc, id, blob)?;
        let blob: Blob = self.json(&format!("blobs/{}", media.blob_id)).await?;
        survey::validate_blob(&blob, &media)?;
        Ok((blob, media))
    }
    fn new(api: &'a Api) -> Result<Self, ApiError> {
        let base = api.base();
        base_ok(&base)?;
        let token = api.current_token().ok_or_else(ApiError::signed_out)?;
        Ok(Self { api, base, token, native: client(false)?, storage: client(true)? })
    }

    fn current(&self) -> Result<(), ApiError> {
        require(
            self.api.base() == self.base && self.api.current_token().as_deref() == Some(&self.token),
            "connection changed while reading media; sign in and retry",
        )
    }

    async fn get(&self, path: &str) -> Result<Response, ApiError> {
        self.current()?;
        self.native
            .get(format!("{}/api/v1/{path}", self.base))
            .bearer_auth(&self.token)
            .header(header::ACCEPT_ENCODING, "identity")
            .send()
            .await
            .map_err(|_| network())
    }

    async fn json<T: DeserializeOwned>(&self, path: &str) -> Result<T, ApiError> {
        let response = self.get(path).await?;
        status_ok(&response)?;
        require(
            response
                .headers()
                .get(header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok())
                .is_some_and(|v| v.starts_with("application/json")),
            "media API did not return JSON",
        )?;
        let body = bounded(response, MAX_JSON).await?;
        Ok(serde_json::from_slice(&body)?)
    }

    async fn person(&self, expected: &str) -> Result<(), ApiError> {
        let me: PersonActor = self.json("auth/me").await?;
        require(
            me.person_id.as_deref() == Some(expected) && person_actor(&me),
            "recorded media plays only for the signed-in person session",
        )
    }

    async fn content(&self, blob: &Blob) -> Result<Response, ApiError> {
        let response = self.get(&format!("blobs/{}/content", blob.id)).await?;
        if response.status() != StatusCode::FOUND {
            return Ok(response);
        }
        let location = response
            .headers()
            .get(header::LOCATION)
            .and_then(|h| h.to_str().ok())
            .ok_or_else(|| ApiError::invalid("media storage redirect has no location"))?;
        let url = storage_url(location, blob)?;
        self.current()?;
        self.storage.get(url).header(header::ACCEPT_ENCODING, "identity").send().await.map_err(|_| network())
    }
}

fn network() -> ApiError {
    // reqwest errors may carry signed URLs: return no URL or upstream body to the window/log.
    ApiError::new(0, "media_network", "media download failed or timed out; retry")
}

fn status_ok(response: &Response) -> Result<(), ApiError> {
    require(response.status() == StatusCode::OK, "media read refused (authentication, redirect or upstream status)")
}

fn storage_url(raw: &str, blob: &Blob) -> Result<Url, ApiError> {
    let url = Url::parse(raw).map_err(|_| ApiError::invalid("invalid media storage redirect"))?;
    require(
        url.scheme() == "https"
            && url.username().is_empty()
            && url.password().is_none()
            && url.fragment().is_none()
            && matches!(url.port(), None | Some(443)),
        "media storage redirect must use credential-free HTTPS",
    )?;
    require(storage_matches(&url, blob), "media storage redirect differs from the blob bucket/key")?;
    Ok(url)
}

fn storage_matches(url: &Url, blob: &Blob) -> bool {
    let host = url.host_str().unwrap_or("");
    let virtual_host = host.strip_prefix(&format!("{}.", blob.bucket));
    if virtual_host.is_some_and(s3_host) {
        return url.path() == format!("/{}", blob.key);
    }
    s3_host(host) && url.path() == format!("/{}/{}", blob.bucket, blob.key)
}

fn s3_host(host: &str) -> bool {
    if host == "s3.amazonaws.com" {
        return true;
    }
    let Some(region) = host.strip_prefix("s3.").and_then(|s| s.strip_suffix(".amazonaws.com")) else {
        return false;
    };
    !region.is_empty() && region.bytes().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
}

async fn bounded(mut response: Response, limit: u64) -> Result<Bytes, ApiError> {
    require(response.content_length().unwrap_or(0) <= limit, "media response exceeds size limit")?;
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| network())? {
        require((bytes.len() as u64).saturating_add(chunk.len() as u64) <= limit, "media stream exceeds size limit")?;
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes.into())
}

async fn verified(response: Response, media: &Media) -> Result<Bytes, ApiError> {
    status_ok(&response)?;
    let body = bounded(response, media.size.min(survey::MAX_MEDIA)).await?;
    require(
        body.len() as u64 == media.size && hex::encode(Sha256::digest(&body)) == media.sha,
        "media download size or SHA256 verification failed",
    )?;
    Ok(body)
}

#[cfg(test)]
mod tests;
