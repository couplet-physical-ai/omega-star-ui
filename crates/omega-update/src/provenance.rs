//! Build provenance: the commit a copy of Omega Star was built from, and whether release.yml made
//! it (the `release` channel) or anything else did (`dev`: CI builds of a branch, local builds).
//!
//! Updates are decided by provenance, not by the version alone. CI builds of a branch carry
//! whatever version Cargo.toml has (0.1.0 for weeks, then 0.3.1 once a release bumped it), so a
//! build that is days ahead of the newest release could read as "older" and be replaced by that
//! release. So:
//!
//! * a `dev` build is never offered anything automatically: no checks on a schedule, no
//!   background downloads, no update pill. Settings › Updates says how it compares with the
//!   newest release and has an explicit "Install release anyway" behind a confirm;
//! * a `release` build is offered a release only when its version is newer *and* its commit isn't
//!   older than this build's ([`lineage`], [`may_offer`]). The same commit, or an older one, is
//!   never newer, whatever the version says.
//!
//! The app's build.rs stamps the build (`OMEGA_STAR_BUILD_*`, see [`BuildInfo::from_stamp`]).
//! A release says where it came from in its manifest (`commit`, `commit_time`) or with a marker
//! line in its notes ([`release_marker`]); before release.yml writes either, its publish date is
//! the fallback: a release published before this build's commit was made can't contain it.

use chrono::{DateTime, SecondsFormat, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::version::is_newer;

/// Who built this copy.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Channel {
    /// release.yml, from a `v*` tag: updates on.
    Release,
    /// Anything else (client.yml's CI builds, `tauri dev`, a local `tauri build`): updates off.
    #[default]
    Dev,
}

impl Channel {
    pub fn parse(s: &str) -> Option<Channel> {
        match s.trim().to_ascii_lowercase().as_str() {
            "release" => Some(Channel::Release),
            "dev" | "development" | "ci" => Some(Channel::Dev),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Channel::Release => "release",
            Channel::Dev => "dev",
        }
    }
}

/// What this copy was built from, as `omega_update_status` and Settings show it.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildInfo {
    pub channel: Channel,
    /// The full commit SHA (lowercase hex).
    pub sha: Option<String>,
    /// The commit's committer time (Unix seconds).
    pub commit_time: Option<i64>,
    /// The same time as RFC 3339.
    pub committed_at: Option<String>,
    pub branch: Option<String>,
    /// The CI run that built it (GitHub Actions' run id).
    pub run: Option<String>,
}

fn clean(s: Option<&str>) -> Option<String> {
    s.map(str::trim).filter(|s| !s.is_empty()).map(str::to_string)
}

/// A commit SHA (7 to 64 hex digits), lowercased; anything else is None.
pub fn hex_sha(s: Option<&str>) -> Option<String> {
    clean(s)
        .map(|s| s.to_ascii_lowercase())
        .filter(|s| (7..=64).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_hexdigit()))
}

/// Unix seconds, or an RFC 3339 date (what `git show --format=%ct` and `%cI` print).
pub fn parse_time(s: &str) -> Option<i64> {
    let s = s.trim();
    if let Ok(n) = s.parse::<i64>() {
        return (n > 0).then_some(n);
    }
    DateTime::parse_from_rfc3339(s).ok().map(|d| d.timestamp())
}

fn time_of(v: &Value) -> Option<i64> {
    match v {
        Value::Number(n) => n.as_i64().filter(|n| *n > 0),
        Value::String(s) => parse_time(s),
        _ => None,
    }
}

pub fn rfc3339(secs: i64) -> Option<String> {
    DateTime::<Utc>::from_timestamp(secs, 0).map(|d| d.to_rfc3339_opts(SecondsFormat::Secs, true))
}

