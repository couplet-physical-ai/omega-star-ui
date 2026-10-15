//! The signed feed: Omegastar's `/api/v1/client/updates/…` routes (docs/desktop/updates.md in the
//! server repo). The app implements [`Feed`] with tauri-plugin-updater (app/src-tauri/src/updates.rs);
//! the state machine in [`crate::updater`] only sees this trait, so tests drive it with a fake.
//!
//! Also here, without any HTTP: reading `GET /client/updates/latest` for Settings › Updates, picking
//! this machine's installer, and the checks around saving it to Downloads (a safe file name, a free
//! path, the SHA-256).

use std::collections::BTreeMap;
use std::future::Future;
use std::path::{Path, PathBuf};
use std::pin::Pin;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::provenance::{read_release, Lineage, ReleaseProvenance};

/// A boxed, sendable future (the trait stays object-safe).
pub type FeedFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

/// Called with 0..1 while a download runs (None: the size isn't known).
pub type Progress<'a> = &'a (dyn Fn(Option<f64>) + Send + Sync);

/// A newer release the feed offered (Tauri's dynamic-server answer).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Offer {
    pub version: String,
    /// Markdown, shown in the banner and Settings › Updates.
    pub notes: Option<String>,
    /// RFC 3339.
    pub pub_date: Option<String>,
    /// The release's commit and its time (Unix seconds), when the release says
    /// ([`crate::provenance::read_release`]).
    pub commit: Option<String>,
    pub commit_time: Option<i64>,
}

impl Offer {
    pub fn provenance(&self) -> ReleaseProvenance {
        ReleaseProvenance { sha: self.commit.clone(), commit_time: self.commit_time, pub_date: self.pub_date.clone() }
    }
}

/// What one check of the feed said.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FeedCheck {
    /// 204: this copy is the newest (or this platform isn't shipped).
    UpToDate,
    /// 200: a newer, signed release for this platform.
    Offer(Offer),
    /// No Omegastar credential, or 401. Skipped quietly: never a reason to ask for a sign-in.
    SignedOut,
}

/// The signed feed, as the updater uses it. Errors are one readable sentence (the log gets it too).
pub trait Feed: Send + Sync {
    /// `GET …/client/updates/{target}/{arch}/{current_version}` with the signed-in Bearer.
    /// `Err`: couldn't check (network, 5xx, a malformed answer); the next tick tries again.
    fn check(&self) -> FeedFuture<'_, Result<FeedCheck, String>>;

    /// Install release anyway: the newest release whatever this copy's version (asked for as if
    /// from 0.0.0, and taken whatever its version is). The next [`Feed::stage`] downloads it.
    fn check_release(&self) -> FeedFuture<'_, Result<FeedCheck, String>> {
        self.check()
    }

    /// Download the last offer (following the 302 to S3), verify its minisign signature and keep
    /// the bytes. Returns the staged version. Never installs.
    fn stage<'a>(&'a self, progress: Progress<'a>) -> FeedFuture<'a, Result<String, String>>;

    /// Install the staged bytes. Only ever from the person's "Relaunch to Update" click; the
    /// caller restarts the app afterwards (on Windows the MSI installer exits it first).
    fn install(&self) -> Result<(), String>;
}

/// How a status the updater plugin couldn't read reads to a person (the plugin turns every non-2xx
/// into "release not found", so the app asks once more to learn the status).
pub fn from_status(status: u16, body: &[u8]) -> Result<FeedCheck, String> {
    match status {
        204 => Ok(FeedCheck::UpToDate),
        401 => Ok(FeedCheck::SignedOut),
        200 => Err("Omegastar offered an update this copy couldn't read".into()),
        _ => Err(server_says(status, body)),
    }
}

/// `Omegastar answered 503 (updates_not_configured): …` from the server's error shape.
pub fn server_says(status: u16, body: &[u8]) -> String {
    let v: serde_json::Value = serde_json::from_slice(body).unwrap_or_default();
    let e = &v["error"];
    match (e["code"].as_str(), e["message"].as_str()) {
        (Some(code), Some(msg)) => format!("Omegastar answered {status} ({code}): {msg}"),
        (Some(code), None) => format!("Omegastar answered {status} ({code})"),
        _ => format!("Omegastar answered {status}"),
    }
}

// ---------- GET /client/updates/latest ----------

