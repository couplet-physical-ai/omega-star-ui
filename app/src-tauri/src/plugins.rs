//! Plugin bundles on the desktop (CONTRACT §5.6): `plugins_sync` fills the verified on-disk cache
//! (`omega_data::plugins`, under `<app data>/plugins`), and the `omegaplugin` scheme serves it.
//!
//! `omegaplugin://localhost/<id>/<digest>/<path>` (`http://omegaplugin.localhost/…` on Windows) answers
//! only with a file the index lists whose bytes still match it. Every answer carries a Content-Type
//! and `Access-Control-Allow-Origin` (federation loads the entry as a CORS module script).

use std::sync::{Arc, OnceLock};

use omega_data::plugins::{PluginCache, Synced, Want};
use omega_data::OmegaData;
use serde::Serialize;
use tauri::http::{header, Method, Request, Response, StatusCode};
use tauri::{AppHandle, State, UriSchemeContext, UriSchemeResponder, Wry};

pub const SCHEME: &str = "omegaplugin";
const WINDOW_ORIGINS: [&str; 4] = ["tauri://localhost", "http://tauri.localhost", "omegadev://localhost", "http://omegadev.localhost"];

static CACHE: OnceLock<Arc<PluginCache>> = OnceLock::new();

fn cache(app: &AppHandle) -> Arc<PluginCache> {
    CACHE.get_or_init(|| Arc::new(PluginCache::new(crate::data_dir(app).join("plugins")))).clone()
}

/// `omegaplugin://localhost/<id>/<digest>/` (macOS, Linux) or `http://omegaplugin.localhost/…` (Windows).
fn base(id: &str, digest: &str) -> String {
    let root = if cfg!(windows) { format!("http://{SCHEME}.localhost") } else { format!("{SCHEME}://localhost") };
    format!("{root}/{id}/{digest}/")
}

/// One bundle as the TS runtime reads it (`platform/plugins/loader.ts` `SyncResult`).
#[derive(Debug, Serialize)]
pub struct SyncOut {
    id: String,
    digest: String,
    ready: bool,
    entry_url: Option<String>,
    host: Option<serde_json::Value>,
    error: Option<String>,
}

impl From<Synced> for SyncOut {
    fn from(s: Synced) -> SyncOut {
        let entry_url = s.entry.as_ref().map(|e| format!("{}{e}", base(&s.id, &s.digest)));
        SyncOut { id: s.id, digest: s.digest, ready: s.ready, entry_url, host: s.host, error: s.error }
    }
}

/// Makes the installed plugins' bundles ready on this device. `gc`: the list is complete, so
/// bundles of other plugins (and all but one older digest per plugin) are dropped.
#[tauri::command]
pub async fn plugins_sync(
    app: AppHandle,
    data: State<'_, Arc<OmegaData>>,
    plugins: Vec<Want>,
    gc: Option<bool>,
) -> Result<Vec<SyncOut>, String> {
    let out = cache(&app).sync(data.api(), &plugins, gc.unwrap_or(false)).await;
    Ok(out.into_iter().map(SyncOut::from).collect())
}

fn is_loopback_http(origin: &str) -> bool {
    let rest = origin.strip_prefix("http://").unwrap_or("");
    let host = rest.rsplit_once(':').map_or(rest, |(h, port)| if port.bytes().all(|b| b.is_ascii_digit()) { h } else { rest });
    matches!(host, "localhost" | "127.0.0.1" | "[::1]")
}

/// The requesting window's origin when it is one of ours (bundled UI, live dev UI, `tauri dev`).
fn allow_origin(req: &Request<Vec<u8>>) -> String {
    let origin = req.headers().get(header::ORIGIN).and_then(|v| v.to_str().ok()).unwrap_or("");
    let ours = WINDOW_ORIGINS.contains(&origin) || is_loopback_http(origin);
    let fallback = if cfg!(windows) { WINDOW_ORIGINS[1] } else { WINDOW_ORIGINS[0] };
    if ours { origin.to_string() } else { fallback.to_string() }
}

