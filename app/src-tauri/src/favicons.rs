//! Favicons for every real website row (pinned sites, site bookmarks, web tabs, the palette, the
//! web toolbar), in their own colours, before the site has ever been opened.
//!
//! `favicon_for(url)` answers a `data:` URL for the site's origin (or None, and the window draws a
//! monogram). It fetches the page like Safari would (redirects followed, short timeouts), reads its
//! `<link rel="icon" | "shortcut icon" | "apple-touch-icon">` tags, prefers a crisp SVG or a PNG of
//! 32 px or more, falls back to `/favicon.ico`, downloads it, and keeps it in memory and on disk
//! (`<cache dir>/favicons`, one JSON file per origin) for [`TTL`].
//!
//! Single sign-on: an internal app (`*.apps.exowatt.com`) sends a fetch without cookies to its
//! sign-in page on another host. [`landed_elsewhere`] spots that, so the sign-in page's icon is
//! never cached as the app's; the app keeps its monogram until a web tab has loaded it once and
//! reported its own icon (webtabs.rs reads it inside the signed-in page and hands it to
//! [`Favicons::learn_from_tab`]), which is then remembered for its bookmark too (event `favicon`).
//!
//! Only the sites themselves are asked: never a third-party favicon service, so internal host
//! names don't leave the machine.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::{AppHandle, Emitter, State, Url};

use crate::account::SAFARI_UA;

type Res<T> = Result<T, String>;

/// How long a fetched icon is trusted before it is fetched again.
pub const TTL: Duration = Duration::from_secs(7 * 24 * 3600);
/// After a site gave no icon, don't ask it again for this long (this run only).
const MISS_TTL: Duration = Duration::from_secs(3600);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(4);
const TIMEOUT: Duration = Duration::from_secs(8);
/// The page's HTML read (its head is all we need).
const MAX_HTML: usize = 768 * 1024;
/// The largest icon kept.
const MAX_ICON: usize = 512 * 1024;
/// At most this many `<link>` icons are tried before `/favicon.ico`.
const MAX_LINKS: usize = 3;
/// The window's event when a web tab taught us a site's icon: `{ key, data }`.
pub const EVENT: &str = "favicon";

const ACCEPT_HTML: &str = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";
const ACCEPT_IMAGE: &str = "image/webp,image/avif,image/png,image/svg+xml,image/*;q=0.8,*/*;q=0.5";

// ---------- pure helpers (tested) ----------

/// The cache key for a URL's site: `scheme://host[:port]`, with a leading `www.` dropped so
/// `github.com` and `www.github.com` share one icon. The window computes the same key.
pub fn site_key(url: &Url) -> Option<String> {
    if !matches!(url.scheme(), "http" | "https") {
        return None;
    }
    let host = url.host_str()?.to_ascii_lowercase();
    let host = host.strip_prefix("www.").unwrap_or(&host);
    Some(match url.port() {
        Some(p) => format!("{}://{host}:{p}", url.scheme()),
        None => format!("{}://{host}", url.scheme()),
    })
}

fn bare_host(u: &Url) -> String {
    let h = u.host_str().unwrap_or("").to_ascii_lowercase();
    h.strip_prefix("www.").map(str::to_string).unwrap_or(h)
}

/// The same site: the same host, give or take a leading `www.`.
pub fn same_site(a: &Url, b: &Url) -> bool {
    bare_host(a) == bare_host(b)
}

/// A sign-in host: `auth.apps.exowatt.com`, `accounts.google.com`, `id.atlassian.com`,
/// `login.microsoftonline.com`, an Okta or Auth0 tenant.
pub fn auth_host(u: &Url) -> bool {
    let host = bare_host(u);
    let first = host.split('.').next().unwrap_or("");
    matches!(first, "auth" | "login" | "signin" | "sso" | "id" | "idp" | "accounts" | "account")
        || host.ends_with(".okta.com")
        || host.ends_with(".auth0.com")
        || host.ends_with(".onelogin.com")
}

/// A sign-in path an auth proxy serves on the app's own host (oauth2-proxy, Cloudflare Access,
/// Azure App Service, Traefik forward auth).
pub fn auth_path(u: &Url) -> bool {
    let p = u.path().to_ascii_lowercase();
    ["/oauth2/", "/.auth/", "/cdn-cgi/access", "/_oauth", "/saml"].iter().any(|s| p.starts_with(s))
}

/// The fetch of `requested` ended somewhere that isn't the site: another host (an SSO redirect to
/// `auth.apps.exowatt.com`, Google's sign-in for Gmail) or an auth proxy's sign-in path. Its
/// icons are then not the site's.
pub fn landed_elsewhere(requested: &Url, landed: &Url) -> bool {
    !same_site(requested, landed) || (auth_path(landed) && !auth_path(requested))
}

