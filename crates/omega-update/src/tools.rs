//! Updates over MCP: `omega_update_status`, `omega_update_check` and `omega_update_install`.
//! There is deliberately no restart tool: relaunching is the person's own click.

use std::sync::Arc;

use omega_mcp::{BoxFuture, Caller, Tool, ToolOutput, ToolProvider};
use serde_json::{json, Value};

use crate::updater::{Phase, UpdateStatus, Updater};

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
    if before.phase == Phase::Ready {
        return ToolOutput::json(&json!({
            "note": "The update is already installed; it takes effect when the person clicks Restart to Update.",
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
                "Omega Star's update status: this version (current), the newest in the Homebrew tap (latest, available), how it was installed (source: cask, manual or unsupported), phase (idle, checking, installing, ready, restarting, failed), progress and step while installing, error/failedStep/warning, checkedAt, release notes and URL, the log file and the setup command. Updates run on macOS only, through Homebrew.",
                json!({}),
                &[],
                false,
            ),
            Tool::new(
                "omega_update_check",
                "Check the Homebrew tap for a newer Omega Star (brew update, then brew info). Returns the update status; available is true when there is something newer. Changes nothing on disk.",
                json!({}),
                &[],
                false,
            ),
            Tool::new(
                "omega_update_install",
                "Download and install the newer Omega Star through Homebrew (brew upgrade --cask omega-star, or switch a manual install to the cask). This never relaunches the app: when it finishes, phase is ready and Omega Star shows \"Restart to Update\"; restarting is the person's own click on that button in Omega Star, and there is no tool for it. Fails when updates aren't supported here or nothing newer is available. Can take several minutes.",
                json!({}),
                &[],
                true,
            ),
        ]
    }

    fn call<'a>(&'a self, name: &'a str, _args: Value, _caller: &'a Caller) -> Option<BoxFuture<'a, ToolOutput>> {
        let u = self.updater.clone();
        match name {
            "omega_update_status" => Some(Box::pin(async move { ToolOutput::json(&status_json(&u.status())) })),
            "omega_update_check" => Some(Box::pin(async move { ToolOutput::json(&status_json(&u.check().await)) })),
            "omega_update_install" => Some(Box::pin(install(u))),
            _ => None,
        }
    }
}
