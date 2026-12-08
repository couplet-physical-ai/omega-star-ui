//! System-browser authentication sessions for Tauri mobile apps.
//!
//! iOS uses `ASWebAuthenticationSession` with a persistent browser session. Android opens a
//! Custom Tab and resolves its pending invoke when the app's configured deep-link scheme returns.

#[cfg(mobile)]
use tauri::Manager;
use tauri::{
    plugin::{Builder, TauriPlugin},
    AppHandle, Runtime,
};

mod commands;
#[cfg(desktop)]
mod desktop;
#[cfg(mobile)]
mod mobile;

pub use commands::Callback;

/// Authenticate using the native system session. This Rust API is useful when the app must keep
/// PKCE state in its own command handler instead of exposing it to the webview.
pub async fn authenticate<R: Runtime>(
    app: AppHandle<R>,
    url: String,
    callback_scheme: String,
) -> Result<Callback, String> {
    authenticate_with(app, url, callback_scheme, false).await
}

/// [`authenticate`], choosing a private (ephemeral) iOS session that shares no cookies with Safari.
pub async fn authenticate_with<R: Runtime>(
    app: AppHandle<R>,
    url: String,
    callback_scheme: String,
    ephemeral: bool,
) -> Result<Callback, String> {
    #[cfg(mobile)]
    {
        mobile::authenticate(app, url, callback_scheme, ephemeral).await
    }
    #[cfg(desktop)]
    {
        let _ = (app, ephemeral);
        desktop::authenticate(&url, &callback_scheme)
    }
}

/// Cancel the active native authentication session, if there is one.
/// Open an http(s) URL in the system browser (Safari on iOS): the last-resort sign-in.
pub async fn open_external<R: Runtime>(app: AppHandle<R>, url: String) -> Result<(), String> {
    #[cfg(mobile)]
    {
        mobile::open_external(app, url).await
    }
    #[cfg(desktop)]
    {
        let _ = (app, url);
        Err("open_external is for the mobile app".into())
    }
}

pub async fn cancel<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    #[cfg(mobile)]
    {
        mobile::cancel(app).await
    }
    #[cfg(desktop)]
    {
        let _ = app;
        desktop::cancel()
    }
}

/// Initialize the auth-session plugin.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("auth-session")
        .invoke_handler(tauri::generate_handler![commands::authenticate])
        .setup(|app, api| {
            #[cfg(mobile)]
            app.manage(mobile::init(app, api)?);
            #[cfg(desktop)]
            let _ = (app, api);
            Ok(())
        })
        .build()
}