/// Which kind of `<link>` an icon came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Rel {
    /// `icon`, `shortcut icon`, `alternate icon`.
    Icon,
    /// `apple-touch-icon` (usually 180 px, opaque).
    Apple,
}

/// One icon a page declares.
#[derive(Debug, Clone, PartialEq)]
pub struct IconLink {
    pub href: Url,
    pub rel: Rel,
    /// The largest of `sizes` (`any` = 1024).
    pub size: Option<u32>,
    pub mime: Option<String>,
    pub media: Option<String>,
}

impl IconLink {
    fn is_svg(&self) -> bool {
        self.mime.as_deref().is_some_and(|m| m.contains("svg"))
            || self.href.path().to_ascii_lowercase().ends_with(".svg")
            || self.href.as_str().starts_with("data:image/svg")
    }
    fn is_ico(&self) -> bool {
        self.mime.as_deref().is_some_and(|m| m.contains("icon"))
            || self.href.path().to_ascii_lowercase().ends_with(".ico")
    }

    /// Higher is better: a crisp SVG, then a PNG of 32-256 px, an apple-touch-icon, then ICOs
    /// and small or unsized ones. Icons for a dark colour scheme only are a last resort.
    pub fn score(&self) -> i32 {
        let mut s = if self.is_svg() {
            100
        } else if self.rel == Rel::Apple {
            60
        } else if self.is_ico() {
            if self.size.is_some_and(|s| s >= 32) {
                65
            } else {
                50
            }
        } else {
            match self.size {
                Some(s) if (32..=96).contains(&s) => 90,
                Some(s) if (97..=256).contains(&s) => 80,
                Some(s) if s > 256 => 70,
                Some(_) => 40,
                None => 62, // usually 32 px or more; still ahead of an opaque touch icon
            }
        };
        if self.media.as_deref().is_some_and(|m| m.contains("dark")) {
            s -= 50;
        }
        s
    }
}

/// `<tag …>` elements of `html` (case-insensitive), each as its attributes (names lowercased,
/// values with the common entities decoded).
fn tags(html: &str, name: &str) -> Vec<Vec<(String, String)>> {
    let lower = html.to_ascii_lowercase(); // ASCII lowercasing keeps byte offsets
    let needle = format!("<{name}");
    let bytes = html.as_bytes();
    let mut out = Vec::new();
    let mut at = 0;
    while let Some(i) = lower[at..].find(&needle) {
        let start = at + i + needle.len();
        if !matches!(bytes.get(start), Some(b' ' | b'\t' | b'\n' | b'\r' | b'/' | b'>')) {
            at = start;
            continue;
        }
        let (attrs, end) = attributes(html, start);
        out.push(attrs);
        at = end.max(start);
    }
    out
}

/// The attributes from `i` (just past the tag name) to the tag's `>`; returns them and the index past it.
fn attributes(s: &str, mut i: usize) -> (Vec<(String, String)>, usize) {
    let b = s.as_bytes();
    let ws = |c: u8| matches!(c, b' ' | b'\t' | b'\n' | b'\r' | b'\x0c');
    let mut out = Vec::new();
    loop {
        while i < b.len() && (ws(b[i]) || b[i] == b'/') {
            i += 1;
        }
        if i >= b.len() {
            return (out, i);
        }
        if b[i] == b'>' {
            return (out, i + 1);
        }
        let n0 = i;
        while i < b.len() && !ws(b[i]) && !matches!(b[i], b'=' | b'>' | b'/') {
            i += 1;
        }
        let name = s[n0..i].to_ascii_lowercase();
        while i < b.len() && ws(b[i]) {
            i += 1;
        }
        let mut value = String::new();
        if i < b.len() && b[i] == b'=' {
            i += 1;
            while i < b.len() && ws(b[i]) {
                i += 1;
            }
            if i < b.len() && (b[i] == b'"' || b[i] == b'\'') {
                let q = b[i];
                let v0 = i + 1;
                let end = b[v0..].iter().position(|&c| c == q).map_or(b.len(), |p| v0 + p);
                value = s[v0..end].to_string();
                i = (end + 1).min(b.len());
            } else {
                let v0 = i;
                while i < b.len() && !ws(b[i]) && b[i] != b'>' {
                    i += 1;
                }
                value = s[v0..i].to_string();
            }
        }
        if !name.is_empty() {
            out.push((name, decode_entities(&value)));
        }
    }
}