impl BuildInfo {
    /// From what build.rs stamped (`option_env!`): each may be missing or empty. A channel that
    /// isn't `release` is `dev`.
    pub fn from_stamp(
        channel: Option<&str>,
        sha: Option<&str>,
        commit_time: Option<&str>,
        branch: Option<&str>,
        run: Option<&str>,
    ) -> BuildInfo {
        let commit_time = commit_time.and_then(parse_time);
        BuildInfo {
            channel: channel.and_then(Channel::parse).unwrap_or_default(),
            sha: hex_sha(sha),
            commit_time,
            committed_at: commit_time.and_then(rfc3339),
            branch: clean(branch),
            run: clean(run),
        }
    }

    /// `OMEGA_STAR_UPDATE_CHANNEL=release|dev` at launch overrides the stamped channel (to try
    /// the updater from a dev build, or to turn it off in a release).
    pub fn with_channel_override(mut self, env: Option<&str>) -> BuildInfo {
        if let Some(c) = env.and_then(Channel::parse) {
            self.channel = c;
        }
        self
    }

    pub fn short_sha(&self) -> Option<&str> {
        self.sha.as_deref().map(|s| &s[..s.len().min(7)])
    }

    /// "release abc1234 (2026-10-15T18:00:00Z, mvp, run 42)", for the log.
    pub fn describe(&self) -> String {
        let mut parts = vec![];
        if let Some(t) = &self.committed_at {
            parts.push(t.clone());
        }
        if let Some(b) = &self.branch {
            parts.push(b.clone());
        }
        if let Some(r) = &self.run {
            parts.push(format!("run {r}"));
        }
        let sha = self.short_sha().unwrap_or("unknown commit");
        if parts.is_empty() {
            format!("{} {sha}", self.channel.as_str())
        } else {
            format!("{} {sha} ({})", self.channel.as_str(), parts.join(", "))
        }
    }
}

/// Where a release came from, as far as it (or GitHub) says.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct ReleaseProvenance {
    /// The release tag's commit.
    pub sha: Option<String>,
    /// That commit's committer time (Unix seconds).
    pub commit_time: Option<i64>,
    /// When the release was published (RFC 3339): the fallback when the commit isn't known.
    pub pub_date: Option<String>,
}

/// The line release.yml can add to a release's notes (and so to the feed's `notes`, which every
/// server passes through): an HTML comment, so GitHub doesn't show it; the app strips it.
pub fn release_marker(sha: &str, commit_time: i64) -> String {
    format!("<!-- omega-star-build: sha={sha} committed={commit_time} -->")
}

const MARKER: &str = "omega-star-build:";

/// The notes without the provenance marker line(s), and what the marker said.
pub fn split_marker(notes: &str) -> (String, Option<String>, Option<i64>) {
    let mut sha = None;
    let mut time = None;
    let mut kept = vec![];
    for line in notes.lines() {
        let t = line.trim();
        let body = t.strip_prefix("<!--").and_then(|r| r.strip_suffix("-->")).map(str::trim);
        match body.and_then(|b| b.strip_prefix(MARKER)) {
            Some(fields) => {
                for kv in fields.split_whitespace() {
                    match kv.split_once('=') {
                        Some(("sha", v)) => sha = hex_sha(Some(v)).or(sha),
                        Some(("committed", v)) => time = parse_time(v).or(time),
                        _ => {}
                    }
                }
            }
            None => kept.push(line),
        }
    }
    (kept.join("\n").trim().to_string(), sha, time)
}

/// A release's provenance from its JSON (the feed's answer, or `GET /client/updates/latest`):
/// `commit` (or `sha`) and `commit_time` (Unix seconds or RFC 3339) when the manifest has them,
/// else the notes' marker, and `pub_date`. Also returns the notes without the marker.
pub fn read_release(v: &Value) -> (ReleaseProvenance, Option<String>) {
    let (notes, marker_sha, marker_time) = match v.get("notes").and_then(Value::as_str) {
        Some(n) => {
            let (n, s, t) = split_marker(n);
            (Some(n).filter(|n| !n.is_empty()), s, t)
        }
        None => (None, None, None),
    };
    let sha = hex_sha(v.get("commit").or_else(|| v.get("sha")).and_then(Value::as_str)).or(marker_sha);
    let commit_time = v.get("commit_time").and_then(time_of).or(marker_time);
    let pub_date = clean(v.get("pub_date").and_then(Value::as_str));
    (ReleaseProvenance { sha, commit_time, pub_date }, notes)
}

