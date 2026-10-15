//! Imports and Copper discovery over the fixtures in tests/fixtures/import (all made up).

use std::path::{Path, PathBuf};

use omega_vault::copper::{self, Os, Probe, RunOutput};
use omega_vault::import::{self, sentences, Format, Hint, Parsed};

fn fixture(name: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/import").join(name)
}

fn read(name: &str) -> Vec<u8> {
    std::fs::read(fixture(name)).unwrap_or_else(|e| panic!("{name}: {e}"))
}

fn parse(name: &str, hint: Hint) -> Parsed {
    import::parse(&read(name), name, hint, None)
}

/// (host, username) of each login; passwords are compared one by one, never printed.
fn accounts(p: &Parsed) -> Vec<(&str, &str)> {
    p.logins.iter().map(|l| (l.host.as_str(), l.username.as_str())).collect()
}

fn password_is(p: &Parsed, at: usize, expected: &str) {
    assert!(*p.logins[at].password == expected, "login {at}'s password isn't the one in the file");
}

#[test]
fn chrome_csv() {
    let p = parse("chrome.csv", Hint::Browser);
    assert_eq!(p.format, Some(Format::Csv));
    assert_eq!(p.refused, None);
    assert_eq!(accounts(&p), [("example.com", "ada@example.com"), ("accounts.example.org", "bob")]);
    password_is(&p, 1, "pass,with \"quotes\"");
    // android:// has no web host; the last row has no password.
    assert_eq!(p.skipped, 2);
}

#[test]
fn safari_csv_with_codes() {
    let p = parse("safari.csv", Hint::Auto);
    assert_eq!(p.format, Some(Format::Csv));
    assert_eq!(accounts(&p), [("example.com", "ada@example.com"), ("example.org", "bob")]);
    assert_eq!((p.skipped, p.with_codes), (1, 1));
    assert!(p.logins[0].totp.as_ref().is_some_and(|t| t.starts_with("otpauth://totp/")));
    assert_eq!(p.logins[0].name, "Example (ada@example.com)");
}

#[test]
fn firefox_csv() {
    let p = parse("firefox.csv", Hint::Browser);
    assert_eq!(accounts(&p), [("example.com", "ada@example.com"), ("login.example.org:8443", "")]);
    assert_eq!(p.logins[0].name, "example.com", "Firefox has no title: the host stands in");
    assert_eq!(p.skipped, 1, "chrome://FirefoxAccounts isn't a site");
}

#[test]
fn copper_export_csv() {
    let p = parse("copper-export.csv", Hint::Copper);
    assert_eq!(p.format, Some(Format::Csv));
    assert_eq!(accounts(&p), [("example.com", "ada@example.com"), ("example.org", "bob")]);
    password_is(&p, 1, "correct-horse-2");
}

#[test]
fn bitwarden_csv() {
    let p = parse("bitwarden.csv", Hint::Auto);
    assert_eq!(p.format, Some(Format::BitwardenCsv));
    assert_eq!(accounts(&p), [("example.com", "ada@example.com"), ("example.org", "bob")]);
    assert_eq!(p.logins[0].url, "https://example.com/login", "the first of several URIs");
    assert_eq!(p.logins[1].url, "https://example.org", "a URI after a blank line");
    assert_eq!((p.skipped, p.with_codes), (2, 1));
}

#[test]
fn bitwarden_json() {
    let p = parse("bitwarden.json", Hint::Bitwarden);
    assert_eq!(p.format, Some(Format::BitwardenJson));
    assert_eq!(accounts(&p), [("example.com", "ada@example.com"), ("example.org", "bob")]);
    assert_eq!((p.skipped, p.with_codes), (3, 1));
    assert_eq!(p.logins[0].name, "Example");
    password_is(&p, 0, "correct-horse-1");
}

/// Written by a separate (Python) implementation of Bitwarden's algorithm, with PBKDF2.
#[test]
fn bitwarden_encrypted_json() {
    let bytes = read("bitwarden-encrypted.json");
    let none = import::parse(&bytes, "export.json", Hint::Bitwarden, None);
    assert!(none.needs_password);
    assert_eq!(none.format, Some(Format::BitwardenJson));
    assert_eq!(none.refused.as_deref(), Some(sentences::NEEDS_PASSWORD));

    let wrong = import::parse(&bytes, "export.json", Hint::Bitwarden, Some("correct-horse-2"));
    assert!(wrong.needs_password);
    assert_eq!(wrong.refused.as_deref(), Some(sentences::WRONG_PASSWORD));

    let p = import::parse(&bytes, "export.json", Hint::Bitwarden, Some("correct-horse-1"));
    assert_eq!(p.refused, None);
    assert!(!p.needs_password);
    assert_eq!(accounts(&p), [("example.com", "ada@example.com"), ("example.org", "bob")]);
    password_is(&p, 0, "correct-horse-1");
    assert_eq!((p.skipped, p.with_codes), (3, 1));
}

