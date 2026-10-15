fn main() {
    commit_time();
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

/// `OMEGA_BUILD_COMMIT_TIME`: this build's commit time (unix seconds, empty outside git). The
/// updater never installs a release whose commit is older (src/updates.rs).
fn commit_time() {
    let git = |args: &[&str]| {
        let out = std::process::Command::new("git").args(args).output().ok()?;
        out.status.success().then(|| String::from_utf8_lossy(&out.stdout).trim().to_string())
    };
    let time = git(&["log", "-1", "--format=%ct"]).unwrap_or_default();
    println!("cargo:rustc-env=OMEGA_BUILD_COMMIT_TIME={time}");
    if let Some(dir) = git(&["rev-parse", "--absolute-git-dir"]) {
        println!("cargo:rerun-if-changed={dir}/HEAD");
        println!("cargo:rerun-if-changed={dir}/logs/HEAD");
    }
}