/// GitHub's compare status for `{build}...{release}`: where the release's commit sits relative
/// to this build's.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Ancestry {
    /// The release descends from this build ("ahead").
    Descendant,
    /// The release is an ancestor of this build ("behind").
    Ancestor,
    Identical,
    Diverged,
}

impl Ancestry {
    pub fn from_github(status: &str) -> Option<Ancestry> {
        match status.trim() {
            "ahead" => Some(Ancestry::Descendant),
            "behind" => Some(Ancestry::Ancestor),
            "identical" => Some(Ancestry::Identical),
            "diverged" => Some(Ancestry::Diverged),
            _ => None,
        }
    }
}

/// The newest release's commit relative to this build's.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Lineage {
    /// The release was made after this build's commit (or descends from it): a real update.
    Newer,
    /// The release is older than this build: this build is ahead of it.
    Older,
    /// The same commit.
    Same,
    /// Nothing to tell by (no commit or time on one side).
    Unknown,
}

fn same_sha(a: &str, b: &str) -> bool {
    let n = a.len().min(b.len());
    n >= 7 && a[..n].eq_ignore_ascii_case(&b[..n])
}

/// Where `release` sits relative to `build`: the same SHA; else the ancestry, when GitHub said;
/// else the two commit times; else, when the release's commit isn't known, its publish date (a
/// release published before this build's commit was made is older). A tie is unknown.
pub fn lineage(build: &BuildInfo, release: &ReleaseProvenance, ancestry: Option<Ancestry>) -> Lineage {
    if let (Some(a), Some(b)) = (&build.sha, &release.sha) {
        if same_sha(a, b) {
            return Lineage::Same;
        }
    }
    match ancestry {
        Some(Ancestry::Descendant) => return Lineage::Newer,
        Some(Ancestry::Ancestor) => return Lineage::Older,
        Some(Ancestry::Identical) => return Lineage::Same,
        Some(Ancestry::Diverged) | None => {}
    }
    let Some(built) = build.commit_time else { return Lineage::Unknown };
    if let Some(rel) = release.commit_time {
        return match rel.cmp(&built) {
            std::cmp::Ordering::Greater => Lineage::Newer,
            std::cmp::Ordering::Less => Lineage::Older,
            std::cmp::Ordering::Equal => Lineage::Unknown,
        };
    }
    match release.pub_date.as_deref().and_then(parse_time) {
        Some(published) if published <= built => Lineage::Older,
        _ => Lineage::Unknown,
    }
}

