//! Live UI: the installed app shows the UI from a Vite dev server (with hot reload) instead of the
//! UI bundled into it, so a UI change shows up in about a second without building the app.
//!
//! Opt-in at launch only, never from a page, a setting or an agent: `--dev-url <url>` on the
//! command line (`open -a "Omega Star" --args --dev-url http://100.64.0.10:5288`) or
//! `OMEGA_STAR_DEV_URL=<url>` in the environment. Nothing is stored, so the next ordinary launch
//! is the bundled UI again. See client/README.md › Fast loop.
//!
//! Why the hosts are restricted: the dev page *is* the app's UI, so it gets the full Tauri IPC
//! (every command: files, tools, secrets, settings, the MCP token). Whoever serves that URL owns
//! the app. Only loopback (`127.0.0.0/8`, `::1`, `localhost`) and Tailscale's CGNAT range
//! (`100.64.0.0/10`, IP literals only, so DNS can't point it elsewhere) are accepted: reachable
//! from this computer or the tailnet, not from the internet. Plain `http`, root path only.
//!
//! How: the page isn't loaded from the dev server's `http://` origin (Tauri refuses app commands
//! from remote origins, and a remote capability can't name app commands without an app ACL
//! manifest for every command). The main window loads `omegadev://localhost/` instead, a custom
//! scheme registered only in this mode, which proxies each request to the dev server; custom
//! schemes count as local to Tauri, so IPC works exactly as with the bundled UI (Tauri's own
//! mobile dev mode proxies its dev server the same way). Only the `main` webview may use the
//! scheme. Vite's hot-reload WebSocket goes straight to the dev server (vite.config.ts,
//! `--mode tailnet`). localStorage belongs to the origin, so it is separate from the bundled UI's.
//!
//! A badge ("DEV UI · host:port") sits on top of the window while this is on. If the dev server
//! doesn't answer within [`PROBE_TIMEOUT`], the bundled UI loads with a "DEV UI unreachable" badge.

use std::borrow::Cow;
use std::net::IpAddr;
use std::time::Duration;

use tauri::http::{header, HeaderValue, Request, Response, StatusCode};
use tauri::{Runtime, UriSchemeContext, UriSchemeResponder, Url};

pub const SCHEME: &str = "omegadev";
pub const ENV: &str = "OMEGA_STAR_DEV_URL";
pub const ARG: &str = "--dev-url";
pub const PROBE_TIMEOUT: Duration = Duration::from_secs(3);

/// Launched for the live UI: the dev server's origin.
#[derive(Clone, Debug)]
pub struct DevUi {
    pub origin: Url,
    /// `host:port`, for the badge and the title.
    pub label: String,
    client: reqwest::Client,
}

/// The dev URL asked for at launch (`--dev-url <url>`, `--dev-url=<url>`, else the env var), if any.
pub fn requested(args: &[String], env: Option<&str>) -> Option<String> {
    let mut it = args.iter().skip(1);
    while let Some(a) = it.next() {
        if a == ARG {
            return it.next().cloned();
        }
        if let Some(v) = a.strip_prefix("--dev-url=") {
            return Some(v.to_string());
        }
    }
    env.map(str::trim).filter(|v| !v.is_empty()).map(str::to_string)
}

/// Loopback, or Tailscale's 100.64.0.0/10.
fn host_allowed(host: &str) -> bool {
    if host.eq_ignore_ascii_case("localhost") {
        return true;
    }
    match host.trim_start_matches('[').trim_end_matches(']').parse::<IpAddr>() {
        Ok(IpAddr::V4(ip)) => ip.is_loopback() || (ip.octets()[0] == 100 && (ip.octets()[1] & 0xC0) == 64),
        Ok(IpAddr::V6(ip)) => ip.is_loopback(),
        Err(_) => false,
    }
}

/// Checks a dev URL and returns its origin.
pub fn parse(raw: &str) -> Result<Url, String> {
    let url = Url::parse(raw.trim()).map_err(|e| format!("{raw:?} isn't a URL ({e})"))?;
    if url.scheme() != "http" {
        return Err(format!("{raw:?}: only http:// dev servers"));
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(format!("{raw:?}: no credentials in the URL"));
    }
    if !matches!(url.path(), "" | "/") || url.query().is_some() || url.fragment().is_some() {
        return Err(format!("{raw:?}: give the server's root (http://host:port)"));
    }
    let host = url.host_str().unwrap_or_default();
    if !host_allowed(host) {
        return Err(format!(
            "{raw:?}: the dev UI gets full access to the app, so only loopback or a Tailscale address (100.64.0.0/10, as an IP) is allowed"
        ));
    }
    let mut origin = url;
    origin.set_path("/");
    Ok(origin)
}

