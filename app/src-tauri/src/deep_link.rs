//! `omegastar://open/{type}/{id}`, `…/page/{kind}?…`, `…/canvas/{id}`, `…/canvas/join/{token}`, `…/docs/{space}/{id}`:
//! focus the window and emit the URL as `deep_link` (`string[]`); app/src/shell/deepLink.ts validates and opens it.

//! A cold-start link waits for the window's `deep_link_take`; on Linux and Windows a second launch
//! forwards its URL through the single-instance plugin and exits.

//! A reload holds links again until the new page takes them; the page keeps them until sign-in.

use std::sync::Mutex;

use tauri::{AppHandle, Emitter, Manager, Runtime, State, Url};
use tauri_plugin_deep_link::DeepLinkExt;

/// The scheme in tauri.conf.json `plugins.deep-link.desktop.schemes`.
pub const SCHEME: &str = "omegastar";
/// More than this in one go is not a click.
const MAX_URLS: usize = 8;
/// The server whose record, page, canvas and docs addresses open as their own tab when a web tab meets one.
const HOST: &str = "omegastar.exowatt.com";
/// Longer than this can't be one of our links (deepLink.ts `MAX_LINK`: a view's params fit well under it).
const MAX_LEN: usize = 2048;

/// Links held until the window listens (`ready`), then emitted as they come.
#[derive(Default)]
pub struct DeepLinks(Mutex<(bool, Vec<String>)>);

impl DeepLinks {
    /// Emit now if the window listens, else keep for `deep_link_take`. False when held.
    fn offer(&self, urls: Vec<String>, emit: impl FnOnce(Vec<String>)) -> bool {
        let mut g = self.0.lock().unwrap();
        if g.0 {
            drop(g);
            emit(urls);
            return true;
        }
        g.1.extend(urls);
        let n = g.1.len();
        g.1.drain(..n.saturating_sub(MAX_URLS));
        false
    }

    /// The window listens from now on; what waited so far.
    fn take(&self) -> Vec<String> {
        let mut g = self.0.lock().unwrap();
        g.0 = true;
        std::mem::take(&mut g.1)
    }

    /// The page is (re)loading and listens to nothing: hold links until it takes them.
    fn unready(&self) {
        self.0.lock().unwrap().0 = false;
    }
}

/// Our scheme only, short, at most [`MAX_URLS`].
pub fn ours<I: IntoIterator<Item = String>>(urls: I) -> Vec<String> {
    urls.into_iter()
        .filter(|u| u.len() <= MAX_LEN)
        .filter(|u| {
            u.split_once("://")
                .is_some_and(|(s, _)| s.eq_ignore_ascii_case(SCHEME))
        })
        .take(MAX_URLS)
        .collect()
}

/// Register the handler, pick up a launch URL and listen for more. Call in `setup`, before the
/// main window exists, so the page's first `deep_link_take` always finds the state.
pub fn setup<R: Runtime>(app: &AppHandle<R>) {
    app.manage(DeepLinks::default());
    register_scheme(app);
    if let Ok(Some(urls)) = app.deep_link().get_current() {
        deliver(app, urls.into_iter().map(String::from));
    }
    let handle = app.clone();
    app.deep_link()
        .on_open_url(move |ev| deliver(&handle, ev.urls().into_iter().map(String::from)));
}

/// Packaged installs register the scheme at install time; dev builds and AppImages do it here.
fn register_scheme<R: Runtime>(_app: &AppHandle<R>) {
    #[cfg(any(target_os = "linux", target_os = "windows"))]
    {
        let appimage = std::env::var_os("APPIMAGE").is_some();
        if cfg!(debug_assertions) || appimage {
            if let Err(e) = _app.deep_link().register_all() {
                tracing::warn!("registering {SCHEME}:// links: {e}");
            }
        }
    }
}

