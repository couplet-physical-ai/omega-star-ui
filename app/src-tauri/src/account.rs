//! The account in the app: wires `crates/omega-account` (Bingo profile, key, refresh, MCP tools)
//! to the keychain, the window (`account` event, `account_*` commands) and the two Bingo windows.
//!
//! One login: Bingo follows the Omegastar sign-in ([`setup`] hands every Omegastar status to
//! `Account::follow` through omegastar.rs's `IdentityHook`). Signed in there, Omega Star gets a
//! read-only key from Bingo's agent-key endpoint and reads the person by the Omegastar email: no
//! window, no second Google sign-in. Signed out there, the Bingo profile goes too.
//!
//! The fallback, only from an explicit "Connect Bingo" when Bingo won't hand out a key that way:
//! [`Windows::open`] opens "Sign in to Bingo" (label `bingo-signin`) at Bingo's own
//! origin with a desktop Safari user agent (Google refuses OAuth in webviews that don't look like a
//! browser; Copper does the same). The person goes through Google SSO there. When a page of
//! `https://bingo.apps.exowatt.com` finishes loading, [`SIGNIN_JS`] runs in it: it asks Bingo for
//! `/api/v1/me` with the page's own SSO session, mints a read key "Omega Star · <hostname>"
//! (`POST /api/v1/api-keys`), and hands it to Rust through `plugin:bingo|signed_in`.
//!
//! The hand-off is a Tauri remote capability (capabilities/bingo-signin.json): the `bingo-signin`
//! window, only on `https://bingo.apps.exowatt.com/*`, may call exactly that one command, which
//! lives in a small inlined plugin ([`plugin`], declared in build.rs) so it gets a permission of
//! its own without putting every app command behind the ACL. No other command is reachable from
//! a remote origin (Tauri refuses remote IPC without a matching capability). The command also
//! checks the calling window and its URL, and Rust keeps the key only after Bingo itself accepts
//! it on `/api/v1/me`.
//!
//! Signing out revokes the key on Bingo. A read key may not revoke itself over the API, so when
//! that is refused a hidden window (`bingo-signout`, no Tauri access at all) loads Bingo and sends
//! the DELETE with the SSO session, if there still is one; omega-account then checks the key is
//! dead and otherwise tells the person to revoke it in Bingo › Keys.

use std::path::Path;
use std::sync::{Arc, Mutex, Weak};
use std::time::Duration;

use omega_account::{Account, AccountConfig, AccountProvider, AccountStatus, KeyStore, SignInWindow, SignedIn, BINGO_URL};
use tauri::plugin::TauriPlugin;
use tauri::webview::PageLoadEvent;
use tauri::{AppHandle, Emitter, Manager, State, Url, WebviewUrl, WebviewWindowBuilder, WindowEvent};

use crate::Core;

type Res<T> = Result<T, String>;

pub const SIGNIN_LABEL: &str = "bingo-signin";
pub const SIGNOUT_LABEL: &str = "bingo-signout";
pub const SECRET: &str = "bingoKey";
/// Current desktop Safari, on every platform (Google SSO refuses webviews that look embedded).
pub const SAFARI_UA: &str =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15";

/// Runs in Bingo's page after each load: mint a read key with the page's SSO session and hand it
/// over. `__KEY_NAME__` is replaced with a JSON string.
const SIGNIN_JS: &str = r##"(() => {
  if (window.__omegaStarSignIn) return;
  window.__omegaStarSignIn = true;
  const say = (text, bad) => {
    let el = document.getElementById("omega-star-signin");
    if (!el) {
      el = document.createElement("div");
      el.id = "omega-star-signin";
      el.setAttribute("role", "status");
      el.style.cssText = "position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:2147483647;padding:10px 16px;border-radius:10px;font:600 13px/1.35 -apple-system,system-ui,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.25);max-width:88vw;text-align:center;color:#fff";
      document.documentElement.appendChild(el);
    }
    el.style.background = bad ? "#b3261e" : "#1d1f24";
    el.textContent = text;
  };
  const tauri = window.__TAURI_INTERNALS__;
  if (!tauri || !tauri.invoke) { say("Omega Star can't hear this window. Close it and try Sign in again.", true); return; }
  (async () => {
    let me = null;
    try {
      const r = await fetch("/api/v1/me", { credentials: "include", headers: { Accept: "application/json" } });
      if (r.ok) me = await r.json();
    } catch (_) { /* not signed in yet: Google's pages come first */ }
    if (!me || !me.email) { window.__omegaStarSignIn = false; return; }
    try {
      say("Signing in to Omega Star as " + me.email + "…");
      const r = await fetch("/api/v1/api-keys", {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ name: __KEY_NAME__, scopes: ["read"] }),
      });
      if (!r.ok) throw new Error("Bingo didn't make a key (" + r.status + ")");
      const k = await r.json();
      await tauri.invoke("plugin:bingo|signed_in", { args: { token: k.token, keyId: k.id, keyName: k.name, keyPrefix: k.prefix } });
      say("Signed in. This window closes by itself.");
    } catch (e) {
      say("Couldn't sign in to Omega Star: " + (e && e.message ? e.message : e), true);
    }
  })();
})();"##;

