//! The updater end to end against a fake brew: a shell script that answers like brew does
//! (and a fake gh), so these run anywhere without Homebrew, GitHub or a Mac.

use std::path::Path;

use omega_update::updater::UNSUPPORTED;
use omega_update::{BuildInfo, Phase, Platform, Updater, UpdaterConfig};

const BUILD_SHA: &str = "1111111111111111111111111111111111111111";

/// A release.yml build, committed 2026-10-14T00:00:00Z.
fn release_build() -> BuildInfo {
    BuildInfo::from_stamp(Some("release"), Some(BUILD_SHA), Some("1791936000"), None, None)
}

/// A CI build of mvp from the same commit.
fn dev_build() -> BuildInfo {
    BuildInfo::from_stamp(Some("dev"), Some(BUILD_SHA), Some("1791936000"), Some("mvp"), Some("42"))
}

fn config(dir: &Path, platform: Platform, current: &str) -> UpdaterConfig {
    UpdaterConfig {
        current_version: current.into(),
        platform,
        data_dir: dir.join("data"),
        log_file: dir.join("data/update.log"),
        brew: None,
        app_bundle: None,
        notes: false,
        feed: None,
        build: release_build(),
    }
}

#[tokio::test]
async fn unsupported_platforms_run_nothing() {
    let t = tempfile::tempdir().unwrap();
    for platform in [Platform::Linux, Platform::Windows] {
        let u = Updater::new(config(t.path(), platform, "0.1.0"));
        let s = u.status();
        assert!(!s.supported);
        assert_eq!(serde_json::to_value(&s).unwrap()["source"], "unsupported");
        for s in [u.check().await, u.install().await, u.setup().await] {
            assert_eq!(s.error.as_deref(), Some(UNSUPPORTED));
            assert_eq!(s.phase, Phase::Idle);
            assert!(!s.supported);
        }
        assert!(u.restart(1).is_err());
    }
}

#[cfg(unix)]
mod fake {
    use super::*;
    use std::os::unix::fs::PermissionsExt;
    use std::path::PathBuf;
    use std::sync::{Arc, Mutex};
    use std::time::Duration;

    use omega_mcp::{Caller, CallerKind, ToolProvider, ToolRegistry};
    use omega_update::brew::find_brew;
    use omega_update::updater::{NOT_TAPPED, NO_BREW};
    use omega_update::{BrewRunner, FailedStep, Source, UpdateStatus, UpdatesProvider};
    use serde_json::{json, Value};
    use tempfile::TempDir;

    const FIXTURE: &str = include_str!("fixtures/info_installed.json");

    const BREW: &str = r#"#!/bin/sh
S='@STATE@'
echo "$*" >> "$S/args.log"
installed() { if [ -f "$S/installed" ]; then cat "$S/installed"; fi; }
latest=$(cat "$S/latest")
case "$1" in
  update)
    if [ -f "$S/fail-update" ]; then
      echo "fatal: could not read Username for 'https://github.com': terminal prompts disabled" >&2
      echo "Error: Failed to update tap: exowatt-physicalai/omega-star" >&2
      exit 1
    fi
    exit 0 ;;
  tap)
    if [ -n "$2" ]; then
      rm -f "$S/untapped"
      touch "$S/migrated"
      echo "==> Tapping exowatt-physicalai/omega-star"
      echo "Tapped 1 cask (14 files, 20.1KB)."
      exit 0
    fi
    echo "homebrew/cask"
    if [ -f "$S/legacy-only" ] && [ ! -f "$S/migrated" ]; then
      echo "exowatt-exodyne/omega-star"
    else
      [ -f "$S/untapped" ] || echo "exowatt-physicalai/omega-star"
    fi
    exit 0 ;;
  info)
    if [ -f "$S/fail-info" ]; then echo "Error: Cask 'omega-star' is unreadable: boom" >&2; exit 1; fi
    v=$(installed)
    if [ -n "$v" ]; then ij="\"$v\""; else ij=null; fi
    sed -e "s/\"@INSTALLED@\"/$ij/" -e "s/@LATEST@/$latest/g" "$S/info.json"
    exit 0 ;;
  list)
    v=$(installed)
    if [ -z "$v" ]; then echo "Error: Cask 'omega-star' is not installed." >&2; exit 1; fi
    echo "omega-star $v"
    exit 0 ;;
  upgrade|install)
    old=$(installed)
    if [ "$1" = upgrade ]; then
      echo "==> Upgrading 1 outdated package:"
      echo "omega-star $old -> $latest"
    fi
    echo "==> Downloading https://github.com/Exowatt-PhysicalAI/omega-star/releases/download/v$latest/Omega.Star_${latest}_aarch64.dmg"
    if [ -f "$S/fail-$1" ]; then
      printf '#####                     12.0%%\r' >&2
      echo "curl: (22) The requested URL returned error: 404" >&2
      echo "Error: Download failed on Cask 'omega-star' with message: Download failed: https://github.com/Exowatt-PhysicalAI/omega-star/releases/download/v$latest/Omega.Star_${latest}_aarch64.dmg" >&2
      exit 1
    fi
    printf '#######                   21.4%%\r##############            42.3%%\r######################### 100.0%%\n' >&2
    echo "==> Installing Cask omega-star"
    echo "==> Moving App 'Omega Star.app' to '/Applications/Omega Star.app'"
    if [ -n "$old" ]; then echo "==> Purging files for version $old of Cask omega-star"; fi
    cp "$S/latest" "$S/installed"
    echo "🍺  omega-star was successfully upgraded!"
    exit 0 ;;
