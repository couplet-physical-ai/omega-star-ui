//! Homebrew, as Omega Star uses it: find `brew`, run it with an environment a GUI app can
//! trust (a GUI app gets neither the shell's PATH nor its tokens), read its JSON and progress.
//!
//! The cask downloads the dmg from a private GitHub release, so brew needs GitHub credentials:
//! `HOMEBREW_GITHUB_API_TOKEN` (or `gh auth token` with `gh` on the PATH we pass).

use std::collections::HashMap;
use std::ffi::OsStr;
use std::fmt;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::OnceLock;
use std::time::Duration;

use serde::{Serialize, Serializer};
use serde_json::Value;
use tokio::io::AsyncReadExt;
use tokio::process::{Child, Command};
use tokio::sync::mpsc;

use crate::version::Version;

pub const CASK: &str = "omega-star";
pub const TAP: &str = "exowatt-physicalai/omega-star";
pub const TAP_REPO: &str = "Exowatt-PhysicalAI/omega-star";
/// Existing installs may still be tied to the tap's former owner after the org rename.
pub const LEGACY_TAP: &str = "exowatt-exodyne/omega-star";
/// The cask's full token, which never resolves to another tap's cask.
pub const FULL_TOKEN: &str = "exowatt-physicalai/omega-star/omega-star";
pub const LEGACY_FULL_TOKEN: &str = "exowatt-exodyne/omega-star/omega-star";

/// The variables we forward so brew (and gh) can read the private release.
pub const TOKEN_VARS: [&str; 3] = ["HOMEBREW_GITHUB_API_TOKEN", "GITHUB_TOKEN", "GH_TOKEN"];

/// Taken from the process as they are (never the shell's PATH).
const PASSTHROUGH_VARS: [&str; 14] = [
    "HOME",
    "USER",
    "LOGNAME",
    "TMPDIR",
    "LANG",
    "SHELL",
    "http_proxy",
    "https_proxy",
    "all_proxy",
    "no_proxy",
    "HTTP_PROXY",
    "HTTPS_PROXY",
    "ALL_PROXY",
    "NO_PROXY",
];

const SYSTEM_PATH: [&str; 4] = ["/usr/bin", "/bin", "/usr/sbin", "/sbin"];

/// What to run in a terminal to switch to (or set up) the cask. `--force` because a
/// manually installed "/Applications/Omega Star.app" otherwise makes `brew install` refuse.
pub fn setup_command() -> String {
    format!("brew tap {TAP_REPO} && brew install --cask --force {FULL_TOKEN}")
}

/// Where brew lives on Apple silicon and on Intel Macs.
pub fn default_brew_candidates() -> Vec<PathBuf> {
    vec![PathBuf::from("/opt/homebrew/bin/brew"), PathBuf::from("/usr/local/bin/brew")]
}

/// The first executable of `candidates`, else `brew` on `path_var` (a PATH value).
pub fn find_brew(candidates: &[PathBuf], path_var: Option<&OsStr>) -> Option<PathBuf> {
    if let Some(c) = candidates.iter().find(|c| is_executable(c)) {
        return Some(c.clone());
    }
    find_on_path("brew", path_var)
}

/// `name` in one of the directories of a PATH value.
pub fn find_on_path(name: &str, path_var: Option<&OsStr>) -> Option<PathBuf> {
    std::env::split_paths(path_var?).map(|d| d.join(name)).find(|p| is_executable(p))
}

/// A regular file we may run.
pub fn is_executable(p: &Path) -> bool {
    let Ok(m) = std::fs::metadata(p) else { return false };
    if !m.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        m.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        true
    }
}

/// brew's prefix: `/opt/homebrew` for `/opt/homebrew/bin/brew`.
pub fn brew_prefix(brew: &Path) -> Option<PathBuf> {
    brew.parent()?.parent().map(Path::to_path_buf)
}

/// The newest `<prefix>/Caskroom/omega-star/<version>` (without the comma part), if any.
pub fn caskroom_version(prefix: &Path) -> Option<String> {
    let dir = std::fs::read_dir(prefix.join("Caskroom").join(CASK)).ok()?;
    dir.filter_map(Result::ok)
        .filter(|e| e.path().is_dir())
        .filter_map(|e| e.file_name().to_str().map(str::to_string))
        .filter(|n| !n.starts_with('.'))
        .filter_map(|n| Version::parse(&n).map(|v| (v, n)))
        .max_by(|a, b| a.0.cmp(&b.0))
        .map(|(_, n)| strip_comma(&n))
}

/// Whether the tap's checkout is there. Intel Macs keep the repository at `/usr/local/Homebrew`.
fn tap_dir_exists_for(prefix: &Path, tap: &str) -> bool {
    let owner = tap.split('/').next().expect("tap owner");
    let rel = Path::new("Library/Taps").join(owner).join("homebrew-omega-star");
    [prefix.join(&rel), prefix.join("Homebrew").join(rel)].iter().any(|p| p.is_dir())
}

