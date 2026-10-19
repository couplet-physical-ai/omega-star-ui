//! Web tabs: native child webviews (Tauri 2 `Window::add_child`, the `unstable` feature) laid
//! over the page area of the main window, one per session tab of kind `web`, keyed by the tab id.
//!
//! The window says where the pane is (`webtab_place`, `webtab_hide`, `webtab_cover` while a menu
//! or dialog is over it); everything else is here: at most [`AWAKE_WEB`] are alive (the least
//! recently placed hidden one is closed to make room), titles, URLs and favicons flow into the
//! session (`TabUpdate`) as the page navigates, `window.open` opens a sibling web tab, and
//! `webtab_op` runs a page op through the page-side script the window hands over
//! (`webtab_script_set`, `window.__omegaWebTab = { run, take }`).
//!
//! Every web tab shares one persistent website data store (macOS: a fixed
//! `data_store_identifier`; elsewhere `<data dir>/webtabs`) so sign-ins stick across tabs and
//! launches. They load remote origins, so Tauri's ACL gives them no commands.
//!
//! Note: once the main window has a child webview it is no longer a "webview window", so
//! `get_webview_window("main")` returns None; use `get_window("main")` / `get_webview("main")`.
//!
//! Threading: Tauri runs these callbacks on the main thread; the commands are async (a tokio
//! thread) and `add_child` (which blocks on the main thread) runs on a blocking thread. The state
//! mutex is only held for short reads and writes, never across `add_child` or an eval round trip.

use std::collections::{BTreeMap, HashMap};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, Weak};
use std::time::{Duration, Instant};

use omega_core::ops::{TabOpenArgs, TabUpdateArgs};
use omega_core::{Op, PageRef};
use omega_mcp::SessionHost;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::webview::{NewWindowResponse, PageLoadEvent, WebviewBuilder};
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Rect, State, Url, Webview, WebviewUrl};

use crate::account::SAFARI_UA;
use crate::favicons::Favicons;
use crate::Core;

type Res<T> = Result<T, String>;

/// At most this many web tabs are alive at once.
pub const AWAKE_WEB: usize = 4;
/// The window the web tabs sit in.
const MAIN: &str = "main";
/// The event the window gets on title / URL / loading changes.
const EVENT: &str = "webtab";
/// The one website data store every web tab shares on macOS (14+; older macOS falls back to the
/// default store): 8f1e8c2a-5b9d-4c3e-9a1f-0e6d2b7c4a10.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
const STORE_ID: [u8; 16] = [
    0x8f, 0x1e, 0x8c, 0x2a, 0x5b, 0x9d, 0x4c, 0x3e, 0x9a, 0x1f, 0x0e, 0x6d, 0x2b, 0x7c, 0x4a, 0x10,
];

const LOAD_WAIT: Duration = Duration::from_secs(10);
const MISSING_WAIT: Duration = Duration::from_secs(10);
const OP_DEADLINE: Duration = Duration::from_secs(90);
const POLL_EVERY: Duration = Duration::from_millis(40);
/// How long one poll waits for its eval to answer before asking again.
const POLL_ANSWER_WAIT: Duration = Duration::from_secs(2);

/// Runs after a page finishes loading: its favicon and title. It also starts reading the icon
/// inside the page (signed in, so an SSO-gated app's own icon comes through) into
/// `window.__omegaFav`, which [`FAVICON_TAKE_JS`] collects a moment later for favicons.rs.
const FAVICON_JS: &str = r#"JSON.stringify((function(){var l=document.querySelector('link[rel~="icon"],link[rel="shortcut icon"]');var h=(l&&l.href)||(location.origin+'/favicon.ico');try{window.__omegaFav=null;fetch(h,{credentials:'include'}).then(function(r){return r.ok?r.blob():null}).then(function(b){if(!b||b.size>524288)return;var f=new FileReader();f.onload=function(){window.__omegaFav={href:h,data:String(f.result)}};f.readAsDataURL(b)}).catch(function(){})}catch(e){}return {favicon:h,title:document.title}})())"#;
/// The icon [`FAVICON_JS`] read inside the page: `{href, data}` (a data: URL), or null.
const FAVICON_TAKE_JS: &str = "JSON.stringify(window.__omegaFav||null)";
/// How long the page gets to read its icon before it is collected.
const FAVICON_READ_WAIT: Duration = Duration::from_millis(1500);