/// One file of a release: `platforms.*` (signed updater bundles) or `installers.*`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReleaseFile {
    pub file: String,
    pub url: String,
    pub sha256: String,
    pub size: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub signature: Option<String>,
}

/// The newest release, as `GET /api/v1/client/updates/latest` answers it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LatestRelease {
    pub version: String,
    #[serde(default)]
    pub pub_date: Option<String>,
    #[serde(default)]
    pub notes: Option<String>,
    #[serde(default)]
    pub platforms: BTreeMap<String, ReleaseFile>,
    #[serde(default)]
    pub installers: BTreeMap<String, ReleaseFile>,
    /// The release tag's commit and its time (Unix seconds): the manifest's `commit` /
    /// `commit_time`, or the marker in its notes (which is taken out of `notes`).
    #[serde(default)]
    pub commit: Option<String>,
    #[serde(default, skip_deserializing)]
    pub commit_time: Option<i64>,
}

impl LatestRelease {
    pub fn provenance(&self) -> ReleaseProvenance {
        ReleaseProvenance { sha: self.commit.clone(), commit_time: self.commit_time, pub_date: self.pub_date.clone() }
    }
}

/// What Settings › Updates shows under "Latest release".
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct LatestInfo {
    /// This machine's key in the manifest (`darwin-aarch64`, `linux-x86_64`, …).
    pub platform_key: Option<String>,
    /// None before the first release (404 no_release), or when it couldn't be read.
    pub release: Option<LatestRelease>,
    /// The manual installer for this machine, if the release has one.
    pub installer: Option<ReleaseFile>,
    /// No credential, or 401: nothing to show, quietly.
    pub signed_out: bool,
    pub error: Option<String>,
    /// The release's commit relative to this build's (the app fills it in: it knows the build).
    pub lineage: Option<Lineage>,
}

/// Tauri's `{os}-{arch}` for the machine this was built for (None: not a shipped OS).
pub fn platform_key() -> Option<String> {
    let os = if cfg!(target_os = "macos") {
        "darwin"
    } else if cfg!(target_os = "windows") {
        "windows"
    } else if cfg!(target_os = "linux") {
        "linux"
    } else {
        return None;
    };
    let arch = if cfg!(target_arch = "aarch64") {
        "aarch64"
    } else if cfg!(target_arch = "x86_64") {
        "x86_64"
    } else {
        return None;
    };
    Some(format!("{os}-{arch}"))
}

/// The file to download by hand: `installers[key]`, else the updater bundle when it is itself an
/// installer (a `.deb` or `.msi`, never the `.app.tar.gz`).
pub fn installer_for<'a>(r: &'a LatestRelease, key: &str) -> Option<&'a ReleaseFile> {
    r.installers
        .get(key)
        .or_else(|| r.platforms.get(key).filter(|f| f.file.ends_with(".deb") || f.file.ends_with(".msi")))
}

/// `GET /client/updates/latest`'s answer, read for Settings › Updates.
pub fn latest_from(status: u16, body: &[u8], key: Option<String>) -> LatestInfo {
    let mut info = LatestInfo { platform_key: key, ..LatestInfo::default() };
    match status {
        200 => match parse_latest(body) {
            Ok(r) => {
                info.installer = info.platform_key.as_deref().and_then(|k| installer_for(&r, k)).cloned();
                info.release = Some(r);
            }
            Err(e) => info.error = Some(format!("Omegastar's release list couldn't be read: {e}")),
        },
        404 => {}
        401 => info.signed_out = true,
        _ => info.error = Some(server_says(status, body)),
    }
    info
}

/// The manifest, with its provenance read (and the marker taken out of its notes).
fn parse_latest(body: &[u8]) -> Result<LatestRelease, serde_json::Error> {
    let v: serde_json::Value = serde_json::from_slice(body)?;
    let (prov, notes) = read_release(&v);
    let mut r: LatestRelease = serde_json::from_value(v)?;
    r.notes = notes;
    r.commit = prov.sha;
    r.commit_time = prov.commit_time;
    Ok(r)
}

// ---------- saving an installer ----------