pub fn tap_dir_exists(prefix: &Path) -> bool {
    tap_dir_exists_for(prefix, TAP) || tap_dir_exists_for(prefix, LEGACY_TAP)
}

fn strip_comma(s: &str) -> String {
    s.split(',').next().unwrap_or("").trim().to_string()
}

// ---- The environment for a GUI app ----

/// The PATH and token variables of the person's login shell (macOS only; empty elsewhere or
/// when the shell doesn't answer within 5 s). Read once per process.
pub fn login_shell_env() -> &'static HashMap<String, String> {
    static ENV: OnceLock<HashMap<String, String>> = OnceLock::new();
    ENV.get_or_init(|| {
        if cfg!(target_os = "macos") {
            read_login_shell_env(Duration::from_secs(5))
        } else {
            HashMap::new()
        }
    })
}

const ENV_MARKER: &str = "__OMEGA_UPDATE_ENV__";

fn read_login_shell_env(timeout: Duration) -> HashMap<String, String> {
    use std::io::Read;
    let shell = std::env::var("SHELL").ok().filter(|s| !s.is_empty()).unwrap_or_else(|| "/bin/zsh".into());
    let script = format!("echo {ENV_MARKER}; /usr/bin/env");
    let spawned = std::process::Command::new(&shell)
        .args(["-ilc", &script])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn();
    let Ok(mut child) = spawned else { return HashMap::new() };
    let Some(mut out) = child.stdout.take() else { return HashMap::new() };
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = out.read_to_end(&mut buf);
        let _ = tx.send(buf);
    });
    match rx.recv_timeout(timeout) {
        Ok(buf) => {
            let _ = child.wait();
            parse_shell_env(&String::from_utf8_lossy(&buf))
        }
        Err(_) => {
            tracing::warn!("omega-update: {shell} -ilc didn't answer in {timeout:?}; using the default PATH");
            let _ = child.kill();
            let _ = child.wait();
            HashMap::new()
        }
    }
}

/// The PATH and token lines of `env` output printed after our marker line (rc files may
/// print their own noise before it). Empty values are dropped.
pub fn parse_shell_env(out: &str) -> HashMap<String, String> {
    let after = match out.find(ENV_MARKER) {
        Some(i) => &out[i + ENV_MARKER.len()..],
        None => return HashMap::new(),
    };
    let wanted = |k: &str| k == "PATH" || TOKEN_VARS.contains(&k);
    after
        .lines()
        .filter_map(|l| l.split_once('='))
        .filter(|(k, v)| wanted(k) && !v.is_empty())
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect()
}

/// The environment brew runs with from a GUI app: brew's bin dir, the login shell's PATH and
/// the system dirs; no auto-update, analytics, hints, colour or prompts; and the GitHub
/// tokens from the process (`process`) or else the login shell (`login`).
pub fn gui_env(
    brew: &Path,
    process: impl Fn(&str) -> Option<String>,
    login: &HashMap<String, String>,
) -> Vec<(String, String)> {
    let mut dirs: Vec<String> = Vec::new();
    let mut add = |d: &str| {
        if !d.is_empty() && !dirs.iter().any(|x| x == d) {
            dirs.push(d.to_string());
        }
    };
    if let Some(bin) = brew.parent().and_then(Path::to_str) {
        add(bin);
    }
    if let Some(p) = login.get("PATH") {
        p.split(':').for_each(&mut add);
    }
    SYSTEM_PATH.iter().for_each(|d| add(d));
    let mut env = vec![("PATH".to_string(), dirs.join(":"))];
    for (k, v) in [
        ("HOMEBREW_NO_AUTO_UPDATE", "1"),
        ("HOMEBREW_NO_ANALYTICS", "1"),
        ("HOMEBREW_NO_ENV_HINTS", "1"),
        ("HOMEBREW_NO_COLOR", "1"),
        ("NONINTERACTIVE", "1"),
        ("GIT_TERMINAL_PROMPT", "0"),
    ] {
        env.push((k.into(), v.into()));
    }
    for k in TOKEN_VARS {
        let v = process(k).filter(|v| !v.is_empty()).or_else(|| login.get(k).cloned());
        if let Some(v) = v {
            env.push((k.to_string(), v));
        }
    }
    env
}

// ---- Running brew ----

/// Runs `brew` (or `gh`) with exactly `env` plus a few variables from the process. Tests
/// point `brew` at a fake shell script.
#[derive(Clone)]
pub struct BrewRunner {
    pub brew: PathBuf,
    pub env: Vec<(String, String)>,
}