struct Live {
    /// Tells this webview's callbacks apart from a closed predecessor's (same label).
    gen: u64,
    /// None while `add_child` is making it.
    webview: Option<Webview>,
    /// The window wants it visible (independent of `covered`).
    shown: bool,
    /// When it was last placed (a counter), for eviction.
    placed: u64,
    url: Option<String>,
    title: Option<String>,
    loading: bool,
}

#[derive(Default)]
struct State_ {
    live: HashMap<String, Live>,
    covered: bool,
    script: Option<String>,
}

struct Inner {
    app: AppHandle,
    #[cfg_attr(target_os = "macos", allow(dead_code))]
    data_dir: PathBuf,
    me: Weak<Inner>,
    state: Mutex<State_>,
    /// One `webtab_place` at a time (so two places of the same id don't both create).
    place_lock: tokio::sync::Mutex<()>,
    seq: AtomicU64,
    rid: AtomicU64,
}

/// The managed state (`app.manage(WebTabs::new(..))`).
pub struct WebTabs {
    inner: Arc<Inner>,
}

impl WebTabs {
    pub fn new(app: AppHandle, data_dir: PathBuf) -> WebTabs {
        let inner = Arc::new_cyclic(|me| Inner {
            app,
            data_dir,
            me: me.clone(),
            state: Mutex::new(State_::default()),
            place_lock: tokio::sync::Mutex::new(()),
            seq: AtomicU64::new(1),
            rid: AtomicU64::new(1),
        });
        WebTabs { inner }
    }
}

// ---------- pure helpers ----------

/// `web-<id>` with only [A-Za-z0-9-_] kept.
fn label_for(id: &str) -> String {
    let clean: String = id.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_').collect();
    format!("web-{clean}")
}

/// Logical bounds the window asked for: finite, sizes at least 1.
fn clamp_bounds(x: f64, y: f64, w: f64, h: f64) -> (f64, f64, f64, f64) {
    let fin = |v: f64, d: f64| if v.is_finite() { v } else { d };
    (fin(x, 0.0), fin(y, 0.0), fin(w, 1.0).max(1.0), fin(h, 1.0).max(1.0))
}

fn web_url(url: &str) -> Res<Url> {
    let u: Url = url.trim().parse().map_err(|e| format!("bad url {url}: {e}"))?;
    if !matches!(u.scheme(), "http" | "https") {
        return Err(format!("only http(s) urls open in a web tab, not {}", u.scheme()));
    }
    Ok(u)
}

/// What a web tab may navigate to (every frame on macOS). `blob:` and `data:` are in-page
/// content (iframes, viewers); anything else (file:, tauri:, mailto:, app schemes) is refused.
fn navigable(scheme: &str) -> bool {
    matches!(scheme, "http" | "https" | "about" | "blob" | "data")
}

/// An `eval_with_callback` answer: the result serialised to JSON by the platform. Our scripts
/// return `JSON.stringify(..)`, so it is a JSON string holding JSON; decode both layers (and
/// accept a single layer too). Empty (an exception, `undefined`) or garbage: None.
fn decode_eval(raw: &str) -> Option<Value> {
    let raw = raw.trim();
    if raw.is_empty() {
        return None;
    }
    match serde_json::from_str::<Value>(raw).ok()? {
        Value::String(inner) => serde_json::from_str::<Value>(&inner).ok(),
        v => Some(v),
    }
}

/// [`FAVICON_TAKE_JS`]'s answer: the icon's href and its data: URL, when the page read it.
fn in_page_icon(raw: &str) -> Option<(String, String)> {
    let v = decode_eval(raw)?;
    let href = v.get("href")?.as_str()?.to_string();
    let data = v.get("data")?.as_str().filter(|d| d.starts_with("data:"))?.to_string();
    Some((href, data))
}

#[derive(Debug, PartialEq)]
enum Poll {
    /// No usable answer (the eval was dropped, threw, or returned nothing); ask again.
    NoAnswer,
    /// `window.__omegaWebTab` isn't there.
    Missing,
    /// The op is still running.
    Pending,
    Done(Result<Value, String>),
}

fn parse_poll(raw: &str) -> Poll {
    let Some(v) = decode_eval(raw) else { return Poll::NoAnswer };
    let Value::Object(o) = v else {
        return if v.is_null() { Poll::Pending } else { Poll::NoAnswer };
    };
    if o.get("missing").and_then(Value::as_bool) == Some(true) {
        return Poll::Missing;
    }
    if o.get("done").and_then(Value::as_bool) != Some(true) {
        return Poll::Pending;
    }
    if o.get("ok").and_then(Value::as_bool) == Some(true) {
        return Poll::Done(Ok(o.get("result").cloned().unwrap_or(Value::Null)));
    }
    let error = match o.get("error") {
        Some(Value::String(s)) if !s.is_empty() => s.clone(),
        Some(v) if !v.is_null() => v.to_string(),
        _ => "the page op failed".to_string(),
    };
    Poll::Done(Err(error))
}