fn deliver<R: Runtime>(app: &AppHandle<R>, urls: impl IntoIterator<Item = String>) {
    // A system-browser sign-in comes back as com.exowatt.omegastar://oauth/callback: hand it to the waiting sign-in.
    let urls: Vec<String> = urls.into_iter().collect();
    #[cfg(mobile)]
    for u in &urls {
        if crate::signin::is_app_callback(u) {
            crate::signin::deliver_callback(u.clone());
        }
    }
    let urls = ours(urls);
    if urls.is_empty() {
        return;
    }
    tracing::info!("deep link: {urls:?}");
    focus_main(app);
    let Some(links) = app.try_state::<DeepLinks>() else {
        return;
    };
    links.offer(urls, |u| {
        if let Err(e) = app.emit("deep_link", u) {
            tracing::warn!("emitting deep_link: {e}");
        }
    });
}

/// A record, page, canvas or docs page address on the Omegastar server (`/app/docs/…` and the short `/d/{id}`),
/// not its sign-in, API or home page.
pub fn is_our_address(url: &Url) -> bool {
    let host = url.scheme() == "https" && url.host_str().is_some_and(|h| h.eq_ignore_ascii_case(HOST));
    let p = url.path();
    let open = (p == "/app/" || p == "/app") && url.query_pairs().any(|(k, _)| k == "open");
    host && (open || OUR_PATHS.iter().any(|pre| p.starts_with(pre)))
}

/// Where records, pages, canvases and docs pages live on the server.
const OUR_PATHS: [&str; 7] = ["/e/", "/app/e/", "/app/p/", "/app/c/", "/c/", "/app/docs/", "/d/"];

/// A web tab is about to open one of our links: hand it to the page (deepLink.ts opens its tab). False: not ours.
pub fn take_from_web_tab<R: Runtime>(app: &AppHandle<R>, url: &Url) -> bool {
    let ours = url.scheme().eq_ignore_ascii_case(SCHEME) || is_our_address(url);
    if !ours || url.as_str().len() > MAX_LEN {
        return false;
    }
    tracing::info!("web tab link: {url}");
    focus_main(app);
    if let Some(links) = app.try_state::<DeepLinks>() {
        links.offer(vec![url.to_string()], |u| {
            if let Err(e) = app.emit("deep_link", u) {
                tracing::warn!("emitting deep_link: {e}");
            }
        });
    }
    true
}

/// The main webview started loading a page (a reload included): links wait for its `deep_link_take`.
pub fn page_loading<R: Runtime>(app: &AppHandle<R>) {
    if let Some(links) = app.try_state::<DeepLinks>() {
        links.unready();
    }
}

/// Bring the main window forward (a second launch or a clicked link); no window yet is fine.
pub fn focus_main<R: Runtime>(app: &AppHandle<R>) {
    let Some(w) = app.get_webview_window("main") else {
        return;
    };
    #[cfg(desktop)]
    let _ = w.unminimize();
    let _ = w.show();
    let _ = w.set_focus();
}

/// The window listens now: the links that arrived before it did.
#[tauri::command]
pub fn deep_link_take(links: State<'_, DeepLinks>) -> Vec<String> {
    links.take()
}

#[cfg(test)]
mod tests {
    use super::*;

    const LINK: &str = "omegastar://open/ncr/0190a000-0000-7000-8000-000000000001";

    #[test]
    fn only_our_scheme_and_short() {
        let got = ours([
            LINK.to_string(),
            "OmegaStar://open/site/x".into(),
            "https://omegastar.exowatt.com/e/ncr/1".into(),
            "/usr/bin/omega-star".into(),
            format!("omegastar://open/ncr/{}", "a".repeat(3000)),
        ]);
        assert_eq!(got, [LINK, "OmegaStar://open/site/x"]);
        let page = format!("omegastar://page/deploy.sites?view=map&q={}", "b".repeat(1500));
        assert_eq!(ours([page.clone()]), [page]);
        assert_eq!(ours(vec![LINK.to_string(); 20]).len(), MAX_URLS);
        let join = format!("omegastar://canvas/join/{}", "A".repeat(43));
        let canvas = "omegastar://canvas/0190a000-0000-7000-8000-00000000000a";
        assert_eq!(ours([join.clone(), canvas.into()]), [join.as_str(), canvas]);
        let docs = "omegastar://docs/ENG/0190a000-0000-7000-8000-00000000000a#h-intro";
        assert_eq!(ours([docs.to_string()]), [docs]);
        // The short link's hand-off (`_`: space unknown) and a personal space (`~name`).
        let short = "omegastar://docs/_/0190a000-0000-7000-8000-00000000000a";
        let personal = "omegastar://docs/~ada.lovelace/0190a000-0000-7000-8000-00000000000a#b-x1";
        assert_eq!(ours([short.to_string(), personal.to_string()]), [short, personal]);
    }

