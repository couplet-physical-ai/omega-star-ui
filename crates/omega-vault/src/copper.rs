//! Copper on this computer: where it keeps its logins and its Bitwarden / 1Password connections.
//!
//! On macOS Copper keeps its own passwords in the login keychain as internet passwords labelled
//! "Copper" ("Copper (<world>)" for a test world): server = host, account = user, comment = when
//! it was last used (epoch seconds, as text). Its folder is `~/Library/Application Support/Copper`
//! with `bitwarden/` (the `bw` CLI's own `data.json`, and a 0600 `session` file while "stay
//! unlocked" is on) and `1password/` (`session`, `service-account`); its settings are in the
//! defaults domain `com.collinrijock.copper` (`.dev` for a dev build).
//!
//! The Linux port keeps the same settings keys in `~/.config/copper/settings.json`, its
//! `bitwarden/` and `1password/` folders (`session`, `service`) under `~/.local/share/copper`,
//! and its passwords in the Secret Service (`app=Copper`, `origin`, `username`, `used`) — which
//! isn't listed from here.
//!
//! Discovery reads names and settings only: never a session file, token or password. Every
//! command goes through a [`Runner`], so tests never touch the real system.

use std::fmt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use serde::Serialize;
use serde_json::Value;
use zeroize::Zeroizing;

/// What a command printed.
pub struct RunOutput {
    pub success: bool,
    /// May hold a secret (`security … -w`): never logged; see the `Debug` below.
    pub stdout: String,
    pub stderr: String,
}

impl fmt::Debug for RunOutput {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("RunOutput")
            .field("success", &self.success)
            .field("stdout", &format_args!("<{} bytes>", self.stdout.len()))
            .field("stderr", &self.stderr)
            .finish()
    }
}

/// Runs a program with arguments (no shell). Tests hand in a closure.
pub trait Runner {
    fn run(&self, program: &str, args: &[&str]) -> Result<RunOutput, String>;
}

impl<F> Runner for F
where
    F: Fn(&str, &[&str]) -> Result<RunOutput, String>,
{
    fn run(&self, program: &str, args: &[&str]) -> Result<RunOutput, String> {
        self(program, args)
    }
}

/// The real thing: `std::process::Command`, stdin closed.
pub struct SystemRunner;

impl Runner for SystemRunner {
    fn run(&self, program: &str, args: &[&str]) -> Result<RunOutput, String> {
        let out = Command::new(program)
            .args(args)
            .stdin(Stdio::null())
            .output()
            .map_err(|e| format!("couldn't run {program}: {e}"))?;
        Ok(RunOutput {
            success: out.status.success(),
            // A move, not a copy, so a secret on stdout exists once.
            stdout: String::from_utf8(out.stdout)
                .unwrap_or_else(|e| String::from_utf8_lossy(e.as_bytes()).into_owned()),
            stderr: String::from_utf8_lossy(&out.stderr).into_owned(),
        })
    }
}

/// Which Copper: the Mac app or the Linux port.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Os {
    MacOs,
    Linux,
    Other,
}

impl Os {
    pub fn current() -> Os {
        if cfg!(target_os = "macos") {
            Os::MacOs
        } else if cfg!(target_os = "linux") {
            Os::Linux
        } else {
            Os::Other
        }
    }
}

/// Where to look: injectable so tests run against a temporary folder as either platform.
#[derive(Clone, Debug)]
pub struct Probe {
    pub home: PathBuf,
    pub os: Os,
    /// `/` for real; a test's folder holds `Applications/Copper.app`, `usr/bin/security`, ….
    pub root: PathBuf,
    /// A Copper test world (`Copper (<world>)`), or `None` for the real one.
    pub world: Option<String>,
    /// Linux: `$XDG_DATA_HOME` and `$XDG_CONFIG_HOME` (else `~/.local/share`, `~/.config`).
    pub data_home: Option<PathBuf>,
    pub config_home: Option<PathBuf>,
}

