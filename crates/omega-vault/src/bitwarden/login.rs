//! Signing in to Bitwarden the way `bw login` itself does it: as a conversation (Copper's
//! BitwardenLogin.swift).
//!
//! `bw login <email>` with no code is interactive. The CLI tries the password; if the account
//! has two-step login it picks the method (or lists them when there are several), sends the
//! email when the method is email, and asks on stderr — `Two-step login code:` — reading the
//! answer from stdin. An account without two-step login gets `New device verification
//! required. Enter OTP sent to login email:` the first time a computer signs in. With
//! `BW_NOINTERACTION` the CLI can't ask, fails with "Code is required.", and the emailed code
//! has nowhere to go.
//!
//! So the sign-in runs `bw` with its prompts on: stdin, stdout and stderr are pipes, stderr is
//! watched for the prompt, and the answer is written to stdin when the person has it — seconds
//! or minutes later. Only `login` goes this way; every other command keeps `BW_NOINTERACTION`.

use std::path::Path;
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::Serialize;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::process::ChildStdin;
use tokio::sync::{mpsc, oneshot};
use zeroize::Zeroizing;

use crate::cli;

/// A two-step method the CLI takes a code for; `id` is `bw login --method`.
#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Method {
    pub id: u8,
    pub name: &'static str,
}

pub const AUTHENTICATOR: Method = Method { id: 0, name: "Authenticator app" };
pub const EMAIL: Method = Method { id: 1, name: "Email" };
pub const YUBIKEY: Method = Method { id: 3, name: "YubiKey" };

impl Method {
    pub fn by_id(id: u8) -> Option<Method> {
        [AUTHENTICATOR, EMAIL, YUBIKEY].into_iter().find(|m| m.id == id)
    }

    /// The CLI's own name for a method, from its list prompt.
    pub fn from_cli(line: &str) -> Option<Method> {
        let l = line.to_lowercase();
        if l.contains("authenticator") {
            Some(AUTHENTICATOR)
        } else if l.starts_with("email") {
            Some(EMAIL)
        } else if l.contains("yubi") {
            Some(YUBIKEY)
        } else {
            None
        }
    }
}

/// What `bw` is waiting for.
#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum CodePrompt {
    /// A two-step login code. `method` is the one asked for, or None when the account has one
    /// method and the CLI picked it (an email went out if that method is email).
    TwoStep { method: Option<u8> },
    /// The server emailed a code because this computer hasn't signed in before.
    NewDevice,
}

