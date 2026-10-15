//! Settings › Appearance › Glass: on macOS the main window is transparent (`macOSPrivateApi` in
//! tauri.conf.json, set per platform when the window is made in lib.rs) with an
//! NSVisualEffectView behind the webview — Tauri's own window effects (`set_effects`, the
//! window-vibrancy code Tauri vendors), so no extra crate. The page shows the blur only where its
//! CSS lets it: the chrome (`html[data-glass="on"] .shell`, app-shell.css) is translucent, the page,
//! panels, menus and dialogs stay opaque. Off: the effect is removed and the CSS draws the solid
//! ground again, live. The window's appearance follows Settings › theme, so the material and the
//! words agree (a dark theme on a light Mac gets the dark material). Linux and Windows: no glass
//! (Windows Mica would need a transparent window there too; not done).

use omega_core::settings::Theme;
use omega_core::Settings;
use tauri::utils::config::WindowConfig;
use tauri::WebviewWindow;

/// The material: the macOS sidebar's, following the window's active state (as Finder and Arc do).
#[cfg(target_os = "macos")]
fn effects() -> tauri::utils::config::WindowEffectsConfig {
    use tauri::window::{Effect, EffectState, EffectsBuilder};
    EffectsBuilder::new().effect(Effect::Sidebar).state(EffectState::FollowsWindowActiveState).build()
}

/// Whether this platform draws glass at all.
pub const SUPPORTED: bool = cfg!(target_os = "macos");

/// Before the main window is built: transparent with the effect already on (so the first paint
/// already has the blur) on macOS; untouched elsewhere.
pub fn prepare(config: &mut WindowConfig, s: &Settings) {
    if !SUPPORTED {
        return;
    }
    config.transparent = true;
    // An opaque window colour would cover the effect view.
    config.background_color = None;
    #[cfg(target_os = "macos")]
    if s.appearance.glass {
        config.window_effects = Some(effects());
    }
    #[cfg(not(target_os = "macos"))]
    let _ = s;
}

/// Apply Settings › appearance (glass on/off, the theme) to the window, live.
pub fn apply(window: &WebviewWindow, s: &Settings) {
    if !SUPPORTED {
        return;
    }
    #[cfg(target_os = "macos")]
    {
        let fx = if s.appearance.glass { Some(effects()) } else { None };
        if let Err(e) = window.set_effects(fx) {
            tracing::warn!("glass: {e}");
        }
        let theme = match s.appearance.theme {
            Theme::Light => Some(tauri::Theme::Light),
            Theme::Dark => Some(tauri::Theme::Dark),
            Theme::System => None,
        };
        if let Err(e) = window.set_theme(theme) {
            tracing::warn!("window theme: {e}");
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (window, s, Theme::System);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prepare_only_touches_macos_windows() {
        let mut w = WindowConfig { background_color: Some(tauri::utils::config::Color(14, 16, 21, 255)), ..Default::default() };
        prepare(&mut w, &Settings::default());
        assert_eq!(w.transparent, SUPPORTED);
        assert_eq!(w.background_color.is_none(), SUPPORTED);
        assert_eq!(w.window_effects.is_some(), SUPPORTED, "glass is on by default");
        let mut off = Settings::default();
        off.appearance.glass = false;
        let mut w = WindowConfig::default();
        prepare(&mut w, &off);
        assert!(w.window_effects.is_none());
    }
}