esac
echo "Error: Unknown command: $1" >&2
exit 1
"#;

    /// `gh api …/commits/vX` answers `<sha> <date>` (the jq'd line), `gh api …/compare/…` a status
    /// (state/commit and state/compare override them), `gh release view` the notes.
    const GH: &str = r###"#!/bin/sh
echo "$*" >> '@STATE@/gh.log'
case "$1 $2" in
  "api repos/"*/commits/*) cat '@STATE@/commit' 2>/dev/null || echo "2222222222222222222222222222222222222222 2026-10-20T00:00:00Z"; exit 0 ;;
  "api repos/"*/compare/*) cat '@STATE@/compare' 2>/dev/null || echo ahead; exit 0 ;;
esac
printf '%s\n' '{"body":"## What'"'"'s Changed\n* Faster sync by @someone in #42\n"}'
"###;

    struct Fake {
        dir: TempDir,
    }

    impl Fake {
        /// brew at `<dir>/prefix/bin/brew` (so its prefix has no Caskroom or tap checkout).
        fn new(installed: Option<&str>, latest: &str) -> Fake {
            let dir = tempfile::tempdir().unwrap();
            let f = Fake { dir };
            std::fs::create_dir_all(f.state()).unwrap();
            std::fs::create_dir_all(f.bin()).unwrap();
            let mut info: Value = serde_json::from_str(FIXTURE).unwrap();
            info["casks"][0]["installed"] = json!("@INSTALLED@");
            info["casks"][0]["version"] = json!("@LATEST@");
            f.write("info.json", &info.to_string());
            f.write("latest", latest);
            if let Some(v) = installed {
                f.write("installed", v);
            }
            f.script("brew", BREW);
            f
        }

        fn state(&self) -> PathBuf {
            self.dir.path().join("state")
        }

        fn bin(&self) -> PathBuf {
            self.dir.path().join("prefix/bin")
        }

        fn script(&self, name: &str, body: &str) {
            let p = self.bin().join(name);
            std::fs::write(&p, body.replace("@STATE@", &self.state().display().to_string())).unwrap();
            std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o755)).unwrap();
        }

        fn write(&self, name: &str, content: &str) {
            std::fs::write(self.state().join(name), content).unwrap();
        }

        fn flag(&self, name: &str) {
            self.write(name, "");
        }

        fn unflag(&self, name: &str) {
            let _ = std::fs::remove_file(self.state().join(name));
        }

        fn calls(&self, file: &str) -> Vec<String> {
            let s = std::fs::read_to_string(self.state().join(file)).unwrap_or_default();
            s.lines().map(str::to_string).collect()
        }

        fn brew_calls(&self) -> Vec<String> {
            self.calls("args.log")
        }

        fn config(&self, current: &str) -> UpdaterConfig {
            UpdaterConfig {
                brew: Some(BrewRunner {
                    brew: self.bin().join("brew"),
                    env: vec![("PATH".into(), "/usr/bin:/bin".into())],
                }),
                ..config(self.dir.path(), Platform::Macos, current)
            }
        }

        fn updater(&self, current: &str) -> Arc<Updater> {
            Updater::new(self.config(current))
        }

        fn log(&self) -> String {
            std::fs::read_to_string(self.dir.path().join("data/update.log")).unwrap_or_default()
        }

        fn saved(&self) -> Value {
            let s = std::fs::read_to_string(self.dir.path().join("data/updates.json")).unwrap();
            serde_json::from_str(&s).unwrap()
        }
    }

    fn recorder(u: &Updater) -> Arc<Mutex<Vec<UpdateStatus>>> {
        let seen = Arc::new(Mutex::new(Vec::new()));
        let s = seen.clone();
        u.set_sink(move |st| s.lock().unwrap().push(st.clone()));
        seen
    }

    #[tokio::test]
    async fn check_finds_a_newer_version() {
        let f = Fake::new(Some("0.1.0"), "0.2.0");
        let u = f.updater("0.1.0");
        let seen = recorder(&u);
        let s = u.check().await;
        assert_eq!(s.latest.as_deref(), Some("0.2.0"));
        assert!(s.available);
        assert_eq!(s.installed.as_deref(), Some("0.1.0"));
        assert_eq!(s.source, Source::Cask { version: "0.1.0".into() });
        assert!(s.tapped);
        assert_eq!(s.phase, Phase::Idle);
        assert_eq!((s.error.as_deref(), s.warning.as_deref()), (None, None));
        assert!(s.checked_at.is_some());
        assert_eq!(s.release_url.as_deref(), Some("https://github.com/Exowatt-PhysicalAI/omega-star-ui/releases/tag/v0.2.0"));
        assert_eq!(s.notes, None);
        assert!(seen.lock().unwrap().iter().any(|x| x.phase == Phase::Checking));

        let calls = f.brew_calls();
        assert!(calls.contains(&"tap".to_string()), "{calls:?}");
        assert!(calls.contains(&"update --quiet".to_string()));
        assert!(calls.contains(&"info --json=v2 --cask exowatt-physicalai/omega-star/omega-star".to_string()));
        assert!(f.log().contains("$ brew update --quiet"));
        let saved = f.saved();
        assert_eq!(saved["latest"], "0.2.0");
        assert_eq!(saved["checkedAt"], json!(s.checked_at));
    }

    #[tokio::test]
    async fn check_migrates_a_legacy_tap_and_keeps_finding_the_installed_cask() {
        let f = Fake::new(Some("0.1.0"), "0.2.0");
        f.flag("legacy-only");
        let u = f.updater("0.1.0");
        let s = u.check().await;

        assert!(s.tapped);
        assert_eq!(s.installed.as_deref(), Some("0.1.0"));
        assert_eq!(s.latest.as_deref(), Some("0.2.0"));
        let calls = f.brew_calls();
        let tap = calls.iter().position(|c| c == "tap Exowatt-PhysicalAI/omega-star").expect("adds the new tap");
        let trust = calls.iter().position(|c| c == "trust exowatt-physicalai/omega-star").expect("trusts the new tap");
        let info = calls.iter().position(|c| c.starts_with("info --json=v2")).expect("reads the cask");
        assert!(tap < trust && trust < info, "tap, then trust, then info: {calls:?}");
        assert!(f.brew_calls().contains(&"info --json=v2 --cask exowatt-physicalai/omega-star/omega-star".to_string()));
    }

    /// A feed that always says the same thing (the app's is tauri-plugin-updater).
    struct Says(omega_update::FeedCheck);

    impl omega_update::Feed for Says {
        fn check(&self) -> omega_update::FeedFuture<'_, Result<omega_update::FeedCheck, String>> {
            let v = self.0.clone();
            Box::pin(async move { Ok(v) })
        }
        fn stage<'a>(&'a self, _p: omega_update::Progress<'a>) -> omega_update::FeedFuture<'a, Result<String, String>> {
            Box::pin(async { Err("not in this test".into()) })
        }
        fn install(&self) -> Result<(), String> {
            Err("not in this test".into())
        }
    }

    #[tokio::test]
    async fn the_feed_comes_first_and_brew_is_the_fallback_while_signed_out() {
        use omega_update::{FeedCheck, Offer, Via};
        let f = Fake::new(Some("0.1.0"), "0.2.0");
        let offer = FeedCheck::Offer(Offer {
            version: "0.3.0".into(),
            notes: None,
            pub_date: None,
            commit: None,
            commit_time: None,
        });
        let feed: Arc<dyn omega_update::Feed> = Arc::new(Says(offer));
        let u = Updater::new(UpdaterConfig { feed: Some(feed), ..f.config("0.1.0") });
        let s = u.check().await;
        assert_eq!((s.via, s.latest.as_deref(), s.available), (Via::Feed, Some("0.3.0"), true));
        assert!(!f.brew_calls().iter().any(|c| c.starts_with("info")), "{:?}", f.brew_calls());

        let feed: Arc<dyn omega_update::Feed> = Arc::new(Says(FeedCheck::SignedOut));
        let u = Updater::new(UpdaterConfig { feed: Some(feed), ..f.config("0.1.0") });
        let s = u.check().await;
        assert!(s.signed_out);
        assert_eq!((s.via, s.latest.as_deref(), s.available, s.error), (Via::Brew, Some("0.2.0"), true, None));
        assert!(f.log().contains("not signed in to Omegastar"));
    }

    #[tokio::test]
    async fn check_keeps_going_when_brew_update_fails() {
        let f = Fake::new(Some("0.1.0"), "0.2.0");
        f.flag("fail-update");
        let u = f.updater("0.1.0");
        let s = u.check().await;
        assert!(s.available);
        assert_eq!(s.error, None);
        let w = s.warning.unwrap();
        assert!(
            w.starts_with(
                "Couldn't refresh the tap (brew update): Error: Failed to update tap: exowatt-physicalai/omega-star"
            ),
            "{w}"
        );
        assert!(w.ends_with("showing what the tap last knew"));
        assert!(f.log().contains("terminal prompts disabled"));
    }

    #[tokio::test]
    async fn check_without_the_tap_says_so() {
        let f = Fake::new(None, "0.2.0");
        f.flag("untapped");
        let u = f.updater("0.1.0");
        let s = u.check().await;
        assert_eq!(s.error.as_deref(), Some(NOT_TAPPED));
        assert_eq!(s.failed_step, Some(FailedStep::Check));
        assert_eq!(s.phase, Phase::Failed);
        assert!(!s.tapped);
        assert!(!f.brew_calls().iter().any(|c| c.starts_with("info") || c.starts_with("update")));
        assert_eq!(serde_json::to_value(&s).unwrap()["failedStep"], "check");
    }

    #[tokio::test]
    async fn check_sees_a_newer_cask_already_installed() {
        let f = Fake::new(Some("0.2.0"), "0.2.0");
        let u = f.updater("0.1.0");
        let s = u.check().await;
        assert_eq!(s.phase, Phase::Ready);
        assert!(s.available);
        // Ready: install is a no-op.
        let s = u.install().await;
        assert_eq!(s.phase, Phase::Ready);
        assert!(!f.brew_calls().iter().any(|c| c.starts_with("upgrade")));
    }

    #[tokio::test]
    async fn a_failed_check_keeps_the_known_update() {
        let f = Fake::new(Some("0.1.0"), "0.2.0");
        let u = f.updater("0.1.0");
        assert!(u.check().await.available);
        f.flag("fail-info");
        let s = u.check().await;
        assert!(s.available);
        assert_eq!(s.latest.as_deref(), Some("0.2.0"));
        assert_eq!(s.phase, Phase::Idle);
        assert_eq!(s.failed_step, Some(FailedStep::Check));
        assert_eq!(s.error.as_deref(), Some("Error: Cask 'omega-star' is unreadable: boom"));
    }

    #[tokio::test]
    async fn install_upgrades_to_ready_with_progress() {
        let f = Fake::new(Some("0.1.0"), "0.2.0");
        let u = f.updater("0.1.0");
        u.check().await;
        let seen = recorder(&u);
        let s = u.install().await;
        assert_eq!(s.phase, Phase::Ready, "{s:?}");
        assert_eq!(s.installed.as_deref(), Some("0.2.0"));
        assert_eq!(s.source, Source::Cask { version: "0.2.0".into() });
        assert_eq!((s.error.as_deref(), s.progress, s.step.as_deref()), (None, None, None));
        assert!(f.brew_calls().contains(&"install --cask --force exowatt-physicalai/omega-star/omega-star".to_string()));

        let seen = seen.lock().unwrap();
        let progress: Vec<f64> = seen.iter().filter_map(|x| x.progress).collect();
        for p in [0.21, 0.42, 1.0] {
            assert!(progress.contains(&p), "{p} not in {progress:?}");
        }
        let steps: Vec<&str> = seen.iter().filter_map(|x| x.step.as_deref()).collect();
        for want in ["Downloading…", "Installing…", "Moving the app…", "Cleaning up…"] {
            assert!(steps.contains(&want), "{want} not in {steps:?}");
        }
        assert!(seen.iter().all(|x| x.phase == Phase::Installing || x.phase == Phase::Ready));
        let log = f.log();
        assert!(log.contains("brew: ==> Moving App 'Omega Star.app' to '/Applications/Omega Star.app'"), "{log}");
        assert!(log.contains("successfully upgraded"));
    }

    #[tokio::test]
    async fn install_failure_gives_brews_reason() {
        let f = Fake::new(Some("0.1.0"), "0.2.0");
        f.flag("fail-install");
        let u = f.updater("0.1.0");
        u.check().await;
        let s = u.install().await;
        assert_eq!(s.phase, Phase::Failed);
        assert_eq!(s.failed_step, Some(FailedStep::Install));
        let e = s.error.unwrap();
        assert!(e.starts_with("Error: Download failed on Cask 'omega-star'"), "{e}");
        assert!(e.chars().count() <= 200);
        assert_eq!(s.installed.as_deref(), Some("0.1.0"));
        assert!(f.log().contains("curl: (22) The requested URL returned error: 404"));
        assert_eq!(f.saved()["failedStep"], "install");

        // Retry works once the download does.
        f.unflag("fail-install");
        assert_eq!(u.install().await.phase, Phase::Ready);
    }

    #[tokio::test]
    async fn install_with_nothing_newer_does_nothing() {
        let f = Fake::new(Some("0.1.0"), "0.1.0");
        let u = f.updater("0.1.0");
        let s = u.check().await;
        assert!(!s.available);
        let s = u.install().await;
        assert_eq!(s.phase, Phase::Idle);
        assert!(!f.brew_calls().iter().any(|c| c.starts_with("upgrade") || c.starts_with("install")));
    }

    #[tokio::test]
    async fn install_on_a_manual_copy_switches_to_the_cask() {
        let f = Fake::new(None, "0.2.0");
        let u = f.updater("0.1.0");
        let s = u.check().await;
        assert_eq!(s.source, Source::Manual);
        assert!(s.available);
        let s = u.install().await;
        assert_eq!(s.phase, Phase::Ready);
        assert_eq!(s.source, Source::Cask { version: "0.2.0".into() });
        assert!(f.brew_calls().contains(&"install --cask --force exowatt-physicalai/omega-star/omega-star".to_string()));
    }

    #[tokio::test]
    async fn setup_taps_and_installs() {
        let f = Fake::new(None, "0.1.0");
        f.flag("untapped");
        let u = f.updater("0.1.0");
        assert_eq!(u.status().source, Source::Manual);
        let s = u.setup().await;
        assert_eq!(s.phase, Phase::Idle, "{s:?}");
        assert!(s.tapped);
        assert_eq!(s.source, Source::Cask { version: "0.1.0".into() });
        let calls = f.brew_calls();
        let tap = calls.iter().position(|c| c == "tap Exowatt-PhysicalAI/omega-star").expect("tapped");
        let install = calls.iter().position(|c| c == "install --cask --force exowatt-physicalai/omega-star/omega-star").expect("installed");
        assert!(tap < install);
    }

    #[tokio::test]
    async fn setup_failure_is_a_setup_step() {
        let f = Fake::new(None, "0.1.0");
        f.flag("fail-install");
        let u = f.updater("0.1.0");
        let s = u.setup().await;
        assert_eq!(s.phase, Phase::Failed);
        assert_eq!(s.failed_step, Some(FailedStep::Setup));
    }

    #[tokio::test]
    async fn macos_without_brew_is_manual() {
        let path = std::env::var_os("PATH");
        if find_brew(&omega_update::brew::default_brew_candidates(), path.as_deref()).is_some() {
            eprintln!("skipped: this machine has brew");
            return;
        }
        let t = tempfile::tempdir().unwrap();
        let u = Updater::new(config(t.path(), Platform::Macos, "0.1.0"));
        let s = u.status();
        assert!(s.supported);
        assert_eq!(s.source, Source::Manual);
        assert_eq!(s.brew, None);
        let s = u.check().await;
        assert_eq!(s.error.as_deref(), Some(NO_BREW));
        assert_eq!(s.failed_step, Some(FailedStep::Check));
        assert_eq!(s.setup_command, "brew tap Exowatt-PhysicalAI/omega-star && brew install --cask --force exowatt-physicalai/omega-star/omega-star");
    }

    #[tokio::test]
    async fn unsupported_runs_no_brew() {
        let f = Fake::new(Some("0.1.0"), "0.2.0");
        let u = Updater::new(UpdaterConfig { platform: Platform::Linux, ..f.config("0.1.0") });
        let s = u.check().await;
        assert_eq!(s.error.as_deref(), Some(UNSUPPORTED));
        assert_eq!(s.brew, None);
        u.install().await;
        u.setup().await;
        assert!(f.brew_calls().is_empty());
    }

    #[tokio::test]
    async fn state_survives_a_relaunch() {
        let f = Fake::new(Some("0.1.0"), "0.2.0");
        f.script("gh", GH);
        let u = Updater::new(UpdaterConfig { notes: true, ..f.config("0.1.0") });
        let s = u.check().await;
        let notes = s.notes.clone().expect("notes from the fake gh");
        assert!(notes.contains("Faster sync"), "{notes}");
        assert_eq!(
            f.calls("gh.log"),
            [
                "api repos/Exowatt-PhysicalAI/omega-star-ui/commits/v0.2.0 --jq .sha + \" \" + .commit.committer.date"
                    .to_string(),
                format!("api repos/Exowatt-PhysicalAI/omega-star-ui/compare/{BUILD_SHA}...v0.2.0 --jq .status"),
                "release view v0.2.0 -R Exowatt-PhysicalAI/omega-star-ui --json body".to_string(),
            ]
        );
        assert_eq!(s.lineage, Some(omega_update::Lineage::Newer));
        assert_eq!(s.latest_commit.as_deref(), Some("2222222222222222222222222222222222222222"));
        drop(u);

        let again = f.updater("0.1.0").status();
        assert_eq!(again.latest.as_deref(), Some("0.2.0"));
        assert!(again.available);
        assert_eq!(again.checked_at, s.checked_at);
        assert_eq!(again.notes, s.notes);
        assert_eq!(again.outcome, None);
        assert!(!f.dir.path().join("data/updates.json.tmp").exists());
    }

    // ---------- provenance on Homebrew's path ----------

    #[tokio::test]
    async fn a_release_build_isnt_offered_a_cask_cut_from_older_code() {
        let f = Fake::new(Some("0.1.0"), "0.2.0");
        f.script("gh", GH);
        // GitHub says the v0.2.0 tag is an ancestor of this build's commit.
        f.write("commit", "2222222222222222222222222222222222222222 2026-10-01T00:00:00Z");
        f.write("compare", "behind");
        let u = Updater::new(UpdaterConfig { notes: true, ..f.config("0.1.0") });
        let s = u.check().await;
        assert_eq!((s.lineage, s.available, s.phase), (Some(omega_update::Lineage::Older), false, Phase::Idle));
        let s = u.install().await;
        assert_eq!(s.phase, Phase::Idle);
        assert!(!f.brew_calls().iter().any(|c| c.starts_with("upgrade") || c.starts_with("install")));
        assert!(f.log().contains("not offered to release 1111111"), "{}", f.log());
        // No notes fetched for a release that isn't offered.
        assert!(!f.calls("gh.log").iter().any(|c| c.starts_with("release view")));
    }

    #[tokio::test]
    async fn a_dev_build_never_installs_or_relaunches_through_brew() {
        // brew already has a newer cask on disk: a release build would say Relaunch to Update.
        let f = Fake::new(Some("0.2.0"), "0.2.0");
        let u = Updater::new(UpdaterConfig { build: dev_build(), ..f.config("0.1.0") });
        assert!(!u.automatic());
        let s = u.check().await;
        assert_eq!((s.phase, s.available, s.installed.as_deref()), (Phase::Idle, false, Some("0.2.0")));
        assert_eq!(u.install().await.phase, Phase::Idle);
        assert!(u.restart(1).is_err());
        assert!(!f.brew_calls().iter().any(|c| c.starts_with("upgrade") || c.starts_with("install")));
        // The MCP tool says why, and that only the person can choose otherwise.
        let reg = ToolRegistry::new();
        reg.add(Arc::new(UpdatesProvider::new(u.clone())));
        let out = reg.call("omega_update_install", json!({}), &caller()).await;
        assert!(out.is_error);
        assert!(out.first_text().unwrap().contains("development build"), "{:?}", out.first_text());
    }

    #[tokio::test]
    async fn install_release_anyway_through_brew_waits_for_the_click() {
        let f = Fake::new(Some("0.1.0"), "0.2.0");
        // Ahead of the release by version too.
        let u = Updater::new(UpdaterConfig { build: dev_build(), ..f.config("0.3.1") });
        let s = u.install_anyway().await;
        assert!(s.overridden);
        assert_eq!((s.phase, s.installed.as_deref()), (Phase::Ready, Some("0.2.0")), "{s:?}");
        assert!(f.brew_calls().contains(&"install --cask --force exowatt-physicalai/omega-star/omega-star".to_string()));
        assert!(f.log().contains("install anyway: replacing this build (dev 1111111"), "{}", f.log());
    }

    fn write_pending(f: &Fake) {
        let data = f.dir.path().join("data");
        std::fs::create_dir_all(&data).unwrap();
        let saved = json!({
            "latest": "0.2.0",
            "checkedAt": "2026-10-15T10:00:00Z",
            "pending": { "from": "0.1.0", "to": "0.2.0", "at": "2026-10-15T10:05:00Z" },
        });
        std::fs::write(data.join("updates.json"), saved.to_string()).unwrap();
    }

    #[tokio::test]
    async fn a_finished_restart_says_updated() {
        let f = Fake::new(Some("0.2.0"), "0.2.0");
        write_pending(&f);
        let s = f.updater("0.2.0").status();
        let o = s.outcome.expect("an outcome");
        assert!(o.ok);
        assert_eq!(o.detail, "Updated to 0.2.0");
        assert!(!s.available);
        assert_eq!(s.phase, Phase::Idle);
        assert!(f.saved().get("pending").map_or(true, Value::is_null));
        // Settled once: the next launch has nothing to say.
        assert_eq!(f.updater("0.2.0").status().outcome, None);
    }

    #[tokio::test]
    async fn an_unfinished_restart_says_so() {
        let f = Fake::new(Some("0.1.0"), "0.2.0");
        write_pending(&f);
        let s = f.updater("0.1.0").status();
        let o = s.outcome.expect("an outcome");
        assert!(!o.ok);
        assert_eq!(o.detail, "The last update didn't finish — see the log");
        assert!(s.available);
        assert!(f.saved().get("pending").map_or(true, Value::is_null));
    }

    #[tokio::test]
    async fn restart_records_pending_and_runs_the_waiter() {
        let f = Fake::new(Some("0.2.0"), "0.2.0");
        let bundle = f.dir.path().join("No Such/Omega Star.app");
        let u = Updater::new(UpdaterConfig { app_bundle: Some(bundle), ..f.config("0.1.0") });
        u.check().await;
        let mut gone = std::process::Command::new("/bin/sh").arg("-c").arg("exit 0").spawn().unwrap();
        let pid = gone.id();
        gone.wait().unwrap();
        u.restart(pid).unwrap();
        assert_eq!(u.status().phase, Phase::Restarting);
        let saved = f.saved();
        assert_eq!(saved["pending"]["from"], "0.1.0");
        assert_eq!(saved["pending"]["to"], "0.2.0");
        let started = std::time::Instant::now();
        while !f.log().contains("omega-update: couldn't open") && started.elapsed() < Duration::from_secs(15) {
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        let log = f.log();
        assert!(log.contains(&format!("omega-update: waiting for pid {pid} to quit")), "{log}");
        assert!(log.contains("omega-update: couldn't open"), "{log}");
        drop(u);
        let o = f.updater("0.1.0").status().outcome.unwrap();
        assert!(!o.ok);
    }

    #[tokio::test]
    async fn snooze_lasts_until_a_newer_version() {
        let f = Fake::new(Some("0.1.0"), "0.2.0");
        let u = f.updater("0.1.0");
        u.check().await;
        u.snooze();
        assert_eq!(u.status().snoozed.as_deref(), Some("0.2.0"));
        u.unsnooze();
        assert_eq!(u.status().snoozed, None);
        u.snooze();
        u.check().await;
        assert_eq!(u.status().snoozed.as_deref(), Some("0.2.0"), "same version stays snoozed");
        f.write("latest", "0.3.0");
        let s = u.check().await;
        assert_eq!(s.latest.as_deref(), Some("0.3.0"));
        assert_eq!(s.snoozed, None);
        // In memory only.
        u.snooze();
        drop(u);
        assert_eq!(f.updater("0.1.0").status().snoozed, None);
    }

    #[tokio::test]
    async fn schedule_checks_then_stops_with_the_updater() {
        let f = Fake::new(Some("0.1.0"), "0.2.0");
        let u = f.updater("0.1.0");
        let task = tokio::spawn(Updater::run_schedule_with(
            Arc::downgrade(&u),
            || (true, 24),
            Duration::from_millis(10),
            Duration::from_millis(50),
        ));
        let started = std::time::Instant::now();
        while u.status().checked_at.is_none() && started.elapsed() < Duration::from_secs(10) {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        assert!(u.status().available);
        tokio::time::sleep(Duration::from_millis(200)).await;
        let infos = f.brew_calls().iter().filter(|c| c.starts_with("info")).count();
        assert_eq!(infos, 1, "not due again within 24 h");
        drop(u);
        tokio::time::timeout(Duration::from_secs(5), task).await.expect("the schedule ends").unwrap();
    }

    #[tokio::test]
    async fn schedule_with_auto_check_off_never_checks() {
        let f = Fake::new(Some("0.1.0"), "0.2.0");
        let u = f.updater("0.1.0");
        let task = tokio::spawn(Updater::run_schedule_with(
            Arc::downgrade(&u),
            || (false, 1),
            Duration::from_millis(10),
            Duration::from_millis(30),
        ));
        tokio::time::sleep(Duration::from_millis(200)).await;
        assert!(f.brew_calls().is_empty());
        drop(u);
        tokio::time::timeout(Duration::from_secs(5), task).await.expect("the schedule ends").unwrap();
    }

    fn caller() -> Caller {
        Caller::new("test", "test", CallerKind::Mcp)
    }

    fn body(out: &omega_mcp::ToolOutput) -> Value {
        serde_json::from_str(out.first_text().unwrap()).unwrap()
    }

    #[tokio::test]
    async fn mcp_tools_list_and_call() {
        let f = Fake::new(Some("0.1.0"), "0.2.0");
        let u = f.updater("0.1.0");
        let provider = UpdatesProvider::new(u.clone());
        let reg = ToolRegistry::new();
        reg.add(Arc::new(UpdatesProvider::new(u.clone())));

        let tools = reg.tools();
        let names: Vec<&str> = tools.iter().map(|t| t.name.as_str()).collect();
        assert_eq!(
            names,
            ["omega_update_status", "omega_update_check", "omega_update_install", "omega_update_setup", "omega_update_snooze"]
        );
        let acts: Vec<bool> = tools.iter().map(|t| t.acts).collect();
        assert_eq!(acts, [false, false, true, true, true]);
        assert!(tools.iter().all(|t| t.input_schema["properties"]["reason"].is_object()));
        let install = reg.tool("omega_update_install").unwrap();
        assert!(install.description.contains("Relaunch to Update"));
        assert!(install.description.contains("never relaunches"));
        assert!(!names.iter().any(|n| n.contains("restart")));
        assert!(provider.call("omega_other", json!({}), &caller()).is_none());

        let st = reg.call("omega_update_status", json!({}), &caller()).await;
        assert!(!st.is_error);
        assert_eq!(body(&st)["current"], "0.1.0");
        assert_eq!(body(&st)["latest"], Value::Null);

        // Nothing known to be newer yet.
        let early = reg.call("omega_update_install", json!({"reason": "test"}), &caller()).await;
        assert!(early.is_error);
        assert!(early.first_text().unwrap().contains("Nothing newer"));

        let ck = reg.call("omega_update_check", json!({"reason": "test"}), &caller()).await;
        assert!(!ck.is_error);
        assert_eq!(body(&ck)["available"], true);
        assert_eq!(body(&ck)["latest"], "0.2.0");

        let inst = reg.call("omega_update_install", json!({}), &caller()).await;
        assert!(!inst.is_error, "{:?}", inst.first_text());
        assert_eq!(body(&inst)["phase"], "ready");
        assert_eq!(u.status().phase, Phase::Ready);

        let again = reg.call("omega_update_install", json!({}), &caller()).await;
        assert!(!again.is_error);
        assert!(again.first_text().unwrap().contains("Relaunch to Update"));

        // Remind Me Later, then show it again.
        let sn = reg.call("omega_update_snooze", json!({"on": true}), &caller()).await;
        assert_eq!(body(&sn)["snoozed"], "0.2.0");
        let un = reg.call("omega_update_snooze", json!({"on": false}), &caller()).await;
        assert_eq!(body(&un)["snoozed"], Value::Null);
        assert!(reg.call("omega_update_snooze", json!({}), &caller()).await.is_error);
    }

    #[tokio::test]
    async fn mcp_install_errors_when_unsupported() {
        let t = tempfile::tempdir().unwrap();
        let u = Updater::new(config(t.path(), Platform::Linux, "0.1.0"));
        let reg = ToolRegistry::new();
        reg.add(Arc::new(UpdatesProvider::new(u)));
        let out = reg.call("omega_update_install", json!({}), &caller()).await;
        assert!(out.is_error);
        assert!(out.first_text().unwrap().contains("\"supported\":false"));
        let ck = reg.call("omega_update_check", json!({}), &caller()).await;
        assert_eq!(body(&ck)["error"], UNSUPPORTED);
        let setup = reg.call("omega_update_setup", json!({}), &caller()).await;
        assert!(setup.is_error, "Homebrew setup is macOS only");
    }
}