/// Runs in the hidden sign-out window: revoke the key with the SSO session (if there is one).
const REVOKE_JS: &str = r#"(() => {
  if (window.__omegaStarRevoke) return;
  window.__omegaStarRevoke = true;
  fetch("/api/v1/api-keys/" + __KEY_ID__, { method: "DELETE", credentials: "include" }).catch(() => {});
})();"#;

/// Bingo's host ([`BINGO_URL`]'s).
const BINGO_HOST: &str = "bingo.apps.exowatt.com";

fn on_bingo(url: &Url) -> bool {
    url.scheme() == "https" && url.host_str() == Some(BINGO_HOST) && url.port().is_none()
}

/// This computer's name, for the key's name in Bingo › Keys.
fn host_name() -> String {
    let from_env = std::env::var("COMPUTERNAME").ok();
    #[cfg(target_os = "macos")]
    let from_cmd = std::process::Command::new("scutil").args(["--get", "ComputerName"]).output().ok();
    #[cfg(not(target_os = "macos"))]
    let from_cmd = std::process::Command::new("hostname").output().ok();
    let cmd = from_cmd.filter(|o| o.status.success()).map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string());
    let name = from_env.or(cmd).unwrap_or_default();
    let name = name.trim().trim_end_matches(".local").trim();
    let name: String = name.chars().filter(|c| !c.is_control()).take(80).collect();
    if name.is_empty() {
        "this computer".into()
    } else {
        name
    }
}

pub fn key_name() -> String {
    format!("Omega Star · {}", host_name())
}

fn signin_js(name: &str) -> String {
    SIGNIN_JS.replace("__KEY_NAME__", &serde_json::to_string(name).unwrap_or_else(|_| "\"Omega Star\"".into()))
}

fn revoke_js(key_id: &str) -> String {
    REVOKE_JS.replace("__KEY_ID__", &serde_json::to_string(&urlencode(key_id)).unwrap_or_default())
}

/// Key ids are UUIDs (omega-account checks); encode anything else anyway.
fn urlencode(s: &str) -> String {
    s.bytes()
        .map(|b| if b.is_ascii_alphanumeric() || b == b'-' { (b as char).to_string() } else { format!("%{b:02X}") })
        .collect()
}

/// The `bingoKey` secret, through Core (so `settings` says it is stored).
struct CoreKeys(Weak<Core>);

impl KeyStore for CoreKeys {
    fn key(&self) -> Option<String> {
        self.0.upgrade()?.secret(SECRET)
    }
    fn set_key(&self, value: Option<&str>) -> Result<(), String> {
        let core = self.0.upgrade().ok_or("Omega Star is quitting")?;
        core.set_secret(SECRET, value).map(|_| ())
    }
}

struct Windows {
    app: AppHandle,
    account: Mutex<Weak<Account>>,
}

