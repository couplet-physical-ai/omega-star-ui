//! The updater over a scripted [`Feed`]: up to date (204), an offer that downloads, stages and
//! waits for the click, a quiet 401, and a failed check that the next tick recovers from. Then
//! provenance: a dev build is never offered anything on its own (only Install release anyway), and
//! a release build is never offered a release cut from older code, whatever its version.

use std::collections::VecDeque;
use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use crate::feed::{Feed, FeedCheck, FeedFuture, Offer, Progress};
use crate::provenance::{BuildInfo, Channel, Lineage};
use crate::updater::{FailedStep, Phase, Platform, Relaunch, UpdateStatus, Updater, UpdaterConfig, Via, STATE_FILE};

/// 2026-10-14T00:00:00Z: when the build under test was committed.
const T: i64 = 1_791_936_000;
const BUILD_SHA: &str = "1111111111111111111111111111111111111111";
const REL_SHA: &str = "2222222222222222222222222222222222222222";

fn stamp(channel: &str) -> BuildInfo {
    BuildInfo::from_stamp(Some(channel), Some(BUILD_SHA), Some(&T.to_string()), Some("mvp"), Some("42"))
}

#[derive(Default)]
struct Fake {
    checks: Mutex<VecDeque<Result<FeedCheck, String>>>,
    /// check_release's answers (Install release anyway).
    releases: Mutex<VecDeque<Result<FeedCheck, String>>>,
    checked: AtomicUsize,
    stages_run: AtomicUsize,
    stages: Mutex<VecDeque<Result<String, String>>>,
    installs: AtomicUsize,
    install_err: Mutex<Option<String>>,
}

impl Fake {
    fn new(checks: Vec<Result<FeedCheck, String>>, stages: Vec<Result<String, String>>) -> Arc<Fake> {
        Arc::new(Fake { checks: Mutex::new(checks.into()), stages: Mutex::new(stages.into()), ..Fake::default() })
    }
}

impl Feed for Fake {
    fn check(&self) -> FeedFuture<'_, Result<FeedCheck, String>> {
        self.checked.fetch_add(1, Ordering::SeqCst);
        let next = self.checks.lock().unwrap().pop_front().unwrap_or(Ok(FeedCheck::UpToDate));
        Box::pin(async move { next })
    }

    fn check_release(&self) -> FeedFuture<'_, Result<FeedCheck, String>> {
        let next = self.releases.lock().unwrap().pop_front().unwrap_or(Ok(FeedCheck::UpToDate));
        Box::pin(async move { next })
    }

    fn stage<'a>(&'a self, progress: Progress<'a>) -> FeedFuture<'a, Result<String, String>> {
        self.stages_run.fetch_add(1, Ordering::SeqCst);
        Box::pin(async move {
            for p in [None, Some(0.25), Some(0.5), Some(1.0)] {
                progress(p);
                tokio::task::yield_now().await;
            }
            self.stages.lock().unwrap().pop_front().unwrap_or(Err("nothing scripted".into()))
        })
    }

    fn install(&self) -> Result<(), String> {
        self.installs.fetch_add(1, Ordering::SeqCst);
        self.install_err.lock().unwrap().clone().map_or(Ok(()), Err)
    }
}

fn offer(v: &str) -> FeedCheck {
    FeedCheck::Offer(Offer {
        version: v.into(),
        notes: Some("Faster canvases. Settings › Updates.".into()),
        pub_date: Some("2026-10-20T18:00:00Z".into()),
        commit: None,
        commit_time: None,
    })
}

/// An offer that says which commit it was built from.
fn offer_from(v: &str, sha: &str, commit_time: i64) -> FeedCheck {
    FeedCheck::Offer(Offer {
        version: v.into(),
        notes: None,
        pub_date: Some("2026-10-20T18:00:00Z".into()),
        commit: Some(sha.into()),
        commit_time: Some(commit_time),
    })
}

fn updater(
    dir: &Path,
    current: &str,
    platform: Platform,
    feed: &Arc<Fake>,
) -> (Arc<Updater>, Arc<Mutex<Vec<UpdateStatus>>>) {
    built(dir, current, platform, feed, stamp("release"))
}

