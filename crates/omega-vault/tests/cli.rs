//! Bitwarden and 1Password against fake CLIs (tests/bin/fake-bw, fake-op; python3): every
//! two-step path of `bw login`, unlock, list, lock, stay-unlocked, saves through stdin; op's

//! three ways in, items, codes, saves. No real account is touched. The fakes log argv, so the
//! tests check no secret was ever an argument.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use omega_vault::bitwarden::login::{CodePrompt, Outcome, AUTHENTICATOR, EMAIL, YUBIKEY};
use omega_vault::bitwarden::{Bitwarden, State};
use omega_vault::onepassword::{self, OnePassword};
use omega_vault::store::MemoryBox;
use omega_vault::{CredentialId, Policy, Source, Vault, VaultConfig};
use serde_json::json;

fn fake(name: &str) -> Option<PathBuf> {
    let has_python = std::process::Command::new("python3").arg("--version").output().is_ok_and(|o| o.status.success());
    if !has_python {
        eprintln!("skipping: no python3 for the fake {name}");
        return None;
    }
    let p = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/bin").join(name);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o755)).unwrap();
    }
    Some(p)
}

/// A wrapper that runs `script` with `var` pointing at `home` (no shared environment between tests).
fn wrap(script: &Path, var: &str, home: &Path) -> PathBuf {
    let p = home.join(format!("run-{var}"));
    std::fs::write(&p, format!("#!/bin/sh\n{var}='{}' exec '{}' \"$@\"\n", home.display(), script.display())).unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o755)).unwrap();
    }
    p
}

fn bw_home(scenario: &str) -> tempfile::TempDir {
    let d = tempfile::tempdir().unwrap();
    std::fs::write(d.path().join("scenario"), scenario).unwrap();
    std::fs::write(
        d.path().join("items.json"),
        json!([
            {"id": "i1", "type": 1, "name": "Example", "folderId": "f-agents",
             "login": {"username": "me@example.com", "password": "pw-example", "totp": "otpauth://totp/x?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", "uris": [{"uri": "https://example.com/login", "match": null}]}},
            {"id": "i2", "type": 3, "name": "Visa", "card": {"cardholderName": "A B", "number": "4111111111111111", "expMonth": "4", "expYear": "2031", "code": "123"}}
        ])
        .to_string(),
    )
    .unwrap();
    d
}

fn calls(home: &Path) -> String {
    std::fs::read_to_string(home.join("calls.log")).unwrap_or_default()
}

fn bitwarden(home: &tempfile::TempDir, data: &Path, exe: &Path) -> Arc<Bitwarden> {
    Bitwarden::new(data.to_path_buf(), Some(wrap(exe, "FAKE_BW_HOME", home.path())), true)
}