fn decode_entities(v: &str) -> String {
    if !v.contains('&') {
        return v.to_string();
    }
    v.replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&#x27;", "'")
        .replace("&#x2F;", "/")
        .replace("&#47;", "/")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&amp;", "&")
}

fn attr<'a>(a: &'a [(String, String)], name: &str) -> Option<&'a str> {
    a.iter().find(|(n, _)| n == name).map(|(_, v)| v.trim()).filter(|v| !v.is_empty())
}

/// The largest size in a `sizes` attribute (`16x16 32x32` → 32, `any` → 1024).
fn largest_size(sizes: &str) -> Option<u32> {
    sizes
        .split_whitespace()
        .filter_map(|s| {
            let s = s.to_ascii_lowercase();
            if s == "any" {
                return Some(1024);
            }
            let (w, h) = s.split_once('x')?;
            Some(w.parse::<u32>().ok()?.max(h.parse::<u32>().ok()?))
        })
        .max()
}

/// The icons `html` (fetched from `page`) declares, in document order, with absolute hrefs
/// (honouring `<base href>`). `mask-icon` and `fluid-icon` are not favicons and are skipped.
pub fn parse_icons(html: &str, page: &Url) -> Vec<IconLink> {
    let base = tags(html, "base")
        .iter()
        .find_map(|a| attr(a, "href").and_then(|h| page.join(h).ok()))
        .unwrap_or_else(|| page.clone());
    tags(html, "link")
        .iter()
        .filter_map(|a| {
            let rel = attr(a, "rel")?.to_ascii_lowercase();
            let tokens: Vec<&str> = rel.split_whitespace().collect();
            let rel = if tokens.contains(&"icon") {
                Rel::Icon
            } else if tokens.iter().any(|t| *t == "apple-touch-icon" || *t == "apple-touch-icon-precomposed") {
                Rel::Apple
            } else {
                return None;
            };
            let href = base.join(attr(a, "href")?).ok()?;
            if !matches!(href.scheme(), "http" | "https" | "data") {
                return None;
            }
            Some(IconLink {
                href,
                rel,
                size: attr(a, "sizes").and_then(largest_size),
                mime: attr(a, "type").map(str::to_ascii_lowercase),
                media: attr(a, "media").map(str::to_ascii_lowercase),
            })
        })
        .collect()
}

/// The page's icons best first (ties keep document order).
pub fn rank_icons(mut icons: Vec<IconLink>) -> Vec<IconLink> {
    icons.sort_by_key(|i| -i.score());
    icons
}

/// What image the bytes are, by their magic numbers (never the server's word: a sign-in page
/// answering `/favicon.ico` with HTML must not pass).
pub fn sniff(b: &[u8]) -> Option<&'static str> {
    if b.len() < 16 {
        return None;
    }
    if b.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Some("image/png");
    }
    if b.starts_with(&[0, 0, 1, 0]) {
        return Some("image/x-icon");
    }
    if b.starts_with(b"GIF87a") || b.starts_with(b"GIF89a") {
        return Some("image/gif");
    }
    if b.starts_with(&[0xff, 0xd8, 0xff]) {
        return Some("image/jpeg");
    }
    if b.starts_with(b"RIFF") && b.get(8..12) == Some(b"WEBP".as_slice()) {
        return Some("image/webp");
    }
    let head = String::from_utf8_lossy(&b[..b.len().min(4096)]).to_ascii_lowercase();
    let head = head.trim_start_matches('\u{feff}').trim_start();
    if (head.starts_with("<svg") || head.starts_with("<?xml") || head.starts_with("<!--") || head.starts_with("<!doctype svg"))
        && head.contains("<svg")
        && !head.contains("<html")
    {
        return Some("image/svg+xml");
    }
    None
}

pub fn data_url(mime: &str, bytes: &[u8]) -> String {
    format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes))
}