impl fmt::Debug for BrewRunner {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let env: Vec<String> = self
            .env
            .iter()
            .map(|(k, v)| if TOKEN_VARS.contains(&k.as_str()) { format!("{k}=…") } else { format!("{k}={v}") })
            .collect();
        f.debug_struct("BrewRunner").field("brew", &self.brew).field("env", &env).finish()
    }
}

/// How a brew run ended.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct BrewOutput {
    /// The exit code (None when killed by a signal).
    pub code: Option<i32>,
    pub stdout: String,
    pub stderr: String,
}

impl BrewOutput {
    pub fn success(&self) -> bool {
        self.code == Some(0)
    }

    /// A short reason for a failure: brew's last `Error: …` line, else the last thing it said
    /// on stderr, else the exit code.
    pub fn reason(&self) -> String {
        let (err, out) = (split_lines(&self.stderr), split_lines(&self.stdout));
        let error = err.iter().rev().chain(out.iter().rev()).find(|l| l.starts_with("Error:"));
        let last = err.iter().rev().find(|l| !l.is_empty() && progress_of(l).is_none());
        match error.or(last) {
            Some(l) => shorten(l, 200),
            None => match self.code {
                Some(c) => format!("exited with status {c}"),
                None => "killed by a signal".into(),
            },
        }
    }
}

fn split_lines(s: &str) -> Vec<&str> {
    s.split(['\n', '\r']).map(str::trim).collect()
}

impl BrewRunner {
    /// A runner for a GUI app (see [`gui_env`]); reads the login shell once (up to 5 s).
    pub fn for_gui(brew: PathBuf) -> BrewRunner {
        let env = gui_env(&brew, |k| std::env::var(k).ok(), login_shell_env());
        BrewRunner { brew, env }
    }

    /// The PATH we run with.
    pub fn path_var(&self) -> Option<&str> {
        self.env.iter().find(|(k, _)| k == "PATH").map(|(_, v)| v.as_str())
    }

    /// Which token variables we forward (names only).
    pub fn token_names(&self) -> Vec<&str> {
        self.env.iter().map(|(k, _)| k.as_str()).filter(|k| TOKEN_VARS.contains(k)).collect()
    }

    /// A program next to brew, else on our PATH (`gh` for release notes).
    pub fn find_program(&self, name: &str) -> Option<PathBuf> {
        let near = self.brew.parent().map(|d| d.join(name)).filter(|p| is_executable(p));
        near.or_else(|| find_on_path(name, self.path_var().map(OsStr::new)))
    }

    pub fn prefix(&self) -> Option<PathBuf> {
        brew_prefix(&self.brew)
    }

    /// `brew <args>`, all output at the end. The child is killed on timeout.
    pub async fn run(&self, args: &[&str], timeout: Duration) -> Result<BrewOutput, String> {
        self.exec(&self.brew, args, timeout, &mut |_| {}).await
    }

    /// `brew <args>`, calling `on_line` for every line of stdout and stderr as it comes
    /// (split on `\n` and `\r`, so curl's progress arrives as it redraws).
    pub async fn stream(
        &self,
        args: &[&str],
        timeout: Duration,
        mut on_line: impl FnMut(&str) + Send,
    ) -> Result<BrewOutput, String> {
        self.exec(&self.brew, args, timeout, &mut on_line).await
    }

    /// Another program (gh) with the same environment.
    pub async fn run_program(&self, program: &Path, args: &[&str], timeout: Duration) -> Result<BrewOutput, String> {
        self.exec(program, args, timeout, &mut |_| {}).await
    }

    fn command(&self, program: &Path, args: &[&str]) -> Command {
        let mut c = Command::new(program);
        c.args(args).env_clear();
        for k in PASSTHROUGH_VARS {
            if let Some(v) = std::env::var_os(k) {
                c.env(k, v);
            }
        }
        for (k, v) in &self.env {
            c.env(k, v);
        }
        c.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
        #[cfg(unix)]
        c.process_group(0);
        c
    }

    /// Spawns, retrying "text file busy" (a script just written while another thread forked).
    async fn spawn(&self, program: &Path, args: &[&str]) -> std::io::Result<Child> {
        const ETXTBSY: i32 = 26;
        let mut tries = 0;
        loop {
            match self.command(program, args).spawn() {
                Err(e) if e.raw_os_error() == Some(ETXTBSY) && tries < 20 => {
                    tries += 1;
                    tokio::time::sleep(Duration::from_millis(25)).await;
                }
                res => return res,
            }
        }
    }

