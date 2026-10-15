use std::path::{Path, PathBuf};
use std::process::Command;

fn main() {
    stamp_provenance();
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

/// Build provenance for the updater (crates/omega-update/src/provenance.rs; read in
/// src/updates.rs with `option_env!`): the commit, its committer time, the branch, the CI run, and
/// the channel. Explicit `OMEGA_STAR_*` variables win (client.yml and release.yml set them), then
/// the checkout's own git, then GitHub Actions' variables. The channel is `release` only for
/// release.yml (`OMEGA_STAR_CHANNEL=release`, or GitHub Actions running the `release` workflow);
/// every other build — client.yml's CI builds, `tauri dev`, a local `tauri build` — is `dev`, which
/// never checks for, downloads or offers updates on its own.
fn stamp_provenance() {
    for v in [
        "OMEGA_STAR_CHANNEL",
        "OMEGA_STAR_BUILD_SHA",
        "OMEGA_STAR_BUILD_COMMIT_TIME",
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
    let sha = env("OMEGA_STAR_BUILD_SHA").or_else(|| git(&["rev-parse", "HEAD"])).or_else(|| env("GITHUB_SHA"));
    let time = env("OMEGA_STAR_BUILD_COMMIT_TIME")
        .or_else(|| sha.as_deref().and_then(|s| git(&["show", "-s", "--format=%ct", s])));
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
        ("OMEGA_STAR_BUILD_COMMIT_TIME", time),
        ("OMEGA_STAR_BUILD_BRANCH", branch),
        ("OMEGA_STAR_BUILD_RUN", run),
    ] {
        println!("cargo:rustc-env={k}={}", v.unwrap_or_default());
    }
    // A new commit (or a checkout) stamps again.
    for p in git_watch() {
        println!("cargo:rerun-if-changed={}", p.display());
    }
}

fn git(args: &[&str]) -> Option<String> {
    let out = Command::new("git").args(args).output().ok().filter(|o| o.status.success())?;
    let s = String::from_utf8(out.stdout).ok()?.trim().to_string();
    (!s.is_empty()).then_some(s)
}

/// HEAD, the branch it points at and packed-refs (in a worktree too), as absolute paths.
fn git_watch() -> Vec<PathBuf> {
    let here = std::env::var("CARGO_MANIFEST_DIR").map(PathBuf::from).unwrap_or_default();
    let mut refs = vec!["HEAD".to_string(), "packed-refs".to_string()];
    if let Some(r) = git(&["symbolic-ref", "-q", "HEAD"]) {
        refs.push(r);
    }
    refs.iter()
        .filter_map(|r| git(&["rev-parse", "--git-path", r]))
        .map(|p| if Path::new(&p).is_absolute() { PathBuf::from(p) } else { here.join(p) })
        .filter(|p| p.exists())
        .collect()
}
