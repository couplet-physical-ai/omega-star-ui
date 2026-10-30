//! Plugin bundles on this device (CONTRACT §5.6): each bundle's index and files, downloaded with the
//! signed-in key, verified against the digest, kept under `<root>/<id>/<digest>/` and served from there.
//!
//! The digest is the sha256 of the server's exact index bytes; every file is checked against the
//! index's size and sha256. A bundle is installed by renaming a finished staging directory into
//! place, so a half-downloaded bundle never looks ready. Offline, a cached bundle still serves.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use bytes::Bytes;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::api::Api;

pub const INDEX_SCHEMA: &str = "omegastar-plugin-bundle/1";
pub const MAX_FILES: usize = 1000;
pub const MAX_BYTES: u64 = 20 * 1024 * 1024;
const INDEX_FILE: &str = "index.json";
const FILES_DIR: &str = "files";
const PARTIAL: &str = ".partial-";

/// A bundle the client needs: an installed plugin at the digest its layout inputs name.
#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
pub struct Want {
    pub id: String,
    pub digest: String,
}

/// How one wanted bundle stands after a sync.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Synced {
    pub id: String,
    pub digest: String,
    pub ready: bool,
    /// The federation entry (`remote.entry`, a path in the bundle) when ready.
    pub entry: Option<String>,
    /// The manifest's `host` needs (`{sdk, app}`), so the client can say "Needs a newer Omega Star".
    pub host: Option<Value>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct IndexFile {
    pub path: String,
    pub sha256: String,
    pub size: u64,
    #[serde(rename = "type")]
    pub content_type: String,
}

/// The canonical bundle index (`omegastar-plugin-bundle/1`).
#[derive(Debug, Clone, Deserialize)]
pub struct BundleIndex {
    pub schema: String,
    pub manifest: Value,
    pub files: Vec<IndexFile>,
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    hex::encode(Sha256::digest(bytes))
}

pub fn is_digest(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn id_part(s: &str, max: usize, dash: bool) -> bool {
    let ok = |b: u8| b.is_ascii_lowercase() || b.is_ascii_digit() || (dash && b == b'-');
    (1..=max).contains(&s.len()) && s.bytes().next().is_some_and(|b| b != b'-') && s.bytes().all(ok)
}

/// `^[a-z0-9]+(\.[a-z0-9][a-z0-9-]{0,40}){1,3}$`
pub fn is_plugin_id(id: &str) -> bool {
    let parts: Vec<&str> = id.split('.').collect();
    (2..=4).contains(&parts.len()) && id_part(parts[0], 128, false) && parts[1..].iter().all(|p| id_part(p, 41, true))
}

/// `^[A-Za-z0-9._/-]{1,200}$`, relative, no empty, `.` or `..` segment.
pub fn is_bundle_path(p: &str) -> bool {
    let chars = p.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'/' | b'-'));
    (1..=200).contains(&p.len()) && chars && p.split('/').all(|s| !s.is_empty() && s != "." && s != "..")
}

fn check_file(f: &IndexFile) -> Result<(), String> {
    if !is_bundle_path(&f.path) {
        return Err(format!("the bundle lists a path that isn't allowed: {:?}", f.path));
    }
    if !is_digest(&f.sha256) || f.size > MAX_BYTES {
        return Err(format!("the bundle's entry for {} is malformed", f.path));
    }
    let header_safe = !f.content_type.is_empty() && f.content_type.bytes().all(|b| (0x20..0x7f).contains(&b));
    header_safe.then_some(()).ok_or_else(|| format!("the bundle's type for {} is malformed", f.path))
}

impl BundleIndex {
    /// Parses index bytes, checking they are the bundle `digest` names and within the limits.
    pub fn verified(bytes: &[u8], digest: &str) -> Result<BundleIndex, String> {
        if sha256_hex(bytes) != digest {
            return Err("the bundle index doesn't match its digest".into());
        }
        let index: BundleIndex =
            serde_json::from_slice(bytes).map_err(|e| format!("the bundle index isn't readable: {e}"))?;
        index.check()?;
        Ok(index)
    }

    fn check(&self) -> Result<(), String> {
        if self.schema != INDEX_SCHEMA {
            return Err(format!("unknown bundle schema {:?}", self.schema));
        }
        let total = self.files.iter().fold(0u64, |t, f| t.saturating_add(f.size));
        if self.files.len() > MAX_FILES || total > MAX_BYTES {
            return Err("the bundle is larger than plugins may be".into());
        }
        let mut seen = HashSet::new();
        for f in &self.files {
            check_file(f)?;
            if !seen.insert(f.path.as_str()) {
                return Err(format!("the bundle lists {} twice", f.path));
            }
        }
        Ok(())
    }

