//! Updates over MCP: `omega_update_status`, `omega_update_check`, `omega_update_install`,
//! `omega_update_setup` (Homebrew) and `omega_update_snooze` (Remind Me Later). The same calls as
//! Settings › Updates and the pill: a check that finds a feed update downloads it in the
//! background, as Check now does. There is deliberately no restart tool: relaunching is the
//! person's own click. (The app adds `omega_update_latest` and `omega_update_download_installer`,
//! which need its HTTP client: app/src-tauri/src/app_tools.rs.)

use std::sync::Arc;

use omega_mcp::{BoxFuture, Caller, Tool, ToolOutput, ToolProvider};
use serde_json::{json, Value};

use crate::updater::{Phase, UpdateStatus, Updater, DEV_OFF};

pub struct UpdatesProvider {
    updater: Arc<Updater>,
}

impl UpdatesProvider {
    pub fn new(updater: Arc<Updater>) -> Self {
        UpdatesProvider { updater }
    }
}

fn status_json(s: &UpdateStatus) -> Value {
    serde_json::to_value(s).unwrap_or_default()
}

fn status_text(s: &UpdateStatus) -> String {
    serde_json::to_string(s).unwrap_or_default()
}

async fn install(u: Arc<Updater>) -> ToolOutput {
    let before = u.status();
    if !before.supported {
        return ToolOutput::error(format!(
            "Updates aren't installed from Omega Star on {}: {}",
            before.platform.as_str(),
            status_text(&before)
        ));
    }
    if !u.automatic() {
        return ToolOutput::error(format!("{DEV_OFF} Only the person can choose that: {}", status_text(&before)));
    }
    if before.phase == Phase::Ready {
        return ToolOutput::json(&json!({
            "note": "The update is already downloaded (or installed); it takes effect when the person clicks Relaunch to Update.",
            "status": status_json(&before),
        }));
    }
    if !before.available {
        return ToolOutput::error(format!(
            "Nothing newer to install (run omega_update_check first if it's been a while): {}",
            status_text(&before)
        ));
    }
    let after = u.install().await;
    if after.phase == Phase::Failed {
        return ToolOutput::error(format!("The update didn't install: {}", status_text(&after)));
    }
    ToolOutput::json(&status_json(&after))
}

impl ToolProvider for UpdatesProvider {
    fn tools(&self) -> Vec<Tool> {
        vec![
            Tool::new(
                "omega_update_status",
                "Omega Star's update status: this version (current), the newest release (latest, available, pubDate, notes) and where it came from (via: feed = Omegastar's signed feed, brew = the Homebrew tap on macOS), the feed's downloaded update waiting for a relaunch (staged), whether the feed check was skipped because nobody is signed in to Omegastar (signedOut), phase (idle, checking, installing, ready, restarting, failed), progress and step while downloading, error/failedStep/warning, checkedAt, how it was installed (source: cask, manual or unsupported), the log file and the Homebrew setup command. Also what this copy was built from: channel (release = built by release.yml; dev = a CI or local build, which never checks, downloads or offers updates on its own), build (sha, commitTime, committedAt, branch, run), and how the latest release's commit compares with it (lineage: newer, older = this build is ahead of the release, same, unknown; latestCommit).",
                json!({}),
                &[],
                false,
            ),
            Tool::new(
                "omega_update_check",
                "Check for a newer Omega Star now (Settings › Updates › Check now): Omegastar's signed feed (as the signed-in person), or the Homebrew tap on macOS while nobody is signed in. Returns the update status; available is true when there is something newer (by version, and not older by commit than this build). As Check now, a feed update it finds is then downloaded and verified in the background (follow it with omega_update_status: phase installing, then ready with staged); nothing is installed or relaunched. A dev build is never offered anything: the check only fills in latest and lineage, and nothing is downloaded.",
                json!({}),
                &[],
                false,
            ),
            Tool::new(
                "omega_update_install",
                "Get the newer Omega Star onto this machine: from the signed feed it is downloaded and its signature verified (staged); through Homebrew it is installed (brew upgrade --cask omega-star). This never relaunches the app: when it finishes, phase is ready and Omega Star shows \"Relaunch to Update\"; relaunching is the person's own click on that button in Omega Star, and there is no tool for it. Fails when updates aren't supported here or nothing newer is available. Can take several minutes.",
                json!({}),
                &[],
                true,
            ),
            Tool::new(
                "omega_update_setup",
                "macOS: switch a copy installed by hand (a dmg or a dev build) to the Homebrew cask so it can update itself (brew tap, then brew install --cask --force omega-star), as Settings › Updates › Set Up Updates does. Refused on other systems (they update from the signed feed). Never relaunches. Can take minutes.",
                json!({}),
                &[],
                true,
            ),
            Tool::new(
                "omega_update_snooze",
                "Remind Me Later (on: true) hides the update pill for the newest version until the next launch or a newer version; on: false shows it again. Returns the update status (snoozed).",
                json!({ "on": { "type": "boolean", "description": "true: Remind Me Later; false: show the pill again." } }),
                &["on"],
                true,
            ),
        ]
    }

    fn call<'a>(&'a self, name: &'a str, args: Value, _caller: &'a Caller) -> Option<BoxFuture<'a, ToolOutput>> {
        let u = self.updater.clone();
        match name {
            "omega_update_status" => Some(Box::pin(async move { ToolOutput::json(&status_json(&u.status())) })),
            "omega_update_check" => Some(Box::pin(async move {
                let s = u.check().await;
                // As Check now (update_check): a feed offer downloads in the background.
                let bg = u.clone();
                tokio::spawn(async move { bg.stage().await });
                ToolOutput::json(&status_json(&s))
            })),
            "omega_update_install" => Some(Box::pin(install(u))),
            "omega_update_setup" => Some(Box::pin(async move {
                if u.status().platform != crate::updater::Platform::Macos {
                    return ToolOutput::error("Homebrew setup is for macOS; elsewhere Omega Star updates from Omegastar's signed feed.");
                }
                let s = u.setup().await;
                if s.phase == Phase::Failed {
                    return ToolOutput::error(format!("Setting up updates failed: {}", status_text(&s)));
                }
                ToolOutput::json(&status_json(&s))
            })),
            "omega_update_snooze" => Some(Box::pin(async move {
                match args.get("on").and_then(Value::as_bool) {
                    Some(true) => u.snooze(),
                    Some(false) => u.unsnooze(),
                    None => return ToolOutput::error("give on: true (Remind Me Later) or false (show it again)"),
                }
                ToolOutput::json(&status_json(&u.status()))
            })),
            _ => None,
        }
    }
}
