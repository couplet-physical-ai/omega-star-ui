//! The process boundary around the password managers' official CLIs (`bw`, `op`): where they
//! are, how a child is started, and how long it may take. Nothing here holds a secret beyond
//! the call: the caller hands passwords and tokens over through the child's environment or
//! stdin, never as an argument (so nothing shows up in `ps`), and output is zeroized on drop.
//!
//! A GUI app is launched without the login shell's PATH, so the CLIs (and `node`, which `bw` is
//! written in) are looked for in the usual places, then in the login shell's PATH, then in ours.

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::OnceLock;
use std::time::Duration;

use tokio::io::{AsyncReadExt, AsyncWriteExt};
use zeroize::Zeroizing;

/// What a finished child left.
pub struct Output {
    pub status: i32,
    pub stdout: Zeroizing<Vec<u8>>,
    pub stderr: String,
}

impl Output {
    pub fn ok(&self) -> bool {
        self.status == 0
    }

    /// stdout as text (zeroized on drop).
    pub fn text(&self) -> Zeroizing<String> {
        Zeroizing::new(String::from_utf8_lossy(&self.stdout).into_owned())
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CliError {
    /// The executable couldn't be started.
    Start(String),
    /// It outstayed its time and was killed.
    Timeout,
}

impl std::fmt::Display for CliError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            CliError::Start(e) => write!(f, "couldn't start it: {e}"),
            CliError::Timeout => f.write_str("it took too long to answer"),
        }
    }
}

/// One call: the arguments (never a secret), environment to add (secrets go here), names to
/// drop from the inherited environment (exact names, or prefixes ending in `*`), and stdin.
#[derive(Default)]
pub struct Call {
    pub args: Vec<String>,
    pub env: Vec<(String, Zeroizing<String>)>,
    pub remove: Vec<&'static str>,
    pub stdin: Option<Zeroizing<Vec<u8>>>,
    pub timeout: Option<Duration>,
}

impl Call {
    pub fn new<I, S>(args: I) -> Call
    where
        I: IntoIterator<Item = S>,
        S: Into<String>,
    {
        Call { args: args.into_iter().map(Into::into).collect(), ..Default::default() }
    }

    pub fn env(mut self, k: &str, v: impl Into<String>) -> Call {
        self.env.push((k.to_string(), Zeroizing::new(v.into())));
        self
    }

    pub fn stdin(mut self, bytes: impl Into<Vec<u8>>) -> Call {
        self.stdin = Some(Zeroizing::new(bytes.into()));
        self
    }

    pub fn timeout(mut self, d: Duration) -> Call {
        self.timeout = Some(d);
        self
    }

    pub fn remove(mut self, names: &[&'static str]) -> Call {
        self.remove.extend_from_slice(names);
        self
    }
}

/// The login shell's PATH (`$SHELL -l -c 'printf %s "$PATH"'`), asked once per run.
pub fn login_path() -> &'static str {
    static PATH: OnceLock<String> = OnceLock::new();
    PATH.get_or_init(|| {
        if cfg!(windows) {
            return String::new();
        }
        let shell = std::env::var("SHELL").ok().filter(|s| !s.is_empty()).unwrap_or_else(|| "/bin/sh".into());
        let child = std::process::Command::new(shell)
            .args(["-l", "-c", "printf %s \"$PATH\""])
            .stdin(Stdio::null())
            .stderr(Stdio::null())
            .stdout(Stdio::piped())
            .spawn();
        let Ok(mut child) = child else { return String::new() };
        // A login shell that hangs (a prompt in .zprofile) must not hang the app.
        let deadline = std::time::Instant::now() + Duration::from_secs(3);
        loop {
            match child.try_wait() {
                Ok(Some(_)) => break,
                Ok(None) if std::time::Instant::now() < deadline => std::thread::sleep(Duration::from_millis(25)),
                _ => {
                    let _ = child.kill();
                    return String::new();
                }
            }
        }
        let mut out = String::new();
        if let Some(mut s) = child.stdout.take() {
            let _ = std::io::Read::read_to_string(&mut s, &mut out);
        }
        out.trim().to_string()
    })
}

/// The PATH a child gets: Homebrew's prefixes, the login shell's, then ours.
pub fn child_path() -> String {
    let mut parts: Vec<String> = Vec::new();
    let home = std::env::var("HOME").unwrap_or_default();
    let mut push = |p: &str| {
        if !p.is_empty() && !parts.iter().any(|x| x == p) {
            parts.push(p.to_string());
        }
    };
    if !home.is_empty() {
        push(&format!("{home}/.local/bin"));
    }
    push("/opt/homebrew/bin");
    push("/usr/local/bin");
    for p in login_path().split(':') {
        push(p);
    }
    for p in std::env::var("PATH").unwrap_or_default().split(':') {
        push(p);
    }
    for p in ["/usr/bin", "/bin"] {
        push(p);
    }
    parts.join(":")
}

fn executable(p: &Path) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        p.metadata().map(|m| m.is_file() && m.permissions().mode() & 0o111 != 0).unwrap_or(false)
    }
    #[cfg(not(unix))]
    {
        p.is_file()
    }
}

/// Where `name` is, first match wins: `override_var` (a test points it at a fake; `none` means
/// "not installed"), `~/.local/bin`, `/opt/homebrew/bin`, `/usr/local/bin`, the login shell's
/// PATH, then ours.
pub fn locate(name: &str, override_var: &str) -> Option<PathBuf> {
    if let Ok(raw) = std::env::var(override_var) {
        let raw = raw.trim();
        if raw == "none" {
            return None;
        }
        if !raw.is_empty() {
            let p = expand_home(raw);
            return executable(&p).then_some(p);
        }
    }
    child_path().split(':').filter(|d| !d.is_empty()).map(|d| Path::new(d).join(name)).find(|p| executable(p))
}

