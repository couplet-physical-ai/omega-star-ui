//! The phone sign-in, made so it can't wedge: up to three ways through the same Omegastar authorize URL.
//!
//! 1. A private (ephemeral) ASWebAuthenticationSession: no Safari cookies in or out, so a stale Google
//!    session, an old Omega Star cookie or Safari's cookie settings can't get in the way.
//! 2. If that fails or is dismissed: the same sheet sharing Safari's cookies (how build 9 signed in).
//! 3. If that fails too: Safari itself. The server sends it back to com.exowatt.omegastar://oauth/callback,
//!    which iOS opens in the app; deep_link.rs hands it to [`deliver_callback`].
//!
//! Every step is reported to POST /auth/telemetry (step, mode, elapsed, error; never a code or a token),
//! so a stuck sign-in shows in the server log.
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use tauri::{AppHandle, Runtime};
use tokio::sync::oneshot;

use crate::omegastar::CmdError;

/// How each attempt opens the authorize URL.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mode {
    Private,
    Shared,
    Safari,
}

impl Mode {
    pub fn as_str(self) -> &'static str {
        match self {
            Mode::Private => "private",
            Mode::Shared => "shared",
            Mode::Safari => "safari",
        }
    }
}

/// The order the attempts run in.
pub const MODES: [Mode; 3] = [Mode::Private, Mode::Shared, Mode::Safari];

/// How long the Safari attempt waits for the app link to come back.
pub const SAFARI_WAIT: Duration = Duration::from_secs(300);

/// What one attempt ended with, and whether the next mode should be tried.
pub fn next_after(mode: Mode, error: &str, cancels_so_far: usize) -> Option<Mode> {
    // Two dismissed sheets in a row is the person saying no: don't push Safari on them.
    if error == "cancelled" && cancels_so_far >= 2 {
        return None;
    }
    let i = MODES.iter().position(|m| *m == mode)?;
    MODES.get(i + 1).copied()
}

/// The app's own OAuth callback (com.exowatt.omegastar://oauth/callback?…).
pub fn is_app_callback(url: &str) -> bool {
    let prefix = omega_data::auth::APP_REDIRECT_REGISTERED;
    url.len() <= 4096 && url.get(..prefix.len()).is_some_and(|p| p.eq_ignore_ascii_case(prefix)) && {
        let rest = &url[prefix.len()..];
        rest.is_empty() || rest.starts_with('?') || rest.starts_with('#')
    }
}

fn slot() -> &'static Mutex<Option<oneshot::Sender<String>>> {
    static SLOT: OnceLock<Mutex<Option<oneshot::Sender<String>>>> = OnceLock::new();
    SLOT.get_or_init(|| Mutex::new(None))
}

/// Wait for the next app callback link (the Safari attempt).
fn expect_callback() -> oneshot::Receiver<String> {
    let (tx, rx) = oneshot::channel();
    *slot().lock().unwrap() = Some(tx);
    rx
}

fn stop_expecting() {
    slot().lock().unwrap().take();
}

/// deep_link.rs: an app callback arrived; the Safari attempt (if one waits) takes it.
pub fn deliver_callback(url: String) {
    if let Some(tx) = slot().lock().unwrap().take() {
        let _ = tx.send(url);
    }
}

/// One sign-in's reports to the server; fire and forget.
pub struct Telemetry {
    server: String,
    attempt: String,
    started: Instant,
    http: reqwest::Client,
}

impl Telemetry {
    pub fn new(server: String) -> Self {
        let attempt = format!("{:x}", std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis()));
        let http = reqwest::Client::builder().timeout(Duration::from_secs(8)).build().unwrap_or_default();
        Self { server: server.trim_end_matches('/').to_owned(), attempt, started: Instant::now(), http }
    }

    pub fn send(&self, step: &str, mode: Option<Mode>, error: Option<&str>) {
        tracing::info!(step, mode = mode.map_or("-", Mode::as_str), error = error.unwrap_or("-"), "sign-in");
        let body = serde_json::json!({
            "attempt": self.attempt,
            "step": step,
            "mode": mode.map(Mode::as_str),
            "elapsed_ms": self.started.elapsed().as_millis() as u64,
            "error": error.map(|e| e.chars().take(200).collect::<String>()),
            "platform": std::env::consts::OS,
            "app_version": env!("CARGO_PKG_VERSION"),
        });
        let req = self.http.post(format!("{}/auth/telemetry", self.server)).json(&body);
        tauri::async_runtime::spawn(async move {
            let _ = req.send().await;
        });
    }
}

/// Run one attempt: the callback URL, or why not ("cancelled", "timed out", the session's error).
pub async fn attempt<R: Runtime>(app: &AppHandle<R>, mode: Mode, authorize_url: &str) -> Result<String, String> {
    let scheme = omega_data::auth::APP_REDIRECT_SCHEME.to_owned();
    match mode {
        Mode::Private | Mode::Shared => {
            tauri_plugin_auth_session::authenticate_with(app.clone(), authorize_url.to_owned(), scheme, mode == Mode::Private)
                .await
                .map(|cb| cb.callback_url)
        }
        Mode::Safari => {
            let rx = expect_callback();
            if let Err(e) = tauri_plugin_auth_session::open_external(app.clone(), authorize_url.to_owned()).await {
                stop_expecting();
                return Err(e);
            }
            let out = match tokio::time::timeout(SAFARI_WAIT, rx).await {
                Ok(Ok(url)) => Ok(url),
                Ok(Err(_)) => Err("the Safari sign-in was replaced".to_owned()),
                Err(_) => Err("Safari didn't come back within 5 minutes".to_owned()),
            };
            stop_expecting();
            out
        }
    }
}

/// The error the page shows when every attempt failed.
pub fn failed(last: String) -> CmdError {
    CmdError {
        status: 0,
        code: if last == "cancelled" { "cancelled".into() } else { "auth_session".into() },
        message: last,
        hint: None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn modes_run_private_then_shared_then_safari() {
        assert_eq!(next_after(Mode::Private, "boom", 0), Some(Mode::Shared));
        assert_eq!(next_after(Mode::Private, "cancelled", 1), Some(Mode::Shared));
        assert_eq!(next_after(Mode::Shared, "boom", 0), Some(Mode::Safari));
        assert_eq!(next_after(Mode::Shared, "cancelled", 2), None);
        assert_eq!(next_after(Mode::Safari, "boom", 0), None);
    }

    #[test]
    fn only_the_app_callback_is_taken() {
        assert!(is_app_callback("com.exowatt.omegastar://oauth/callback?code=a&state=b"));
        assert!(is_app_callback("COM.EXOWATT.OMEGASTAR://oauth/callback"));
        assert!(!is_app_callback("com.exowatt.omegastar://oauth/callbackx?code=a"));
        assert!(!is_app_callback("omegastar://open/serial/1"));
    }
}