#[test]
fn bitwarden_account_locked_json() {
    let p = import::parse(&read("bitwarden-account-locked.json"), "x.json", Hint::Auto, Some("correct-horse-1"));
    assert_eq!(p.refused.as_deref(), Some(sentences::ACCOUNT_LOCKED));
    assert!(!p.needs_password);
    assert!(p.logins.is_empty());
}

#[test]
fn onepassword_csv() {
    let p = parse("1password.csv", Hint::Auto);
    assert_eq!(p.format, Some(Format::OnePasswordCsv));
    assert_eq!(accounts(&p), [("example.com", "ada@example.com"), ("example.net", "carol")]);
    // The archived item, and the Wi-Fi password with no site.
    assert_eq!((p.skipped, p.with_codes), (2, 1));
}

#[test]
fn onepassword_1pux() {
    let p = parse("1password.1pux", Hint::OnePassword);
    assert_eq!(p.format, Some(Format::OnePassword1pux));
    assert_eq!(p.refused, None);
    assert_eq!(accounts(&p), [("example.com", "ada@example.com"), ("router.example.net", "")]);
    password_is(&p, 1, "correct-horse-3");
    // The archived login and the card.
    assert_eq!((p.skipped, p.with_codes), (2, 1));
}

#[test]
fn utf16_and_latin1_csv() {
    let p = parse("utf16.csv", Hint::Auto);
    assert_eq!(p.refused, None);
    assert_eq!(accounts(&p), [("xn--caf-dma.example.com", "zoë@example.com")]);
    password_is(&p, 0, "correct-horse-1-ü");
    let p = parse("latin1.csv", Hint::Auto);
    assert_eq!(accounts(&p), [("example.com", "josé@example.com")]);
    assert_eq!(p.logins[0].name, "Café");
    password_is(&p, 0, "correct-horse-é");
}

#[test]
fn not_a_passwords_csv() {
    let p = parse("not-passwords.csv", Hint::Auto);
    assert_eq!(
        p.refused.as_deref(),
        Some("That CSV has no website, username or password column — export it again as a passwords CSV")
    );
    assert!(p.logins.is_empty());
}

// MARK: - Copper

fn no_commands(program: &str, args: &[&str]) -> Result<RunOutput, String> {
    Err(format!("unexpected command: {program} {}", args.join(" ")))
}

fn probe(home: &Path, os: Os) -> Probe {
    Probe { home: home.into(), os, root: home.join("root"), world: None, data_home: None, config_home: None }
}

fn put(path: &Path, bytes: &[u8]) {
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(path, bytes).unwrap();
}

#[test]
fn keychain_logins_from_a_dump() {
    let dump = String::from_utf8(read("copper/keychain-dump.txt")).unwrap();
    let runner = move |program: &str, args: &[&str]| -> Result<RunOutput, String> {
        assert_eq!((program, args), ("/usr/bin/security", &["dump-keychain"][..]));
        Ok(RunOutput { success: true, stdout: dump.clone(), stderr: String::new() })
    };
    let logins = copper::keychain_logins(&runner).unwrap();
    let rows: Vec<(&str, &str, Option<f64>)> =
        logins.iter().map(|l| (l.host.as_str(), l.user.as_str(), l.used)).collect();
    assert_eq!(
        rows,
        [
            ("example.com", "ada@example.com", Some(1_760_000_000.25)),
            ("accounts.example.org", "josé", None),
            ("localhost:8080", "", None),
        ]
    );
    let test_world = copper::keychain_logins_labeled(&runner, "Copper (test)").unwrap();
    assert_eq!(test_world.len(), 1);
    assert_eq!(test_world[0].user, "probe@example.com");
}

#[test]
fn keychain_secret_asks_for_one_item() {
    let runner = |program: &str, args: &[&str]| -> Result<RunOutput, String> {
        assert_eq!(program, "/usr/bin/security");
        assert_eq!(
            args,
            ["find-internet-password", "-s", "example.com", "-a", "ada@example.com", "-l", "Copper", "-w"]
        );
        Ok(RunOutput { success: true, stdout: "correct-horse-1\n".into(), stderr: String::new() })
    };
    let secret = copper::keychain_secret(&runner, "example.com", "ada@example.com").unwrap();
    assert!(*secret == "correct-horse-1", "the secret didn't come back as printed");
}