    #[test]
    fn web_tabs_hand_over_records_pages_and_canvases_only() {
        let ours = |u: &str| is_our_address(&Url::parse(u).unwrap());
        assert!(ours("https://omegastar.exowatt.com/e/ncr/0190a000-0000-7000-8000-000000000001"));
        assert!(ours("https://OmegaStar.exowatt.com/app/p/deploy.sites?view=map"));
        assert!(ours("https://omegastar.exowatt.com/app/?open=changewatch"));
        assert!(ours("https://omegastar.exowatt.com/c/0190a000-0000-7000-8000-00000000000a"));
        assert!(ours("https://omegastar.exowatt.com/app/docs/ENG/0190a000-0000-7000-8000-00000000000a#b-x1"));
        assert!(ours("https://omegastar.exowatt.com/d/0190a000-0000-7000-8000-00000000000a"));
        assert!(ours("https://omegastar.exowatt.com/app/docs/_/0190a000-0000-7000-8000-00000000000a"));
        assert!(ours("https://omegastar.exowatt.com/app/docs/~ada/0190a000-0000-7000-8000-00000000000a"));
        for u in [
            "https://omegastar.exowatt.com/app/docs",
            "https://omegastar.exowatt.com/docs/ENG/x",
            "https://omegastar.exowatt.com/d",
            "http://omegastar.exowatt.com/d/0190a000-0000-7000-8000-00000000000a",
            "https://example.com/app/docs/ENG/x",
            "https://omegastar.exowatt.com/app/",
            "https://omegastar.exowatt.com/auth/login?next=%2Fe%2Fncr%2Fx",
            "https://omegastar.exowatt.com/api/v1/e/ncr",
            "http://omegastar.exowatt.com/e/ncr/x",
            "https://omegastar.exowatt.com.evil.test/e/ncr/x",
            "https://example.com/e/ncr/x",
        ] {
            assert!(!ours(u), "{u}");
        }
    }

    #[test]
    fn held_until_the_window_listens_then_emitted() {
        let links = DeepLinks::default();
        let mut sent = Vec::new();
        assert!(!links.offer(vec!["a".into()], |u| sent.extend(u)));
        assert!(!links.offer(vec!["b".into()], |u| sent.extend(u)));
        assert!(sent.is_empty());
        assert_eq!(links.take(), ["a", "b"]);
        assert!(links.offer(vec!["c".into()], |u| sent.extend(u)));
        assert_eq!(sent, ["c"]);
        assert!(links.take().is_empty());
    }

    #[test]
    fn a_reload_holds_links_until_the_new_page_takes_them() {
        let links = DeepLinks::default();
        assert!(links.take().is_empty());
        links.unready();
        let mut sent = Vec::new();
        assert!(!links.offer(vec!["a".into()], |u| sent.extend(u)));
        assert!(sent.is_empty());
        assert_eq!(links.take(), ["a"]);
        assert!(links.offer(vec!["b".into()], |u| sent.extend(u)));
        assert_eq!(sent, ["b"]);
    }

    #[test]
    fn a_flood_keeps_the_latest() {
        let links = DeepLinks::default();
        for i in 0..20 {
            links.offer(vec![i.to_string()], |_| {});
        }
        let kept = links.take();
        assert_eq!(kept.len(), MAX_URLS);
        assert_eq!(kept.last().map(String::as_str), Some("19"));
    }
}