impl Probe {
    /// This computer, under `home`.
    pub fn system(home: &Path) -> Probe {
        let env_dir = |k: &str| std::env::var_os(k).map(PathBuf::from).filter(|p| p.is_absolute());
        Probe {
            home: home.to_path_buf(),
            os: Os::current(),
            root: PathBuf::from("/"),
            world: None,
            data_home: env_dir("XDG_DATA_HOME"),
            config_home: env_dir("XDG_CONFIG_HOME"),
        }
    }

    fn suffix(&self) -> String {
        self.world.as_ref().map(|w| format!(" ({w})")).unwrap_or_default()
    }

    /// Copper's folder.
    pub fn support_dir(&self) -> PathBuf {
        match self.os {
            Os::MacOs => self.home.join("Library/Application Support").join(format!("Copper{}", self.suffix())),
            _ => {
                let data = self.data_home.clone().unwrap_or_else(|| self.home.join(".local/share"));
                data.join(match &self.world {
                    Some(w) => format!("copper-{w}"),
                    None => "copper".into(),
                })
            }
        }
    }

    fn bitwarden_dir(&self) -> PathBuf {
        let name = if self.os == Os::MacOs { format!("bitwarden{}", self.suffix()) } else { "bitwarden".into() };
        self.support_dir().join(name)
    }

    fn onepassword_dir(&self) -> PathBuf {
        let name = if self.os == Os::MacOs { format!("1password{}", self.suffix()) } else { "1password".into() };
        self.support_dir().join(name)
    }

    /// The keychain label Copper's items carry.
    pub fn label(&self) -> String {
        format!("Copper{}", self.suffix())
    }

    /// The defaults domains to read, first that has a value wins (macOS).
    fn domains(&self) -> Vec<String> {
        match self.world.as_deref() {
            Some("test") => vec!["com.officecommun.search.test".into()],
            Some(w) => vec![format!("com.officecommun.search.test.{w}")],
            None => vec!["com.collinrijock.copper".into(), "com.collinrijock.copper.dev".into()],
        }
    }

    fn settings_file(&self) -> PathBuf {
        let config = self.config_home.clone().unwrap_or_else(|| self.home.join(".config"));
        config.join("copper/settings.json")
    }

    fn under_root(&self, absolute: &str) -> PathBuf {
        self.root.join(absolute.trim_start_matches('/'))
    }
}