#[test]
fn bitwarden_state_old_and_new() {
    let old: serde_json::Value = serde_json::from_slice(&read("copper/bw-data-old.json")).unwrap();
    let s = copper::bitwarden_state(&old);
    assert!(s.signed_in);
    assert_eq!(s.email.as_deref(), Some("ada@example.com"));
    assert_eq!(s.server.as_deref(), Some("https://vault.example.com"));

    let new: serde_json::Value = serde_json::from_slice(&read("copper/bw-data-new.json")).unwrap();
    let s = copper::bitwarden_state(&new);
    assert!(s.signed_in);
    assert_eq!(s.email.as_deref(), Some("ada@example.com"));
    assert_eq!(
        s.server.as_deref(),
        Some("https://vault.bitwarden.eu"),
        "the account's region wins over the global one"
    );
}

#[test]
fn discover_on_a_mac() {
    let home = tempfile::tempdir().unwrap();
    let support = home.path().join("Library/Application Support/Copper");
    put(&support.join("bitwarden/data.json"), &read("copper/bw-data-new.json"));
    put(&support.join("bitwarden/session"), b"FAKE-SESSION-not-real");
    put(&support.join("1password/service-account"), b"FAKE-TOKEN-not-real");
    put(&home.path().join("root/usr/bin/security"), b"");
    let dump = String::from_utf8(read("copper/keychain-dump.txt")).unwrap();

    let runner = move |program: &str, args: &[&str]| -> Result<RunOutput, String> {
        let ok = |s: &str| Ok(RunOutput { success: true, stdout: s.into(), stderr: String::new() });
        match (program, args) {
            ("/usr/bin/security", ["dump-keychain"]) => ok(&dump),
            ("/usr/bin/defaults", ["read", "com.collinrijock.copper", key]) => match *key {
                "onepassword.mode" => ok("serviceAccount\n"),
                "onepassword.email" => ok("ada@example.com\n"),
                "passwords.backend" => ok("bitwarden\n"),
                _ => Ok(RunOutput {
                    success: false,
                    stdout: String::new(),
                    stderr: format!("The domain/default pair of (com.collinrijock.copper, {key}) does not exist\n"),
                }),
            },
            ("/usr/bin/defaults", ["read", "com.collinrijock.copper.dev", "onepassword.url"]) => {
                ok("example.1password.com\n")
            }
            ("/usr/bin/defaults", ["read", "com.collinrijock.copper.dev", _]) => {
                Ok(RunOutput { success: false, stdout: String::new(), stderr: String::new() })
            }
            _ => no_commands(program, args),
        }
    };
    let info = copper::discover_with(&probe(home.path(), Os::MacOs), &runner);
    assert!(info.installed);
    assert_eq!(info.support_dir.as_deref(), Some(support.to_str().unwrap()));
    assert_eq!(info.backend.as_deref(), Some("bitwarden"));
    assert!(info.bitwarden.signed_in && info.bitwarden.has_session);
    assert_eq!(info.bitwarden.email.as_deref(), Some("ada@example.com"));
    assert_eq!(info.onepassword.mode.as_deref(), Some("serviceAccount"));
    assert_eq!(info.onepassword.url.as_deref(), Some("example.1password.com"), "a dev build's setting");
    assert!(info.onepassword.has_service_account && !info.onepassword.has_session);
    assert!(info.keychain.available);
    assert_eq!(info.keychain.count, Some(3));

    let json = serde_json::to_string(&info).unwrap();
    assert!(json.contains("\"supportDir\"") && json.contains("\"hasSession\""));
    assert!(!json.contains("FAKE-"), "a token or session made it into the info");
}

#[test]
fn discover_on_linux_reads_settings_json() {
    let home = tempfile::tempdir().unwrap();
    put(
        &home.path().join(".config/copper/settings.json"),
        br#"{"bitwarden.server": "https://vault.example.com", "passwords.backend": "keyring", "passkeys": true}"#,
    );
    put(&home.path().join(".local/share/copper/1password/session"), b"FAKE-SESSION-not-real");
    let info = copper::discover_with(&probe(home.path(), Os::Linux), &no_commands);
    assert!(info.installed);
    assert!(!info.bitwarden.signed_in);
    assert_eq!(info.bitwarden.app_data, None);
    assert_eq!(info.bitwarden.server.as_deref(), Some("https://vault.example.com"));
    assert_eq!(info.backend.as_deref(), Some("keyring"));
    assert!(info.onepassword.has_session);
    assert!(!info.keychain.available);
    assert_eq!(info.keychain.count, None);
}

#[test]
fn discover_finds_nothing_on_a_bare_computer() {
    let home = tempfile::tempdir().unwrap();
    let runner = |_: &str, _: &[&str]| -> Result<RunOutput, String> {
        Ok(RunOutput { success: false, stdout: String::new(), stderr: "does not exist".into() })
    };
    let info = copper::discover_with(&probe(home.path(), Os::MacOs), &runner);
    assert!(!info.installed);
    assert_eq!(info.support_dir, None);
    assert!(!info.keychain.available, "no /usr/bin/security under this root");
    assert_eq!(info.onepassword.mode, None);
}