#[tokio::test]
async fn bitwarden_paths() {
    let Some(exe) = fake("fake-bw") else { return };

    // --- no two-step login: signed in, unlocked, items in memory ---
    let home = bw_home("none");
    let data = tempfile::tempdir().unwrap();
    let bw = bitwarden(&home, data.path(), &exe);
    bw.start().await;
    assert_eq!(bw.status().state, State::SignedOut);
    assert!(bw.login("me@example.com", "wrong", None, None).await.unwrap_err().contains("incorrect"));
    assert_eq!(bw.login("me@example.com", "correct-horse", None, None).await.unwrap(), Outcome::SignedIn);
    let s = bw.status();
    assert_eq!((s.state, s.email.as_deref(), s.counts.logins, s.counts.cards), (State::Unlocked, Some("me@example.com"), 1, 1));
    let c = bw.matching("accounts.example.com");
    assert_eq!(c.len(), 1);
    assert_eq!(c[0].folder.as_deref(), Some("Agents"));
    assert_eq!(bw.password("i1").await.unwrap().as_str(), "pw-example");
    assert_eq!(bw.totp("i1").await.unwrap().len(), 6, "computed from the seed");
    // Stay unlocked: the session is in a 0600 file, and a new process opens with it.
    let session = data.path().join("session");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(std::fs::metadata(&session).unwrap().permissions().mode() & 0o777, 0o600);
        assert_eq!(std::fs::metadata(data.path()).unwrap().permissions().mode() & 0o777, 0o700);
    }
    let again = bitwarden(&home, data.path(), &exe);
    again.start().await;
    assert_eq!(again.status().state, State::Unlocked);
    // Saves go through stdin; an existing item gets a new password.
    let id = bw.create("new.example.org", "u", "pw-new-1").await.unwrap();
    bw.update_password(&id, "pw-new-2").await.unwrap();
    assert_eq!(bw.password(&id).await.unwrap().as_str(), "pw-new-2");
    // The server can't change while signed in.
    assert!(bw.configure_server("https://vault.bitwarden.eu").await.is_err());
    assert!(bw.configure_server("http://vault.example.com").await.unwrap_err().contains("https"));
    // Lock: the session, its file and the cache go.
    bw.lock().await;
    assert_eq!(bw.status().state, State::Locked);
    assert!(!session.exists());
    assert!(bw.matching("example.com").is_empty());
    assert!(bw.password("i1").await.is_err());
    assert_eq!(bw.unlock("nope").await.unwrap_err(), "Wrong master password — try again");
    bw.unlock("correct-horse").await.unwrap();
    assert_eq!(bw.status().state, State::Unlocked);
    bw.logout().await;
    assert_eq!(bw.status().state, State::SignedOut);
    let log = calls(home.path());
    for secret in ["correct-horse", "pw-new-1", "pw-new-2", "pw-example"] {
        assert!(!log.contains(secret), "protected data must stay out of public diagnostics");
    }
    assert!(log.contains("BW_PASSWORD"), "passwords go through the environment");

    // --- a two-step code: held open, a wrong code restarts, the right one signs in ---
    let home = bw_home("code");
    let data = tempfile::tempdir().unwrap();
    let bw = bitwarden(&home, data.path(), &exe);
    assert_eq!(bw.login("me@example.com", "correct-horse", None, None).await.unwrap(), Outcome::NeedsCode { prompt: CodePrompt::TwoStep { method: None } });
    assert!(bw.status().pending.is_some());
    let wrong = bw.submit_code("000000").await.unwrap_err();
    assert!(wrong.contains("wasn't accepted"), "{wrong}");
    assert!(bw.status().pending.is_some(), "a fresh sign-in waits for the next code");
    assert_eq!(bw.submit_code("123456").await.unwrap(), Outcome::SignedIn);
    assert_eq!(bw.status().state, State::Unlocked);
    assert!(!calls(home.path()).contains("123456\""), "a code typed into the prompt isn't an argument");
    // A code given up front answers the prompt at once.
    bw.logout().await;
    assert_eq!(bw.login("me@example.com", "correct-horse", Some("123456"), None).await.unwrap(), Outcome::SignedIn);
    // Cancel lets a waiting sign-in go.
    bw.logout().await;
    bw.login("me@example.com", "correct-horse", None, None).await.unwrap();
    bw.cancel().await;
    assert!(bw.status().pending.is_none());
    assert!(bw.submit_code("123456").await.is_err());

    // --- several methods: choose, then the code ---
    let home = bw_home("methods");
    let data = tempfile::tempdir().unwrap();
    let bw = bitwarden(&home, data.path(), &exe);
    assert_eq!(bw.login("me@example.com", "correct-horse", None, None).await.unwrap(), Outcome::ChooseMethod { methods: vec![AUTHENTICATOR, EMAIL, YUBIKEY] });
    assert_eq!(bw.login("me@example.com", "correct-horse", None, Some(1)).await.unwrap(), Outcome::NeedsCode { prompt: CodePrompt::TwoStep { method: Some(1) } });
    assert_eq!(std::fs::read_to_string(home.path().join("emails")).unwrap(), "1", "the email goes out once the method is chosen");
    assert_eq!(bw.submit_code("123456").await.unwrap(), Outcome::SignedIn);
    assert!(bw.login("me@example.com", "correct-horse", None, Some(2)).await.is_err(), "2 isn't a method");

    // --- a new device ---
    let home = bw_home("newdevice");
    let data = tempfile::tempdir().unwrap();
    let bw = bitwarden(&home, data.path(), &exe);
    assert_eq!(bw.login("me@example.com", "correct-horse", None, None).await.unwrap(), Outcome::NeedsCode { prompt: CodePrompt::NewDevice });
    assert_eq!(bw.submit_code("123456").await.unwrap(), Outcome::SignedIn);

    // --- the API key, then unlock ---
    let home = bw_home("none");
    let data = tempfile::tempdir().unwrap();
    let bw = bitwarden(&home, data.path(), &exe);
    assert!(bw.login_api_key("user.client", "wrong", "correct-horse").await.is_err());
    bw.login_api_key("user.client", "client-secret-1", "correct-horse").await.unwrap();
    assert_eq!(bw.status().state, State::Unlocked);
    assert!(!calls(home.path()).contains("client-secret-1"));

    // --- Copper's sign-in reused: its data copied, its session kept ---
    let copper = tempfile::tempdir().unwrap();
    std::fs::write(copper.path().join("data.json"), "{}").unwrap();
    std::fs::write(home.path().join("status"), "unlocked").unwrap();
    std::fs::write(home.path().join("session"), "sess-copper").unwrap();
    std::fs::write(copper.path().join("session"), "sess-copper").unwrap();
    let data = tempfile::tempdir().unwrap();
    let bw = bitwarden(&home, data.path(), &exe);
    // A data.json caught mid-write (Copper's own bw rewrites it on every run) isn't copied.
    std::fs::write(copper.path().join("data.json"), "{\"global_account_acc").unwrap();
    assert!(bw.adopt_from(copper.path(), true).await.unwrap_err().contains("couldn't be read"));
    assert!(!data.path().join("data.json").exists());
    std::fs::write(copper.path().join("data.json"), "{}").unwrap();
    bw.adopt_from(copper.path(), true).await.unwrap();
    assert_eq!(bw.status().state, State::Unlocked);
    assert!(data.path().join("data.json").exists());
    assert!(bw.adopt_from(copper.path(), true).await.is_err(), "only while signed out here");
    // The copy's items are as old as Copper's last sync: the first tick pulls from the server,
    // the next ones don't until half an hour has passed.
    let syncs = |h: &Path| calls(h).lines().filter(|l| l.contains("[\"sync\"]")).count();
    let before = syncs(home.path());
    bw.tick(0).await;
    assert_eq!(syncs(home.path()), before + 1, "a sync soon after unlocking");
    bw.tick(0).await;
    assert_eq!(syncs(home.path()), before + 1, "not again within half an hour");
    assert_eq!(bw.status().state, State::Unlocked);
}