/// What Copper has on this computer.
#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CopperInfo {
    pub installed: bool,
    /// Copper's folder, when it exists.
    pub support_dir: Option<String>,
    /// Where new passwords go in Copper (`passwords.backend`).
    pub backend: Option<String>,
    pub bitwarden: BitwardenInfo,
    pub onepassword: OnePasswordInfo,
    pub keychain: KeychainInfo,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BitwardenInfo {
    /// Copper's `bw` data folder (`BITWARDENCLI_APPDATA_DIR`), when it exists.
    pub app_data: Option<String>,
    /// `bw`'s data.json names an active account (signed in, locked or not).
    pub signed_in: bool,
    pub email: Option<String>,
    /// The server: from `bw`'s own state, else Copper's `bitwarden.server` setting.
    pub server: Option<String>,
    /// A kept session (Copper's "stay unlocked") — its existence only; it is never read here.
    pub has_session: bool,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OnePasswordInfo {
    /// `onepassword.mode`: how Copper reaches 1Password (the app, an account password, a
    /// service account).
    pub mode: Option<String>,
    /// `onepassword.account`: the `op` user UUID.
    pub account: Option<String>,
    pub email: Option<String>,
    /// `onepassword.url`: the sign-in address.
    pub url: Option<String>,
    /// A kept session token / service-account token file exists (never read here).
    pub has_session: bool,
    pub has_service_account: bool,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KeychainInfo {
    /// macOS with `/usr/bin/security`.
    pub available: bool,
    /// How many logins Copper keeps there (attributes only — nothing is asked).
    pub count: Option<usize>,
    pub label: String,
}

/// Copper on this computer, under `home`.
pub fn discover(home: &Path, runner: &dyn Runner) -> CopperInfo {
    discover_with(&Probe::system(home), runner)
}

/// Copper as `probe` describes the computer.
pub fn discover_with(probe: &Probe, runner: &dyn Runner) -> CopperInfo {
    let support = probe.support_dir();
    let shown = |p: &Path| p.is_dir().then(|| p.display().to_string());
    let app_installed = match probe.os {
        Os::MacOs => {
            probe.under_root("/Applications/Copper.app").exists() || probe.home.join("Applications/Copper.app").exists()
        }
        Os::Linux => probe.under_root("/usr/bin/copper").exists(),
        Os::Other => false,
    };
    let prefs = Prefs::new(probe, runner);

    let bw_dir = probe.bitwarden_dir();
    let state = std::fs::read(bw_dir.join("data.json"))
        .ok()
        .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
        .map(|v| bitwarden_state(&v))
        .unwrap_or_default();
    let server = state.server.clone().or_else(|| prefs.get("bitwarden.server"));
    let op_dir = probe.onepassword_dir();
    let service_file = if probe.os == Os::MacOs { "service-account" } else { "service" };

    let keychain_available = probe.os == Os::MacOs && probe.under_root("/usr/bin/security").exists();
    let label = probe.label();
    let count = if keychain_available { keychain_logins_labeled(runner, &label).ok().map(|l| l.len()) } else { None };

    CopperInfo {
        installed: support.is_dir() || app_installed,
        support_dir: shown(&support),
        backend: prefs.get("passwords.backend"),
        bitwarden: BitwardenInfo {
            app_data: shown(&bw_dir),
            signed_in: state.signed_in,
            email: state.email,
            server,
            has_session: bw_dir.join("session").is_file(),
        },
        onepassword: OnePasswordInfo {
            mode: prefs.get("onepassword.mode"),
            account: prefs.get("onepassword.account"),
            email: prefs.get("onepassword.email"),
            url: prefs.get("onepassword.url"),
            has_session: op_dir.join("session").is_file(),
            has_service_account: op_dir.join(service_file).is_file(),
        },
        keychain: KeychainInfo { available: keychain_available, count, label },
    }
}

/// Copper's settings: `defaults read` on macOS, settings.json on Linux. Never a secret
/// (Copper keeps none there).
struct Prefs<'a> {
    probe: &'a Probe,
    runner: &'a dyn Runner,
    json: Option<Value>,
}

impl<'a> Prefs<'a> {
    fn new(probe: &'a Probe, runner: &'a dyn Runner) -> Prefs<'a> {
        let json = (probe.os != Os::MacOs)
            .then(|| std::fs::read(probe.settings_file()).ok())
            .flatten()
            .and_then(|b| serde_json::from_slice(&b).ok());
        Prefs { probe, runner, json }
    }

    fn get(&self, key: &str) -> Option<String> {
        let value = match self.probe.os {
            Os::MacOs => self.probe.domains().iter().find_map(|domain| {
                let out = self.runner.run("/usr/bin/defaults", &["read", domain, key]).ok()?;
                out.success.then(|| out.stdout.trim().to_string())
            }),
            _ => match self.json.as_ref()?.get(key)? {
                Value::String(s) => Some(s.clone()),
                Value::Number(n) => Some(n.to_string()),
                _ => None,
            },
        };
        value.map(|v| v.trim().to_string()).filter(|v| !v.is_empty())
    }
}

/// What `bw`'s data.json says, minus anything secret.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct BitwardenState {
    pub signed_in: bool,
    pub email: Option<String>,
    pub server: Option<String>,
}

fn text(v: Option<&Value>) -> Option<String> {
    v.and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()).map(str::to_string)
}

/// An environment's server: its own `base` (or web vault) URL, else its region's.
fn server_of(urls: Option<&Value>, region: Option<&str>) -> Option<String> {
    let urls = urls.filter(|u| u.is_object());
    let own = urls.and_then(|u| text(u.get("base")).or_else(|| text(u.get("webVault"))));
    own.or_else(|| match region? {
        "US" => Some("https://vault.bitwarden.com".into()),
        "EU" => Some("https://vault.bitwarden.eu".into()),
        "Gov" => Some("https://vault.bitwarden-gov.com".into()),
        _ => None,
    })
}