/// The bytes of a `data:` URL (base64 or percent-encoded).
pub fn decode_data_url(s: &str) -> Option<Vec<u8>> {
    let rest = s.strip_prefix("data:")?;
    let (meta, payload) = rest.split_once(',')?;
    if meta.to_ascii_lowercase().ends_with(";base64") {
        let clean: String = payload.chars().filter(|c| !c.is_whitespace()).collect();
        return base64::engine::general_purpose::STANDARD.decode(clean).ok();
    }
    let p = payload.as_bytes();
    let mut out = Vec::with_capacity(p.len());
    let mut i = 0;
    while i < p.len() {
        if p[i] == b'%' && i + 2 < p.len() {
            if let Some(v) = std::str::from_utf8(&p[i + 1..i + 3]).ok().and_then(|h| u8::from_str_radix(h, 16).ok()) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(p[i]);
        i += 1;
    }
    Some(out)
}

/// A data: URL of an image, re-labelled by what its bytes are; None when it isn't one.
fn image_data_url(bytes: &[u8]) -> Option<String> {
    if bytes.len() > MAX_ICON {
        return None;
    }
    sniff(bytes).map(|m| data_url(m, bytes))
}

fn now_secs() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

/// A file name for a site key: `https://slack.com` → `https___slack.com.json`.
fn file_name(key: &str) -> String {
    let safe: String = key.chars().map(|c| if c.is_ascii_alphanumeric() || c == '.' || c == '-' { c } else { '_' }).collect();
    format!("{safe}.json")
}

// ---------- the cache ----------

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
struct Entry {
    key: String,
    /// A `data:` URL.
    data: String,
    /// Unix seconds.
    fetched: u64,
    /// A web tab reported it (the signed-in page's own icon), rather than a fetch without cookies.
    #[serde(default)]
    from_tab: bool,
    /// The icon's own URL, when known.
    #[serde(default)]
    href: Option<String>,
}

impl Entry {
    fn fresh(&self) -> bool {
        now_secs().saturating_sub(self.fetched) < TTL.as_secs()
    }
}

struct Inner {
    dir: PathBuf,
    app: Option<AppHandle>,
    client: reqwest::Client,
    mem: Mutex<HashMap<String, Entry>>,
    misses: Mutex<HashMap<String, Instant>>,
    locks: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
}

/// The managed state (`app.manage(Favicons::new(..))`); cheap to clone into tasks.
#[derive(Clone)]
pub struct Favicons {
    inner: Arc<Inner>,
}

impl Favicons {
    /// `dir`: where the per-site files live. `app`: to tell the window about icons web tabs report.
    pub fn new(dir: PathBuf, app: Option<AppHandle>) -> Favicons {
        let client = reqwest::Client::builder()
            .user_agent(SAFARI_UA)
            .connect_timeout(CONNECT_TIMEOUT)
            .timeout(TIMEOUT)
            .redirect(reqwest::redirect::Policy::limited(8))
            .build()
            .unwrap_or_default();
        Favicons {
            inner: Arc::new(Inner {
                dir,
                app,
                client,
                mem: Mutex::new(HashMap::new()),
                misses: Mutex::new(HashMap::new()),
                locks: Mutex::new(HashMap::new()),
            }),
        }
    }

    fn cached(&self, key: &str) -> Option<Entry> {
        if let Some(e) = self.inner.mem.lock().unwrap().get(key) {
            return Some(e.clone());
        }
        let raw = std::fs::read(self.inner.dir.join(file_name(key))).ok()?;
        let e: Entry = serde_json::from_slice(&raw).ok().filter(|e: &Entry| e.key == key)?;
        self.inner.mem.lock().unwrap().insert(key.to_string(), e.clone());
        Some(e)
    }

    fn store(&self, e: Entry) {
        self.inner.misses.lock().unwrap().remove(&e.key);
        self.inner.mem.lock().unwrap().insert(e.key.clone(), e.clone());
        let write = || -> std::io::Result<()> {
            std::fs::create_dir_all(&self.inner.dir)?;
            let path = self.inner.dir.join(file_name(&e.key));
            let tmp = path.with_extension("json.tmp");
            std::fs::write(&tmp, serde_json::to_vec(&e).unwrap_or_default())?;
            std::fs::rename(tmp, path)
        };
        if let Err(err) = write() {
            tracing::debug!("favicon cache {}: {err}", e.key);
        }
    }

    fn lock_for(&self, key: &str) -> Arc<tokio::sync::Mutex<()>> {
        self.inner.locks.lock().unwrap().entry(key.to_string()).or_default().clone()
    }

    /// The site's icon as a `data:` URL: from the cache while fresh, else fetched. None: the
    /// site gave none we can trust (the window draws a monogram); a stale icon beats none.
    pub async fn favicon_for(&self, url: &str) -> Option<String> {
        let page: Url = url.trim().parse().ok()?;
        let key = site_key(&page)?;
        let cached = self.cached(&key);
        if let Some(e) = cached.as_ref().filter(|e| e.fresh()) {
            return Some(e.data.clone());
        }
        let missed = self.inner.misses.lock().unwrap().get(&key).is_some_and(|t| t.elapsed() < MISS_TTL);
        if missed {
            return cached.map(|e| e.data);
        }
        let lock = self.lock_for(&key);
        let _one = lock.lock().await; // one fetch per site at a time; the rest wait and read the cache
        let cached = self.cached(&key);
        if let Some(e) = cached.as_ref().filter(|e| e.fresh()) {
            return Some(e.data.clone());
        }
        if self.inner.misses.lock().unwrap().get(&key).is_some_and(|t| t.elapsed() < MISS_TTL) {
            return cached.map(|e| e.data);
        }
        match self.resolve(&page).await {
            Some((data, href)) => {
                self.store(Entry { key, data: data.clone(), fetched: now_secs(), from_tab: false, href: Some(href.to_string()) });
                Some(data)
            }
            None => {
                self.inner.misses.lock().unwrap().insert(key, Instant::now());
                cached.map(|e| e.data)
            }
        }
    }

    /// Fetch the page and its best icon (no cache). The icon as a data: URL, and where it came from.
    pub async fn resolve(&self, page: &Url) -> Option<(String, Url)> {
        let mut tries: Vec<Url> = Vec::new();
        if let Some((landed, _status, body)) = self.get(page, ACCEPT_HTML, MAX_HTML, false).await {
            if landed_elsewhere(page, &landed) {
                tracing::debug!("favicon {page}: landed on {landed}; not its icons");
            } else {
                let html = String::from_utf8_lossy(&body);
                tries.extend(rank_icons(parse_icons(&html, &landed)).into_iter().take(MAX_LINKS).map(|i| i.href));
                tries.extend(landed.join("/favicon.ico").ok());
            }
        }
        tries.extend(page.join("/favicon.ico").ok());
        let mut seen = Vec::new();
        for t in tries {
            if seen.contains(&t) {
                continue;
            }
            seen.push(t.clone());
            if let Some(data) = self.fetch_icon(&t).await {
                return Some((data, t));
            }
        }
        None
    }

    /// One icon as a data: URL: the bytes must be an image, and the download must not have been
    /// sent to a sign-in host.
    pub async fn fetch_icon(&self, url: &Url) -> Option<String> {
        if url.scheme() == "data" {
            return image_data_url(&decode_data_url(url.as_str())?);
        }
        let (landed, status, body) = self.get(url, ACCEPT_IMAGE, MAX_ICON, true).await?;
        if !(200..300).contains(&status) || (auth_host(&landed) && !auth_host(url)) || auth_path(&landed) {
            return None;
        }
        image_data_url(&body)
    }

    /// GET with a browser's headers: the final URL, the status and up to `cap` bytes of body
    /// (`strict`: a longer body is refused rather than cut).
    async fn get(&self, url: &Url, accept: &str, cap: usize, strict: bool) -> Option<(Url, u16, Vec<u8>)> {
        if !matches!(url.scheme(), "http" | "https") {
            return None;
        }
        let mut resp = self
            .inner
            .client
            .get(url.clone())
            .header(reqwest::header::ACCEPT, accept)
            .header(reqwest::header::ACCEPT_LANGUAGE, "en-US,en;q=0.9")
            .send()
            .await
            .map_err(|e| tracing::debug!("favicon {url}: {e}"))
            .ok()?;
        let landed = resp.url().clone();
        let status = resp.status().as_u16();
        let mut body = Vec::new();
        while let Some(chunk) = resp.chunk().await.ok()? {
            body.extend_from_slice(&chunk);
            if body.len() > cap {
                if strict {
                    return None;
                }
                body.truncate(cap);
                break;
            }
        }
        Some((landed, status, body))
    }

    /// A web tab on `page_url` showed the icon at `href`; `in_page` is that icon read inside the
    /// (signed-in) page, when the page could read it. Remember it for the site, so its bookmark
    /// shows it too. Without `in_page`, the icon is downloaded here (fine for public CDNs; a
    /// gated one answers with a sign-in page and is dropped).
    pub async fn learn_from_tab(&self, page_url: &str, href: &str, in_page: Option<&str>) {
        let Some(key) = page_url.parse::<Url>().ok().as_ref().and_then(site_key) else { return };
        let data = match in_page.and_then(decode_data_url).and_then(|b| image_data_url(&b)) {
            Some(d) => Some(d),
            None => match href.parse::<Url>() {
                Ok(h) => self.fetch_icon(&h).await,
                Err(_) => None,
            },
        };
        let Some(data) = data else { return };
        let same = self.cached(&key).is_some_and(|e| e.data == data && e.from_tab);
        self.store(Entry { key: key.clone(), data: data.clone(), fetched: now_secs(), from_tab: true, href: Some(href.to_string()) });
        if !same {
            if let Some(app) = &self.inner.app {
                let _ = app.emit(EVENT, json!({ "key": key, "data": data }));
            }
        }
    }

    /// Whether a web tab already taught us this icon recently (so a reload needn't again).
    pub fn knows_tab_icon(&self, page_url: &str, href: &str) -> bool {
        let Some(key) = page_url.parse::<Url>().ok().as_ref().and_then(site_key) else { return false };
        self.cached(&key).is_some_and(|e| e.from_tab && e.fresh() && e.href.as_deref() == Some(href))
    }
}

// ---------- commands ----------

#[derive(Debug, Deserialize)]
pub struct FaviconArgs {
    pub url: String,
}

/// `favicon_for { url }` → the site's icon as a `data:` URL, or null (draw a monogram).
#[tauri::command]
pub async fn favicon_for(favicons: State<'_, Favicons>, args: FaviconArgs) -> Res<Option<String>> {
    Ok(favicons.inner().clone().favicon_for(&args.url).await)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn u(s: &str) -> Url {
        s.parse().unwrap()
    }

    const GITHUB: &str = r##"<!DOCTYPE html><html><head>
      <link rel="fluid-icon" href="https://github.com/fluidicon.png" title="GitHub">
      <link rel="mask-icon" href="https://github.githubassets.com/assets/pinned-octocat.svg" color="#000000">
      <link rel="alternate icon" class="js-site-favicon" type="image/png" href="https://github.githubassets.com/favicons/favicon.png">
      <link rel="icon" class="js-site-favicon" type="image/svg+xml" href="https://github.githubassets.com/favicons/favicon.svg">
    </head><body></body></html>"##;

    const MONDAY: &str = r#"<head>
      <link rel="apple-touch-icon" sizes="180x180" href="https://cdn.monday.com/apple-touch-icon-180x180.png">
      <LINK REL=icon TYPE="image/png" HREF=https://cdn.monday.com/favicon-monday-v4.png>
    </head>"#;

    const ZIP: &str = r#"<head><link rel="apple-touch-icon" href="/static/images/apple-touch-icon.png" />
      <link rel="icon" href="/favicon.ico" sizes="32x32" />
      <link rel="icon" type="image/svg+xml" href="/static/images/favicon.svg" /></head>"#;

    const SLACK: &str = r#"<link id="favicon" rel="shortcut icon" href="https://a.slack-edge.com/9cc0056/img/icons/favicon-32.png" sizes="16x16 32x32 48x48" type="image/png">"#;

    #[test]
    fn parses_icon_links_and_skips_mask_and_fluid_icons() {
        let icons = parse_icons(GITHUB, &u("https://github.com/"));
        let hrefs: Vec<&str> = icons.iter().map(|i| i.href.as_str()).collect();
        assert_eq!(
            hrefs,
            ["https://github.githubassets.com/favicons/favicon.png", "https://github.githubassets.com/favicons/favicon.svg"]
        );
        assert_eq!(icons[1].mime.as_deref(), Some("image/svg+xml"));
        // The SVG wins.
        assert_eq!(rank_icons(icons)[0].href.as_str(), "https://github.githubassets.com/favicons/favicon.svg");
    }

    #[test]
    fn unquoted_and_uppercase_attributes_and_apple_touch_icons() {
        let icons = parse_icons(MONDAY, &u("https://exowatt2023.monday.com/boards/1"));
        assert_eq!(icons.len(), 2);
        assert_eq!(icons[0].rel, Rel::Apple);
        assert_eq!(icons[0].size, Some(180));
        assert_eq!(icons[1].rel, Rel::Icon);
        assert_eq!(icons[1].href.as_str(), "https://cdn.monday.com/favicon-monday-v4.png");
        assert_eq!(icons[1].mime.as_deref(), Some("image/png"));
        // An unsized PNG favicon beats the opaque 180 px touch icon.
        assert_eq!(rank_icons(icons)[0].rel, Rel::Icon);
    }

    #[test]
    fn relative_hrefs_resolve_against_the_landed_page_and_base_href() {
        let icons = rank_icons(parse_icons(ZIP, &u("https://exowatt.zip.com/login?redirect=x")));
        let hrefs: Vec<&str> = icons.iter().map(|i| i.href.as_str()).collect();
        assert_eq!(
            hrefs,
            [
                "https://exowatt.zip.com/static/images/favicon.svg",
                "https://exowatt.zip.com/favicon.ico",
                "https://exowatt.zip.com/static/images/apple-touch-icon.png",
            ]
        );
        let based = parse_icons(r#"<base href="https://cdn.example.com/app/"><link rel=icon href="i/fav.png">"#, &u("https://example.com/x"));
        assert_eq!(based[0].href.as_str(), "https://cdn.example.com/app/i/fav.png");
    }

    #[test]
    fn sizes_entities_and_dark_variants() {
        let icons = parse_icons(SLACK, &u("https://slack.com/"));
        assert_eq!(icons[0].size, Some(48));
        assert_eq!(icons[0].rel, Rel::Icon);
        let html = r#"<link rel="icon" href="/d.svg" media="(prefers-color-scheme: dark)">
            <link rel="icon" href="/i.png?a=1&amp;b=2" sizes="32x32"><link rel="icon" href="/any.png" sizes="any">"#;
        let icons = parse_icons(html, &u("https://x.test/"));
        assert_eq!(icons[1].href.as_str(), "https://x.test/i.png?a=1&b=2");
        assert_eq!(icons[2].size, Some(1024));
        // The dark-only SVG goes behind the plain 32 px PNG.
        assert_eq!(rank_icons(icons)[0].href.path(), "/i.png");
    }

    #[test]
    fn no_links_no_icons() {
        assert!(parse_icons("<html><head><title>x</title></head></html>", &u("https://x.test/")).is_empty());
        assert!(parse_icons("<linkx rel=icon href=/a.png><link rel=stylesheet href=/s.css>", &u("https://x.test/")).is_empty());
        assert!(parse_icons("<link rel=icon href='javascript:alert(1)'>", &u("https://x.test/")).is_empty());
        assert!(parse_icons("<link rel=icon href=\"/a.png", &u("https://x.test/")).len() <= 1); // cut off: no panic
    }

    #[test]
    fn sso_redirects_are_not_the_site() {
        // An internal app bounced to its SSO host (or Google's sign-in) without cookies.
        assert!(landed_elsewhere(&u("https://feads.apps.exowatt.com/"), &u("https://auth.apps.exowatt.com/login?rd=feads")));
        assert!(landed_elsewhere(&u("https://feads.apps.exowatt.com/"), &u("https://accounts.google.com/v3/signin/identifier?x=1")));
        assert!(landed_elsewhere(&u("https://mail.google.com/mail/u/0/"), &u("https://accounts.google.com/v3/signin")));
        assert!(landed_elsewhere(&u("https://exowatt.atlassian.net/"), &u("https://id.atlassian.com/login")));
        // An auth proxy's sign-in page on the app's own host.
        assert!(landed_elsewhere(&u("https://app.example.com/"), &u("https://app.example.com/oauth2/sign_in?rd=%2F")));
        assert!(landed_elsewhere(&u("https://app.example.com/"), &u("https://app.example.com/cdn-cgi/access/login/app")));
        // The site's own login page, a www hop and a path redirect are the site.
        assert!(!landed_elsewhere(&u("https://exowatt.zip.com/home"), &u("https://exowatt.zip.com/login?redirect=x")));
        assert!(!landed_elsewhere(&u("https://github.com/"), &u("https://www.github.com/")));
        assert!(!landed_elsewhere(&u("https://console.aws.amazon.com/"), &u("https://console.aws.amazon.com/console/home")));
        assert!(!landed_elsewhere(&u("https://app.example.com/oauth2/x"), &u("https://app.example.com/oauth2/y")));
    }

    #[test]
    fn auth_hosts() {
        for h in ["https://auth.apps.exowatt.com/x", "https://accounts.google.com/", "https://id.atlassian.com/", "https://login.microsoftonline.com/", "https://exowatt.okta.com/"] {
            assert!(auth_host(&u(h)), "{h}");
        }
        for h in ["https://a.slack-edge.com/x.ico", "https://ssl.gstatic.com/x.ico", "https://feads.apps.exowatt.com/", "https://github.com/"] {
            assert!(!auth_host(&u(h)), "{h}");
        }
    }

    #[test]
    fn site_keys() {
        assert_eq!(site_key(&u("https://www.github.com/a/b?c")).as_deref(), Some("https://github.com"));
        assert_eq!(site_key(&u("https://Slack.com")).as_deref(), Some("https://slack.com"));
        assert_eq!(site_key(&u("http://localhost:5173/x")).as_deref(), Some("http://localhost:5173"));
        assert_eq!(site_key(&u("https://x.test:443/")).as_deref(), Some("https://x.test"));
        assert_eq!(site_key(&u("file:///etc/passwd")), None);
        assert_eq!(file_name("https://slack.com"), "https___slack.com.json");
        assert_eq!(file_name("http://localhost:5173"), "http___localhost_5173.json");
    }

    #[test]
    fn sniffs_images_not_html() {
        let mut png = b"\x89PNG\r\n\x1a\n".to_vec();
        png.extend([0u8; 16]);
        assert_eq!(sniff(&png), Some("image/png"));
        let mut ico = vec![0, 0, 1, 0, 1, 0];
        ico.extend([0u8; 16]);
        assert_eq!(sniff(&ico), Some("image/x-icon"));
        assert_eq!(sniff(br#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><path d="M0 0h16v16z"/></svg>"#), Some("image/svg+xml"));
        assert_eq!(sniff(b"<?xml version=\"1.0\"?>\n<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>"), Some("image/svg+xml"));
        assert_eq!(sniff(b"<!DOCTYPE html><html><head><title>Sign in</title></head></html>"), None);
        assert_eq!(sniff(b"<html><body><svg></svg></body></html>"), None);
        assert_eq!(sniff(b"tiny"), None);
    }

    #[test]
    fn data_urls_round_trip() {
        let svg = br#"<svg xmlns="http://www.w3.org/2000/svg"><circle r="4"/></svg>"#;
        let d = data_url("image/svg+xml", svg);
        assert!(d.starts_with("data:image/svg+xml;base64,"));
        assert_eq!(decode_data_url(&d).unwrap(), svg);
        assert_eq!(decode_data_url("data:image/svg+xml,%3Csvg%3E%3C/svg%3E").unwrap(), b"<svg></svg>");
        assert_eq!(decode_data_url("data:text/plain,a%2"), Some(b"a%2".to_vec()));
        assert!(decode_data_url("https://x").is_none());
        // A page that answered with HTML as its "icon" is not kept.
        assert!(image_data_url(b"<!doctype html><html><body>Sign in</body></html>").is_none());
    }

    #[tokio::test]
    async fn cache_serves_fresh_icons_from_disk_and_tab_icons_replace_them() {
        let dir = tempfile::tempdir().unwrap();
        let svg = br#"<svg xmlns="http://www.w3.org/2000/svg"><rect width="4" height="4"/></svg>"#;
        let data = data_url("image/svg+xml", svg);
        let f = Favicons::new(dir.path().to_path_buf(), None);
        f.store(Entry { key: "https://intranet.test".into(), data: data.clone(), fetched: now_secs(), from_tab: false, href: None });
        // A new instance (a relaunch) reads it from disk, with no network.
        let g = Favicons::new(dir.path().to_path_buf(), None);
        assert_eq!(g.favicon_for("https://www.intranet.test/some/page").await.as_deref(), Some(data.as_str()));
        // A web tab's own icon (read inside the signed-in page) is remembered for the site.
        let tab_svg = br#"<svg xmlns="http://www.w3.org/2000/svg"><circle r="8"/></svg>"#;
        let in_page = data_url("application/octet-stream", tab_svg);
        g.learn_from_tab("https://intranet.test/app", "https://intranet.test/fav.svg", Some(&in_page)).await;
        let got = g.favicon_for("https://intranet.test/").await.unwrap();
        assert_eq!(got, data_url("image/svg+xml", tab_svg)); // re-labelled by its bytes
        assert!(g.knows_tab_icon("https://intranet.test/other", "https://intranet.test/fav.svg"));
        assert!(!g.knows_tab_icon("https://intranet.test/other", "https://intranet.test/new.svg"));
        // A sign-in page handed over as the "icon" is dropped.
        let before = g.favicon_for("https://intranet.test/").await;
        g.learn_from_tab("https://intranet.test/", "data:,x", Some("data:text/html,%3Chtml%3E%3Cbody%3ESign%20in%3C/body%3E%3C/html%3E")).await;
        assert_eq!(g.favicon_for("https://intranet.test/").await, before);
        // A stale entry is still better than nothing when the site can't be reached.
        let old = Entry { key: "https://unreachable.invalid".into(), data: data.clone(), fetched: 0, from_tab: true, href: None };
        g.store(old);
        assert_eq!(g.favicon_for("https://unreachable.invalid/").await.as_deref(), Some(data.as_str()));
        assert_eq!(g.favicon_for("not a url").await, None);
    }

    /// Real sites, from wherever this runs: `cargo test -p omega-star favicons -- --ignored --nocapture`.
    #[tokio::test]
    #[ignore = "network"]
    async fn resolves_real_sites() {
        let f = Favicons::new(std::env::temp_dir().join("omega-favicons-test"), None);
        for site in [
            "https://app.slack.com/client",
            "https://mail.google.com/mail/u/0/",
            "https://calendar.google.com/calendar/u/0/r",
            "https://github.com/",
            "https://exowatt2023.monday.com/boards/3986121049",
            "https://exowatt.atlassian.net/",
            "https://exowatt.zip.com/home",
            "https://console.aws.amazon.com/",
            "https://feads.apps.exowatt.com/",
        ] {
            let got = f.resolve(&u(site)).await;
            match got {
                Some((data, href)) => println!("{site}: {href} ({} bytes, {})", data.len(), &data[..data.find(';').unwrap_or(0)]),
                None => println!("{site}: none (monogram)"),
            }
        }
    }
}
