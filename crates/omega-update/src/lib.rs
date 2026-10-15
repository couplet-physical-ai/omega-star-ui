//! Omega Star's updates. On macOS the private Homebrew tap is the update path: Omega Star
//! asks brew what's newest ([`Updater::check`]), has brew download and install it
//! ([`Updater::install`]), and relaunches only when the person clicks "Restart to Update"
//! ([`Updater::restart`]). On Linux and Windows the package manager (deb/msi) updates it.
//!
//! [`brew`] finds and runs brew from a GUI app, [`version`] compares versions, [`updater`] is
//! the state machine, and [`tools`] offers it over MCP ([`UpdatesProvider`]).

pub mod brew;
pub mod tools;
pub mod updater;
pub mod version;

pub use brew::{BrewOutput, BrewRunner, CaskInfo, Source};
pub use tools::UpdatesProvider;
pub use updater::{due, relaunch_script, FailedStep, Outcome, Phase, Platform, UpdateStatus, Updater, UpdaterConfig};
pub use version::{is_newer, Version};