    pub fn file(&self, path: &str) -> Option<&IndexFile> {
        self.files.iter().find(|f| f.path == path)
    }

    pub fn host(&self) -> Option<Value> {
        self.manifest.get("host").cloned()
    }

    /// `remote.entry`, when the bundle has that file.
    pub fn entry(&self) -> Option<String> {
        let entry = self.manifest.pointer("/remote/entry")?.as_str()?;
        self.file(entry).map(|f| f.path.clone())
    }
}

fn verify_file(f: &IndexFile, bytes: &[u8]) -> Result<(), String> {
    if bytes.len() as u64 != f.size || sha256_hex(bytes) != f.sha256 {
        return Err(format!("{} doesn't match the bundle index", f.path));
    }
    Ok(())
}

fn write(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let io = |e: std::io::Error| format!("couldn't save {}: {e}", path.display());
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(io)?;
    }
    std::fs::write(path, bytes).map_err(io)
}

async fn fetch(api: &Api, path: &str) -> Result<Bytes, String> {
    api.get(path, &[]).await.map(|r| r.body).map_err(|e| e.to_string())
}

fn check_want(w: &Want) -> Result<(), String> {
    match (is_plugin_id(&w.id), is_digest(&w.digest)) {
        (true, true) => Ok(()),
        _ => Err(format!("{:?}@{:?} isn't a plugin id and digest", w.id, w.digest)),
    }
}

/// The bundle store under one root (`<app data>/plugins`).
pub struct PluginCache {
    root: PathBuf,
    lock: tokio::sync::Mutex<()>,
}