/// Reads `bw`'s state leniently across its shapes: the state-provider keys of current CLIs
/// (`global_account_accounts`, `global_account_activeAccountId`,
/// `user_<id>_environment_environment`, `global_environment_environment`), the 2022–23
/// account map (`activeUserId`, `<id>.profile.email`, `<id>.settings.environmentUrls`,
/// `global.environmentUrls`), and the oldest flat one (`userEmail`, `environmentUrls`). Only the
/// email and server are taken; tokens and keys are never looked at.
pub fn bitwarden_state(data: &Value) -> BitwardenState {
    let mut out = BitwardenState::default();
    let env = |v: Option<&Value>| -> Option<String> {
        let v = v?;
        server_of(v.get("urls"), v.get("region").and_then(Value::as_str))
    };

    // Current: the state provider.
    if let Some(active) = text(data.get("global_account_activeAccountId")) {
        let account = data.get("global_account_accounts").and_then(|a| a.get(&active));
        out.signed_in = account.is_some();
        out.email = text(account.and_then(|a| a.get("email")));
        out.server = env(data.get(format!("user_{active}_environment_environment").as_str()))
            .or_else(|| env(data.get("global_environment_environment")));
        if out.signed_in {
            return out;
        }
    }
    // 2022–23: accounts keyed by id beside `activeUserId`.
    if let Some(active) = text(data.get("activeUserId")) {
        let account = data.get(&active);
        let email = text(account.and_then(|a| a.get("profile")).and_then(|p| p.get("email")));
        out.signed_in = email.is_some();
        out.email = email;
        let urls = |v: Option<&Value>| server_of(v, None);
        out.server = urls(account.and_then(|a| a.get("settings")).and_then(|s| s.get("environmentUrls")))
            .or_else(|| urls(data.get("global").and_then(|g| g.get("environmentUrls"))));
        return out;
    }
    // Oldest: flat keys.
    if let Some(email) = text(data.get("userEmail")) {
        out.signed_in = true;
        out.email = Some(email);
        out.server = server_of(data.get("environmentUrls"), None);
        return out;
    }
    // Signed out: a server may still be configured.
    out.server = out
        .server
        .or_else(|| env(data.get("global_environment_environment")))
        .or_else(|| server_of(data.get("global").and_then(|g| g.get("environmentUrls")), None));
    out
}

// MARK: - the macOS keychain

/// One of Copper's keychain logins, without its secret.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KeychainLogin {
    pub host: String,
    pub user: String,
    /// Last used, epoch seconds (the item's comment).
    pub used: Option<f64>,
}

/// Copper's logins in the keychain, from `security dump-keychain` without `-d`: attributes
/// only, so nothing is decrypted and macOS asks nothing.
pub fn keychain_logins(runner: &dyn Runner) -> Result<Vec<KeychainLogin>, String> {
    keychain_logins_labeled(runner, "Copper")
}

/// The same, for items labelled `label` (a test world's `Copper (<world>)`).
pub fn keychain_logins_labeled(runner: &dyn Runner, label: &str) -> Result<Vec<KeychainLogin>, String> {
    let out = runner.run("/usr/bin/security", &["dump-keychain"])?;
    if !out.success {
        return Err(first_line(&out.stderr, "The keychain couldn't be listed"));
    }
    Ok(parse_dump(&out.stdout, label))
}

fn first_line(text: &str, fallback: &str) -> String {
    text.lines().map(str::trim).find(|l| !l.is_empty()).map(str::to_string).unwrap_or_else(|| fallback.into())
}

/// One item of a dump, as far as Copper's logins need.
#[derive(Default)]
struct DumpItem {
    class: String,
    label: Option<String>,
    server: Option<String>,
    account: Option<String>,
    comment: Option<String>,
}

