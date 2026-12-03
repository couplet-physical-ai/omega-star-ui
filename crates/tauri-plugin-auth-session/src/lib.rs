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
    #[cfg(mobile)]
    {
        mobile::authenticate(app, url, callback_scheme).await
    }
    #[cfg(desktop)]
    {
        let _ = app;
        desktop::authenticate(&url, &callback_scheme)
    }
}

/// Cancel the active native authentication session, if there is one.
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