impl DevUi {
    pub fn new(origin: Url) -> DevUi {
        let label = match origin.port_or_known_default() {
            Some(p) => format!("{}:{p}", origin.host_str().unwrap_or_default()),
            None => origin.host_str().unwrap_or_default().to_string(),
        };
        let client = reqwest::Client::builder()
            .no_proxy()
            .connect_timeout(PROBE_TIMEOUT)
            .timeout(Duration::from_secs(60))
            .build()
            .unwrap_or_default();
        DevUi { origin, label, client }
    }

    /// From the launch arguments and environment: None when not asked for; an error when the URL
    /// isn't allowed (the bundled UI loads then).
    pub fn from_launch() -> Option<Result<DevUi, String>> {
        let args: Vec<String> = std::env::args().collect();
        let raw = requested(&args, std::env::var(ENV).ok().as_deref())?;
        Some(parse(&raw).map(DevUi::new))
    }

    /// Whether the dev server answers `/` within [`PROBE_TIMEOUT`].
    pub async fn reachable(&self) -> bool {
        let probe = self.client.get(self.origin.clone()).timeout(PROBE_TIMEOUT).send();
        match tokio::time::timeout(PROBE_TIMEOUT, probe).await {
            Ok(Ok(r)) if r.status().is_success() => true,
            Ok(Ok(r)) => {
                tracing::warn!("dev UI: {} answered {}", self.origin, r.status());
                false
            }
            Ok(Err(e)) => {
                tracing::warn!("dev UI: {} isn't reachable ({e})", self.origin);
                false
            }
            Err(_) => {
                tracing::warn!("dev UI: {} didn't answer within {PROBE_TIMEOUT:?}", self.origin);
                false
            }
        }
    }

    /// One request from the main webview, proxied to the dev server.
    async fn fetch(&self, req: Request<Vec<u8>>) -> Response<Cow<'static, [u8]>> {
        // Only the path and query come from the request; the origin is always the dev server's.
        let mut url = self.origin.clone();
        url.set_path(req.uri().path());
        url.set_query(req.uri().query());
        let method = reqwest::Method::from_bytes(req.method().as_str().as_bytes()).unwrap_or(reqwest::Method::GET);
        let mut out = self.client.request(method, url);
        for (name, value) in req.headers() {
            // Cache validators are dropped so every answer is a full 200 (a custom scheme has no
            // HTTP cache to satisfy a 304 from); Origin/Referer would trip Vite's CORS checks.
            if matches!(
                name.as_str(),
                "host" | "origin" | "referer" | "connection" | "accept-encoding" | "if-none-match" | "if-modified-since" | "content-length"
            ) {
                continue;
            }
            out = out.header(name.as_str(), value.as_bytes());
        }
        out = out.header("accept-encoding", "identity");
        if !req.body().is_empty() {
            out = out.body(req.body().clone());
        }
        let res = match out.send().await {
            Ok(r) => r,
            Err(e) => return text(StatusCode::BAD_GATEWAY, format!("dev server {}: {e}", self.label)),
        };
        let status = res.status().as_u16();
        let headers = res.headers().clone();
        let body = match res.bytes().await {
            Ok(b) => b.to_vec(),
            Err(e) => return text(StatusCode::BAD_GATEWAY, format!("dev server {}: {e}", self.label)),
        };
        let mut b = Response::builder().status(status);
        for (name, value) in headers.iter() {
            if matches!(name.as_str(), "content-length" | "content-encoding" | "transfer-encoding" | "connection" | "keep-alive") {
                continue;
            }
            if let Ok(v) = HeaderValue::from_bytes(value.as_bytes()) {
                b = b.header(name.as_str(), v);
            }
        }
        b.body(Cow::Owned(body)).unwrap_or_else(|e| text(StatusCode::BAD_GATEWAY, e.to_string()))
    }
}

fn text(status: StatusCode, msg: String) -> Response<Cow<'static, [u8]>> {
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
        .body(Cow::Owned(msg.into_bytes()))
        .unwrap_or_else(|_| Response::new(Cow::Borrowed(&b""[..])))
}