/// Whether `latest` may be offered to this build (the pill, a background download, Install).
/// `dev`: never, unless the person chose Install release anyway (`overridden`). `release`: a
/// newer version whose commit isn't older than (or the same as) this build's.
pub fn may_offer(build: &BuildInfo, latest: &str, current: &str, lineage: Lineage, overridden: bool) -> bool {
    if overridden {
        return true;
    }
    match build.channel {
        Channel::Dev => false,
        Channel::Release => is_newer(latest, current) && matches!(lineage, Lineage::Newer | Lineage::Unknown),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const BUILD_SHA: &str = "1111111111111111111111111111111111111111";
    const REL_SHA: &str = "2222222222222222222222222222222222222222";
    /// 2026-10-14T00:00:00Z
    const T: i64 = 1_791_936_000;

    fn build(channel: &str, sha: Option<&str>, time: Option<i64>) -> BuildInfo {
        let t = time.map(|t| t.to_string());
        BuildInfo::from_stamp(Some(channel), sha, t.as_deref(), Some("mvp"), Some("42"))
    }

    fn rel(sha: Option<&str>, time: Option<i64>, pub_date: Option<&str>) -> ReleaseProvenance {
        ReleaseProvenance { sha: sha.map(str::to_string), commit_time: time, pub_date: pub_date.map(str::to_string) }
    }

    #[test]
    fn stamps_parse_and_anything_but_release_is_dev() {
        let b = BuildInfo::from_stamp(Some("release"), Some(" ABCDEF1234567 "), Some("1791936000"), Some(""), None);
        assert_eq!(b.channel, Channel::Release);
        assert_eq!(b.sha.as_deref(), Some("abcdef1234567"));
        assert_eq!(b.short_sha(), Some("abcdef1"));
        assert_eq!(b.commit_time, Some(T));
        assert_eq!(b.committed_at.as_deref(), Some("2026-10-14T00:00:00Z"));
        assert_eq!((b.branch, b.run), (None, None));
        for c in [None, Some(""), Some("dev"), Some("ci"), Some("nightly")] {
            assert_eq!(BuildInfo::from_stamp(c, None, None, None, None).channel, Channel::Dev, "{c:?}");
        }
        // Not a SHA, not a time: unknown rather than wrong.
        let junk = BuildInfo::from_stamp(Some("release"), Some("main"), Some("yesterday"), None, None);
        assert_eq!((junk.sha, junk.commit_time), (None, None));
        assert_eq!(parse_time("2026-10-14T02:00:00+02:00"), Some(T));
        // The launch-time override.
        let d = build("release", None, None).with_channel_override(Some("dev"));
        assert_eq!(d.channel, Channel::Dev);
        assert_eq!(d.clone().with_channel_override(Some("bogus")).channel, Channel::Dev);
        assert_eq!(d.with_channel_override(Some("release")).channel, Channel::Release);
        assert_eq!(
            build("dev", Some(BUILD_SHA), Some(T)).describe(),
            "dev 1111111 (2026-10-14T00:00:00Z, mvp, run 42)"
        );
    }

    #[test]
    fn lineage_ahead_behind_equal_unknown() {
        let b = build("dev", Some(BUILD_SHA), Some(T));
        // Behind: the release's commit is later.
        assert_eq!(lineage(&b, &rel(Some(REL_SHA), Some(T + 60), None), None), Lineage::Newer);
        // Ahead: the release was cut from older code (the regression this guards against).
        assert_eq!(lineage(&b, &rel(Some(REL_SHA), Some(T - 86_400 * 3), None), None), Lineage::Older);
        // The same commit, whatever the times say; a short SHA matches its full form.
        assert_eq!(lineage(&b, &rel(Some(BUILD_SHA), Some(T + 999), None), None), Lineage::Same);
        assert_eq!(lineage(&b, &rel(Some("1111111"), None, None), None), Lineage::Same);
        // Different commits made in the same second: can't tell.
        assert_eq!(lineage(&b, &rel(Some(REL_SHA), Some(T), None), None), Lineage::Unknown);
        // Unknown provenance on either side.
        assert_eq!(lineage(&b, &rel(None, None, None), None), Lineage::Unknown);
        assert_eq!(lineage(&build("dev", None, None), &rel(Some(REL_SHA), Some(T), None), None), Lineage::Unknown);
    }

    #[test]
    fn ancestry_beats_the_clock() {
        let b = build("release", Some(BUILD_SHA), Some(T));
        // A release commit dated earlier (a rebase kept old dates) that GitHub says descends from us.
        let old_dated = rel(Some(REL_SHA), Some(T - 600), None);
        assert_eq!(lineage(&b, &old_dated, Some(Ancestry::Descendant)), Lineage::Newer);
        assert_eq!(lineage(&b, &rel(Some(REL_SHA), Some(T + 600), None), Some(Ancestry::Ancestor)), Lineage::Older);
        assert_eq!(lineage(&b, &old_dated, Some(Ancestry::Identical)), Lineage::Same);
        // Diverged: the times decide.
        assert_eq!(lineage(&b, &old_dated, Some(Ancestry::Diverged)), Lineage::Older);
        assert_eq!(Ancestry::from_github("ahead"), Some(Ancestry::Descendant));
        assert_eq!(Ancestry::from_github("behind"), Some(Ancestry::Ancestor));
        assert_eq!(Ancestry::from_github("nope"), None);
    }

    #[test]
    fn the_publish_date_is_the_fallback() {
        let b = build("dev", Some(BUILD_SHA), Some(T));
        // Published before this build's commit existed: it can't contain it.
        assert_eq!(lineage(&b, &rel(None, None, Some("2026-10-10T18:00:00Z")), None), Lineage::Older);
        assert_eq!(lineage(&b, &rel(None, None, Some("2026-10-14T00:00:00Z")), None), Lineage::Older);
        // Published after: it may or may not contain it.
        assert_eq!(lineage(&b, &rel(None, None, Some("2026-10-20T18:00:00Z")), None), Lineage::Unknown);
        // A commit time, when known, wins over the publish date.
        assert_eq!(lineage(&b, &rel(None, Some(T + 1), Some("2026-10-01T00:00:00Z")), None), Lineage::Newer);
    }

    #[test]
    fn dev_builds_are_never_offered_anything_on_their_own() {
        let dev = build("dev", Some(BUILD_SHA), Some(T));
        for l in [Lineage::Newer, Lineage::Older, Lineage::Same, Lineage::Unknown] {
            assert!(!may_offer(&dev, "0.3.0", "0.1.0", l, false), "{l:?}");
            assert!(may_offer(&dev, "0.3.0", "0.3.1", l, true), "Install release anyway: {l:?}");
        }
    }

    #[test]
    fn releases_need_a_newer_version_and_a_commit_that_isnt_older() {
        let r = build("release", Some(BUILD_SHA), Some(T));
        assert!(may_offer(&r, "0.3.1", "0.3.0", Lineage::Newer, false));
        assert!(may_offer(&r, "0.3.1", "0.3.0", Lineage::Unknown, false), "no provenance: the version decides");
        assert!(!may_offer(&r, "0.3.1", "0.3.0", Lineage::Older, false));
        assert!(!may_offer(&r, "0.3.1", "0.3.0", Lineage::Same, false));
        // Equal version, different commit: not newer.
        assert!(!may_offer(&r, "0.3.0", "0.3.0", Lineage::Newer, false));
        assert!(!may_offer(&r, "0.2.0", "0.3.0", Lineage::Newer, false));
    }

    #[test]
    fn release_json_and_the_notes_marker() {
        let marker = release_marker(REL_SHA, T);
        assert_eq!(marker, format!("<!-- omega-star-build: sha={REL_SHA} committed={T} -->"));
        let notes = format!("## What's Changed\n* Faster canvases\n\n{marker}\n");
        let (p, n) = read_release(&json!({"version": "0.3.0", "pub_date": "2026-10-20T18:00:00Z", "notes": notes}));
        assert_eq!(p, rel(Some(REL_SHA), Some(T), Some("2026-10-20T18:00:00Z")));
        assert_eq!(n.as_deref(), Some("## What's Changed\n* Faster canvases"));
        // Manifest fields win over the marker; RFC 3339 times work too.
        let (p, _) =
            read_release(&json!({"commit": BUILD_SHA, "commit_time": "2026-10-14T00:00:00Z", "notes": marker}));
        assert_eq!((p.sha.as_deref(), p.commit_time), (Some(BUILD_SHA), Some(T)));
        let (p, n) = read_release(&json!({"notes": marker}));
        assert_eq!((p.sha.as_deref(), n), (Some(REL_SHA), None));
        // Nothing at all.
        assert_eq!(read_release(&json!({"version": "0.3.0"})), (ReleaseProvenance::default(), None));
        // An ordinary HTML comment stays.
        assert_eq!(split_marker("a\n<!-- keep -->").0, "a\n<!-- keep -->");
    }
}