fn built(
    dir: &Path,
    current: &str,
    platform: Platform,
    feed: &Arc<Fake>,
    build: BuildInfo,
) -> (Arc<Updater>, Arc<Mutex<Vec<UpdateStatus>>>) {
    let u = Updater::new(UpdaterConfig {
        current_version: current.into(),
        platform,
        data_dir: dir.into(),
        log_file: dir.join("update.log"),
        brew: None,
        app_bundle: None,
        notes: false,
        feed: Some(feed.clone() as Arc<dyn Feed>),
        build,
    });
    let seen = Arc::new(Mutex::new(Vec::new()));
    let sink = seen.clone();
    u.set_sink(move |s| sink.lock().unwrap().push(s.clone()));
    (u, seen)
}

#[tokio::test]
async fn up_to_date_is_a_204() {
    let t = tempfile::tempdir().unwrap();
    let feed = Fake::new(vec![Ok(FeedCheck::UpToDate)], vec![]);
    let (u, _) = updater(t.path(), "0.3.0", Platform::Linux, &feed);
    assert!(u.status().supported && u.status().feed, "the feed makes Linux supported");
    let s = u.check().await;
    assert_eq!((s.via, s.phase, s.available, s.signed_out), (Via::Feed, Phase::Idle, false, false));
    assert_eq!(s.latest.as_deref(), Some("0.3.0"));
    assert!(s.checked_at.is_some() && s.error.is_none());
    // Nothing offered: staging is a no-op and nothing is ever installed.
    assert_eq!(u.stage().await.phase, Phase::Idle);
    assert_eq!(feed.installs.load(Ordering::SeqCst), 0);
}

#[tokio::test]
async fn an_offer_downloads_quietly_then_waits_for_the_click() {
    let t = tempfile::tempdir().unwrap();
    let feed = Fake::new(vec![Ok(offer("0.3.0"))], vec![Ok("0.3.0".into())]);
    let (u, seen) = updater(t.path(), "0.2.0", Platform::Macos, &feed);
    let s = u.check().await;
    assert_eq!((s.via, s.phase, s.available), (Via::Feed, Phase::Idle, true));
    assert_eq!(s.latest.as_deref(), Some("0.3.0"));
    assert_eq!(s.notes.as_deref(), Some("Faster canvases. Settings › Updates."));
    assert_eq!(s.pub_date.as_deref(), Some("2026-10-20T18:00:00Z"));
    assert!(s.staged.is_none());

    seen.lock().unwrap().clear();
    let s = u.stage().await;
    assert_eq!((s.phase, s.staged.as_deref(), s.progress), (Phase::Ready, Some("0.3.0"), None));
    let phases: Vec<(Phase, Option<f64>)> = seen.lock().unwrap().iter().map(|s| (s.phase, s.progress)).collect();
    assert_eq!(phases.first(), Some(&(Phase::Installing, None)), "{phases:?}");
    assert!(phases.contains(&(Phase::Installing, Some(0.5))), "{phases:?}");
    assert_eq!(phases.last().map(|p| p.0), Some(Phase::Ready));
    // Ready is where it stops: no install, no relaunch, however long it waits.
    tokio::time::sleep(Duration::from_millis(20)).await;
    assert_eq!(feed.installs.load(Ordering::SeqCst), 0);
    assert_eq!(u.status().phase, Phase::Ready);
    // A second stage (the next tick) doesn't download again; a re-check keeps it staged.
    assert_eq!(u.stage().await.staged.as_deref(), Some("0.3.0"));
    let again = u.check().await;
    assert_eq!((again.phase, again.staged.as_deref()), (Phase::Ready, Some("0.3.0")));

    // The click.
    assert_eq!(u.restart(4242), Ok(Relaunch::Restart));
    assert_eq!(feed.installs.load(Ordering::SeqCst), 1);
    assert_eq!(u.status().phase, Phase::Restarting);
    let saved = std::fs::read_to_string(t.path().join(STATE_FILE)).unwrap();
    assert!(saved.contains("\"pending\"") && saved.contains("\"to\": \"0.3.0\""), "{saved}");

    // The next launch, on the new version, says how it went.
    let (next, _) = updater(t.path(), "0.3.0", Platform::Macos, &Fake::new(vec![], vec![]));
    let outcome = next.status().outcome.unwrap();
    assert!(outcome.ok, "{outcome:?}");
    assert_eq!(outcome.detail, "Updated to 0.3.0");
    assert_eq!(next.status().via, Via::Feed);
}