/// The `omegadev` scheme's handler: the main webview only.
pub fn handler<R: Runtime>(dev: DevUi) -> impl Fn(UriSchemeContext<'_, R>, Request<Vec<u8>>, UriSchemeResponder) + Send + Sync + 'static {
    move |ctx, req, responder| {
        if ctx.webview_label() != "main" {
            responder.respond(text(StatusCode::FORBIDDEN, "the dev UI is for the main window only".into()));
            return;
        }
        let dev = dev.clone();
        tauri::async_runtime::spawn(async move {
            responder.respond(dev.fetch(req).await);
        });
    }
}

/// Where the main window loads the dev UI: `omegadev://localhost/` (macOS, Linux) or
/// `http://omegadev.localhost/` (Windows, where custom schemes are served that way).
pub fn page_url() -> Url {
    let s = if cfg!(windows) { format!("http://{SCHEME}.localhost/") } else { format!("{SCHEME}://localhost/") };
    Url::parse(&s).expect("dev UI page URL")
}

/// The badge on top of the window: unmistakable, never in the way (no pointer events).
pub fn badge_js(text: &str, warn: bool) -> String {
    const JS: &str = r#"(() => {
  const TEXT = __TEXT__, BG = __BG__;
  const put = () => {
    if (!document.documentElement || document.getElementById("omega-dev-ui-badge")) return;
    const el = document.createElement("div");
    el.id = "omega-dev-ui-badge";
    el.textContent = TEXT;
    el.setAttribute("aria-hidden", "true");
    el.style.cssText = "position:fixed;top:6px;left:50%;transform:translateX(-50%);z-index:2147483647;pointer-events:none;padding:2px 10px;border-radius:999px;font:700 11px/16px -apple-system,system-ui,sans-serif;letter-spacing:.04em;color:#fff;background:" + BG + ";box-shadow:0 0 0 1px rgba(255,255,255,.35),0 2px 10px rgba(0,0,0,.4);white-space:nowrap";
    document.documentElement.appendChild(el);
  };
  put();
  document.addEventListener("DOMContentLoaded", put);
  new MutationObserver(put).observe(document, { childList: true, subtree: true });
})();"#;
    let bg = if warn { "#b45309" } else { "#c2185b" };
    JS.replace("__TEXT__", &serde_json::to_string(text).unwrap_or_default())
        .replace("__BG__", &serde_json::to_string(bg).unwrap_or_default())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(a: &[&str]) -> Vec<String> {
        std::iter::once("omega-star").chain(a.iter().copied()).map(String::from).collect()
    }

    #[test]
    fn launch_request() {
        assert_eq!(requested(&args(&["--dev-url", "http://a"]), None).as_deref(), Some("http://a"));
        assert_eq!(requested(&args(&["--dev-url=http://b"]), Some("http://env")).as_deref(), Some("http://b"));
        assert_eq!(requested(&args(&[]), Some(" http://env ")).as_deref(), Some("http://env"));
        assert_eq!(requested(&args(&[]), Some("")), None);
        assert_eq!(requested(&args(&["-psn_0_123"]), None), None);
    }

    #[test]
    fn allowed_hosts() {
        for ok in ["http://100.64.0.10:5288", "http://100.64.0.1:1/", "http://100.127.255.255:80", "http://127.0.0.1:5288", "http://[::1]:5288", "http://localhost:5288"] {
            assert!(parse(ok).is_ok(), "{ok}");
        }
        for bad in [
            "http://100.128.0.1:5288",
            "http://100.63.255.255:5288",
            "http://10.0.0.5:5288",
            "http://192.168.1.2:5288",
            "http://example.com:5288",
            "http://devbox.tail1234.ts.net:5288",
            "https://100.64.0.10:5288",
            "file:///tmp/index.html",
            "http://user:pw@127.0.0.1:5288",
            "http://127.0.0.1:5288/sub/",
            "http://127.0.0.1:5288/?x=1",
            "not a url",
        ] {
            assert!(parse(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn labels_and_urls() {
        let d = DevUi::new(parse("http://100.64.0.10:5288").unwrap());
        assert_eq!(d.label, "100.64.0.10:5288");
        assert_eq!(d.origin.as_str(), "http://100.64.0.10:5288/");
        assert!(page_url().as_str().contains("omegadev"));
        assert!(badge_js("DEV UI · x", false).contains("\"DEV UI · x\""));
    }
}