/// What a sign-in came back with, when it isn't a session yet.
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(tag = "step", rename_all = "camelCase")]
pub enum Outcome {
    SignedIn,
    /// Several two-step methods on the account: pick one and sign in again with it.
    ChooseMethod { methods: Vec<Method> },
    /// `bw` holds the sign-in open for a code: answer it with the code.
    NeedsCode { prompt: CodePrompt },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Prompt {
    Methods(Vec<String>),
    Code,
    NewDevice,
}

pub(crate) enum Event {
    Prompt(Prompt),
    Exited { status: i32, stdout: Zeroizing<String>, stderr: String },
}

#[derive(Default)]
struct Scan {
    stderr: Vec<u8>,
    /// Where the next prompt scan starts: after the last answered prompt.
    from: usize,
    /// The prompt reported and not yet answered (its re-renders aren't news).
    open: Option<Prompt>,
    /// The last prompt answered: the same one again right after is the echo.
    answered: Option<Prompt>,
}

impl Scan {
    fn look(&mut self) -> Option<Prompt> {
        if self.open.is_some() || self.from > self.stderr.len() {
            return None;
        }
        let text = cli::plain(&String::from_utf8_lossy(&self.stderr[self.from..]));
        let found = if text.contains("New device verification required") {
            Prompt::NewDevice
        } else if text.contains("Two-step login code:") {
            Prompt::Code
        } else if text.contains("Two-step login method:") {
            // The list ends with Cancel; wait until it has rendered.
            if !text.contains("Cancel") {
                return None;
            }
            let lines: Vec<&str> = text.split('\n').collect();
            let head = lines.iter().position(|l| l.contains("Two-step login method:"))?;
            let mut names = Vec::new();
            for raw in &lines[head + 1..] {
                let line = raw.replace(['❯', '>'], "");
                let line = line.trim();
                if line.is_empty() {
                    continue;
                }
                if line.contains("──") || line == "Cancel" {
                    break;
                }
                names.push(line.to_string());
            }
            Prompt::Methods(names)
        } else {
            return None;
        };
        if self.answered.as_ref() == Some(&found) && matches!(found, Prompt::Code | Prompt::NewDevice) {
            return None;
        }
        self.open = Some(found.clone());
        Some(found)
    }
}

/// The sentence `bw` ended on, for a person: not a prompt echo, a list row, or an SDK log line.
pub fn error_line(stderr: &str) -> Option<String> {
    let text = cli::plain(stderr);
    for line in text.lines().rev().map(str::trim) {
        if line.is_empty() || line.starts_with('?') || line.starts_with('❯') || line == "Cancel" || line.contains("──") || line.starts_with("(Use arrow keys)") {
            continue;
        }
        if let Some((level, _)) = line.split_once(' ') {
            if ["ERROR", "WARN", "INFO", "DEBUG", "TRACE"].contains(&level) && line.contains("::") {
                continue;
            }
        }
        return Some(line.to_string());
    }
    None
}

/// What the CLI's last line means for a person.
pub fn failure(line: Option<&str>) -> String {
    let Some(line) = line.filter(|l| !l.is_empty()) else { return "Bitwarden sign-in failed".into() };
    let l = line.to_lowercase();
    if l.contains("token is invalid") || l.contains("invalid two-step") || l.contains("two-step token") || l.contains("invalid code") {
        return "That code wasn't accepted".into();
    }
    if l.contains("code is required") {
        return "Bitwarden needs a code".into();
    }
    if l.contains("username or password is incorrect") || l.contains("invalid_grant") {
        return "Email or master password is incorrect".into();
    }
    line.chars().take(200).collect()
}

/// One `bw login` with its prompts on.
pub(crate) struct Conversation {
    stdin: Option<ChildStdin>,
    events: mpsc::UnboundedReceiver<Event>,
    scan: Arc<Mutex<Scan>>,
    kill: Option<oneshot::Sender<()>>,
}

impl Conversation {
    /// Start `bw` (env holds the password; never an argument).
    pub fn start(exe: &Path, args: &[String], env: &[(String, Zeroizing<String>)]) -> Result<Conversation, String> {
        let mut cmd = tokio::process::Command::new(exe);
        cmd.args(args);
        for k in ["BW_SESSION", "BW_PASSWORD", "BW_CLIENTID", "BW_CLIENTSECRET", "BW_NOINTERACTION"] {
            cmd.env_remove(k);
        }
        cmd.env("PATH", cli::child_path());
        // inquirer measures the terminal it draws in; a pipe has no width.
        cmd.env("COLUMNS", "120");
        for (k, v) in env {
            cmd.env(k, v.as_str());
        }
        cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
        let mut child = cmd.spawn().map_err(|e| format!("Couldn't start the Bitwarden CLI: {e}"))?;
        let stdin = child.stdin.take();
        let mut out = child.stdout.take().expect("piped");
        let mut err = child.stderr.take().expect("piped");
        let (tx, events) = mpsc::unbounded_channel();
        let scan = Arc::new(Mutex::new(Scan::default()));
        let (kill, mut killed) = oneshot::channel::<()>();

        let read_out = tokio::spawn(async move {
            let mut v = Vec::new();
            let _ = out.read_to_end(&mut v).await;
            Zeroizing::new(String::from_utf8_lossy(&v).into_owned())
        });
        let scan_err = scan.clone();
        let tx_err = tx.clone();
        let read_err = tokio::spawn(async move {
            let mut buf = [0u8; 4096];
            loop {
                match err.read(&mut buf).await {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        let found = {
                            let mut s = scan_err.lock().unwrap();
                            s.stderr.extend_from_slice(&buf[..n]);
                            s.look()
                        };
                        if let Some(p) = found {
                            let _ = tx_err.send(Event::Prompt(p));
                        }
                    }
                }
            }
        });
        let scan_end = scan.clone();
        tokio::spawn(async move {
            let status = tokio::select! {
                s = child.wait() => s.ok().and_then(|s| s.code()).unwrap_or(-1),
                _ = &mut killed => {
                    let _ = child.kill().await;
                    -1
                }
            };
            // Every byte read before the exit is reported.
            let stdout = read_out.await.unwrap_or_default();
            let _ = read_err.await;
            let stderr = String::from_utf8_lossy(&scan_end.lock().unwrap().stderr).into_owned();
            let _ = tx.send(Event::Exited { status, stdout, stderr: cli::plain(&stderr) });
        });
        Ok(Conversation { stdin, events, scan, kill: Some(kill) })
    }