impl SignInWindow for Windows {
    fn open(&self) -> Result<(), String> {
        #[cfg(target_os = "android")]
        {
            return Err("The Bingo desktop sign-in window is not available on Android".into());
        }
        #[cfg(not(target_os = "android"))]
        {
            if let Some(w) = self.app.get_webview_window(SIGNIN_LABEL) {
                #[cfg(desktop)]
                let _ = w.unminimize();
                let _ = w.show();
                return w.set_focus().map_err(|e| e.to_string());
            }
            let url: Url = format!("{BINGO_URL}/").parse().map_err(|e| format!("{e}"))?;
            let script = signin_js(&key_name());
            let builder = WebviewWindowBuilder::new(&self.app, SIGNIN_LABEL, WebviewUrl::External(url))
                .title("Sign in to Bingo")
                .inner_size(480.0, 640.0)
                .min_inner_size(380.0, 480.0);
            #[cfg(desktop)]
            let builder = builder.center();
            let w = builder
                .user_agent(SAFARI_UA)
                .on_page_load(move |w, p| {
                    if p.event() == PageLoadEvent::Finished && on_bingo(p.url()) {
                        if let Err(e) = w.eval(&script) {
                            tracing::warn!("account: the sign-in script: {e}");
                        }
                    }
                })
                .build()
                .map_err(|e| format!("couldn't open the sign-in window: {e}"))?;
            let account = self.account.lock().unwrap().clone();
            w.on_window_event(move |e| {
                if matches!(e, WindowEvent::Destroyed) {
                    if let Some(a) = account.upgrade() {
                        a.sign_in_window_closed();
                    }
                }
            });
            Ok(())
        }
    }

    fn close(&self) {
        if let Some(w) = self.app.get_webview_window(SIGNIN_LABEL) {
            let _ = w.close();
        }
    }

    fn revoke_in_browser(&self, key_id: &str) {
        #[cfg(target_os = "android")]
        {
            let _ = key_id;
            tracing::warn!("account: automatic key revocation through the desktop sign-out window is unavailable on Android");
        }
        #[cfg(not(target_os = "android"))]
        {
            if self.app.get_webview_window(SIGNOUT_LABEL).is_some() {
                return;
            }
            let Ok(url) = format!("{BINGO_URL}/").parse::<Url>() else { return };
            let script = revoke_js(key_id);
            let builder = WebviewWindowBuilder::new(&self.app, SIGNOUT_LABEL, WebviewUrl::External(url))
                .title("Signing out of Bingo")
                .visible(false);
            #[cfg(desktop)]
            let builder = builder.focused(false);
            let built = builder
                .inner_size(400.0, 300.0)
                .user_agent(SAFARI_UA)
                .on_page_load(move |w, p| {
                    if p.event() == PageLoadEvent::Finished && on_bingo(p.url()) {
                        let _ = w.eval(&script);
                    }
                })
                .build();
            match built {
                Ok(w) => {
                    tauri::async_runtime::spawn(async move {
                        tokio::time::sleep(Duration::from_secs(12)).await;
                        let _ = w.close();
                    });
                }
                Err(e) => tracing::warn!("account: the sign-out window: {e}"),
            }
        }
    }
}

/// Make the account, register its MCP tools, emit its status, refresh at launch and daily.
pub fn setup(app: &AppHandle, core: &Arc<Core>, dir: &Path) -> Arc<Account> {
    let account = Account::new(AccountConfig {
        data_dir: dir.to_path_buf(),
        bingo_url: BINGO_URL.to_string(),
        keys: Arc::new(CoreKeys(Arc::downgrade(core))),
        key_name: key_name(),
    });
    account.set_window(Arc::new(Windows { app: app.clone(), account: Mutex::new(Arc::downgrade(&account)) }));
    let emitter = app.clone();
    account.set_sink(move |s: &AccountStatus| {
        if let Err(e) = emitter.emit("account", s) {
            tracing::warn!("emitting account: {e}");
        }
    });
    core.tracker().registry().add(Arc::new(AccountProvider::new(account.clone())));
    // The key set or removed some other way (an agent's omega_secret_set bingoKey).
    let weak = Arc::downgrade(&account);
    let last = Mutex::new(core.settings().secrets.bingo_key);
    core.on_settings(move |s| {
        let now = s.secrets.bingo_key;
        let mut l = last.lock().unwrap();
        if *l != now {
            *l = now;
            if let Some(a) = weak.upgrade() {
                tauri::async_runtime::spawn(async move { a.key_changed() });
            }
        }
    });
    tauri::async_runtime::spawn(Account::run_schedule(Arc::downgrade(&account)));
    // One login: Bingo follows the Omegastar sign-in.
    if let Some(hook) = app.try_state::<Arc<crate::omegastar::IdentityHook>>() {
        let weak = Arc::downgrade(&account);
        hook.follow(move |os| {
            let Some(a) = weak.upgrade() else { return };
            if a.follow(os) {
                tauri::async_runtime::spawn(async move {
                    a.connect().await;
                });
            }
        });
    }
    account
}