fn run_js(rid: u64, op: &str, args: &Value, title: Option<&str>) -> String {
    let rid = serde_json::to_string(&rid).unwrap_or_default();
    let op = serde_json::to_string(op).unwrap_or_else(|_| "\"\"".into());
    let args = serde_json::to_string(args).unwrap_or_else(|_| "null".into());
    let meta = serde_json::to_string(&json!({ "title": title })).unwrap_or_else(|_| "{}".into());
    format!("window.__omegaWebTab && window.__omegaWebTab.run({rid}, {op}, {args}, {meta});")
}

/// `take(rid)`: null while pending, `{done, ok, result|error}` when done, `{missing:true}` when
/// the page script isn't there. Never returns `undefined` (that would read as no answer).
fn poll_js(rid: u64) -> String {
    format!(
        "(function(){{var t=window.__omegaWebTab;if(!t)return JSON.stringify({{missing:true}});\
         try{{var r=t.take({rid});return JSON.stringify(r===undefined?null:r)}}\
         catch(e){{return JSON.stringify({{done:true,ok:false,error:String((e&&e.message)||e)}})}}}})()"
    )
}

// ---------- the state ----------

#[derive(Serialize, Clone)]
struct WebTabEvent {
    id: String,
    url: Option<String>,
    title: Option<String>,
    loading: bool,
}

fn core_of(app: &AppHandle) -> Option<Arc<Core>> {
    app.try_state::<Arc<Core>>().map(|c| c.inner().clone())
}

impl Inner {
    fn webview(&self, id: &str) -> Option<Webview> {
        self.state.lock().unwrap().live.get(id).and_then(|l| l.webview.clone())
    }

    fn webview_or_err(&self, id: &str) -> Res<Webview> {
        self.webview(id).ok_or_else(|| format!("no live web tab {id}"))
    }

    /// Change a live entry if it is still this generation; true when it was.
    fn update(&self, id: &str, gen: u64, f: impl FnOnce(&mut Live)) -> bool {
        let mut st = self.state.lock().unwrap();
        match st.live.get_mut(id) {
            Some(l) if l.gen == gen => {
                f(l);
                true
            }
            _ => false,
        }
    }

    fn emit(&self, id: &str) {
        let ev = {
            let st = self.state.lock().unwrap();
            let Some(l) = st.live.get(id) else { return };
            WebTabEvent { id: id.to_string(), url: l.url.clone(), title: l.title.clone(), loading: l.loading }
        };
        if let Err(e) = self.app.emit_to(MAIN, EVENT, ev) {
            tracing::warn!("emitting {EVENT}: {e}");
        }
    }

    fn close(&self, id: &str) {
        let gone = self.state.lock().unwrap().live.remove(id);
        if let Some(wv) = gone.and_then(|l| l.webview) {
            if let Err(e) = wv.close() {
                tracing::warn!("web tab {id}: closing: {e}");
            }
        }
    }

    /// Which live web tab to close to make room: the least recently placed hidden one, else the
    /// least recently placed. Only fully made ones.
    fn victim(&self) -> Option<String> {
        let st = self.state.lock().unwrap();
        if st.live.len() < AWAKE_WEB {
            return None;
        }
        let made = || st.live.iter().filter(|(_, l)| l.webview.is_some());
        made()
            .filter(|(_, l)| !l.shown)
            .min_by_key(|(_, l)| l.placed)
            .or_else(|| made().min_by_key(|(_, l)| l.placed))
            .map(|(id, _)| id.clone())
    }