    /// The next thing that happens: a prompt, or the exit. `None` after `limit`.
    pub async fn next(&mut self, limit: Duration) -> Option<Event> {
        tokio::time::timeout(limit, self.events.recv()).await.ok().flatten()
    }

    /// Answer the open prompt with a line and wait for what follows.
    pub async fn answer(&mut self, line: &str, limit: Duration) -> Result<Option<Event>, String> {
        {
            let mut s = self.scan.lock().unwrap();
            s.answered = s.open.take();
            s.from = s.stderr.len();
        }
        let Some(stdin) = self.stdin.as_mut() else { return Err("The Bitwarden sign-in is no longer waiting — sign in again".into()) };
        let mut bytes = Zeroizing::new(line.as_bytes().to_vec());
        bytes.push(b'\n');
        if stdin.write_all(&bytes).await.is_err() || stdin.flush().await.is_err() {
            return Err("Couldn't hand the code to the Bitwarden CLI — sign in again".into());
        }
        Ok(self.next(limit).await)
    }

    /// Let `bw` go.
    pub fn terminate(&mut self) {
        self.stdin.take();
        if let Some(k) = self.kill.take() {
            let _ = k.send(());
        }
    }
}

impl Drop for Conversation {
    fn drop(&mut self) {
        self.terminate();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scan(text: &str) -> Option<Prompt> {
        let mut s = Scan { stderr: text.as_bytes().to_vec(), ..Default::default() };
        s.look()
    }

    #[test]
    fn prompts_as_bw_draws_them() {
        assert_eq!(scan("\u{1b}[32m?\u{1b}[39m Two-step login code: "), Some(Prompt::Code));
        assert_eq!(scan("? New device verification required. Enter OTP sent to login email: "), Some(Prompt::NewDevice));
        assert_eq!(scan("? Two-step login method: (Use arrow keys)\n❯ Authenticator App\n  Email"), None, "until Cancel renders");
        assert_eq!(
            scan("? Two-step login method: (Use arrow keys)\n❯ Authenticator App\n  Email\n  Yubikey OTP Security Key\n  ──────────────\n  Cancel\n"),
            Some(Prompt::Methods(vec!["Authenticator App".into(), "Email".into(), "Yubikey OTP Security Key".into()]))
        );
        let methods: Vec<Method> = ["Authenticator App", "Email", "Yubikey OTP Security Key", "Duo"].iter().filter_map(|m| Method::from_cli(m)).collect();
        assert_eq!(methods, vec![AUTHENTICATOR, EMAIL, YUBIKEY]);
        // The echo of an answered code prompt isn't a new prompt.
        let mut s = Scan { stderr: b"? Two-step login code: ".to_vec(), ..Default::default() };
        assert_eq!(s.look(), Some(Prompt::Code));
        s.answered = s.open.take();
        s.from = 0;
        assert_eq!(s.look(), None);
    }

    #[test]
    fn error_lines_for_people() {
        let err = "ERROR bitwarden_core::auth: failed\n? Two-step login code: 123456\nInvalid two-step token.\n";
        assert_eq!(error_line(err).as_deref(), Some("Invalid two-step token."));
        assert_eq!(failure(error_line(err).as_deref()), "That code wasn't accepted");
        assert_eq!(failure(Some("Username or password is incorrect. Try again.")), "Email or master password is incorrect");
        assert_eq!(failure(None), "Bitwarden sign-in failed");
    }
}