/// The server's rule for file names (`[A-Za-z0-9][A-Za-z0-9._+-]*`, at most 128, no `..`), applied
/// again here so a bad answer can never write outside Downloads.
pub fn safe_file_name(name: &str) -> bool {
    let ok_char = |c: char| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '+' | '-');
    name.len() <= 128
        && name.chars().next().is_some_and(|c| c.is_ascii_alphanumeric())
        && name.chars().all(ok_char)
        && !name.contains("..")
}

/// `dir/name`, or `dir/stem (2).ext` and so on when that is taken (a browser's way).
pub fn free_path(dir: &Path, name: &str) -> PathBuf {
    let first = dir.join(name);
    if !first.exists() {
        return first;
    }
    let (stem, ext) = split_ext(name);
    (2..10_000).map(|n| dir.join(format!("{stem} ({n}){ext}"))).find(|p| !p.exists()).unwrap_or(first)
}

/// `omega-star-0.3.0-macos-arm64.app.tar.gz` → (`omega-star-0.3.0-macos-arm64`, `.app.tar.gz`).
fn split_ext(name: &str) -> (&str, &str) {
    for multi in [".app.tar.gz", ".tar.gz"] {
        if let Some(stem) = name.strip_suffix(multi) {
            return (stem, multi);
        }
    }
    match name.rfind('.') {
        Some(i) if i > 0 => name.split_at(i),
        _ => (name, ""),
    }
}

/// SHA-256 over chunks, compared at the end.
#[derive(Default)]
pub struct Checksum {
    hasher: Sha256,
    size: u64,
}

impl Checksum {
    pub fn update(&mut self, chunk: &[u8]) {
        self.hasher.update(chunk);
        self.size += chunk.len() as u64;
    }

    pub fn size(&self) -> u64 {
        self.size
    }