    async fn place(&self, a: PlaceArgs) -> Res<Placed> {
        let (x, y, w, h) = clamp_bounds(a.x, a.y, a.w, a.h);
        let bounds = Rect { position: LogicalPosition::new(x, y).into(), size: LogicalSize::new(w, h).into() };
        let _one = self.place_lock.lock().await;
        let placed = self.seq.fetch_add(1, Ordering::SeqCst);

        // Live: move it and show it (it follows its own navigation; only webtab_nav navigates).
        let existing = {
            let mut st = self.state.lock().unwrap();
            let covered = st.covered;
            st.live.get_mut(&a.id).and_then(|l| {
                l.webview.clone().map(|wv| {
                    l.shown = true;
                    l.placed = placed;
                    (wv, covered)
                })
            })
        };
        if let Some((wv, covered)) = existing {
            wv.set_bounds(bounds).map_err(|e| e.to_string())?;
            let r = if covered { wv.hide() } else { wv.show() };
            r.map_err(|e| e.to_string())?;
            return Ok(Placed { created: false });
        }

        let url = web_url(&a.url)?;
        while let Some(old) = self.victim() {
            tracing::info!("web tab {old}: put to sleep (more than {AWAKE_WEB} awake)");
            self.close(&old);
        }
        let window = self.app.get_window(MAIN).ok_or("the main window isn't open")?;
        let gen = placed;
        let script = {
            let mut st = self.state.lock().unwrap();
            st.live.insert(
                a.id.clone(),
                Live {
                    gen,
                    webview: None,
                    shown: true,
                    placed,
                    url: Some(url.to_string()),
                    title: None,
                    loading: true,
                },
            );
            st.script.clone()
        };
        let builder = self.builder(&a.id, gen, url, script);
        let made = tauri::async_runtime::spawn_blocking(move || {
            window.add_child(builder, LogicalPosition::new(x, y), LogicalSize::new(w, h))
        })
        .await
        .map_err(|e| e.to_string())
        .and_then(|r| r.map_err(|e| e.to_string()));
        let wv = match made {
            Ok(wv) => wv,
            Err(e) => {
                let mut st = self.state.lock().unwrap();
                if st.live.get(&a.id).is_some_and(|l| l.gen == gen) {
                    st.live.remove(&a.id);
                }
                return Err(format!("couldn't open the web tab: {e}"));
            }
        };
        let hidden = {
            let mut st = self.state.lock().unwrap();
            let covered = st.covered;
            match st.live.get_mut(&a.id) {
                // Hidden (webtab_hide) while it was being made: stay hidden.
                Some(l) if l.gen == gen => {
                    l.webview = Some(wv.clone());
                    covered || !l.shown
                }
                // Closed (webtab_close) while it was being made.
                _ => {
                    drop(st);
                    tracing::info!("web tab {}: closed while opening", a.id);
                    let _ = wv.close();
                    return Ok(Placed { created: false });
                }
            }
        };
        if hidden {
            let _ = wv.hide();
        }
        self.emit(&a.id);
        Ok(Placed { created: true })
    }

    fn builder(&self, id: &str, gen: u64, url: Url, script: Option<String>) -> WebviewBuilder<tauri::Wry> {
        let label = label_for(id);
        let me = self.me.clone();
        let (id_load, id_title, id_new) = (id.to_string(), id.to_string(), id.to_string());
        let (me_load, me_title) = (me.clone(), me);
        let (app, app_nav, first) = (self.app.clone(), self.app.clone(), url.clone());
        let opened = std::sync::atomic::AtomicBool::new(false);
        let mut b = WebviewBuilder::new(label.clone(), WebviewUrl::External(url))
            .user_agent(SAFARI_UA)
            .incognito(false)
            .zoom_hotkeys_enabled(true)
            .on_navigation(move |u| {
                // Our record/page links open as their own tab (deep_link.rs); the tab's own first load stays.
                let initial = u == &first && !opened.swap(true, std::sync::atomic::Ordering::Relaxed);
                if !initial && crate::deep_link::take_from_web_tab(&app_nav, u) {
                    return false;
                }
                let ok = navigable(u.scheme());
                if !ok {
                    tracing::info!("{label}: refused a {} navigation", u.scheme());
                }
                ok
            })
            .on_page_load(move |wv, p| {
                if let Some(inner) = me_load.upgrade() {
                    inner.page_load(&wv, &id_load, gen, p.event(), p.url());
                }
            })
            .on_document_title_changed(move |_wv, title| {
                if let Some(inner) = me_title.upgrade() {
                    inner.title_changed(&id_title, gen, title);
                }
            })
            .on_new_window(move |u, _features| {
                if crate::deep_link::take_from_web_tab(&app, &u) {
                    return NewWindowResponse::Deny;
                }
                if matches!(u.scheme(), "http" | "https") {
                    open_sibling(&app, &id_new, &u);
                } else {
                    tracing::info!("web tab {id_new}: refused a {} window", u.scheme());
                }
                NewWindowResponse::Deny
            });
        if let Some(s) = script {
            b = b.initialization_script(s);
        }
        #[cfg(target_os = "macos")]
        {
            b = b.data_store_identifier(STORE_ID);
        }
        #[cfg(not(target_os = "macos"))]
        {
            b = b.data_directory(self.data_dir.join("webtabs"));
        }
        b
    }