impl PluginCache {
    pub fn new(root: PathBuf) -> PluginCache {
        PluginCache { root, lock: tokio::sync::Mutex::new(()) }
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    fn dir(&self, id: &str, digest: &str) -> PathBuf {
        self.root.join(id).join(digest)
    }

    /// The index of a cached bundle whose bytes still hash to its digest.
    pub fn cached(&self, id: &str, digest: &str) -> Option<BundleIndex> {
        check_want(&Want { id: id.into(), digest: digest.into() }).ok()?;
        let bytes = std::fs::read(self.dir(id, digest).join(INDEX_FILE)).ok()?;
        BundleIndex::verified(&bytes, digest).ok()
    }

    /// A cached file the index lists and its bytes still match: (bytes, content type).
    pub fn read(&self, id: &str, digest: &str, path: &str) -> Option<(Vec<u8>, String)> {
        let index = self.cached(id, digest)?;
        let f = index.file(path)?;
        let bytes = std::fs::read(self.dir(id, digest).join(FILES_DIR).join(&f.path)).ok()?;
        verify_file(f, &bytes).ok()?;
        Some((bytes, f.content_type.clone()))
    }

    /// Makes every wanted bundle ready (cached, else downloaded and verified); with `gc` (the
    /// list is complete), then drops the bundles nobody wants. One sync at a time.
    pub async fn sync(&self, api: &Api, wants: &[Want], gc: bool) -> Vec<Synced> {
        let _one = self.lock.lock().await;
        let mut out = Vec::with_capacity(wants.len());
        for w in wants {
            out.push(self.ensure(api, w).await);
        }
        if gc {
            self.gc(wants);
        }
        out
    }

    async fn ensure(&self, api: &Api, w: &Want) -> Synced {
        let got = match self.cached(&w.id, &w.digest) {
            Some(index) => Ok(index),
            None => self.download(api, w).await,
        };
        let (ready, entry, host, error) = match got {
            Ok(i) => match i.entry() {
                Some(e) => (true, Some(e), i.host(), None),
                None => (false, None, i.host(), Some("the bundle has no remote.entry file".into())),
            },
            Err(e) => (false, None, None, Some(e)),
        };
        Synced { id: w.id.clone(), digest: w.digest.clone(), ready, entry, host, error }
    }

    async fn download(&self, api: &Api, w: &Want) -> Result<BundleIndex, String> {
        check_want(w)?;
        let base = format!("/platform/plugins/{}", w.id);
        let raw = fetch(api, &format!("{base}/bundle/{}", w.digest)).await?;
        let index = BundleIndex::verified(&raw, &w.digest)?;
        let staging = self.root.join(&w.id).join(format!("{PARTIAL}{}-{}", w.digest, uuid::Uuid::now_v7()));
        let filled = self.fill(api, &format!("{base}/files/{}", w.digest), &index, &raw, &staging).await;
        let installed = filled.and_then(|()| self.install(&staging, w));
        if installed.is_err() {
            let _ = std::fs::remove_dir_all(&staging);
        }
        installed.map(|()| index)
    }

    async fn fill(&self, api: &Api, files: &str, index: &BundleIndex, raw: &[u8], staging: &Path) -> Result<(), String> {
        for f in &index.files {
            let bytes = fetch(api, &format!("{files}/{}", f.path)).await?;
            verify_file(f, &bytes)?;
            write(&staging.join(FILES_DIR).join(&f.path), &bytes)?;
        }
        write(&staging.join(INDEX_FILE), raw)
    }

    fn install(&self, staging: &Path, w: &Want) -> Result<(), String> {
        let dest = self.dir(&w.id, &w.digest);
        let io = |e: std::io::Error| format!("couldn't install the bundle: {e}");
        if dest.exists() {
            std::fs::remove_dir_all(&dest).map_err(io)?;
        }
        std::fs::rename(staging, &dest).map_err(io)
    }

    /// Per wanted plugin: its wanted digest plus the newest other one (a rollback stays offline-ready).
    /// Plugins nobody wants, and leftover partial downloads, go.
    pub fn gc(&self, wants: &[Want]) {
        let Ok(entries) = std::fs::read_dir(&self.root) else { return };
        for e in entries.flatten().filter(|e| e.path().is_dir()) {
            let id = e.file_name().to_string_lossy().into_owned();
            match wants.iter().find(|w| w.id == id) {
                Some(w) => prune(&e.path(), &w.digest),
                None => drop(std::fs::remove_dir_all(e.path())),
            }
        }
    }
}

fn modified(p: &Path) -> SystemTime {
    p.metadata().and_then(|m| m.modified()).unwrap_or(SystemTime::UNIX_EPOCH)
}

fn prune(plugin: &Path, keep: &str) {
    let Ok(entries) = std::fs::read_dir(plugin) else { return };
    let mut others: Vec<PathBuf> = Vec::new();
    for e in entries.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        if name.starts_with(PARTIAL) || !is_digest(&name) {
            let _ = std::fs::remove_dir_all(e.path());
        } else if name != keep {
            others.push(e.path());
        }
    }
    others.sort_by_key(|p| std::cmp::Reverse(modified(p)));
    for old in others.iter().skip(1) {
        let _ = std::fs::remove_dir_all(old);
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::{Arc, Mutex};

    use axum::extract::{Path as UrlPath, State};
    use axum::http::{HeaderMap, StatusCode};
    use axum::routing::get;
    use axum::Router;

    use super::*;

    // The worked example from the plan (plugin-digest-fixture.json): the server's exact index bytes.
    const FIXTURE_INDEX: &str = r#"{"files":[{"path":"assets/page.css","sha256":"8cb2efc67a831079b56ab2a2aed90f20f622134391e2744c001fbf527be7d49a","size":28,"type":"text/css; charset=utf-8"},{"path":"remoteEntry.js","sha256":"b7c5b5787d774017d8966619f1670377e7db3d9c67d81ace145b028ba550af64","size":24,"type":"text/javascript; charset=utf-8"}],"manifest":{"contributes":{"nav":[{"label":"Hello","page":"hello","space":"procurement"}],"pages":[{"component":"./Page","id":"hello","sections":[],"title":"Hello"}]},"exposes":{"./Page":{"kind":"page"}},"host":{"app":">=0.5.0","sdk":"^1.0.0"},"id":"exowatt.hello","name":"Hello","remote":{"entry":"remoteEntry.js","name":"exowatt_hello"},"schema":"omegastar-plugin/1","version":"1.0.0"},"schema":"omegastar-plugin-bundle/1"}"#;
    const FIXTURE_DIGEST: &str = "3bc9eb04a0f9df370e6b5dd3fe915d2d7f7794aee71dd1ebce94856b64afd9d3";
    const ID: &str = "exowatt.hello";

    fn fixture_files() -> Vec<(&'static str, &'static [u8])> {
        vec![("remoteEntry.js", b"export const hello = 1;\n"), ("assets/page.css", b".exowatt_hello-x{color:red}\n")]
    }

    /// A second bundle of the same plugin (any bytes are an index: the digest is their hash).
    fn bundle_v2() -> (String, String, Vec<(&'static str, &'static [u8])>) {
        let body: &[u8] = b"export const hello = 2;\n";
        let index = format!(
            r#"{{"files":[{{"path":"remoteEntry.js","sha256":"{}","size":{},"type":"text/javascript; charset=utf-8"}}],"manifest":{{"host":{{"sdk":"^1.0.0","app":"*"}},"remote":{{"entry":"remoteEntry.js","name":"exowatt_hello"}}}},"schema":"omegastar-plugin-bundle/1"}}"#,
            sha256_hex(body),
            body.len()
        );
        (sha256_hex(index.as_bytes()), index, vec![("remoteEntry.js", body)])
    }

    #[derive(Default)]
    struct Server {
        indexes: Mutex<HashMap<String, String>>,
        files: Mutex<HashMap<String, Vec<u8>>>,
        hits: AtomicUsize,
    }

    impl Server {
        fn add(&self, digest: &str, index: &str, files: &[(&str, &[u8])]) {
            self.indexes.lock().unwrap().insert(digest.into(), index.into());
            for (p, b) in files {
                self.files.lock().unwrap().insert(format!("{digest}/{p}"), b.to_vec());
            }
        }
    }

    fn authed(headers: &HeaderMap) -> bool {
        headers.get("authorization").and_then(|v| v.to_str().ok()) == Some("Bearer os_test_plugins")
    }

    async fn bundle(State(s): State<Arc<Server>>, h: HeaderMap, UrlPath((_id, d)): UrlPath<(String, String)>) -> (StatusCode, String) {
        s.hits.fetch_add(1, Ordering::SeqCst);
        match (authed(&h), s.indexes.lock().unwrap().get(&d)) {
            (true, Some(i)) => (StatusCode::OK, i.clone()),
            _ => (StatusCode::NOT_FOUND, r#"{"error":{"code":"not_found","message":"no such bundle"}}"#.into()),
        }
    }

    async fn file(State(s): State<Arc<Server>>, h: HeaderMap, UrlPath((_id, d, p)): UrlPath<(String, String, String)>) -> (StatusCode, Vec<u8>) {
        s.hits.fetch_add(1, Ordering::SeqCst);
        match (authed(&h), s.files.lock().unwrap().get(&format!("{d}/{p}"))) {
            (true, Some(b)) => (StatusCode::OK, b.clone()),
            _ => (StatusCode::NOT_FOUND, br#"{"error":{"code":"not_found","message":"no such file"}}"#.to_vec()),
        }
    }

    async fn serve(state: Arc<Server>) -> (Arc<Api>, tokio::task::JoinHandle<()>) {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let api = Arc::new(Api::new(&format!("http://{}", listener.local_addr().unwrap()), "test"));
        api.set_token(Some("os_test_plugins".into()));
        let app = Router::new()
            .route("/api/v1/platform/plugins/{id}/bundle/{digest}", get(bundle))
            .route("/api/v1/platform/plugins/{id}/files/{digest}/{*path}", get(file))
            .with_state(state);
        (api, tokio::spawn(async move { axum::serve(listener, app).await.unwrap() }))
    }

    fn want(digest: &str) -> Want {
        Want { id: ID.into(), digest: digest.into() }
    }

    #[test]
    fn the_worked_example_verifies_and_names_its_entry_and_needs() {
        let index = BundleIndex::verified(FIXTURE_INDEX.as_bytes(), FIXTURE_DIGEST).unwrap();
        assert_eq!(index.entry().as_deref(), Some("remoteEntry.js"));
        assert_eq!(index.host(), Some(serde_json::json!({"sdk": "^1.0.0", "app": ">=0.5.0"})));
        for (path, bytes) in fixture_files() {
            verify_file(index.file(path).unwrap(), bytes).unwrap();
        }
        let tampered = FIXTURE_INDEX.replace("\"size\":24", "\"size\":25");
        assert!(BundleIndex::verified(tampered.as_bytes(), FIXTURE_DIGEST).is_err());
        assert!(verify_file(index.file("remoteEntry.js").unwrap(), b"export const hello = 9;\n").is_err());
    }

    #[test]
    fn ids_paths_and_limits() {
        for ok in ["exowatt.hello", "a.b", "exowatt.purchase-requests", "x1.a-b.c.d"] {
            assert!(is_plugin_id(ok), "{ok}");
        }
        for bad in ["exowatt", "Exowatt.x", "a.-b", "a.b.c.d.e", "a..b", "a/b.c", ""] {
            assert!(!is_plugin_id(bad), "{bad}");
        }
        for ok in ["remoteEntry.js", "assets/a-b_c.1.js", "mf-manifest.json"] {
            assert!(is_bundle_path(ok), "{ok}");
        }
        for bad in ["", "/abs.js", "a/../b.js", "./a.js", "a//b.js", "a b.js", "a\\b.js", &"x".repeat(201)] {
            assert!(!is_bundle_path(bad), "{bad}");
        }
        let dup = r#"{"schema":"omegastar-plugin-bundle/1","manifest":{},"files":[{"path":"a.js","sha256":"0000000000000000000000000000000000000000000000000000000000000000","size":1,"type":"text/javascript"},{"path":"a.js","sha256":"0000000000000000000000000000000000000000000000000000000000000000","size":1,"type":"text/javascript"}]}"#;
        assert!(BundleIndex::verified(dup.as_bytes(), &sha256_hex(dup.as_bytes())).unwrap_err().contains("twice"));
        let escape = dup.replacen("\"a.js\"", "\"../a.js\"", 1);
        assert!(BundleIndex::verified(escape.as_bytes(), &sha256_hex(escape.as_bytes())).is_err());
    }

    #[tokio::test]
    async fn sync_downloads_verifies_serves_works_offline_and_collects_garbage() {
        let state = Arc::new(Server::default());
        state.add(FIXTURE_DIGEST, FIXTURE_INDEX, &fixture_files());
        let (v2, index2, files2) = bundle_v2();
        state.add(&v2, &index2, &files2);
        let (api, server) = serve(state.clone()).await;
        let dir = tempfile::tempdir().unwrap();
        let cache = PluginCache::new(dir.path().join("plugins"));

        let first = cache.sync(&api, &[want(FIXTURE_DIGEST)], true).await;
        assert!(first[0].ready, "{:?}", first[0].error);
        assert_eq!(first[0].entry.as_deref(), Some("remoteEntry.js"));
        assert_eq!(state.hits.load(Ordering::SeqCst), 3);
        let (bytes, ty) = cache.read(ID, FIXTURE_DIGEST, "remoteEntry.js").unwrap();
        assert_eq!((bytes.as_slice(), ty.as_str()), (&b"export const hello = 1;\n"[..], "text/javascript; charset=utf-8"));
        assert!(cache.read(ID, FIXTURE_DIGEST, "index.json").is_none());
        assert!(cache.read(ID, FIXTURE_DIGEST, "../index.json").is_none());

        assert!(cache.sync(&api, &[want(FIXTURE_DIGEST)], true).await[0].ready);
        assert_eq!(state.hits.load(Ordering::SeqCst), 3, "a cached bundle is not downloaded again");

        std::thread::sleep(std::time::Duration::from_millis(20));
        assert!(cache.sync(&api, &[want(&v2)], true).await[0].ready);
        assert!(cache.cached(ID, FIXTURE_DIGEST).is_some(), "the previous digest stays");

        server.abort();
        let _ = server.await;
        assert!(cache.sync(&api, &[want(&v2)], true).await[0].ready, "offline, the cache serves");
        assert!(!cache.sync(&api, &[want(&"0".repeat(64))], false).await[0].ready);
        assert!(cache.cached(ID, &v2).is_some(), "a partial list (gc off) drops nothing");

        cache.gc(&[]);
        assert!(cache.cached(ID, &v2).is_none(), "an unwanted plugin goes");
    }

    #[tokio::test]
    async fn a_tampered_file_or_digest_never_becomes_ready() {
        let state = Arc::new(Server::default());
        let mut files = fixture_files();
        files[0].1 = b"export const hello = 666;";
        state.add(FIXTURE_DIGEST, FIXTURE_INDEX, &files);
        let (api, server) = serve(state.clone()).await;
        let dir = tempfile::tempdir().unwrap();
        let cache = PluginCache::new(dir.path().join("plugins"));

        let r = cache.sync(&api, &[want(FIXTURE_DIGEST)], true).await;
        assert!(!r[0].ready && r[0].error.as_deref().unwrap_or("").contains("doesn't match"), "{r:?}");
        assert!(cache.cached(ID, FIXTURE_DIGEST).is_none());
        assert_eq!(std::fs::read_dir(dir.path().join("plugins").join(ID)).unwrap().count(), 0, "no partial left");

        let (v2, index2, _) = bundle_v2();
        state.add(&v2, &index2.replace("\"*\"", "\">=9\""), &[]);
        let r = cache.sync(&api, &[want(&v2)], true).await;
        assert!(r[0].error.as_deref().unwrap_or("").contains("digest"), "{r:?}");
        server.abort();
    }
}