/// `omega_vault_connect_copper`: Copper's Bitwarden sign-in reused without Settings, nothing
/// secret in or out.
#[tokio::test]
async fn connect_copper_tool() {
    use omega_mcp::{BoxFuture, Caller, CallerKind, ToolProvider};
    use omega_vault::copper::{Os, Probe};
    use omega_vault::tools::{FillHost, FillTarget};
    use omega_vault::VaultTools;

    struct NoPage;
    impl FillHost for NoPage {
        fn target<'a>(&'a self, _tab: Option<String>) -> BoxFuture<'a, Result<FillTarget, String>> {
            Box::pin(async { Err("no page".to_string()) })
        }
        fn eval<'a>(&'a self, _label: &'a str, _script: omega_vault::zeroize::Zeroizing<String>) -> BoxFuture<'a, Result<String, String>> {
            Box::pin(async { Err("no page".to_string()) })
        }
    }

    let Some(exe) = fake("fake-bw") else { return };
    let home = bw_home("none");
    // Copper (the Linux layout, so no command runs): signed in, staying unlocked.
    let copper_home = tempfile::tempdir().unwrap();
    let probe = Probe {
        home: copper_home.path().into(),
        os: Os::Linux,
        root: copper_home.path().join("root"),
        world: None,
        data_home: Some(copper_home.path().join("share")),
        config_home: Some(copper_home.path().join("config")),
    };
    let copper_bw = copper_home.path().join("share/copper/bitwarden");
    let data = tempfile::tempdir().unwrap();
    let vault = Vault::open(VaultConfig {
        dir: data.path().join("passwords"),
        secrets: Arc::new(MemoryBox::default()),
        bw_exe: Some(wrap(&exe, "FAKE_BW_HOME", home.path())),
        op_exe: Some(data.path().join("no-op")),
        op_app: Some(None),
        policy: Policy::default(),
    });
    vault.start().await;
    let tools = VaultTools::new(vault.clone(), Arc::new(NoPage)).with_copper(probe);
    let caller = Caller::new("c", "test", CallerKind::Mcp);
    let call = || async { tools.call("omega_vault_connect_copper", json!({}), &caller).unwrap().await };

    let out = call().await;
    assert!(out.is_error && out.first_text().unwrap().contains("isn't signed in"), "no Copper yet");

    std::fs::create_dir_all(&copper_bw).unwrap();
    let account = json!({
        "global_account_activeAccountId": "u1",
        "global_account_accounts": {"u1": {"email": "me@example.com", "name": "Me"}},
        "global_environment_environment": {"region": "US", "urls": null},
        "__PROTECTED__u1_user_auto": "2.secret-blob-1",
    });
    std::fs::write(copper_bw.join("data.json"), account.to_string()).unwrap();
    std::fs::write(copper_bw.join("session"), "sess-copper\n").unwrap();
    std::fs::write(home.path().join("status"), "unlocked").unwrap();
    std::fs::write(home.path().join("email"), "me@example.com").unwrap();
    std::fs::write(home.path().join("session"), "sess-copper").unwrap();

    let out = call().await;
    let text = out.first_text().unwrap().to_string();
    assert!(!out.is_error, "{text}");
    let v: serde_json::Value = serde_json::from_str(&text).unwrap();
    assert_eq!((v["unlocked"].as_bool(), v["bitwarden"]["state"].as_str(), v["bitwarden"]["counts"]["logins"].as_u64()), (Some(true), Some("unlocked"), Some(1)));
    for secret in ["sess-copper", "secret-blob", "pw-example", "4111"] {
        assert!(!text.contains(secret), "protected data must stay out of public diagnostics");
    }
    // Omega Star's own folder holds the copy (0600) and the kept session; Copper's is untouched.
    let ours = vault.bitwarden.dir().to_path_buf();
    assert_eq!(std::fs::read_to_string(ours.join("data.json")).unwrap(), account.to_string());
    assert_eq!(std::fs::read_to_string(ours.join("session")).unwrap(), "sess-copper");
    assert_eq!(std::fs::read_to_string(copper_bw.join("session")).unwrap(), "sess-copper\n");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(std::fs::metadata(ours.join("data.json")).unwrap().permissions().mode() & 0o777, 0o600);
    }
    // Again: already open, nothing copied twice.
    let again = call().await;
    assert!(!again.is_error && again.first_text().unwrap().contains("\"already\":true"));
    assert!(!calls(home.path()).contains("sess-copper\""), "the session is never an argument");
}

