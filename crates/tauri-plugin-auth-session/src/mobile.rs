use serde::{de::DeserializeOwned, Serialize};
use tauri::{
    plugin::{PluginApi, PluginHandle},
    AppHandle, Manager, Runtime,
};
use url::Url;

use crate::commands::Callback;

#[cfg(target_os = "android")]
const PLUGIN_IDENTIFIER: &str = "com.exowatt.auth_session";

#[cfg(target_os = "ios")]
tauri::ios_plugin_binding!(init_plugin_auth_session);

pub(crate) struct AuthSession<R: Runtime>(PluginHandle<R>);

impl<R: Runtime> Clone for AuthSession<R> {
    fn clone(&self) -> Self {
        Self(self.0.clone())
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AuthenticateArgs {
    url: String,
    callback_scheme: String,
    ephemeral: bool,
}

/// Initialize the Kotlin or Swift plugin class.
pub(crate) fn init<R: Runtime, C: DeserializeOwned>(
    _app: &AppHandle<R>,
    api: PluginApi<R, C>,
) -> Result<AuthSession<R>, Box<dyn std::error::Error>> {
    #[cfg(target_os = "android")]
    let handle = api.register_android_plugin(PLUGIN_IDENTIFIER, "AuthSessionPlugin")?;
    #[cfg(target_os = "ios")]
    let handle = api.register_ios_plugin(init_plugin_auth_session)?;
    Ok(AuthSession(handle))
}

pub(crate) async fn authenticate<R: Runtime>(
    app: AppHandle<R>,
    url: String,
    callback_scheme: String,
    ephemeral: bool,
) -> Result<Callback, String> {
    let session = app.state::<AuthSession<R>>().inner().clone();
    session.authenticate(url, callback_scheme, ephemeral).await
}

#[derive(Serialize)]
struct OpenArgs {
    url: String,
}

pub(crate) async fn open_external<R: Runtime>(app: AppHandle<R>, url: String) -> Result<(), String> {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("only http(s) URLs open in the browser".into());
    }
    let session = app.state::<AuthSession<R>>().inner().clone();
    session
        .0
        .run_mobile_plugin_async::<()>("openExternal", OpenArgs { url })
        .await
        .map_err(|error| error.to_string())
}

pub(crate) async fn cancel<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    let session = app.state::<AuthSession<R>>().inner().clone();
    session.cancel().await
}

impl<R: Runtime> AuthSession<R> {
    pub(crate) async fn authenticate(
        &self,
        url: String,
        callback_scheme: String,
        ephemeral: bool,
    ) -> Result<Callback, String> {
        validate(&url, &callback_scheme)?;
        let handle = self.0.clone();
        let args = AuthenticateArgs {
            url,
            callback_scheme,
            ephemeral,
        };
        handle
            .run_mobile_plugin_async::<Callback>("authenticate", args)
            .await
            .map_err(|error| {
                let message = error.to_string();
                if message.to_ascii_lowercase().contains("cancel") {
                    "cancelled".into()
                } else {
                    message
                }
            })
    }

    pub(crate) async fn cancel(&self) -> Result<(), String> {
        self.0
            .run_mobile_plugin_async::<()>("cancel", ())
            .await
            .map_err(|error| error.to_string())
    }
}

fn validate(url: &str, callback_scheme: &str) -> Result<(), String> {
    let parsed = Url::parse(url).map_err(|_| "invalid authorization URL".to_string())?;
    if !matches!(parsed.scheme(), "https" | "http")
        || parsed.host_str().is_none()
        || !parsed.username().is_empty()
        || parsed.password().is_some()
    {
        return Err("invalid authorization URL".into());
    }

    let mut chars = callback_scheme.chars();
    if !chars.next().is_some_and(|ch| ch.is_ascii_alphabetic())
        || !chars.all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '+' | '.' | '-'))
    {
        return Err("invalid callback scheme".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::validate;

    #[test]
    fn accepts_https_authorization_and_a_private_scheme() {
        assert!(validate(
            "https://accounts.example/oauth/authorize?client_id=abc",
            "com.exowatt.omegastar"
        )
        .is_ok());
    }

    #[test]
    fn rejects_urls_with_credentials_and_invalid_callback_schemes() {
        assert!(validate(
            "https://user:pass@example.com/authorize",
            "com.exowatt.omegastar"
        )
        .is_err());
        assert!(validate("https://example.com/authorize", "1omegastar").is_err());
        assert!(validate("file:///tmp/auth", "com.exowatt.omegastar").is_err());
    }
}
