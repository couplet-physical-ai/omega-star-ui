//! Omega Star's updates. The signed feed is the update path on every OS: Omegastar serves
//! tauri-plugin-updater's dynamic-server answer to signed-in callers ([`feed`]); Omega Star checks at
//! launch and on a schedule ([`Updater::check`]), downloads and verifies quietly
//! ([`Updater::stage`]), and installs and relaunches only when the person clicks "Relaunch to
//! Update" ([`Updater::restart`]). On macOS the private Homebrew tap is the fallback while nobody
//! is signed in to Omegastar (or in a build without the feed): brew checks, `brew upgrade` installs.
//!
//! Which builds get updates is decided by [`provenance`]: only release.yml's builds check, download
//! and show the pill, and only for a release whose commit isn't older than theirs; CI and local
//! builds (`dev`) never replace themselves unless the person clicks Install release anyway.
//!
//! [`feed`] is the feed's trait and the Settings › Updates helpers, [`brew`] finds and runs brew
//! from a GUI app, [`version`] compares versions, [`provenance`] says what a build and a release
//! were built from, [`updater`] is the state machine, and [`tools`]
//! offers it over MCP ([`UpdatesProvider`]).

pub mod brew;
pub mod feed;
#[cfg(test)]
mod feed_tests;
pub mod provenance;
pub mod tools;
pub mod updater;
pub mod version;

pub use brew::{BrewOutput, BrewRunner, CaskInfo, Source};
pub use feed::{Feed, FeedCheck, FeedFuture, LatestInfo, LatestRelease, Offer, Progress, ReleaseFile};
pub use provenance::{may_offer, Ancestry, BuildInfo, Channel, Lineage, ReleaseProvenance};
pub use tools::UpdatesProvider;
pub use updater::{
    due, relaunch_script, FailedStep, Outcome, Phase, Platform, Relaunch, UpdateStatus, Updater, UpdaterConfig, Via,
};
pub use version::{is_newer, Version};