/// The inlined `bingo` plugin: the one command the sign-in page may call (see build.rs and
/// capabilities/bingo-signin.json).
pub fn plugin() -> TauriPlugin<tauri::Wry> {
    tauri::plugin::Builder::new("bingo").invoke_handler(tauri::generate_handler![signed_in]).build()
}

/// `plugin:bingo|signed_in`, from the sign-in window's Bingo page only.
#[tauri::command]
async fn signed_in(webview: tauri::Webview, args: SignedIn, account: State<'_, Arc<Account>>) -> Res<()> {
    if webview.label() != SIGNIN_LABEL {
        return Err("only the sign-in window hands over a key".into());
    }
    let url = webview.url().map_err(|e| e.to_string())?;
    if !on_bingo(&url) {
        return Err("only Bingo's page hands over a key".into());
    }
    account.inner().clone().complete_sign_in(args).await.map(|_| ())
}

#[tauri::command]
pub fn account_status(a: State<'_, Arc<Account>>) -> AccountStatus {
    a.status()
}

/// "Connect Bingo": from the Omegastar sign-in, no window; the window only as a fallback.
/// `quiet` (the automatic try): never a window.
#[tauri::command]
pub async fn account_sign_in(a: State<'_, Arc<Account>>, quiet: Option<bool>) -> Res<AccountStatus> {
    let a = a.inner().clone();
    if quiet.unwrap_or(false) {
        return Ok(a.connect().await);
    }
    a.sign_in().await
}

#[tauri::command]
pub async fn account_sign_out(a: State<'_, Arc<Account>>) -> Res<AccountStatus> {
    let a = a.inner().clone();
    Ok(a.sign_out().await)
}

#[tauri::command]
pub async fn account_refresh(a: State<'_, Arc<Account>>) -> Res<AccountStatus> {
    let a = a.inner().clone();
    Ok(a.refresh().await)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_bingo_over_https() {
        assert_eq!(BINGO_URL, format!("https://{BINGO_HOST}"));
        assert!(on_bingo(&Url::parse("https://bingo.apps.exowatt.com/keys").unwrap()));
        assert!(!on_bingo(&Url::parse("http://bingo.apps.exowatt.com/").unwrap()));
        assert!(!on_bingo(&Url::parse("https://auth.apps.exowatt.com/oauth2/start").unwrap()));
        assert!(!on_bingo(&Url::parse("https://bingo.apps.exowatt.com.evil.example/").unwrap()));
    }

    #[test]
    fn scripts_embed_values_as_json() {
        let js = signin_js("Omega Star · Collin's \"Mac\"");
        assert!(js.contains(r#"name: "Omega Star · Collin's \"Mac\"""#), "{js}");
        assert!(js.contains("plugin:bingo|signed_in"));
        assert!(revoke_js("33333333-3333-4333-8333-333333333333").contains(r#""/api/v1/api-keys/" + "33333333-3333-4333-8333-333333333333""#));
        assert!(revoke_js("a/b\"c").contains("a%2Fb%22c"));
        assert!(key_name().starts_with("Omega Star · "));
    }

    #[test]
    fn the_remote_capability_allows_one_command_on_bingo_only() {
        let cap: serde_json::Value = serde_json::from_str(include_str!("../capabilities/bingo-signin.json")).unwrap();
        assert_eq!(cap["windows"], serde_json::json!([SIGNIN_LABEL]));
        assert_eq!(cap["remote"]["urls"], serde_json::json!(["https://bingo.apps.exowatt.com/*"]));
        assert_eq!(cap["permissions"], serde_json::json!(["bingo:allow-signed-in"]));
        let main: serde_json::Value = serde_json::from_str(include_str!("../capabilities/default.json")).unwrap();
        assert!(main.get("remote").is_none(), "the main window's capability stays local");
        assert_eq!(main["windows"], serde_json::json!(["main"]));
    }
}