    // ---------- callbacks (main thread) ----------

    fn title_changed(&self, id: &str, gen: u64, title: String) {
        let title = title.trim().to_string();
        if title.is_empty() {
            return;
        }
        if !self.update(id, gen, |l| l.title = Some(title.clone())) {
            return;
        }
        if let Some(core) = core_of(&self.app) {
            let differs = core.session().tabs_by_id.get(id).is_some_and(|t| t.title != title);
            if differs {
                let op = Op::TabUpdate(TabUpdateArgs { id: id.to_string(), title: Some(title), params: None });
                if let Err(e) = core.apply(op) {
                    tracing::warn!("web tab {id}: title: {}", e.0);
                }
            }
        }
        self.emit(id);
    }

    fn page_load(&self, wv: &Webview, id: &str, gen: u64, event: PageLoadEvent, url: &Url) {
        let url = url.to_string();
        match event {
            PageLoadEvent::Started => {
                if self.update(id, gen, |l| {
                    l.loading = true;
                    l.url = Some(url.clone());
                }) {
                    self.emit(id);
                }
            }
            PageLoadEvent::Finished => {
                if !self.update(id, gen, |l| {
                    l.loading = false;
                    l.url = Some(url.clone());
                }) {
                    return;
                }
                // The tab follows the page, and the session keeps where it is.
                if url.starts_with("http://") || url.starts_with("https://") {
                    if let Some(core) = core_of(&self.app) {
                        let differs = core
                            .session()
                            .tabs_by_id
                            .get(id)
                            .is_some_and(|t| t.page.params.as_ref().and_then(|p| p.get("url")) != Some(&url));
                        if differs {
                            let params = BTreeMap::from([("url".to_string(), url.clone())]);
                            let op = Op::TabUpdate(TabUpdateArgs { id: id.to_string(), title: None, params: Some(params) });
                            if let Err(e) = core.apply(op) {
                                tracing::warn!("web tab {id}: url: {}", e.0);
                            }
                        }
                    }
                }
                self.emit(id);
                let me = self.me.clone();
                let id = id.to_string();
                let probe = wv.eval_with_callback(FAVICON_JS, move |raw| {
                    if let Some(inner) = me.upgrade() {
                        inner.probed(&id, gen, &url, &raw);
                    }
                });
                if let Err(e) = probe {
                    tracing::debug!("web tab: favicon probe: {e}");
                }
            }
        }
    }

    fn probed(&self, id: &str, gen: u64, url: &str, raw: &str) {
        let Some(Value::Object(o)) = decode_eval(raw) else { return };
        let favicon = o
            .get("favicon")
            .and_then(Value::as_str)
            .filter(|f| (f.starts_with("https://") || f.starts_with("http://")) && f.len() <= 2048);
        let page_title = o.get("title").and_then(Value::as_str).map(str::trim).filter(|t| !t.is_empty());
        if let Some(f) = favicon {
            self.learn_favicon(id, gen, url, f);
        }
        let Some(core) = core_of(&self.app) else { return };
        let session = core.session();
        let Some(tab) = session.tabs_by_id.get(id) else { return };
        let params = tab.page.params.as_ref();
        let mut patch = BTreeMap::new();
        if let Some(f) = favicon {
            if params.and_then(|p| p.get("favicon")).map(String::as_str) != Some(f) {
                patch.insert("favicon".to_string(), f.to_string());
            }
        }
        let tab_url = params.and_then(|p| p.get("url")).map(String::as_str);
        let placeholder = tab.title.trim().is_empty() || Some(tab.title.as_str()) == tab_url || tab.title == url;
        let title = page_title.filter(|t| placeholder && *t != tab.title).map(str::to_string);
        if patch.is_empty() && title.is_none() {
            return;
        }
        if let Some(t) = &title {
            self.update(id, gen, |l| l.title = Some(t.clone()));
        }
        let op = Op::TabUpdate(TabUpdateArgs {
            id: id.to_string(),
            title,
            params: if patch.is_empty() { None } else { Some(patch) },
        });
        if let Err(e) = core.apply(op) {
            tracing::warn!("web tab {id}: favicon: {}", e.0);
        }
        self.emit(id);
    }

