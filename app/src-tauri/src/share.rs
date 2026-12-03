//! Copy Link to This View (⇧⌘C): an item in the Edit menu that asks the page for the focused tab's link
//! (`copy_view_link`; app/src/shell/share), and the clipboard write the page falls back to without a gesture.

#[cfg(not(mobile))]
use std::time::Duration;

#[cfg(target_os = "macos")]
use tauri::Emitter;
use tauri::{AppHandle, Runtime};

/// The page listens for this and copies `linkFor(focused tab)`.
#[cfg(target_os = "macos")]
const EVENT: &str = "copy_view_link";
#[cfg(target_os = "macos")]
const ITEM: &str = "share.copy_view_link";

/// macOS: Tauri's default menu, plus the item at the end of Edit. Elsewhere the window has no menu bar.
#[cfg(target_os = "macos")]
pub fn install_menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
    let menu = Menu::default(app)?;
    let item = MenuItem::with_id(app, ITEM, "Copy Link to This View", true, Some("CmdOrCtrl+Shift+C"))?;
    let edit = menu.items()?.into_iter().filter_map(|i| i.as_submenu().cloned()).find(|s| s.text().is_ok_and(|t| t == "Edit"));
    if let Some(edit) = edit {
        edit.append(&PredefinedMenuItem::separator(app)?)?;
        edit.append(&item)?;
    }
    app.set_menu(menu)?;
    app.on_menu_event(|app, ev| {
        if ev.id() == ITEM {
            ask_page(app);
        }
    });
    Ok(())
}

#[cfg(not(target_os = "macos"))]
pub fn install_menu<R: Runtime>(_app: &AppHandle<R>) -> tauri::Result<()> {
    Ok(())
}

/// To the main window only: web tabs and other windows never hear it.
#[cfg(target_os = "macos")]
fn ask_page<R: Runtime>(app: &AppHandle<R>) {
    if let Err(e) = app.emit_to("main", EVENT, ()) {
        tracing::warn!("emitting {EVENT}: {e}");
    }
}

/// The page's clipboard write when the browser one needs a gesture it doesn't have (the menu's click).
#[cfg(not(mobile))]
#[tauri::command]
pub async fn share_copy_text(text: String) -> Result<(), String> {
    if text.len() > 4096 || !(text.starts_with("https://") || text.starts_with("http://")) {
        return Err("only a link can be copied this way".into());
    }
    for (exe, args) in COPY_TOOLS {
        let Some(path) = omega_vault::cli::locate(exe, "OMEGA_STAR_NO_SUCH_OVERRIDE") else { continue };
        let call = omega_vault::cli::Call::new(args.to_vec()).stdin(text.as_bytes().to_vec()).timeout(Duration::from_secs(5));
        if omega_vault::cli::run(&path, call).await.is_ok_and(|o| o.ok()) {
            return Ok(());
        }
    }
    Err("No clipboard to copy to here".into())
}

#[cfg(mobile)]
#[tauri::command]
pub async fn share_copy_text(text: String) -> Result<(), String> {
    let _ = text;
    Err("Clipboard copy via desktop utilities is unavailable on mobile".into())
}

/// The same tools as the password watcher's clipboard (src/vault.rs).
#[cfg(target_os = "macos")]
const COPY_TOOLS: &[(&str, &[&str])] = &[("pbcopy", &[])];
#[cfg(windows)]
const COPY_TOOLS: &[(&str, &[&str])] = &[("clip", &[])];
#[cfg(not(any(target_os = "macos", windows)))]
const COPY_TOOLS: &[(&str, &[&str])] =
    &[("wl-copy", &[]), ("xclip", &["-selection", "clipboard"]), ("xsel", &["--clipboard", "--input"])];
