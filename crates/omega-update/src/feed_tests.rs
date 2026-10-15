//! The updater over a scripted [`Feed`]: up to date (204), an offer that downloads, stages and
//! waits for the click, a quiet 401, and a failed check that the next tick recovers from.

use std::collections::VecDeque;
use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use crate::feed::{Feed, FeedCheck, FeedFuture, Offer, Progress};
use crate::updater::{FailedStep, Phase, Platform, Relaunch, UpdateStatus, Updater, UpdaterConfig, Via, STATE_FILE};

#[derive(Default)]
struct Fake {
    checks: Mutex<VecDeque<Result<FeedCheck, String>>>,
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
        let next = self.checks.lock().unwrap().pop_front().unwrap_or(Ok(FeedCheck::UpToDate));
        Box::pin(async move { next })
    }

    fn stage<'a>(&'a self, progress: Progress<'a>) -> FeedFuture<'a, Result<String, String>> {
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
    })
}

fn updater(
    dir: &Path,
    current: &str,
    platform: Platform,
    feed: &Arc<Fake>,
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
    });
    let s = u.check().await;
    assert!(!s.supported && !s.feed);
    assert!(s.error.unwrap().contains("doesn't update itself"));
    assert!(u.restart(1).is_err());
}