    /// Remember the icon this page shows for its site (favicons.rs), so the site's bookmark and
    /// rows show it too, even when a fetch without cookies only reaches a sign-in page. Read
    /// inside the page when it could; else downloaded (public icons). Once per icon per TTL.
    fn learn_favicon(&self, id: &str, gen: u64, page: &str, href: &str) {
        let Some(icons) = self.app.try_state::<Favicons>().map(|s| s.inner().clone()) else { return };
        if icons.knows_tab_icon(page, href) {
            return;
        }
        let wv = self.state.lock().unwrap().live.get(id).filter(|l| l.gen == gen).and_then(|l| l.webview.clone());
        let Some(wv) = wv else { return };
        let (page, href) = (page.to_string(), href.to_string());
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(FAVICON_READ_WAIT).await;
            let (tx, rx) = tokio::sync::oneshot::channel::<String>();
            let tx = Mutex::new(Some(tx));
            let asked = wv.eval_with_callback(FAVICON_TAKE_JS, move |raw| {
                if let Some(tx) = tx.lock().unwrap().take() {
                    let _ = tx.send(raw);
                }
            });
            let raw = match asked {
                Ok(()) => tokio::time::timeout(POLL_ANSWER_WAIT, rx).await.ok().and_then(Result::ok),
                Err(_) => None,
            };
            let in_page = raw.as_deref().and_then(in_page_icon).filter(|(h, _)| *h == href).map(|(_, d)| d);
            icons.learn_from_tab(&page, &href, in_page.as_deref()).await;
        });
    }

    // ---------- page ops ----------

    fn live_gen(&self, id: &str) -> Option<(u64, bool)> {
        self.state.lock().unwrap().live.get(id).filter(|l| l.webview.is_some()).map(|l| (l.gen, l.loading))
    }

    async fn op(&self, a: OpArgs) -> Res<Value> {
        let wv = self.webview_or_err(&a.id)?;
        let (gen, _) = self.live_gen(&a.id).ok_or_else(|| format!("no live web tab {}", a.id))?;
        let gone = || format!("web tab {} closed during {}", a.id, a.op);
        let still = |me: &Inner| me.live_gen(&a.id).filter(|(g, _)| *g == gen);

        // Let the current load finish (at most LOAD_WAIT; a load that never finishes is not fatal).
        let until = Instant::now() + LOAD_WAIT;
        loop {
            let (_, loading) = still(self).ok_or_else(gone)?;
            if !loading || Instant::now() >= until {
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }

        let rid = self.rid.fetch_add(1, Ordering::SeqCst);
        let run = run_js(rid, &a.op, &a.args, a.title.as_deref());
        wv.eval(run.as_str()).map_err(|e| e.to_string())?;

        let start = Instant::now();
        let poll = poll_js(rid);
        let mut missing_since: Option<Instant> = None;
        while start.elapsed() < OP_DEADLINE {
            still(self).ok_or_else(gone)?;
            let (tx, rx) = tokio::sync::oneshot::channel::<String>();
            let tx = Mutex::new(Some(tx));
            wv.eval_with_callback(poll.as_str(), move |raw| {
                if let Some(tx) = tx.lock().unwrap().take() {
                    let _ = tx.send(raw);
                }
            })
            .map_err(|e| e.to_string())?;
            let answer = match tokio::time::timeout(POLL_ANSWER_WAIT, rx).await {
                Ok(Ok(raw)) => parse_poll(&raw),
                _ => Poll::NoAnswer,
            };
            match answer {
                Poll::Done(r) => return r,
                Poll::Missing => {
                    let since = *missing_since.get_or_insert_with(Instant::now);
                    if since.elapsed() > MISSING_WAIT {
                        return Err("the page script isn't loaded in this tab yet".into());
                    }
                }
                Poll::Pending => {
                    // The script turned up after the run was sent (a no-op then): send it again.
                    if missing_since.take().is_some() {
                        wv.eval(run.as_str()).map_err(|e| e.to_string())?;
                    }
                }
                Poll::NoAnswer => {}
            }
            tokio::time::sleep(POLL_EVERY).await;
        }
        Err(format!("the page op {} timed out after {} s", a.op, OP_DEADLINE.as_secs()))
    }
}

/// `window.open` in a web tab: a new web tab in the same space, next to its parent.
fn open_sibling(app: &AppHandle, parent: &str, url: &Url) {
    let Some(core) = core_of(app) else { return };
    let space = core.session().spaces.iter().find(|s| s.contains(parent)).map(|s| s.id.clone());
    let page = PageRef { kind: "web".into(), params: Some(BTreeMap::from([("url".to_string(), url.to_string())])) };
    let op = Op::TabOpen(TabOpenArgs {
        page,
        space,
        parent: Some(parent.to_string()),
        activate: Some(true),
        title: None,
        new: Some(true),
    });
    if let Err(e) = core.apply(op) {
        tracing::warn!("web tab {parent}: opening {url}: {}", e.0);
    }
}