/// Parses `security dump-keychain` output (checked against macOS 26.6, whose shape
/// `tests/fixtures/import/copper/keychain-dump.txt` follows line for line). Each item starts at
/// a `keychain: "…"` line, then `class: "inet"` (internet passwords; others are `"genp"`,
/// `0x0000000F`, …) and
/// `attributes:` with one line per attribute: `"srvr"<blob>="example.com"`, the label as
/// `0x00000007 <blob>="Copper"`, `<NULL>` for none, and a value with bytes outside printable
/// ASCII as hex then its quoted form with octal escapes: `0x636166C3A9  "caf\303\251"`.
pub fn parse_dump(dump: &str, label: &str) -> Vec<KeychainLogin> {
    let mut items: Vec<DumpItem> = Vec::new();
    for line in dump.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with("keychain:") {
            items.push(DumpItem::default());
            continue;
        }
        let Some(item) = items.last_mut() else { continue };
        if let Some(class) = trimmed.strip_prefix("class:") {
            item.class = class.trim().trim_matches('"').to_string();
            continue;
        }
        let Some((key, value)) = attribute(trimmed) else { continue };
        match key.as_str() {
            "0x00000007" | "labl" => item.label = value,
            "srvr" => item.server = value,
            "acct" => item.account = value,
            "icmt" => item.comment = value,
            _ => {}
        }
    }
    items
        .into_iter()
        .filter(|i| i.class == "inet" && i.label.as_deref() == Some(label))
        .filter_map(|i| {
            let host = i.server.filter(|s| !s.is_empty())?;
            Some(KeychainLogin {
                host,
                user: i.account.unwrap_or_default(),
                used: i.comment.and_then(|c| c.trim().parse::<f64>().ok()).filter(|u| u.is_finite()),
            })
        })
        .collect()
}

/// `"srvr"<blob>="example.com"` or `0x00000007 <blob>="Copper"` → (key, value).
fn attribute(line: &str) -> Option<(String, Option<String>)> {
    let (key, rest) = if let Some(quoted) = line.strip_prefix('"') {
        let end = quoted.find('"')?;
        (quoted[..end].to_string(), &quoted[end + 1..])
    } else {
        let end = line.find([' ', '<'])?;
        (line[..end].to_string(), &line[end..])
    };
    let rest = rest.trim_start();
    let rest = rest.strip_prefix('<')?;
    let rest = &rest[rest.find('>')? + 1..];
    let value = rest.strip_prefix('=')?.trim();
    Some((key, decode_value(value)))
}

fn decode_value(value: &str) -> Option<String> {
    if value == "<NULL>" || value.is_empty() {
        return None;
    }
    if let Some(hex) = value.strip_prefix("0x") {
        let digits: &str = hex.split_whitespace().next().unwrap_or("");
        if let Ok(bytes) = hex::decode(digits) {
            let bytes = bytes.strip_suffix(&[0]).unwrap_or(&bytes);
            return Some(String::from_utf8_lossy(bytes).into_owned());
        }
    }
    let inner = value.strip_prefix('"').and_then(|v| v.strip_suffix('"')).unwrap_or(value);
    Some(unescape_octal(inner))
}