    async fn exec(
        &self,
        program: &Path,
        args: &[&str],
        timeout: Duration,
        on_line: &mut (dyn FnMut(&str) + Send),
    ) -> Result<BrewOutput, String> {
        let name = program.file_name().and_then(OsStr::to_str).unwrap_or("brew");
        let shown = format!("{name} {}", args.join(" "));
        let mut child = self.spawn(program, args).await.map_err(|e| format!("couldn't run {shown}: {e}"))?;
        let (tx, mut rx) = mpsc::unbounded_channel::<(usize, Vec<u8>)>();
        let readers = [
            child.stdout.take().map(|r| tokio::spawn(pump(r, 0, tx.clone()))),
            child.stderr.take().map(|r| tokio::spawn(pump(r, 1, tx.clone()))),
        ];
        drop(tx);
        let mut all = [Vec::new(), Vec::new()];
        let mut pending = [Vec::new(), Vec::new()];
        let work = async {
            while let Some((which, chunk)) = rx.recv().await {
                all[which].extend_from_slice(&chunk);
                pending[which].extend_from_slice(&chunk);
                take_lines(&mut pending[which], false, on_line);
            }
            for p in pending.iter_mut() {
                take_lines(p, true, on_line);
            }
            child.wait().await
        };
        let res = tokio::time::timeout(timeout, work).await;
        for r in readers.into_iter().flatten() {
            r.abort();
        }
        let status = match res {
            Ok(Ok(st)) => st,
            Ok(Err(e)) => return Err(format!("{shown}: {e}")),
            Err(_) => {
                kill_tree(&mut child);
                return Err(format!("{shown} timed out after {}", human(timeout)));
            }
        };
        let [out, err] = all;
        Ok(BrewOutput {
            code: status.code(),
            stdout: String::from_utf8_lossy(&out).into_owned(),
            stderr: String::from_utf8_lossy(&err).into_owned(),
        })
    }
}

async fn pump(mut r: impl tokio::io::AsyncRead + Unpin, which: usize, tx: mpsc::UnboundedSender<(usize, Vec<u8>)>) {
    let mut buf = vec![0u8; 8192];
    loop {
        match r.read(&mut buf).await {
            Ok(0) | Err(_) => return,
            Ok(n) => {
                if tx.send((which, buf[..n].to_vec())).is_err() {
                    return;
                }
            }
        }
    }
}

/// Hands every complete line in `buf` (ended by `\n` or `\r`) to `on_line`; with `all`, the
/// unterminated rest too.
fn take_lines(buf: &mut Vec<u8>, all: bool, on_line: &mut (dyn FnMut(&str) + Send)) {
    let mut start = 0;
    for i in 0..buf.len() {
        if buf[i] == b'\n' || buf[i] == b'\r' {
            emit_line(&buf[start..i], on_line);
            start = i + 1;
        }
    }
    if all {
        emit_line(&buf[start..], on_line);
        start = buf.len();
    }
    buf.drain(..start);
}

fn emit_line(bytes: &[u8], on_line: &mut (dyn FnMut(&str) + Send)) {
    let s = String::from_utf8_lossy(bytes);
    let s = s.trim_end();
    if !s.trim().is_empty() {
        on_line(s);
    }
}

/// Kills the child and everything it started (it leads its own process group).
fn kill_tree(child: &mut Child) {
    #[cfg(unix)]
    if let Some(pid) = child.id() {
        let group = format!("-{pid}");
        let _ = std::process::Command::new("/bin/kill")
            .args(["-s", "KILL", "--", &group])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
    let _ = child.start_kill();
}

fn human(d: Duration) -> String {
    let s = d.as_secs();
    match s {
        0 => format!("{} ms", d.as_millis()),
        s if s % 60 == 0 && s >= 60 => format!("{} min", s / 60),
        s => format!("{s} s"),
    }
}

/// `s` cut to `max` characters, with an ellipsis when cut.
pub fn shorten(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        return s.to_string();
    }
    let cut: String = s.chars().take(max.saturating_sub(1)).collect();
    format!("{}…", cut.trim_end())
}

// ---- What brew says ----

/// The cask, from `brew info --json=v2 --cask <token>`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CaskInfo {
    pub token: String,
    pub full_token: String,
    pub tap: Option<String>,
    /// The tap's version (the comma part stripped).
    pub version: String,
    /// The installed version, if brew installed it.
    pub installed: Option<String>,
    pub outdated: bool,
    pub homepage: Option<String>,
    pub url: Option<String>,
    pub desc: Option<String>,
}

pub fn parse_info(json: &str) -> Result<CaskInfo, String> {
    let v: Value = serde_json::from_str(json).map_err(|e| format!("brew info didn't print JSON: {e}"))?;
    let c = v.get("casks").and_then(Value::as_array).and_then(|a| a.first()).ok_or("brew info printed no cask")?;
    let s = |k: &str| c.get(k).and_then(Value::as_str).map(str::to_string);
    let token = s("token").ok_or("the cask has no token")?;
    let version = s("version").map(|v| strip_comma(&v)).filter(|v| !v.is_empty()).ok_or("the cask has no version")?;
    Ok(CaskInfo {
        full_token: s("full_token").unwrap_or_else(|| token.clone()),
        token,
        tap: s("tap"),
        version,
        installed: s("installed").map(|v| strip_comma(&v)).filter(|v| !v.is_empty()),
        outdated: c.get("outdated").and_then(Value::as_bool).unwrap_or(false),
        homepage: s("homepage"),
        url: s("url"),
        desc: s("desc"),
    })
}