fn op_home(app: bool) -> tempfile::TempDir {
    let d = tempfile::tempdir().unwrap();
    std::fs::write(d.path().join("app"), if app { "on" } else { "off" }).unwrap();
    std::fs::write(
        d.path().join("items.json"),
        json!([
            {"id": "o1", "title": "Example", "category": "LOGIN", "additional_information": "me@example.com", "vault": {"id": "v-agents", "name": "Agents"},
             "urls": [{"href": "https://example.com", "primary": true}],
             "fields": [
                {"id": "username", "type": "STRING", "purpose": "USERNAME", "label": "username", "value": "me@example.com"},
                {"id": "password", "type": "CONCEALED", "purpose": "PASSWORD", "label": "password", "value": "op-pw-1"},
                {"id": "totp", "type": "OTP", "label": "one-time password", "value": "otpauth://totp/x?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"}]},
            {"id": "o2", "title": "Card", "category": "CREDIT_CARD", "vault": {"id": "v-private", "name": "Private"},
             "fields": [{"id": "ccnum", "value": "4111111111111111"}, {"id": "cvv", "value": "123"}, {"id": "expiry", "value": "203104"}]}
        ])
        .to_string(),
    )
    .unwrap();
    d
}

#[tokio::test]
async fn onepassword_paths() {
    let Some(exe) = fake("fake-op") else { return };

    // --- the account password ---
    let home = op_home(false);
    let opx = wrap(&exe, "FAKE_OP_HOME", home.path());
    let data = tempfile::tempdir().unwrap();
    let op = OnePassword::new(data.path().to_path_buf(), Some(opx.clone()), Some(None), true);
    op.start().await;
    assert_eq!(op.status().state, onepassword::State::SignedOut);
    assert_eq!(op.status().accounts.len(), 1);
    assert!(op.sign_in("nope", Some("U1")).await.unwrap_err().contains("isn't right"));
    op.sign_in("op-password", Some("U1")).await.unwrap();
    let s = op.status();
    assert_eq!((s.state, s.counts.logins, s.counts.cards), (onepassword::State::Unlocked, 1, 1));
    assert_eq!(s.save_vault.map(|v| v.name), Some("Private".into()));
    let c = op.matching("example.com");
    assert_eq!(c[0].agent_hint, omega_vault::model::AgentHint::Allow, "the Agents vault shares");
    assert_eq!(op.password("o1").await.unwrap().as_str(), "op-pw-1");
    assert_eq!(op.totp("o1").await.unwrap().len(), 6);
    assert_eq!(op.cards()[0].last4.as_deref(), Some("1111"));
    // Stay unlocked across a restart.
    let again = OnePassword::new(data.path().to_path_buf(), Some(opx.clone()), Some(None), true);
    again.start().await;
    assert_eq!(again.status().state, onepassword::State::Unlocked);
    // Saves on stdin; the same account updates in place.
    let id = op.create("new.example.org", "u", "op-new-1").await.unwrap();
    op.update_password(&id, "op-new-2").await.unwrap();
    assert_eq!(op.password(&id).await.unwrap().as_str(), "op-new-2");
    op.lock().await;
    assert_eq!(op.status().state, onepassword::State::Locked);
    assert!(op.matching("example.com").is_empty());
    assert!(!data.path().join("session").exists());
    let log = calls(home.path());
    for secret in ["op-password", "op-pw-1", "op-new-1", "op-new-2"] {
        assert!(!log.contains(secret), "protected data must stay out of public diagnostics");
    }
    op.sign_out().await;
    assert_eq!(op.status().state, onepassword::State::SignedOut);

    // --- the 1Password app ---
    let home = op_home(true);
    let opx = wrap(&exe, "FAKE_OP_HOME", home.path());
    let data = tempfile::tempdir().unwrap();
    let op = OnePassword::new(data.path().to_path_buf(), Some(opx), Some(Some(home.path().to_path_buf())), true);
    op.unlock_with_app(None).await.unwrap();
    assert_eq!(op.status().mode, Some(onepassword::Mode::App));
    assert_eq!(op.status().counts.logins, 1);
    assert!(!data.path().join("session").exists(), "the app keeps no token here");

    // --- a service account (read-only: no vault to save to) ---
    let home = op_home(false);
    let opx = wrap(&exe, "FAKE_OP_HOME", home.path());
    let data = tempfile::tempdir().unwrap();
    let op = OnePassword::new(data.path().to_path_buf(), Some(opx), Some(None), true);
    assert!(op.connect_service("nope").await.is_err());
    op.connect_service("ops_fakeServiceToken01").await.unwrap();
    assert_eq!(op.status().state, onepassword::State::Unlocked);
    assert!(!op.can_save());
    assert!(!calls(home.path()).contains("ops_fakeServiceToken01"));
}