fn respond(status: StatusCode, ctype: &str, body: Vec<u8>, origin: &str) -> Response<Vec<u8>> {
    let mut b = Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, ctype)
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, origin)
        .header(header::VARY, "Origin")
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff");
    if status == StatusCode::OK {
        b = b.header(header::CACHE_CONTROL, "private, max-age=31536000, immutable");
    }
    b.body(body).unwrap_or_else(|_| Response::new(Vec::new()))
}

fn text(status: StatusCode, msg: &str, origin: &str) -> Response<Vec<u8>> {
    respond(status, "text/plain; charset=utf-8", msg.as_bytes().to_vec(), origin)
}

/// `/<id>/<digest>/<path>` of a request (its query and fragment ignored).
fn split(path: &str) -> Option<(&str, &str, &str)> {
    let mut parts = path.trim_start_matches('/').splitn(3, '/');
    Some((parts.next()?, parts.next()?, parts.next()?))
}

fn serve(cache: &PluginCache, req: &Request<Vec<u8>>, origin: &str) -> Response<Vec<u8>> {
    if req.method() == Method::OPTIONS {
        return respond(StatusCode::NO_CONTENT, "text/plain; charset=utf-8", Vec::new(), origin);
    }
    if req.method() != Method::GET && req.method() != Method::HEAD {
        return text(StatusCode::METHOD_NOT_ALLOWED, "plugin files are read-only", origin);
    }
    let found = split(req.uri().path()).and_then(|(id, digest, path)| cache.read(id, digest, path));
    match found {
        Some((bytes, ctype)) => respond(StatusCode::OK, &ctype, bytes, origin),
        None => text(StatusCode::NOT_FOUND, "no such verified plugin file", origin),
    }
}

/// The `omegaplugin` scheme: the main window only, files read off the async runtime.
pub fn handler() -> impl Fn(UriSchemeContext<'_, Wry>, Request<Vec<u8>>, UriSchemeResponder) + Send + Sync + 'static {
    move |ctx, req, responder| {
        let origin = allow_origin(&req);
        if ctx.webview_label() != "main" {
            responder.respond(text(StatusCode::FORBIDDEN, "plugins load in the main window only", &origin));
            return;
        }
        let cache = cache(ctx.app_handle());
        tauri::async_runtime::spawn_blocking(move || responder.respond(serve(&cache, &req, &origin)));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn get(uri: &str, origin: Option<&str>) -> Request<Vec<u8>> {
        let b = Request::builder().method(Method::GET).uri(uri);
        let b = match origin {
            Some(o) => b.header(header::ORIGIN, o),
            None => b,
        };
        b.body(Vec::new()).unwrap()
    }

    #[test]
    fn origins_split_and_404s_carry_type_and_cors() {
        assert_eq!(allow_origin(&get("omegaplugin://localhost/a.b/x/y.js", Some("tauri://localhost"))), "tauri://localhost");
        assert_eq!(allow_origin(&get("omegaplugin://localhost/", Some("http://127.0.0.1:5288"))), "http://127.0.0.1:5288");
        assert_ne!(allow_origin(&get("omegaplugin://localhost/", Some("https://evil.example"))), "https://evil.example");
        assert!(!is_loopback_http("http://localhost.evil.example:80"));
        assert_eq!(split("/exowatt.hello/abc/assets/a.js"), Some(("exowatt.hello", "abc", "assets/a.js")));
        assert_eq!(split("/exowatt.hello/abc"), None);
        let dir = tempfile::tempdir().unwrap();
        let cache = PluginCache::new(dir.path().to_path_buf());
        let r = serve(&cache, &get("omegaplugin://localhost/exowatt.hello/abc/remoteEntry.js", None), "tauri://localhost");
        assert_eq!(r.status(), StatusCode::NOT_FOUND);
        assert_eq!(r.headers()[header::CONTENT_TYPE], "text/plain; charset=utf-8");
        assert_eq!(r.headers()[header::ACCESS_CONTROL_ALLOW_ORIGIN], "tauri://localhost");
        let entry = SyncOut::from(Synced {
            id: "exowatt.hello".into(),
            digest: "d".into(),
            ready: true,
            entry: Some("remoteEntry.js".into()),
            host: None,
            error: None,
        });
        assert!(entry.entry_url.unwrap().ends_with("/exowatt.hello/d/remoteEntry.js"));
    }
}