/// The version in `brew list --cask --versions omega-star` ("omega-star 0.1.0" → "0.1.0").
/// With several versions listed, the last one.
pub fn parse_list_versions(stdout: &str) -> Option<String> {
    stdout.lines().find_map(|l| {
        let mut words = l.split_whitespace();
        let name = words.next()?;
        if name != CASK && name != FULL_TOKEN && name != LEGACY_FULL_TOKEN {
            return None;
        }
        words.last().map(strip_comma).filter(|v| !v.is_empty())
    })
}

/// Whether `brew tap` output lists our tap.
pub fn parse_tap_list(stdout: &str) -> bool {
    stdout.lines().any(|l| [TAP, LEGACY_TAP].iter().any(|tap| l.trim().eq_ignore_ascii_case(tap)))
}

/// 0..1 from the last `NN.N%` on a line (curl's progress bar).
pub fn progress_of(line: &str) -> Option<f64> {
    let b = line.as_bytes();
    let mut end = b.len();
    while let Some(i) = line[..end].rfind('%') {
        let start = b[..i].iter().rposition(|c| !(c.is_ascii_digit() || *c == b'.')).map_or(0, |p| p + 1);
        let num = &line[start..i];
        let leads_with_digit = num.bytes().next().is_some_and(|c| c.is_ascii_digit());
        if let Ok(v) = num.parse::<f64>() {
            if leads_with_digit && (0.0..=100.0).contains(&v) {
                return Some(v / 100.0);
            }
        }
        end = i;
    }
    None
}

/// A short step for a `==> ` line: "Downloading…", "Installing…", "Moving the app…",
/// "Cleaning up…", else the line's text (up to 60 characters).
pub fn step_of(line: &str) -> Option<String> {
    let t = line.trim().strip_prefix("==>")?.trim();
    if t.is_empty() {
        return None;
    }
    let starts = |words: &[&str]| words.iter().any(|w| t.starts_with(w));
    let step = if starts(&["Downloading", "Fetching"]) {
        "Downloading…".to_string()
    } else if starts(&["Installing"]) {
        "Installing…".to_string()
    } else if starts(&["Moving"]) {
        "Moving the app…".to_string()
    } else if starts(&["Purging", "Removing", "Uninstalling", "Cleaning"]) {
        "Cleaning up…".to_string()
    } else {
        shorten(t, 60)
    };
    Some(step)
}

// ---- How this copy was installed ----

/// How Omega Star got onto this Mac. Serialised as "cask", "manual" or "unsupported".
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Source {
    /// Through the cask; `version` is what brew installed.
    Cask { version: String },
    /// By hand (a dmg) or brew isn't there.
    Manual,
    /// Not macOS: the package manager (deb/msi) updates it.
    Unsupported,
}

impl Source {
    pub fn as_str(&self) -> &'static str {
        match self {
            Source::Cask { .. } => "cask",
            Source::Manual => "manual",
            Source::Unsupported => "unsupported",
        }
    }
}

impl Serialize for Source {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(self.as_str())
    }
}

impl BrewRunner {
    /// The cask version brew installed: `brew list --cask --versions omega-star`, else the
    /// Caskroom next to brew.
    pub async fn installed_version(&self) -> Option<String> {
        let listed = match self.run(&["list", "--cask", "--versions", CASK], Duration::from_secs(60)).await {
            Ok(out) if out.success() => parse_list_versions(&out.stdout),
            _ => None,
        };
        listed.or_else(|| self.prefix().and_then(|p| caskroom_version(&p)))
    }

    pub async fn source(&self) -> Source {
        match self.installed_version().await {
            Some(version) => Source::Cask { version },
            None => Source::Manual,
        }
    }

    /// The current or legacy tap's checkout exists, or `brew tap` lists either one.
    pub async fn tapped(&self) -> bool {
        if self.prefix().is_some_and(|p| tap_dir_exists(&p)) {
            return true;
        }
        match self.run(&["tap"], Duration::from_secs(60)).await {
            Ok(out) => out.success() && parse_tap_list(&out.stdout),
            Err(_) => false,
        }
    }

