fn main() {
    // `bingo`: the one command Bingo's sign-in page may call (src/account.rs), as an inlined plugin
    // so it has a permission of its own (bingo:allow-signed-in, granted only to the remote
    // capability in capabilities/bingo-signin.json) while the app's own commands stay as they are.
    tauri_build::try_build(
        tauri_build::Attributes::new().plugin("bingo", tauri_build::InlinedPlugin::new().commands(&["signed_in"])),
    )
    .expect("failed to run tauri-build");
}