fn expand_home(raw: &str) -> PathBuf {
    match raw.strip_prefix("~/") {
        Some(rest) => PathBuf::from(std::env::var("HOME").unwrap_or_default()).join(rest),
        None => PathBuf::from(raw),
    }
}

/// Run `exe` with `call`, killing it after the timeout (default 30 s). stdin is written and
/// closed (so a prompt never waits on a terminal); stdout and stderr are read to the end.
pub async fn run(exe: &Path, call: Call) -> Result<Output, CliError> {
    let mut cmd = tokio::process::Command::new(exe);
    cmd.args(&call.args);
    for (k, _) in std::env::vars() {
        let drop = call.remove.iter().any(|r| match r.strip_suffix('*') {
            Some(prefix) => k.starts_with(prefix),
            None => k == *r,
        });
        if drop {
            cmd.env_remove(&k);
        }
    }
    cmd.env("PATH", child_path());
    for (k, v) in &call.env {
        cmd.env(k, v.as_str());
    }
    cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
    let mut child = cmd.spawn().map_err(|e| CliError::Start(e.to_string()))?;
    let mut stdin = child.stdin.take();
    let feed = call.stdin;
    let writer = async move {
        if let (Some(s), Some(bytes)) = (stdin.as_mut(), feed.as_ref()) {
            let _ = s.write_all(bytes).await;
        }
        drop(stdin);
    };
    let mut out = child.stdout.take().expect("piped");
    let mut err = child.stderr.take().expect("piped");
    let read_out = async move {
        let mut v = Vec::new();
        let _ = out.read_to_end(&mut v).await;
        Zeroizing::new(v)
    };
    let read_err = async move {
        let mut v = Vec::new();
        let _ = err.read_to_end(&mut v).await;
        v
    };
    let limit = call.timeout.unwrap_or(Duration::from_secs(30));
    let all = async {
        let ((), stdout, stderr) = tokio::join!(writer, read_out, read_err);
        let status = child.wait().await;
        (stdout, stderr, status)
    };
    match tokio::time::timeout(limit, all).await {
        Ok((stdout, stderr, status)) => {
            let status = status.map_err(|e| CliError::Start(e.to_string()))?;
            Ok(Output { status: status.code().unwrap_or(-1), stdout, stderr: String::from_utf8_lossy(&stderr).into_owned() })
        }
        Err(_) => Err(CliError::Timeout),
    }
}

/// Text without terminal escape sequences or carriage returns.
pub fn plain(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut it = raw.chars().peekable();
    while let Some(c) = it.next() {
        if c == '\u{1b}' {
            match it.next() {
                Some('[') => {
                    // CSI: parameters, then one final byte in @..~
                    for n in it.by_ref() {
                        if ('@'..='~').contains(&n) {
                            break;
                        }
                    }
                }
                Some(']') => {
                    // OSC: up to BEL or ESC \
                    while let Some(n) = it.next() {
                        if n == '\u{7}' {
                            break;
                        }
                        if n == '\u{1b}' {
                            it.next();
                            break;
                        }
                    }
                }
                _ => {}
            }
            continue;
        }
        if c == '\r' {
            continue;
        }
        out.push(c);
    }
    out
}

/// Cut anything the caller sent as a secret out of a line meant for a person, and keep it short.
pub fn scrub(line: &str, secrets: &[&str]) -> String {
    let mut s = line.to_string();
    for secret in secrets.iter().filter(|x| x.len() >= 3) {
        s = s.replace(secret, "…");
    }
    s.chars().take(200).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plain_strips_escapes() {
        assert_eq!(plain("\u{1b}[2K\u{1b}[1G? Two-step login code: \u{1b}[22m\r\n"), "? Two-step login code: \n");
        assert_eq!(plain("a\u{1b}]0;title\u{7}b"), "ab");
    }

    #[test]
    fn scrub_cuts_secrets() {
        assert_eq!(scrub("bad password hunter2!", &["hunter2"]), "bad password …!");
        assert_eq!(scrub(&"x".repeat(500), &[]).len(), 200);
    }

    #[tokio::test]
    async fn runs_with_env_stdin_and_timeout() {
        let sh = Path::new("/bin/sh");
        let out = run(sh, Call::new(["-c", "read x; printf '%s|%s' \"$x\" \"$SECRET_X\""]).env("SECRET_X", "env-value").stdin(&b"line\n"[..]))
            .await
            .unwrap();
        assert!(out.ok());
        assert_eq!(out.text().as_str(), "line|env-value");
        let slow = run(sh, Call::new(["-c", "sleep 5"]).timeout(Duration::from_millis(200))).await;
        assert!(matches!(slow, Err(CliError::Timeout)));
        std::env::set_var("OMEGA_VAULT_TEST_DROPPED", "1");
        let out = run(sh, Call::new(["-c", "printf %s \"${OMEGA_VAULT_TEST_DROPPED:-gone}\""]).remove(&["OMEGA_VAULT_TEST_*"])).await.unwrap();
        assert_eq!(out.text().as_str(), "gone");
    }

    #[test]
    fn locate_honours_the_override() {
        std::env::set_var("OMEGA_VAULT_TEST_LOCATE", "none");
        assert!(locate("sh", "OMEGA_VAULT_TEST_LOCATE").is_none());
        std::env::set_var("OMEGA_VAULT_TEST_LOCATE", "/bin/sh");
        assert_eq!(locate("whatever", "OMEGA_VAULT_TEST_LOCATE"), Some(PathBuf::from("/bin/sh")));
        std::env::remove_var("OMEGA_VAULT_TEST_LOCATE");
        assert!(locate("sh", "OMEGA_VAULT_TEST_LOCATE").is_some());
    }
}