    /// Whether the new-owner tap is available (the old tap is accepted for detection only).
    pub async fn current_tap_present(&self) -> bool {
        if self.prefix().is_some_and(|p| tap_dir_exists_for(&p, TAP)) {
            return true;
        }
        match self.run(&["tap"], Duration::from_secs(60)).await {
            Ok(out) => out.success() && out.stdout.lines().any(|l| l.trim().eq_ignore_ascii_case(TAP)),
            Err(_) => false,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const INSTALLED: &str = include_str!("../tests/fixtures/info_installed.json");
    const NOT_INSTALLED: &str = include_str!("../tests/fixtures/info_not_installed.json");

    #[test]
    fn setup_command_taps_and_forces() {
        assert_eq!(setup_command(), "brew tap Exowatt-PhysicalAI/omega-star && brew install --cask --force exowatt-physicalai/omega-star/omega-star");
    }

    #[test]
    fn parses_an_installed_cask() {
        let c = parse_info(INSTALLED).unwrap();
        assert_eq!(c.token, "omega-star");
        assert_eq!(c.full_token, "exowatt-exodyne/omega-star/omega-star");
        assert_eq!(c.tap.as_deref(), Some("exowatt-exodyne/omega-star"));
        assert_eq!(c.version, "0.2.0");
        assert_eq!(c.installed.as_deref(), Some("0.1.0"));
        assert!(c.outdated);
        assert_eq!(c.homepage.as_deref(), Some("https://github.com/Exowatt-ExoDyne/omega-star"));
        assert!(c.url.as_deref().unwrap().ends_with("Omega.Star_0.2.0_aarch64.dmg"));
        assert!(c.desc.is_some());
    }

    #[test]
    fn parses_a_cask_that_isnt_installed() {
        let c = parse_info(NOT_INSTALLED).unwrap();
        assert_eq!(c.version, "0.2.0");
        assert_eq!(c.installed, None);
        assert!(!c.outdated);
    }

    #[test]
    fn info_errors_are_plain() {
        assert!(parse_info("not json").unwrap_err().contains("JSON"));
        assert_eq!(parse_info(r#"{"formulae":[],"casks":[]}"#).unwrap_err(), "brew info printed no cask");
        let comma = r#"{"casks":[{"token":"omega-star","version":"0.3.0,456","installed":"0.2.0,123"}]}"#;
        let c = parse_info(comma).unwrap();
        assert_eq!((c.version.as_str(), c.installed.as_deref()), ("0.3.0", Some("0.2.0")));
        assert_eq!(c.full_token, "omega-star");
    }

    #[test]
    fn list_versions() {
        assert_eq!(parse_list_versions("omega-star 0.1.0\n").as_deref(), Some("0.1.0"));
        assert_eq!(parse_list_versions("omega-star 0.1.0 0.2.0").as_deref(), Some("0.2.0"));
        assert_eq!(parse_list_versions("omega-star 0.2.0,77").as_deref(), Some("0.2.0"));
        assert_eq!(parse_list_versions("exowatt-exodyne/omega-star/omega-star 0.1.0").as_deref(), Some("0.1.0"));
        assert_eq!(parse_list_versions(""), None);
        assert_eq!(parse_list_versions("omega-star\n"), None);
        assert_eq!(parse_list_versions("omega-starter 1.0.0"), None);
    }

    #[test]
    fn tap_list() {
        assert!(parse_tap_list("homebrew/cask\nexowatt-physicalai/omega-star\n"));
        assert!(parse_tap_list("Exowatt-ExoDyne/omega-star"));
        assert!(parse_tap_list("exowatt-physicalai/omega-star"));
        assert!(!parse_tap_list("homebrew/core\nexowatt-exodyne/other\n"));
    }

    #[test]
    fn progress_from_curl_lines() {
        assert_eq!(progress_of("######### 42.3%"), Some(0.423));
        assert_eq!(progress_of("##O#- #   100.0%"), Some(1.0));
        assert_eq!(progress_of("  7%"), Some(0.07));
        assert_eq!(progress_of("12.0% then 55.5%"), Some(0.555));
        assert_eq!(progress_of("==> Downloading https://x/y.dmg"), None);
        assert_eq!(progress_of("at 250% speed"), None);
        assert_eq!(progress_of("%"), None);
        assert_eq!(progress_of(".%"), None);
    }

    #[test]
    fn steps_from_brew_lines() {
        let s = |l: &str| step_of(l);
        assert_eq!(s("==> Downloading https://github.com/x.dmg").as_deref(), Some("Downloading…"));
        assert_eq!(s("==> Fetching downloads for: omega-star").as_deref(), Some("Downloading…"));
        assert_eq!(s("==> Installing Cask omega-star").as_deref(), Some("Installing…"));
        assert_eq!(
            s("==> Moving App 'Omega Star.app' to '/Applications/Omega Star.app'").as_deref(),
            Some("Moving the app…")
        );
        assert_eq!(s("==> Purging files for version 0.1.0 of Cask omega-star").as_deref(), Some("Cleaning up…"));
        assert_eq!(s("==> Upgrading 1 outdated package:").as_deref(), Some("Upgrading 1 outdated package:"));
        let long = format!("==> {}", "x".repeat(100));
        let step = s(&long).unwrap();
        assert_eq!(step.chars().count(), 60);
        assert!(step.ends_with('…'));
        assert_eq!(s("🍺  omega-star was successfully upgraded!"), None);
        assert_eq!(s("==>   "), None);
    }

    #[test]
    fn source_serialises_as_a_word() {
        let v = serde_json::to_value([Source::Cask { version: "0.1.0".into() }, Source::Manual, Source::Unsupported])
            .unwrap();
        assert_eq!(v, serde_json::json!(["cask", "manual", "unsupported"]));
    }

    #[test]
    fn reason_prefers_brews_error_line() {
        let out = BrewOutput {
            code: Some(1),
            stdout: "==> Downloading https://x\n".into(),
            stderr: "curl: (22) 404\nError: Download failed on Cask 'omega-star'\n######## 12.0%\n".into(),
        };
        assert_eq!(out.reason(), "Error: Download failed on Cask 'omega-star'");
        let out = BrewOutput { code: Some(1), stdout: String::new(), stderr: "fatal: no\n## 3.0%\n".into() };
        assert_eq!(out.reason(), "fatal: no");
        let out = BrewOutput { code: Some(2), ..Default::default() };
        assert_eq!(out.reason(), "exited with status 2");
    }

    #[test]
    fn shell_env_after_the_marker() {
        let out = "Welcome!\nPATH=/noise\n__OMEGA_UPDATE_ENV__\nPATH=/opt/homebrew/bin:/usr/bin\nGH_TOKEN=gho_x\nGITHUB_TOKEN=\nOTHER=1\n";
        let env = parse_shell_env(out);
        assert_eq!(env.get("PATH").map(String::as_str), Some("/opt/homebrew/bin:/usr/bin"));
        assert_eq!(env.get("GH_TOKEN").map(String::as_str), Some("gho_x"));
        assert!(!env.contains_key("GITHUB_TOKEN"));
        assert!(!env.contains_key("OTHER"));
        assert!(parse_shell_env("PATH=/x\n").is_empty());
    }

    #[test]
    fn gui_env_builds_path_and_forwards_tokens() {
        let login: HashMap<String, String> = [
            ("PATH".to_string(), "/opt/homebrew/bin:/Users/me/bin:/usr/bin".to_string()),
            ("GH_TOKEN".to_string(), "from-shell".to_string()),
            ("GITHUB_TOKEN".to_string(), "shell-github".to_string()),
        ]
        .into();
        let process = |k: &str| match k {
            "HOMEBREW_GITHUB_API_TOKEN" => Some("from-process".to_string()),
            "GITHUB_TOKEN" => Some(String::new()),
            _ => None,
        };
        let env = gui_env(Path::new("/opt/homebrew/bin/brew"), process, &login);
        let get = |k: &str| env.iter().find(|(x, _)| x == k).map(|(_, v)| v.as_str());
        assert_eq!(get("PATH"), Some("/opt/homebrew/bin:/Users/me/bin:/usr/bin:/bin:/usr/sbin:/sbin"));
        for k in ["HOMEBREW_NO_AUTO_UPDATE", "HOMEBREW_NO_ANALYTICS", "HOMEBREW_NO_ENV_HINTS", "HOMEBREW_NO_COLOR"] {
            assert_eq!(get(k), Some("1"), "{k}");
        }
        assert_eq!(get("NONINTERACTIVE"), Some("1"));
        assert_eq!(get("HOMEBREW_GITHUB_API_TOKEN"), Some("from-process"));
        assert_eq!(get("GITHUB_TOKEN"), Some("shell-github"));
        assert_eq!(get("GH_TOKEN"), Some("from-shell"));

        let bare = gui_env(Path::new("/usr/local/bin/brew"), |_| None, &HashMap::new());
        assert_eq!(bare[0].1, "/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin");
        assert!(!bare.iter().any(|(k, _)| TOKEN_VARS.contains(&k.as_str())));
    }

    #[test]
    fn debug_never_shows_tokens() {
        let r = BrewRunner {
            brew: "/opt/homebrew/bin/brew".into(),
            env: vec![("GH_TOKEN".into(), "secret-value".into()), ("PATH".into(), "/usr/bin".into())],
        };
        let d = format!("{r:?}");
        assert!(!d.contains("secret-value"), "{d}");
        assert!(d.contains("GH_TOKEN=…") && d.contains("PATH=/usr/bin"));
        assert_eq!(r.token_names(), vec!["GH_TOKEN"]);
    }

    #[test]
    fn lines_split_on_newline_and_carriage_return() {
        let mut seen = Vec::new();
        let mut buf = b"==> Downloading x\n#### 10.0%\r######## 20.0%\rtail".to_vec();
        take_lines(&mut buf, false, &mut |l: &str| seen.push(l.to_string()));
        assert_eq!(seen, ["==> Downloading x", "#### 10.0%", "######## 20.0%"]);
        assert_eq!(buf, b"tail");
        take_lines(&mut buf, true, &mut |l: &str| seen.push(l.to_string()));
        assert_eq!(seen.last().map(String::as_str), Some("tail"));
        assert!(buf.is_empty());
    }

    #[cfg(unix)]
    mod unix {
        use super::super::*;
        use std::os::unix::fs::PermissionsExt;

        fn script(dir: &Path, name: &str, body: &str) -> PathBuf {
            let p = dir.join(name);
            std::fs::write(&p, format!("#!/bin/sh\n{body}\n")).unwrap();
            std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o755)).unwrap();
            p
        }

        #[test]
        fn find_brew_in_candidates_then_path() {
            let t = tempfile::tempdir().unwrap();
            let a = t.path().join("a");
            let b = t.path().join("b");
            std::fs::create_dir_all(&a).unwrap();
            std::fs::create_dir_all(&b).unwrap();
            let not_exec = a.join("brew");
            std::fs::write(&not_exec, "").unwrap();
            let fake = script(&b, "brew", "exit 0");
            let missing = t.path().join("nope/brew");

            assert_eq!(find_brew(&[missing.clone(), not_exec.clone(), fake.clone()], None), Some(fake.clone()));
            let path = std::env::join_paths([a.clone(), b.clone()]).unwrap();
            assert_eq!(find_brew(std::slice::from_ref(&missing), Some(&path)), Some(fake.clone()));
            let only_a = std::env::join_paths([a]).unwrap();
            assert_eq!(find_brew(&[missing], Some(&only_a)), None);
        }

        #[test]
        fn caskroom_and_tap_dirs() {
            let t = tempfile::tempdir().unwrap();
            let brew = t.path().join("bin/brew");
            let prefix = brew_prefix(&brew).unwrap();
            assert_eq!(prefix, t.path());
            assert_eq!(caskroom_version(&prefix), None);
            for v in ["0.1.0", "0.10.0,5", "0.9.0", ".metadata"] {
                std::fs::create_dir_all(prefix.join("Caskroom/omega-star").join(v)).unwrap();
            }
            assert_eq!(caskroom_version(&prefix).as_deref(), Some("0.10.0"));
            assert!(!tap_dir_exists(&prefix));
            std::fs::create_dir_all(prefix.join("Homebrew/Library/Taps/exowatt-exodyne/homebrew-omega-star")).unwrap();
            assert!(tap_dir_exists(&prefix));
            std::fs::remove_dir_all(prefix.join("Homebrew/Library/Taps/exowatt-exodyne")).unwrap();
            std::fs::create_dir_all(prefix.join("Homebrew/Library/Taps/exowatt-physicalai/homebrew-omega-star")).unwrap();
            assert!(tap_dir_exists(&prefix));
        }

        #[tokio::test]
        async fn run_clears_the_environment_and_streams_lines() {
            let t = tempfile::tempdir().unwrap();
            let brew = script(
                t.path(),
                "brew",
                r#"echo "args:$*"; echo "knob:$KNOB"; echo "home:${HOME:+set}"; echo "secret:${CARGO_MANIFEST_DIR:-unset}"
printf '## 10.0%%\r#### 20.0%%\r' >&2; echo "Error: nope" >&2; exit 3"#,
            );
            let r = BrewRunner { brew, env: vec![("KNOB".into(), "on".into())] };
            let out = r.run(&["info", "--json=v2"], Duration::from_secs(10)).await.unwrap();
            assert_eq!(out.code, Some(3));
            assert!(out.stdout.contains("args:info --json=v2"), "{}", out.stdout);
            assert!(out.stdout.contains("knob:on"));
            assert!(out.stdout.contains("secret:unset"), "the process env leaked: {}", out.stdout);
            assert_eq!(out.reason(), "Error: nope");

            let mut lines = Vec::new();
            let out = r.stream(&["upgrade"], Duration::from_secs(10), |l| lines.push(l.to_string())).await.unwrap();
            assert!(!out.success());
            assert!(lines.contains(&"## 10.0%".to_string()), "{lines:?}");
            assert!(lines.contains(&"#### 20.0%".to_string()));
            assert!(lines.contains(&"Error: nope".to_string()));
        }

        #[tokio::test]
        async fn run_kills_on_timeout() {
            let t = tempfile::tempdir().unwrap();
            let brew = script(t.path(), "brew", "echo started; sleep 30; echo late");
            let r = BrewRunner { brew, env: vec![("PATH".into(), "/usr/bin:/bin".into())] };
            let started = std::time::Instant::now();
            let err = r.run(&["upgrade"], Duration::from_millis(300)).await.unwrap_err();
            assert!(err.contains("timed out"), "{err}");
            assert!(started.elapsed() < Duration::from_secs(5));
        }
    }
}