// ---------- commands ----------

#[derive(Deserialize)]
pub struct ScriptSetArgs {
    js: String,
}

/// The page-side script (`window.__omegaWebTab`); web tabs made afterwards get it.
#[tauri::command]
pub async fn webtab_script_set(tabs: State<'_, WebTabs>, args: ScriptSetArgs) -> Res<()> {
    let js = Some(args.js).filter(|s| !s.trim().is_empty());
    tabs.inner.state.lock().unwrap().script = js;
    Ok(())
}

#[derive(Deserialize)]
pub struct PlaceArgs {
    id: String,
    url: String,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
}

#[derive(Serialize)]
pub struct Placed {
    created: bool,
}

/// Make (or move) the web tab over the pane at x, y, w, h (logical px in the main window) and
/// show it unless covered.
#[tauri::command]
pub async fn webtab_place(tabs: State<'_, WebTabs>, args: PlaceArgs) -> Res<Placed> {
    let inner = tabs.inner.clone();
    inner.place(args).await
}

#[derive(Deserialize)]
pub struct WebTabIdArgs {
    id: String,
}

/// Hide it (it stays alive).
#[tauri::command]
pub async fn webtab_hide(tabs: State<'_, WebTabs>, args: WebTabIdArgs) -> Res<()> {
    let wv = {
        let mut st = tabs.inner.state.lock().unwrap();
        st.live.get_mut(&args.id).and_then(|l| {
            l.shown = false;
            l.webview.clone()
        })
    };
    match wv {
        Some(wv) => wv.hide().map_err(|e| e.to_string()),
        None => Ok(()),
    }
}

/// Close it, if it is alive.
#[tauri::command]
pub async fn webtab_close(tabs: State<'_, WebTabs>, args: WebTabIdArgs) -> Res<()> {
    tabs.inner.close(&args.id);
    Ok(())
}

#[derive(Deserialize)]
pub struct NavArgs {
    id: String,
    action: String,
    url: Option<String>,
}

/// back, forward, reload, stop, or url (with `url`).
#[tauri::command]
pub async fn webtab_nav(tabs: State<'_, WebTabs>, args: NavArgs) -> Res<()> {
    let wv = tabs.inner.webview_or_err(&args.id)?;
    let r = match args.action.as_str() {
        "back" => wv.eval("history.back()"),
        "forward" => wv.eval("history.forward()"),
        "reload" => wv.reload(),
        "stop" => wv.eval("window.stop()"),
        "url" => {
            let url = web_url(args.url.as_deref().ok_or("webtab_nav url needs a url")?)?;
            wv.navigate(url)
        }
        other => return Err(format!("no web tab action {other}; back, forward, reload, stop, url")),
    };
    r.map_err(|e| e.to_string())
}

#[derive(Deserialize)]
pub struct CoverArgs {
    covered: bool,
}

/// Something (a menu, a dialog) is over the page area: hide every web tab until uncovered.
#[tauri::command]
pub async fn webtab_cover(tabs: State<'_, WebTabs>, args: CoverArgs) -> Res<()> {
    let shown: Vec<Webview> = {
        let mut st = tabs.inner.state.lock().unwrap();
        st.covered = args.covered;
        st.live.values().filter(|l| l.shown).filter_map(|l| l.webview.clone()).collect()
    };
    for wv in shown {
        let r = if args.covered { wv.hide() } else { wv.show() };
        if let Err(e) = r {
            tracing::warn!("{}: cover: {e}", wv.label());
        }
    }
    Ok(())
}

#[derive(Serialize)]
pub struct Status {
    live: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    title: Option<String>,
    loading: bool,
}

#[tauri::command]
pub async fn webtab_status(tabs: State<'_, WebTabs>, args: WebTabIdArgs) -> Res<Status> {
    let entry = {
        let st = tabs.inner.state.lock().unwrap();
        st.live.get(&args.id).map(|l| (l.webview.clone(), l.url.clone(), l.title.clone(), l.loading))
    };
    let Some((wv, url, title, loading)) = entry else {
        return Ok(Status { live: false, url: None, title: None, loading: false });
    };
    // The webview's own URL also follows in-page (pushState) navigation.
    let url = wv.as_ref().and_then(|w| w.url().ok()).map(|u| u.to_string()).or(url);
    Ok(Status { live: wv.is_some(), url, title, loading })
}