#[tokio::test]
async fn saves_go_to_the_chosen_manager_and_update_instead_of_twins() {
    let Some(exe) = fake("fake-bw") else { return };
    let home = bw_home("none");
    let exe = wrap(&exe, "FAKE_BW_HOME", home.path());
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::open(VaultConfig {
        dir: dir.path().join("passwords"),
        secrets: Arc::new(MemoryBox::default()),
        bw_exe: Some(exe),
        op_exe: Some(dir.path().join("none")),
        op_app: Some(None),
        policy: Policy { save_to: Source::Bitwarden, ..Policy::default() },
    });
    // Locked: saves go to the keychain.
    assert_eq!(v.save_target(), Source::Keychain);
    v.bitwarden.login("me@example.com", "correct-horse", None, None).await.unwrap();
    assert_eq!(v.save_target(), Source::Bitwarden);
    let out = v.save("https://example.com/login", "me@example.com", "pw-changed", None).await.unwrap();
    assert_eq!(out.saved, omega_vault::store::Saved::Updated, "the existing item, not a twin");
    assert_eq!(v.bitwarden.status().counts.logins, 1);
    let out = v.save("example.com", "me@example.com", "pw-changed", None).await.unwrap();
    assert_eq!(out.saved, omega_vault::store::Saved::Unchanged);
    let out = v.save("example.com", "other", "pw-x", None).await.unwrap();
    assert_eq!(out.saved, omega_vault::store::Saved::Added);
    assert_eq!(v.bitwarden.status().counts.logins, 2);
    // Fill scripts carry the value only for the site's own login.
    let id = CredentialId::Bitwarden("i1".into());
    assert!(v.login_script(&id, "example.org", "password", true).await.is_err());
    assert!(v.login_script(&id, "example.com", "password", true).await.unwrap().0.contains("pw-changed"));
}
