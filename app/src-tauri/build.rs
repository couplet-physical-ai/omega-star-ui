fn main() {
    // `bingo`: the one command Bingo's sign-in page may call (src/account.rs), as an inlined plugin
    // so it has a permission of its own (bingo:allow-signed-in, granted only to the remote
    // capability in capabilities/bingo-signin.json) while the app's own commands stay as they are.
    // `omega-vault`: the one command a web page's password watcher may call (src/vault.rs), granted
    // only to web pages (`web-…` webviews) by capabilities/vault-web.json.
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .plugin("bingo", tauri_build::InlinedPlugin::new().commands(&["signed_in"]))
            .plugin("omega-vault", tauri_build::InlinedPlugin::new().commands(&["page_event"])),
    )
    .expect("failed to run tauri-build");
}