/// `\303\251` → the bytes 0xC3 0xA9, read as UTF-8.
fn unescape_octal(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'\\' && i + 3 < b.len() && b[i + 1..i + 4].iter().all(|c| (b'0'..=b'7').contains(c)) {
            let n = (b[i + 1] - b'0') as u32 * 64 + (b[i + 2] - b'0') as u32 * 8 + (b[i + 3] - b'0') as u32;
            out.push(n as u8);
            i += 4;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    let out = out.strip_suffix(&[0]).unwrap_or(&out);
    String::from_utf8_lossy(out).into_owned()
}

/// The password Copper keeps for `host` + `user`, via
/// `security find-internet-password -s HOST -a USER -l Copper -w`.
///
/// Each call makes macOS ask once for that item ("security wants to use your confidential
/// information stored in "<host>" in your keychain"), because the item belongs to Copper, not
/// to `security`; "Always Allow" lets `security` read it from then on. So read one only when the
/// person has asked for that login — never to build a list.
pub fn keychain_secret(runner: &dyn Runner, host: &str, user: &str) -> Result<Zeroizing<String>, String> {
    keychain_secret_labeled(runner, host, user, "Copper")
}

/// The same, for items labelled `label`.
pub fn keychain_secret_labeled(
    runner: &dyn Runner,
    host: &str,
    user: &str,
    label: &str,
) -> Result<Zeroizing<String>, String> {
    let out =
        runner.run("/usr/bin/security", &["find-internet-password", "-s", host, "-a", user, "-l", label, "-w"])?;
    let RunOutput { success, stdout, stderr } = out;
    let mut secret = Zeroizing::new(stdout);
    if !success {
        return Err(if stderr.contains("could not be found") {
            "That login isn't in Copper's keychain".into()
        } else {
            first_line(&stderr, "The keychain didn't give up that password")
        });
    }
    if secret.ends_with('\n') {
        secret.pop();
    }
    Ok(unhex_secret(secret))
}

/// `security -w` prints a password with bytes outside printable ASCII as bare hex. Taken back
/// only when the hex reads as UTF-8 with such a byte in it — a password that merely looks like
/// hex ("deadbeef", "4142") is printed as itself by `security`, and is kept as it is.
fn unhex_secret(printed: Zeroizing<String>) -> Zeroizing<String> {
    let looks_hex = printed.len() >= 2 && printed.len() % 2 == 0 && printed.bytes().all(|b| b.is_ascii_hexdigit());
    if !looks_hex {
        return printed;
    }
    let Ok(bytes) = hex::decode(printed.as_bytes()).map(Zeroizing::new) else { return printed };
    let unprintable = bytes.iter().any(|&b| !(b' '..=b'~').contains(&b) || b == b'\\');
    match std::str::from_utf8(&bytes) {
        Ok(s) if unprintable => Zeroizing::new(s.to_string()),
        _ => printed,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn attributes_parse_in_every_spelling() {
        assert_eq!(attribute(r#""srvr"<blob>="example.com""#), Some(("srvr".into(), Some("example.com".into()))));
        assert_eq!(attribute(r#"0x00000007 <blob>="Copper""#), Some(("0x00000007".into(), Some("Copper".into()))));
        assert_eq!(attribute(r#""icmt"<blob>=<NULL>"#), Some(("icmt".into(), None)));
        assert_eq!(
            attribute(r#""acct"<blob>=0x636166C3A9  "caf\303\251""#),
            Some(("acct".into(), Some("café".into())))
        );
        assert_eq!(attribute(r#""acct"<blob>="say "hi"""#), Some(("acct".into(), Some("say \"hi\"".into()))));
        assert_eq!(unescape_octal(r"back\134slash"), "back\\slash");
    }

    #[test]
    fn hex_secrets_are_read_back_only_when_security_would_have_hexed_them() {
        let s = |v: &str| unhex_secret(Zeroizing::new(v.to_string())).to_string();
        assert_eq!(s("636166C3A9"), "café");
        assert_eq!(s("deadbeef"), "deadbeef");
        assert_eq!(s("4142"), "4142");
        assert_eq!(s("correct-horse-1"), "correct-horse-1");
    }

    #[test]
    fn state_reads_the_signed_out_server() {
        let v: Value = serde_json::json!({"global_environment_environment": {"region": "EU", "urls": null}});
        assert_eq!(
            bitwarden_state(&v),
            BitwardenState { signed_in: false, email: None, server: Some("https://vault.bitwarden.eu".into()) }
        );
        assert_eq!(bitwarden_state(&serde_json::json!({})), BitwardenState::default());
    }

    #[test]
    fn a_secret_read_failing_says_why_without_output() {
        let runner = |_: &str, _: &[&str]| -> Result<RunOutput, String> {
            Ok(RunOutput {
                success: false,
                stdout: String::new(),
                stderr: "security: SecKeychainSearchCopyNext: The specified item could not be found in the keychain.\n"
                    .into(),
            })
        };
        assert_eq!(
            keychain_secret(&runner, "example.com", "ada").unwrap_err(),
            "That login isn't in Copper's keychain"
        );
    }
}
