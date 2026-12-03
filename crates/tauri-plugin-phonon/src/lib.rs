//! On-device dictation for Tauri mobile: Phonon-2 Core ML on iOS and Android SpeechRecognizer.

#[cfg(mobile)]
use tauri::Manager;
use tauri::{
    plugin::{Builder, TauriPlugin},
    Runtime,
};

#[cfg(desktop)]
mod desktop;
#[cfg(mobile)]
mod mobile;

/// Command errors are returned as user-readable strings across the Tauri bridge.
pub(crate) type Result<T> = std::result::Result<T, String>;

/// Initialize the `phonon` plugin.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    #[cfg(mobile)]
    let builder = Builder::new("phonon").invoke_handler(tauri::generate_handler![
        mobile::status,
        mobile::prepare,
        mobile::start,
        mobile::stop,
        mobile::cancel,
    ]);
    #[cfg(desktop)]
    let builder = Builder::new("phonon").invoke_handler(tauri::generate_handler![
        desktop::status,
        desktop::prepare,
        desktop::start,
        desktop::stop,
        desktop::cancel,
    ]);

    #[cfg(mobile)]
    let builder = builder.setup(|app, api| {
        let phonon = mobile::init(app, api)?;
        app.manage(phonon);
        Ok(())
    });

    #[cfg(desktop)]
    let builder = builder.setup(|_app, _api| Ok(()));

    builder.build()
}