    /// Ok(hex digest) when it and the size match `want`; Err says which didn't.
    pub fn finish(self, want: &ReleaseFile) -> Result<String, String> {
        let got = hex::encode(self.hasher.finalize());
        if self.size != want.size {
            return Err(format!("{} is {} bytes, the release says {}", want.file, self.size, want.size));
        }
        if !got.eq_ignore_ascii_case(want.sha256.trim()) {
            return Err(format!("{}'s SHA-256 is {got}, the release says {}", want.file, want.sha256));
        }
        Ok(got)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn file(name: &str, sha: &str, size: u64) -> ReleaseFile {
        ReleaseFile {
            file: name.into(),
            url: format!("https://o/api/v1/client/downloads/0.3.0/{name}"),
            sha256: sha.into(),
            size,
            signature: None,
        }
    }

    #[test]
    fn statuses_read_like_the_contract() {
        assert_eq!(from_status(204, b""), Ok(FeedCheck::UpToDate));
        assert_eq!(from_status(401, b""), Ok(FeedCheck::SignedOut));
        let body = br#"{"error":{"code":"updates_not_configured","message":"OMEGASTAR_ARTIFACTS_BUCKET is unset","hint":null}}"#;
        assert_eq!(
            from_status(503, body),
            Err("Omegastar answered 503 (updates_not_configured): OMEGASTAR_ARTIFACTS_BUCKET is unset".into())
        );
        assert_eq!(from_status(502, b"<html>"), Err("Omegastar answered 502".into()));
        assert!(from_status(200, b"{}").is_err());
    }

    #[test]
    fn latest_reads_the_release_and_picks_this_installer() {
        let body = serde_json::json!({
            "version": "0.3.0", "pub_date": "2026-10-20T18:00:00Z", "notes": "Faster canvases.",
            "platforms": {
                "darwin-aarch64": {"file": "omega-star-0.3.0-macos-arm64.app.tar.gz", "url": "u", "sha256": "a", "size": 1, "signature": "s"},
                "linux-x86_64": {"file": "omega-star-0.3.0-linux-amd64.deb", "url": "u", "sha256": "b", "size": 2, "signature": "s"}
            },
            "installers": {
                "darwin-aarch64": {"file": "omega-star-0.3.0-macos-arm64.dmg", "url": "u", "sha256": "c", "size": 3}
            }
        })
        .to_string();
        let mac = latest_from(200, body.as_bytes(), Some("darwin-aarch64".into()));
        assert_eq!(mac.release.as_ref().unwrap().version, "0.3.0");
        assert_eq!(mac.installer.as_ref().unwrap().file, "omega-star-0.3.0-macos-arm64.dmg");
        // No installers entry: the .deb updater bundle doubles as the installer, a .app.tar.gz never does.
        let linux = latest_from(200, body.as_bytes(), Some("linux-x86_64".into()));
        assert_eq!(linux.installer.unwrap().file, "omega-star-0.3.0-linux-amd64.deb");
        let r: LatestRelease = serde_json::from_str(&body).unwrap();
        let mut no_dmg = r.clone();
        no_dmg.installers.clear();
        assert!(installer_for(&no_dmg, "darwin-aarch64").is_none());
        assert!(installer_for(&r, "windows-x86_64").is_none());

        assert_eq!(latest_from(404, b"", None), LatestInfo::default());
        assert!(latest_from(401, b"", None).signed_out);
        assert!(latest_from(200, b"nope", None).error.unwrap().contains("couldn't be read"));
        assert_eq!(latest_from(502, b"", None).error.as_deref(), Some("Omegastar answered 502"));
    }

    #[test]
    fn latest_reads_where_the_release_came_from() {
        let sha = "2222222222222222222222222222222222222222";
        let marker = crate::provenance::release_marker(sha, 1_791_936_000);
        let body =
            serde_json::json!({"version": "0.3.0", "notes": format!("* Faster canvases\n\n{marker}")}).to_string();
        let r = latest_from(200, body.as_bytes(), None).release.unwrap();
        assert_eq!((r.commit.as_deref(), r.commit_time), (Some(sha), Some(1_791_936_000)));
        assert_eq!(r.notes.as_deref(), Some("* Faster canvases"), "the marker never shows");
        let body =
            serde_json::json!({"version": "0.3.0", "commit": sha, "commit_time": "2026-10-14T00:00:00Z"}).to_string();
        let r = latest_from(200, body.as_bytes(), None).release.unwrap();
        assert_eq!((r.commit.as_deref(), r.commit_time, r.notes), (Some(sha), Some(1_791_936_000), None));
    }

    #[test]
    fn this_machine_has_a_key() {
        let k = platform_key().unwrap();
        assert!(
            ["darwin-aarch64", "darwin-x86_64", "linux-x86_64", "linux-aarch64", "windows-x86_64", "windows-aarch64"]
                .contains(&k.as_str()),
            "{k}"
        );
    }

    #[test]
    fn only_plain_names_are_saved() {
        assert!(safe_file_name("omega-star-0.3.0-macos-arm64.dmg"));
        assert!(safe_file_name("a+b_c.deb"));
        for bad in ["", "../x.dmg", "a/b.dmg", "a\\b.dmg", ".hidden", "x..dmg", "a b.dmg", "a%2Fb", &"a".repeat(129)] {
            assert!(!safe_file_name(bad), "{bad:?}");
        }
    }

    #[test]
    fn free_path_never_overwrites() {
        let t = tempfile::tempdir().unwrap();
        let name = "omega-star-0.3.0-macos-arm64.app.tar.gz";
        assert_eq!(free_path(t.path(), name), t.path().join(name));
        std::fs::write(t.path().join(name), b"x").unwrap();
        assert_eq!(free_path(t.path(), name), t.path().join("omega-star-0.3.0-macos-arm64 (2).app.tar.gz"));
        std::fs::write(t.path().join("x.deb"), b"x").unwrap();
        std::fs::write(t.path().join("x (2).deb"), b"x").unwrap();
        assert_eq!(free_path(t.path(), "x.deb"), t.path().join("x (3).deb"));
        std::fs::write(t.path().join("plain"), b"x").unwrap();
        assert_eq!(free_path(t.path(), "plain"), t.path().join("plain (2)"));
    }

    #[test]
    fn checksum_checks_size_and_digest() {
        let sha_abc = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
        let mut c = Checksum::default();
        c.update(b"a");
        c.update(b"bc");
        assert_eq!(c.size(), 3);
        assert_eq!(c.finish(&file("x.dmg", &sha_abc.to_uppercase(), 3)).unwrap(), sha_abc);
        let mut c = Checksum::default();
        c.update(b"abc");
        assert!(c.finish(&file("x.dmg", sha_abc, 4)).unwrap_err().contains("3 bytes"));
        let mut c = Checksum::default();
        c.update(b"abd");
        assert!(c.finish(&file("x.dmg", sha_abc, 3)).unwrap_err().contains("SHA-256"));
    }
}