#[derive(Deserialize)]
pub struct OpArgs {
    id: String,
    op: String,
    #[serde(default)]
    args: Value,
    #[serde(default)]
    title: Option<String>,
}

/// Run a page op in the web tab through `window.__omegaWebTab`; its result, or its error.
#[tauri::command]
pub async fn webtab_op(tabs: State<'_, WebTabs>, args: OpArgs) -> Res<Value> {
    let inner = tabs.inner.clone();
    inner.op(args).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn labels_keep_only_safe_chars() {
        assert_eq!(label_for("t-abc_123"), "web-t-abc_123");
        assert_eq!(label_for("t-a/b c.d:é"), "web-t-abcd");
        assert_eq!(label_for(""), "web-");
    }

    #[test]
    fn bounds_are_finite_and_at_least_one() {
        assert_eq!(clamp_bounds(10.0, 20.0, 300.0, 200.0), (10.0, 20.0, 300.0, 200.0));
        assert_eq!(clamp_bounds(-5.0, 0.0, 0.0, -3.0), (-5.0, 0.0, 1.0, 1.0));
        assert_eq!(clamp_bounds(f64::NAN, f64::INFINITY, f64::NAN, 0.5), (0.0, 0.0, 1.0, 1.0));
    }

    /// What the platform hands the eval callback for `JSON.stringify(v)`: a JSON string of it.
    fn wire(v: Value) -> String {
        serde_json::to_string(&serde_json::to_string(&v).unwrap()).unwrap()
    }

    #[test]
    fn poll_answers() {
        assert_eq!(parse_poll(&wire(Value::Null)), Poll::Pending);
        assert_eq!(parse_poll(&wire(json!({"missing": true}))), Poll::Missing);
        assert_eq!(parse_poll(&wire(json!({"done": true, "ok": true, "result": {"n": 3}}))), Poll::Done(Ok(json!({"n": 3}))));
        assert_eq!(parse_poll(&wire(json!({"done": true, "ok": true}))), Poll::Done(Ok(Value::Null)));
        assert_eq!(parse_poll(&wire(json!({"done": true, "ok": false, "error": "nope"}))), Poll::Done(Err("nope".into())));
        assert_eq!(parse_poll(&wire(json!({"done": true, "ok": false}))), Poll::Done(Err("the page op failed".into())));
        assert_eq!(parse_poll(&wire(json!({"done": false}))), Poll::Pending);
        // Single-encoded answers work too.
        assert_eq!(parse_poll(r#"{"missing":true}"#), Poll::Missing);
        assert_eq!(parse_poll("null"), Poll::Pending);
        // Nothing usable: ask again.
        assert_eq!(parse_poll(""), Poll::NoAnswer);
        assert_eq!(parse_poll("not json"), Poll::NoAnswer);
        assert_eq!(parse_poll(r#""not json either""#), Poll::NoAnswer);
        assert_eq!(parse_poll(&wire(json!(42))), Poll::NoAnswer);
    }

    #[test]
    fn scripts_are_json_encoded() {
        let js = run_js(7, "click\"x", &json!({"a": "</script>"}), Some("T"));
        assert_eq!(
            js,
            r#"window.__omegaWebTab && window.__omegaWebTab.run(7, "click\"x", {"a":"</script>"}, {"title":"T"});"#
        );
        assert!(run_js(1, "x", &Value::Null, None).ends_with(r#"null, {"title":null});"#));
        assert!(poll_js(9).contains("t.take(9)"));
    }

    #[test]
    fn in_page_icons() {
        let got = in_page_icon(&wire(json!({"href": "https://x.test/f.png", "data": "data:image/png;base64,AAAA"})));
        assert_eq!(got, Some(("https://x.test/f.png".into(), "data:image/png;base64,AAAA".into())));
        assert_eq!(in_page_icon(&wire(Value::Null)), None);
        assert_eq!(in_page_icon(&wire(json!({"href": "https://x.test/f.png", "data": "https://evil"}))), None);
        assert_eq!(in_page_icon(""), None);
        assert!(FAVICON_JS.contains("credentials:'include'") && FAVICON_JS.contains("__omegaFav"));
    }

    #[test]
    fn schemes() {
        assert!(navigable("https") && navigable("about") && navigable("blob"));
        assert!(!navigable("file") && !navigable("tauri") && !navigable("mailto"));
        assert!(web_url("https://example.com").is_ok());
        assert!(web_url("file:///etc/passwd").is_err() && web_url("nope").is_err());
    }
}
