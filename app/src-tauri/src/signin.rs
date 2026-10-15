//! Omegastar's sign-in in a window of the app's own (label `omegastar-signin-<n>`), not the
//! system browser: one click on "Sign in with Google", Google's account picker, and the window
//! closes by itself. No browser tab is left behind.
//!
//! The window loads the OAuth authorize URL omega-data built (PKCE, state, a loopback redirect)
//! with a desktop Safari user agent (Google refuses OAuth in webviews that look embedded; the
//! Bingo window does the same). Omegastar answers with Google SSO, then its consent page. That
//! page is for MCP clients someone else may have started; here the person just clicked Sign in in
//! this app, so [`APPROVE_JS`] presses Allow, but only when the form carries this attempt's own
//! `state` and loopback `redirect_uri`. The loopback then gets the code and omega-data calls
//! [`close`]. Closing the window by hand cancels the sign-in. No capability names these
//! windows, so their pages get no Tauri IPC.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindowBuilder, WindowEvent};

use crate::account::SAFARI_UA;

const LABEL: &str = "omegastar-signin";
static SEQ: AtomicU64 = AtomicU64::new(0);

/// Runs at document start on every page of the window; acts only on Omegastar's consent page.
const APPROVE_JS: &str = r#"(() => {
  if (location.origin !== __ORIGIN__ || location.pathname !== "/oauth/authorize") return;
  const hide = document.createElement("style");
  hide.textContent = "html{visibility:hidden}";
  (document.head || document.documentElement).appendChild(hide);
  addEventListener("DOMContentLoaded", () => {
    const f = document.querySelector('form[action="/oauth/authorize"]');
    const v = (n) => (f && f.querySelector('input[name="' + n + '"]') || {}).value;
    const allow = f && f.querySelector('button[name="decision"][value="allow"]');
    if (allow && v("state") === __STATE__ && v("redirect_uri") === __REDIRECT__) f.requestSubmit(allow);
    else hide.remove();
  });
})();"#;

/// Opens the sign-in window at `url` (closing an older one) and remembers its label in `current`.
pub fn open(app: &AppHandle, current: &Arc<Mutex<Option<String>>>, url: &str) -> Result<(), String> {
    let parsed: Url = url.parse().map_err(|e| format!("the sign-in URL isn't a URL: {e}"))?;
    let param = |k: &str| parsed.query_pairs().find(|(n, _)| n == k).map(|(_, v)| v.into_owned()).unwrap_or_default();
    let script = approve_js(&parsed.origin().ascii_serialization(), &param("state"), &param("redirect_uri"));
    let label = format!("{LABEL}-{}", SEQ.fetch_add(1, Ordering::SeqCst) + 1);
    let old = current.lock().unwrap().replace(label.clone());
    if let Some(w) = old.and_then(|l| app.get_webview_window(&l)) {
        let _ = w.close();
    }
    let w = WebviewWindowBuilder::new(app, &label, WebviewUrl::External(parsed))
        .title("Sign in · Omega Star")
        .inner_size(480.0, 640.0)
        .min_inner_size(380.0, 480.0)
        .center()
        .user_agent(SAFARI_UA)
        .initialization_script(&script)
        .build()
        .map_err(|e| format!("couldn't open the sign-in window: {e}"))?;
    let (app2, cur) = (app.clone(), current.clone());
    w.on_window_event(move |e| {
        if !matches!(e, WindowEvent::Destroyed) {
            return;
        }
        let mine = { cur.lock().unwrap().as_deref() == Some(label.as_str()) };
        if mine {
            cur.lock().unwrap().take();
            if let Some(os) = app2.try_state::<Arc<omega_data::OmegaData>>() {
                os.cancel_sign_in();
            }
        }
    });
    Ok(())
}

/// Closes the sign-in window (the sign-in ended) and brings the app forward.
pub fn close(app: &AppHandle, current: &Arc<Mutex<Option<String>>>) {
    let label = current.lock().unwrap().take();
    let Some(w) = label.and_then(|l| app.get_webview_window(&l)) else { return };
    let _ = w.close();
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.unminimize();
        let _ = main.set_focus();
    }
}

fn approve_js(origin: &str, state: &str, redirect: &str) -> String {
    let q = |s: &str| serde_json::Value::String(s.to_owned()).to_string();
    APPROVE_JS.replace("__ORIGIN__", &q(origin)).replace("__STATE__", &q(state)).replace("__REDIRECT__", &q(redirect))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn approve_js_quotes_every_value() {
        let js = approve_js("https://omegastar.exowatt.com", "a\"b", "http://127.0.0.1:5555/callback");
        assert!(js.contains(r#"location.origin !== "https://omegastar.exowatt.com""#));
        assert!(js.contains(r#"v("state") === "a\"b""#));
        assert!(js.contains(r#"v("redirect_uri") === "http://127.0.0.1:5555/callback""#));
        assert!(!js.contains("__"));
    }
}