#[tokio::test]
async fn a_failed_install_can_be_clicked_again() {
    let t = tempfile::tempdir().unwrap();
    let feed = Fake::new(vec![Ok(offer("0.3.0"))], vec![Ok("0.3.0".into())]);
    *feed.install_err.lock().unwrap() = Some("pkexec was dismissed".into());
    let (u, _) = updater(t.path(), "0.2.0", Platform::Linux, &feed);
    u.check().await;
    u.stage().await;
    assert_eq!(u.restart(1), Err("pkexec was dismissed".into()));
    let s = u.status();
    assert_eq!(
        (s.phase, s.failed_step, s.staged.as_deref()),
        (Phase::Failed, Some(FailedStep::Restart), Some("0.3.0"))
    );
    *feed.install_err.lock().unwrap() = None;
    assert_eq!(u.restart(1), Ok(Relaunch::Restart));
    assert_eq!(feed.installs.load(Ordering::SeqCst), 2);
}

#[tokio::test]
async fn a_failed_download_shows_and_the_next_stage_retries() {
    let t = tempfile::tempdir().unwrap();
    let feed = Fake::new(vec![Ok(offer("0.3.0"))], vec![Err("signature mismatch".into()), Ok("0.3.0".into())]);
    let (u, _) = updater(t.path(), "0.2.0", Platform::Windows, &feed);
    u.check().await;
    let s = u.stage().await;
    assert_eq!((s.phase, s.failed_step), (Phase::Failed, Some(FailedStep::Install)));
    assert_eq!(s.error.as_deref(), Some("Couldn't download 0.3.0: signature mismatch"));
    // The pill's Retry is install(), which stages again for the feed.
    let s = u.install().await;
    assert_eq!((s.phase, s.staged.as_deref(), s.error), (Phase::Ready, Some("0.3.0"), None));
}

#[tokio::test]
async fn signed_out_is_quiet() {
    let t = tempfile::tempdir().unwrap();
    let feed = Fake::new(vec![Ok(FeedCheck::SignedOut), Ok(offer("0.3.0"))], vec![]);
    let (u, _) = updater(t.path(), "0.2.0", Platform::Linux, &feed);
    let s = u.check().await;
    assert!(s.signed_out);
    assert_eq!((s.phase, s.error, s.failed_step, s.checked_at, s.available), (Phase::Idle, None, None, None, false));
    // Signed in again: the next check clears it.
    let s = u.check().await;
    assert!(!s.signed_out && s.available);
}

#[tokio::test]
async fn a_failed_check_says_so_and_the_next_tick_recovers() {
    let t = tempfile::tempdir().unwrap();
    let feed = Fake::new(vec![Err("Omegastar answered 502".into()), Ok(FeedCheck::UpToDate)], vec![]);
    let (u, _) = updater(t.path(), "0.2.0", Platform::Macos, &feed);
    let s = u.check().await;
    assert_eq!((s.phase, s.failed_step), (Phase::Failed, Some(FailedStep::Check)));
    assert_eq!(s.error.as_deref(), Some("Omegastar answered 502"));
    assert!(s.checked_at.is_none());
    let s = u.check().await;
    assert_eq!((s.phase, s.failed_step, s.error), (Phase::Idle, None, None));
    assert!(s.checked_at.is_some());
}

#[tokio::test]
async fn a_failed_recheck_keeps_what_is_staged() {
    let t = tempfile::tempdir().unwrap();
    let feed = Fake::new(vec![Ok(offer("0.3.0")), Err("offline".into())], vec![Ok("0.3.0".into())]);
    let (u, _) = updater(t.path(), "0.2.0", Platform::Macos, &feed);
    u.check().await;
    u.stage().await;
    let s = u.check().await;
    assert_eq!((s.phase, s.failed_step, s.staged.as_deref()), (Phase::Ready, Some(FailedStep::Check), Some("0.3.0")));
}

#[tokio::test]
async fn a_newer_offer_replaces_the_staged_one() {
    let t = tempfile::tempdir().unwrap();
    let feed = Fake::new(vec![Ok(offer("0.3.0")), Ok(offer("0.3.1"))], vec![Ok("0.3.0".into()), Ok("0.3.1".into())]);
    let (u, _) = updater(t.path(), "0.2.0", Platform::Macos, &feed);
    u.check().await;
    u.stage().await;
    let s = u.check().await;
    assert_eq!((s.phase, s.staged.as_deref(), s.latest.as_deref()), (Phase::Idle, None, Some("0.3.1")));
    assert_eq!(u.stage().await.staged.as_deref(), Some("0.3.1"));
}

