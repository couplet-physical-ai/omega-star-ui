fn main() {
    commit_time();
    provenance();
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

/// `OMEGA_BUILD_COMMIT_TIME`: this build's commit time (unix seconds): an explicit env value (CI copies
/// the source without .git), else git, else empty. The updater never installs an older release.
fn commit_time() {
    let git = |args: &[&str]| {
        let out = std::process::Command::new("git").args(args).output().ok()?;
        out.status.success().then(|| String::from_utf8_lossy(&out.stdout).trim().to_string())
    };
    println!("cargo:rerun-if-env-changed=OMEGA_BUILD_COMMIT_TIME");
    let given = std::env::var("OMEGA_BUILD_COMMIT_TIME").ok().filter(|t| !t.is_empty());
    let (time, source) = match (given, git(&["log", "-1", "--format=%ct"])) {
        (Some(t), _) => (t, "env"),
        (None, Some(t)) => (t, "git"),
        (None, None) => (String::new(), "none"),
    };
    println!("cargo:rustc-env=OMEGA_BUILD_COMMIT_TIME={time}");
    println!("cargo:rustc-env=OMEGA_BUILD_COMMIT_TIME_SOURCE={source}");
    if let Some(dir) = git(&["rev-parse", "--absolute-git-dir"]) {
        println!("cargo:rerun-if-changed={dir}/HEAD");
        println!("cargo:rerun-if-changed={dir}/logs/HEAD");
    }
}

/// The rest of the build's provenance for the updater (crates/omega-update/src/provenance.rs; read
/// in src/updates.rs): `OMEGA_STAR_BUILD_SHA`, `_BRANCH`, `_RUN` and `OMEGA_STAR_CHANNEL`.
/// Explicit `OMEGA_STAR_*` variables win (client.yml sets them), then the checkout's git, then
/// GitHub Actions' variables. The channel is `release` only for release.yml
/// (`OMEGA_STAR_CHANNEL=release`, or GitHub Actions running the `release` workflow); every other
/// build — client.yml's CI builds, `tauri dev`, a local `tauri build` — is `dev`, which never
/// checks for, downloads or offers updates on its own (Settings › Updates › Install release anyway).
fn provenance() {
    for v in [
        "OMEGA_STAR_CHANNEL",
        "OMEGA_STAR_BUILD_SHA",
        "OMEGA_STAR_BUILD_BRANCH",
        "OMEGA_STAR_BUILD_RUN",
        "GITHUB_ACTIONS",
        "GITHUB_WORKFLOW",
        "GITHUB_SHA",
        "GITHUB_HEAD_REF",
        "GITHUB_REF_NAME",
        "GITHUB_RUN_ID",
    ] {
        println!("cargo:rerun-if-env-changed={v}");
    }
    let env = |k: &str| std::env::var(k).ok().map(|v| v.trim().to_string()).filter(|v| !v.is_empty());
    let git = |args: &[&str]| {
        let out = std::process::Command::new("git").args(args).output().ok()?;
        let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
        (out.status.success() && !s.is_empty()).then_some(s)
    };
    let sha = env("OMEGA_STAR_BUILD_SHA").or_else(|| git(&["rev-parse", "HEAD"])).or_else(|| env("GITHUB_SHA"));
    let branch = env("OMEGA_STAR_BUILD_BRANCH")
        .or_else(|| env("GITHUB_HEAD_REF"))
        .or_else(|| env("GITHUB_REF_NAME"))
        .or_else(|| git(&["rev-parse", "--abbrev-ref", "HEAD"]).filter(|b| b != "HEAD"));
    let run = env("OMEGA_STAR_BUILD_RUN").or_else(|| env("GITHUB_RUN_ID"));
    let release_workflow =
        env("GITHUB_ACTIONS").as_deref() == Some("true") && env("GITHUB_WORKFLOW").as_deref() == Some("release");
    let channel = env("OMEGA_STAR_CHANNEL").unwrap_or_else(|| if release_workflow { "release" } else { "dev" }.into());
    for (k, v) in [
        ("OMEGA_STAR_CHANNEL", Some(channel)),
        ("OMEGA_STAR_BUILD_SHA", sha),
        ("OMEGA_STAR_BUILD_BRANCH", branch),
        ("OMEGA_STAR_BUILD_RUN", run),
    ] {
        println!("cargo:rustc-env={k}={}", v.unwrap_or_default());
    }
}