#[tokio::test]
async fn the_schedule_checks_at_launch_and_stages() {
    let t = tempfile::tempdir().unwrap();
    let feed = Fake::new(vec![Ok(offer("0.3.0"))], vec![Ok("0.3.0".into())]);
    let (u, _) = updater(t.path(), "0.2.0", Platform::Linux, &feed);
    let run = tokio::spawn(Updater::run_schedule_with(
        Arc::downgrade(&u),
        || (true, 6),
        Duration::ZERO,
        Duration::from_millis(50),
    ));
    for _ in 0..200 {
        if u.status().phase == Phase::Ready {
            break;
        }
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    assert_eq!(u.status().staged.as_deref(), Some("0.3.0"));
    assert_eq!(feed.installs.load(Ordering::SeqCst), 0, "the schedule never installs");
    run.abort();
}

#[tokio::test]
async fn without_a_feed_linux_is_unsupported() {
    let t = tempfile::tempdir().unwrap();
    let u = Updater::new(UpdaterConfig {
        current_version: "0.2.0".into(),
        platform: Platform::Linux,
        data_dir: t.path().into(),
        log_file: t.path().join("update.log"),
        brew: None,
        app_bundle: None,
        notes: false,
        feed: None,
        build: stamp("release"),
    });
    let s = u.check().await;
    assert!(!s.supported && !s.feed);
    assert!(s.error.unwrap().contains("doesn't update itself"));
    assert!(u.restart(1).is_err());
}

// ---------- provenance ----------

#[tokio::test]
async fn a_dev_build_never_checks_downloads_or_shows_the_pill_on_its_own() {
    let t = tempfile::tempdir().unwrap();
    // The regression: a CI build of mvp still said 0.1.0, the feed offered v0.3.0 (cut from older
    // code), and the app was replaced by it.
    let feed = Fake::new(vec![Ok(offer_from("0.3.0", REL_SHA, T - 3 * 86_400))], vec![Ok("0.3.0".into())]);
    let (u, _) = built(t.path(), "0.1.0", Platform::Macos, &feed, stamp("dev"));
    let s = u.status();
    assert_eq!((s.channel, s.overridden, s.available), (Channel::Dev, false, false));
    assert!(!u.automatic());

    // The schedule doesn't even check.
    let run = tokio::spawn(Updater::run_schedule_with(
        Arc::downgrade(&u),
        || (true, 1),
        Duration::ZERO,
        Duration::from_millis(10),
    ));
    tokio::time::sleep(Duration::from_millis(50)).await;
    assert!(run.is_finished(), "the schedule ends at once for a dev build");
    assert_eq!(feed.checked.load(Ordering::SeqCst), 0);

    // An explicit check (omega_update_check) says how it compares, and offers nothing.
    let s = u.check().await;
    assert_eq!((s.latest.as_deref(), s.lineage, s.available), (Some("0.3.0"), Some(Lineage::Older), false));
    assert_eq!(s.latest_commit.as_deref(), Some(REL_SHA));
    // Nothing downloads, installs or relaunches.
    assert_eq!(u.stage().await.staged, None);
    assert_eq!(u.install().await.phase, Phase::Idle);
    assert_eq!(feed.stages_run.load(Ordering::SeqCst), 0);
    assert!(u.restart(1).unwrap_err().contains("development build"));
    assert_eq!(feed.installs.load(Ordering::SeqCst), 0);
    let log = std::fs::read_to_string(t.path().join("update.log")).unwrap();
    assert!(log.contains("a development build is never offered a release on its own"), "{log}");
}

#[tokio::test]
async fn install_release_anyway_downloads_and_waits_for_the_click() {
    let t = tempfile::tempdir().unwrap();
    let feed = Fake::new(vec![], vec![Ok("0.3.0".into())]);
    feed.releases.lock().unwrap().push_back(Ok(offer_from("0.3.0", REL_SHA, T - 86_400)));
    // Ahead by version too (0.3.1 > 0.3.0): the feed's own check would say 204.
    let (u, _) = built(t.path(), "0.3.1", Platform::Macos, &feed, stamp("dev"));
    let s = u.install_anyway().await;
    assert!(s.overridden);
    assert_eq!((s.phase, s.staged.as_deref(), s.available), (Phase::Ready, Some("0.3.0"), true));
    assert_eq!(s.lineage, Some(Lineage::Older));
    assert_eq!(feed.installs.load(Ordering::SeqCst), 0, "never installs before the click");
    assert_eq!(u.restart(7), Ok(Relaunch::Restart));
    assert_eq!(feed.installs.load(Ordering::SeqCst), 1);
}

#[tokio::test]
async fn install_release_anyway_says_when_there_is_none() {
    let t = tempfile::tempdir().unwrap();
    let feed = Fake::new(vec![], vec![]);
    let (u, _) = built(t.path(), "0.3.1", Platform::Linux, &feed, stamp("dev"));
    let s = u.install_anyway().await;
    assert_eq!((s.phase, s.failed_step), (Phase::Failed, Some(FailedStep::Check)));
    assert_eq!(s.error.as_deref(), Some("Omegastar has no release to install"));
    feed.releases.lock().unwrap().push_back(Ok(FeedCheck::SignedOut));
    let s = u.install_anyway().await;
    assert_eq!(s.error.as_deref(), Some("Sign in to Omegastar to install the release"));
}

#[tokio::test]
async fn a_release_build_is_never_offered_older_code() {
    let t = tempfile::tempdir().unwrap();
    let older = offer_from("0.3.1", REL_SHA, T - 60);
    let same = offer_from("0.3.1", BUILD_SHA, T);
    let newer = offer_from("0.3.1", REL_SHA, T + 60);
    let feed = Fake::new(vec![Ok(older), Ok(same), Ok(newer)], vec![Ok("0.3.1".into())]);
    let (u, _) = updater(t.path(), "0.3.0", Platform::Linux, &feed);
    assert!(u.automatic());
    let s = u.check().await;
    assert_eq!((s.lineage, s.available), (Some(Lineage::Older), false));
    assert_eq!(u.stage().await.staged, None, "not downloaded");
    let s = u.check().await;
    assert_eq!((s.lineage, s.available), (Some(Lineage::Same), false));
    let s = u.check().await;
    assert_eq!((s.lineage, s.available), (Some(Lineage::Newer), true));
    assert_eq!(u.stage().await.staged.as_deref(), Some("0.3.1"));
}

#[tokio::test]
async fn without_provenance_the_publish_date_decides() {
    let t = tempfile::tempdir().unwrap();
    let published = |d: &str| {
        FeedCheck::Offer(Offer {
            version: "0.4.0".into(),
            notes: None,
            pub_date: Some(d.into()),
            commit: None,
            commit_time: None,
        })
    };
    // Published before this build's commit existed: older; after: the version decides.
    let feed = Fake::new(vec![Ok(published("2026-10-10T00:00:00Z")), Ok(published("2026-10-20T00:00:00Z"))], vec![]);
    let (u, _) = updater(t.path(), "0.3.0", Platform::Linux, &feed);
    let s = u.check().await;
    assert_eq!((s.lineage, s.available), (Some(Lineage::Older), false));
    let s = u.check().await;
    assert_eq!((s.lineage, s.available), (Some(Lineage::Unknown), true));
}

#[tokio::test]
async fn a_saved_check_is_judged_again_for_this_build() {
    let t = tempfile::tempdir().unwrap();
    let feed = Fake::new(vec![Ok(offer_from("0.3.0", REL_SHA, T + 60))], vec![]);
    let (u, _) = updater(t.path(), "0.2.0", Platform::Linux, &feed);
    assert!(u.check().await.available);
    drop(u);
    // The same data dir under a dev build of 0.1.0: nothing to offer, no pill.
    let (dev, _) = built(t.path(), "0.1.0", Platform::Linux, &feed, stamp("dev"));
    let s = dev.status();
    assert_eq!((s.latest.as_deref(), s.lineage, s.available), (Some("0.3.0"), Some(Lineage::Newer), false));
    // And a release build made after that release's commit: older, not offered.
    let late = BuildInfo::from_stamp(Some("release"), Some(BUILD_SHA), Some(&(T + 3600).to_string()), None, None);
    let (rel, _) = built(t.path(), "0.2.0", Platform::Linux, &feed, late);
    assert_eq!((rel.status().lineage, rel.status().available), (Some(Lineage::Older), false));
}
